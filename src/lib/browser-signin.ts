const configuredAuthDomain = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_FIREBASE_AUTH_DOMAIN?.trim();
export const BROWSER_SIGNIN_ORIGIN = configuredAuthDomain
  ? `https://${configuredAuthDomain.replace(/^https?:\/\//, '')}`
  : 'https://your-firebase-project.firebaseapp.com';
export type BrowserSignInRequest = { verifier: string; challenge: string; url: string };
const canonical = /^[A-Za-z0-9_-]{43}$/;
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export async function challengeFor(verifier: string): Promise<string> {
  if (!canonical.test(verifier)) throw new Error('Invalid sign-in request.');
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}
export async function createBrowserSignIn(origin: string): Promise<BrowserSignInRequest> {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = await challengeFor(verifier);
  const url = new URL('/daywear-sign-in/?browser-sign-in=1', origin);
  url.hash = new URLSearchParams({ challenge, started: String(Date.now()) }).toString();
  return { verifier, challenge, url: url.href };
}
export function readBrowserChallenge(location: Pick<Location, 'search' | 'hash'>): string | null {
  if (new URLSearchParams(location.search).get('browser-sign-in') !== '1') return null;
  const value = new URLSearchParams(location.hash.slice(1)).get('challenge') ?? '';
  return canonical.test(value) ? value : null;
}
export function browserSignInDeadline(location: Pick<Location, 'hash'>): number {
  const value = new URLSearchParams(location.hash.slice(1)).get('started') ?? '';
  return /^\d{13}$/.test(value) ? Number(value) + 120000 : 0;
}
export function isEmbeddedSignIn(): boolean { return window.self !== window.top; }

/** Only the public browser link crosses the host bridge. Credentials never do. */
export function openSignInBrowser(url: string): Promise<void> {
  const destination = new URL(url);
  if (![window.location.origin, BROWSER_SIGNIN_ORIGIN].includes(destination.origin) || destination.pathname !== '/daywear-sign-in/' || destination.search !== '?browser-sign-in=1' || !readBrowserChallenge(destination as unknown as Location)) return Promise.reject(new Error('Invalid browser sign-in link.'));
  if (!isEmbeddedSignIn()) {
    // Browsers can return null for a successful noopener navigation.
    window.open(url, '_blank', 'noopener,noreferrer');
    return Promise.resolve();
  }
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const cleanup = () => { window.removeEventListener('message', receive); window.clearTimeout(timer); };
    const receive = (event: MessageEvent) => {
      if (event.source !== window.parent || event.data?.type !== 'daywear:browser-open-result' || event.data.requestId !== requestId) return;
      cleanup();
      if (event.data.opened === true) resolve(); else reject(new Error('Your browser could not open. Copy the sign-in link into your usual browser.'));
    };
    const timer = window.setTimeout(() => { cleanup(); reject(new Error('The sidebar could not open your browser. Copy the sign-in link into your usual browser.')); }, 8000);
    window.addEventListener('message', receive);
    window.parent.postMessage({ type: 'daywear:open-browser-signin', requestId, url }, '*');
  });
}
export async function claimBrowserSignIn(api: string, verifier: string, signal: AbortSignal, options: { fetcher?: typeof fetch; delayMs?: number; timeoutMs?: number } = {}): Promise<{ googleIdToken: string; uid: string }> {
  const fetcher = options.fetcher ?? fetch;
  const deadline = Date.now() + (options.timeoutMs ?? 120000);
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    const request = new AbortController();
    const cancelled = () => request.abort(signal.reason);
    const timer = setTimeout(() => request.abort(new Error('Sign-in timed out. Start again from DayWear.')), Math.max(1, deadline - Date.now()));
    signal.addEventListener('abort', cancelled, { once: true });
    let response: Response;
    let value: {googleIdToken?:unknown;uid?:unknown}|null = null;
    try {
      if(signal.aborted)cancelled();
      response = await fetcher(`${api}/v1/auth/claim`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ verifier }), signal: request.signal });
      if(response.status===200)value=await response.json();
    } finally {clearTimeout(timer);signal.removeEventListener('abort',cancelled);}
    if (response.status === 200) {
      if (!value || typeof value.googleIdToken !== 'string' || typeof value.uid !== 'string') throw new Error('The sign-in response was invalid.');
      return {googleIdToken:value.googleIdToken,uid:value.uid};
    }
    if (response.status === 410) throw new Error('This sign-in link expired or was already used. Start again from DayWear.');
    if (response.status !== 202) throw new Error('Browser sign-in is unavailable. Try again.');
    await new Promise<void>((resolve, reject) => {
      const cancelled = () => { clearTimeout(pauseTimer); signal.removeEventListener('abort', cancelled); reject(signal.reason); };
      const pauseTimer = setTimeout(() => { signal.removeEventListener('abort', cancelled); resolve(); }, options.delayMs ?? 2000);
      signal.addEventListener('abort', cancelled, { once: true });
      if (signal.aborted) cancelled();
    });
  }
  throw new Error('Sign-in timed out. Start again from DayWear.');
}
