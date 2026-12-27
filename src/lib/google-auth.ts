import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type AuthConfig = { url: string; publishableKey: string };

export function readAuthConfig(env: Record<string, unknown>): AuthConfig | null {
  const url = String(env.VITE_SUPABASE_URL ?? '').trim();
  const publishableKey = String(env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim();
  if (!url || !publishableKey) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') return null;
    // Only the explicitly public key format belongs in a browser build.
    if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)) return null;
    return { url: parsed.origin, publishableKey };
  } catch { return null; }
}

export function googleRedirectUrl(href: string): string {
  const current = new URL(href);
  const redirect = new URL('/', current.origin);
  if (current.searchParams.get('closet') === 'my') redirect.searchParams.set('closet', 'my');
  redirect.searchParams.set('auth', 'callback');
  return redirect.href;
}

export function isAuthCallback(href: string): boolean {
  return new URL(href).searchParams.get('auth') === 'callback';
}

export async function finishGoogleCallback(
  auth: Pick<SupabaseClient['auth'], 'exchangeCodeForSession'>,
  href: string,
  replaceUrl: (url: string) => void,
): Promise<void> {
  const url = new URL(href);
  if (!isAuthCallback(href)) return;
  const fragment = new URLSearchParams(url.hash.slice(1));
  const failed = url.searchParams.has('error') || fragment.has('error');
  const code = url.searchParams.get('code');
  for (const key of ['auth', 'code', 'error', 'error_code', 'error_description']) url.searchParams.delete(key);
  url.hash = '';
  // Remove single-use credentials even if the provider refused or exchange fails.
  replaceUrl(url.pathname + url.search);
  if (failed) throw new Error('Google sign-in was canceled or declined. You can try again.');
  if (!code) throw new Error('Google sign-in did not return a code. Please try again.');
  const { error } = await auth.exchangeCodeForSession(code);
  if (error) throw new Error('This sign-in link expired or could not be verified. Start Google sign-in again in this browser.');
}

let client: SupabaseClient | null = null;
let initialization: Promise<void> | null = null;
export function getGoogleAuthClient(config: AuthConfig): SupabaseClient {
  client ??= createClient(config.url, config.publishableKey, {
    auth: { flowType: 'pkce', detectSessionInUrl: false, persistSession: true, autoRefreshToken: true },
  });
  return client;
}

export function initializeGoogleAuth(authClient: SupabaseClient): Promise<void> {
  // A React StrictMode remount must not exchange a single-use code twice.
  initialization ??= finishGoogleCallback(authClient.auth, window.location.href, url => window.history.replaceState(window.history.state, '', url));
  return initialization;
}
