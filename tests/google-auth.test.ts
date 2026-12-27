import { describe, expect, test } from 'bun:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { finishGoogleCallback, googleRedirectUrl, isAuthCallback, readAuthConfig } from '../src/lib/google-auth';

describe('Google sign-in configuration and return destination', () => {
  test('missing or partial configuration leaves sign-in unavailable', () => {
    expect(readAuthConfig({})).toBeNull();
    expect(readAuthConfig({ VITE_SUPABASE_URL: 'https://project.supabase.co' })).toBeNull();
  });
  test('accepts only HTTPS origins and public publishable keys', () => {
    const valid = { VITE_SUPABASE_URL: 'https://project.supabase.co/', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test-fixture' };
    expect(readAuthConfig(valid)).toEqual({ url: 'https://project.supabase.co', publishableKey: valid.VITE_SUPABASE_PUBLISHABLE_KEY });
    for (const url of ['http://project.supabase.co', 'https://user:password@project.supabase.co', 'https://project.supabase.co/path', 'https://project.supabase.co?key=secret']) {
      expect(readAuthConfig({ ...valid, VITE_SUPABASE_URL: url })).toBeNull();
    }
    for (const key of ['sb_secret_test', 'service_role', 'eyJhbGciOiJIUzI1NiJ9']) {
      expect(readAuthConfig({ ...valid, VITE_SUPABASE_PUBLISHABLE_KEY: key })).toBeNull();
    }
  });
  test('callback stays on the current origin and retains only My Closet routing', () => {
    expect(googleRedirectUrl('http://127.0.0.1:5176/?closet=my&next=https://evil.example#private')).toBe('http://127.0.0.1:5176/?closet=my&auth=callback');
    expect(googleRedirectUrl('https://daywear.example/anything?code=old&redirectTo=https://evil.example')).toBe('https://daywear.example/?auth=callback');
    expect(isAuthCallback('https://daywear.example/?code=other')).toBe(false);
  });
});

describe('PKCE callback processing', () => {
  function fakeAuth(error: object | null = null) {
    const codes: string[] = [];
    return { codes, auth: { exchangeCodeForSession: async (code: string) => { codes.push(code); return { data: { session: null, user: null }, error }; } } as unknown as Pick<SupabaseClient['auth'], 'exchangeCodeForSession'> };
  }
  test('exchanges the code and removes callback credentials while keeping the closet', async () => {
    const { auth, codes } = fakeAuth(); const urls: string[] = [];
    await finishGoogleCallback(auth, 'https://daywear.example/?closet=my&auth=callback&code=one-use#other', url => urls.push(url));
    expect(codes).toEqual(['one-use']); expect(urls).toEqual(['/?closet=my']);
  });
  test('declined authorization never exchanges a code or displays provider error content', async () => {
    const { auth, codes } = fakeAuth(); const urls: string[] = [];
    await expect(finishGoogleCallback(auth, 'https://daywear.example/?auth=callback#error=access_denied&error_description=untrusted', url => urls.push(url))).rejects.toThrow('canceled or declined');
    expect(codes).toEqual([]); expect(urls).toEqual(['/']);
  });
  test('failed exchanges clean the URL and give a retry instruction', async () => {
    const { auth } = fakeAuth({ message: 'internal provider text' }); const urls: string[] = [];
    await expect(finishGoogleCallback(auth, 'https://daywear.example/?auth=callback&code=expired', url => urls.push(url))).rejects.toThrow('Start Google sign-in again');
    expect(urls).toEqual(['/']);
  });
  test('missing codes fail clearly and normal page visits do not call auth', async () => {
    const { auth, codes } = fakeAuth();
    await expect(finishGoogleCallback(auth, 'https://daywear.example/?auth=callback', () => {})).rejects.toThrow('did not return a code');
    await finishGoogleCallback(auth, 'https://daywear.example/?code=unrelated', () => { throw new Error('Should not rewrite'); });
    expect(codes).toEqual([]);
  });
});
