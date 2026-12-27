import { expect, test } from 'bun:test';
import vm from 'node:vm';
import { browserSignInDeadline, challengeFor, claimBrowserSignIn, createBrowserSignIn, readBrowserChallenge } from '../src/lib/browser-signin';
import { BROWSER_SIGNIN_ORIGIN, DAYWEAR_ORIGIN, daywearHtml } from '../server/daywear-mcp';

test('browser link carries only a PKCE challenge without a user-facing code', async () => {
  expect(await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  const request = await createBrowserSignIn(BROWSER_SIGNIN_ORIGIN);
  expect(request.url).not.toContain(request.verifier);
  expect(request.challenge).toBe(await challengeFor(request.verifier));
  expect(readBrowserChallenge(new URL(request.url) as unknown as Location)).toBe(request.challenge);
  expect(request).not.toHaveProperty('code');
  expect(new URL(request.url).pathname).toBe('/daywear-sign-in/');
  expect(browserSignInDeadline(new URL(request.url) as unknown as Location)).toBeGreaterThan(Date.now());
  expect(readBrowserChallenge({ search: '?browser-sign-in=1', hash: '#challenge=bad' })).toBeNull();
});

test('the sign-in deadline aborts a stalled network request', async () => {
  const fetcher = ((_url: unknown, init?: RequestInit) => new Promise<Response>((_resolve,reject) => {
    init?.signal?.addEventListener('abort',()=>reject(init.signal!.reason),{once:true});
  })) as typeof fetch;
  await expect(claimBrowserSignIn('https://api.example','a'.repeat(43),new AbortController().signal,{timeoutMs:10,fetcher})).rejects.toThrow('timed out');
});

test('claim polling stops after success, expires and does not send credentials through a URL', async () => {
  let calls = 0;
  const verifier = 'a'.repeat(43);
  const result = await claimBrowserSignIn('https://api.example', verifier, new AbortController().signal, { delayMs: 0, fetcher: (async (url, init) => {
    calls++;
    expect(String(url)).toBe('https://api.example/v1/auth/claim');
    expect(JSON.parse(String(init?.body))).toEqual({ verifier });
    return calls === 1 ? new Response(null, { status: 202 }) : Response.json({ googleIdToken: 'synthetic-credential', uid: 'owner' });
  }) as typeof fetch });
  expect(result.uid).toBe('owner'); expect(calls).toBe(2);
  await expect(claimBrowserSignIn('https://api.example', verifier, new AbortController().signal, { fetcher: (async () => new Response(null, { status: 410 })) as typeof fetch })).rejects.toThrow('expired');
});

test('cancellation aborts pending polling before another request', async () => {
  const control = new AbortController(); let calls = 0;
  const pending = claimBrowserSignIn('https://api.example', 'a'.repeat(43), control.signal, { fetcher: (async () => { calls++; queueMicrotask(() => control.abort(new Error('Cancelled'))); return new Response(null, { status: 202 }); }) as typeof fetch });
  await expect(pending).rejects.toThrow('Cancelled'); expect(calls).toBe(1);
});

function hostFixture(legacy = false) {
  const messages: Record<string, any>[] = [], replies: any[] = [], external: any[] = [];
  let handler: (event: any) => void = () => {};
  const parent = { postMessage: (value: any) => messages.push(value) };
  const frame = { postMessage: (value: any) => replies.push(value) };
  const window = { parent, addEventListener: (_name: string, callback: typeof handler) => { handler = callback; }, ...(legacy ? { openai: { openExternal: (value: any) => external.push(value) } } : {}) };
  const script = daywearHtml.match(/<script>([\s\S]*?)<\/script>/)![1];
  vm.runInNewContext(script, { window, document: { querySelector: () => ({ contentWindow: frame }) }, URL, setTimeout: () => 1, clearTimeout: () => {} });
  const open = (url: string, source = frame, origin = DAYWEAR_ORIGIN) => handler({ source, origin, data: { type: 'daywear:open-browser-signin', requestId: 'request-1', url } });
  return { messages, replies, external, parent, frame, handler, open };
}

test('real sidebar wrapper asks the host to open the regular browser, never a webview popup', async () => {
  const fixture = hostFixture(); const request = await createBrowserSignIn(BROWSER_SIGNIN_ORIGIN);
  fixture.open(request.url);
  const opened = fixture.messages.find(value => value.method === 'ui/open-link');
  expect(opened?.params).toEqual({ url: request.url });
  expect(JSON.stringify(fixture.messages)).not.toContain(request.verifier);
  fixture.handler({ source: fixture.parent, data: { jsonrpc: '2.0', id: opened!.id, result: { isError: false } } });
  expect(fixture.replies.at(-1)).toEqual({ type: 'daywear:browser-open-result', requestId: 'request-1', opened: true });
});

test('host rejects foreign frames and destinations and reports host open failures', async () => {
  const fixture = hostFixture(); const request = await createBrowserSignIn(BROWSER_SIGNIN_ORIGIN);
  fixture.open(request.url, {} as any); fixture.open(request.url, fixture.frame, 'https://evil.example');
  expect(fixture.messages.filter(value => value.method === 'ui/open-link')).toHaveLength(0);
  fixture.open(request.url.replace(BROWSER_SIGNIN_ORIGIN, 'https://evil.example'));
  expect(fixture.replies.at(-1)?.opened).toBe(false);
  fixture.open(request.url);
  const opened = fixture.messages.find(value => value.method === 'ui/open-link')!;
  fixture.handler({ source: fixture.parent, data: { jsonrpc: '2.0', id: opened.id, result: { isError: true } } });
  expect(fixture.replies.at(-1)?.opened).toBe(false);
});

test('ChatGPT host API opens the same DayWear link externally without redirecting the widget', async () => {
  const fixture = hostFixture(true); const request = await createBrowserSignIn(BROWSER_SIGNIN_ORIGIN);
  fixture.open(request.url); await Promise.resolve();
  expect(fixture.external).toEqual([{ href: request.url, redirectUrl: false }]);
  expect(fixture.replies.at(-1)?.opened).toBe(true);
});
