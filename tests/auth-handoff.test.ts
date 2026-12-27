import { describe, expect, test } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { createAuthHandoff, handoffChallenge, HANDOFF_LIFETIME_MS, type HandoffRecord, type HandoffStore } from '../cloud/auth-handoff';
import { createCloudHandler, type Principal } from '../cloud/handler';
import { assertGoogleHandoffIdentity, firestoreHandoffStore } from '../cloud/google';

const owner = { uid: 'owner', email: 'owner@example.test', emailVerified: true };
const secret = 'synthetic-only-signing-secret-at-least-32-bytes';
const googleToken = 'synthetic-short-lived-google-id-token';
const verifier = () => randomBytes(32).toString('base64url');
function fixture() {
  let now = 1000;
  const records = new Map<string, HandoffRecord | { expiresAt: number; consumed: true }>();
  let reads = 0;
  const store: HandoffStore = {
    async create(challenge, record) { if (records.has(challenge)) return false; records.set(challenge, { ...record }); return true; },
    async take(challenge, time) {
      reads++;
      const record = records.get(challenge);
      if (!record) return { state: 'pending' };
      if ('consumed' in record) return { state: 'gone' };
      records.set(challenge, { consumed: true, expiresAt: record.expiresAt });
      return record.expiresAt <= time ? { state: 'gone' } : { state: 'ready', record };
    },
  };
  const handoff = createAuthHandoff({ store, secret, now: () => now, verifyGoogleAccount: async (principal, token) => { if (principal.uid !== owner.uid || token !== googleToken) throw new Error('Invalid Google account.'); } });
  return { handoff, records, reads: () => reads, advance: (delta: number) => { now += delta; } };
}

describe('browser to sidebar authentication handoff', () => {
  test('encrypts the short-lived Google credential and returns it only to the verifier holder', async () => {
    const f = fixture(), value = verifier(), challenge = handoffChallenge(value);
    await f.handoff.complete(owner, challenge, googleToken);
    const stored = JSON.stringify(f.records.get(challenge));
    expect(stored).not.toContain(googleToken);
    expect(stored).not.toContain(value);
    expect(await f.handoff.claim(verifier())).toEqual({ state: 'pending' });
    expect(await f.handoff.claim(value)).toEqual({ state: 'ready', googleIdToken: googleToken, uid: owner.uid });
    expect(await f.handoff.claim(value)).toEqual({ state: 'gone' });
  });
  test('claims are atomic and the credential is removed from the store on consumption', async () => {
    const f = fixture(), value = verifier(), challenge = handoffChallenge(value);
    await f.handoff.complete(owner, challenge, googleToken);
    const results = await Promise.all([f.handoff.claim(value), f.handoff.claim(value)]);
    expect(results.filter(result => result.state === 'ready')).toHaveLength(1);
    expect(results.filter(result => result.state === 'gone')).toHaveLength(1);
    expect(f.records.get(challenge)).toEqual({ consumed: true, expiresAt: 1000 + HANDOFF_LIFETIME_MS });
    await expect(f.handoff.complete(owner, challenge, googleToken)).rejects.toMatchObject({ status: 409 });
  });
  test('rejects expiry, malformed proof and invalid account without exposing or allocating credentials', async () => {
    const f = fixture(), value = verifier(), challenge = handoffChallenge(value);
    await expect(f.handoff.complete({ ...owner, emailVerified: false }, challenge, googleToken)).rejects.toMatchObject({ status: 403 });
    await expect(f.handoff.complete(owner, challenge, 'foreign-account-token')).rejects.toMatchObject({ status: 403 });
    expect(f.records.size).toBe(0);
    await expect(f.handoff.claim('bad')).rejects.toMatchObject({ status: 400 });
    expect(f.reads()).toBe(0);
    await f.handoff.complete(owner, challenge, googleToken);
    f.advance(HANDOFF_LIFETIME_MS);
    expect(await f.handoff.claim(value)).toEqual({ state: 'gone' });
  });
  test('binds encrypted credentials to the specific challenge and account metadata', async () => {
    const f = fixture(), value = verifier(), other = verifier(), challenge = handoffChallenge(value);
    await f.handoff.complete(owner, challenge, googleToken);
    const record = f.records.get(challenge) as HandoffRecord;
    f.records.set(handoffChallenge(other), { ...record });
    await expect(f.handoff.claim(other)).rejects.toMatchObject({ status: 410 });
    f.records.set(challenge, { ...record, uid: 'other-account' });
    await expect(f.handoff.claim(value)).rejects.toMatchObject({ status: 410 });
  });
  test('validates audience, verified email, Google provider subject and Firebase account together', () => {
    const clientID = '123-example.apps.googleusercontent.com';
    const google = { aud: clientID, sub: 'google-owner', email: owner.email, email_verified: true };
    const user = { uid: owner.uid, email: owner.email, emailVerified: true, disabled: false, providerData: [{ providerId: 'google.com', uid: 'google-owner' }] };
    expect(() => assertGoogleHandoffIdentity(owner, clientID, google, user)).not.toThrow();
    for (const patch of [{ aud: 'foreign-client' }, { sub: 'foreign-account' }, { email: 'foreign@example.test' }, { email_verified: false }]) expect(() => assertGoogleHandoffIdentity(owner, clientID, { ...google, ...patch }, user)).toThrow();
    expect(() => assertGoogleHandoffIdentity(owner, clientID, google, { ...user, disabled: true })).toThrow();
    expect(() => assertGoogleHandoffIdentity(owner, clientID, google, { ...user, uid: 'another-uid' })).toThrow();
    expect(() => assertGoogleHandoffIdentity(owner, clientID, google, user, owner.email)).not.toThrow();
    const other = { uid: 'other', email: 'other@example.test', emailVerified: true };
    expect(() => assertGoogleHandoffIdentity(other, clientID, { ...google, email: other.email, sub: 'google-other' }, { ...user, uid: other.uid, email: other.email, providerData: [{ providerId: 'google.com', uid: 'google-other' }] }, owner.email)).toThrow();
  });
});

test('HTTP handoff requires account entitlement; public polling has bounded nonallocating requests', async () => {
  const f = fixture();
  const handler = createCloudHandler({ signingSecret: secret, origins: ['https://daywear.example'], handoff: f.handoff,
    verifyToken: async token => { if (token === 'owner-token') return owner; if (token === 'no-access') return { uid: 'no-access', emailVerified: true }; throw new Error('Invalid token'); },
    store: { entitled: async (principal: Principal) => principal.uid === owner.uid, read: async () => ({ revision: 0, document: null }), write: async () => null },
    media: { exists: async () => false, put: async () => {}, get: async () => null },
  });
  const request = (path: string, body: unknown, token?: string, origin = 'https://daywear.example') => handler(new Request(`https://api.example/v1/auth/${path}`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }));
  const value = verifier(), challenge = handoffChallenge(value);
  expect((await request('handoff', { challenge, googleIdToken: googleToken })).status).toBe(401);
  expect((await request('handoff', { challenge, googleIdToken: googleToken }, 'no-access')).status).toBe(403);
  expect((await request('claim', { verifier: value }, undefined, 'https://foreign.example')).status).toBe(403);
  expect((await request('claim', { verifier: 'x'.repeat(2000) })).status).toBe(413);
  expect((await request('claim', { verifier: 'invalid' })).status).toBe(400);
  expect(f.reads()).toBe(0);
  expect((await request('claim', { verifier: value })).status).toBe(202);
  expect(f.records.size).toBe(0);
  expect((await request('handoff', { challenge, googleIdToken: googleToken }, 'owner-token')).status).toBe(200);
  const ready = await request('claim', { verifier: value });
  expect(ready.status).toBe(200);
  expect(ready.headers.get('cache-control')).toBe('no-store');
  expect(await ready.json()).toEqual({ googleIdToken: googleToken, uid: owner.uid });
  expect((await request('claim', { verifier: value })).status).toBe(410);
});

test('Firestore adapter creates once, consumes transactionally and retains only a tombstone', async () => {
  const data = new Map<string, Record<string, unknown>>();
  const paths: string[] = [];
  const reference = (path: string) => ({ path });
  const transaction = {
    get: async (ref: { path: string }) => ({ exists: data.has(ref.path), data: () => data.get(ref.path) }),
    create: (ref: { path: string }, value: Record<string, unknown>) => { data.set(ref.path, { ...value }); },
    set: (ref: { path: string }, value: Record<string, unknown>) => { data.set(ref.path, { ...value }); },
  };
  let queue = Promise.resolve();
  const db = { doc: (path: string) => { paths.push(path); return reference(path); }, runTransaction: (fn: (value: typeof transaction) => Promise<unknown>) => { const pending = queue.then(() => fn(transaction)); queue = pending.then(() => {}, () => {}); return pending; }, collection: () => ({ where: () => ({ limit: () => ({ get: async () => ({ docs: [] }) }) }) }) };
  const store = firestoreHandoffStore(db as unknown as Parameters<typeof firestoreHandoffStore>[0]);
  const challenge = handoffChallenge(verifier()), record = { uid: 'owner', expiresAt: 3000, nonce: 'encrypted-nonce', ciphertext: 'encrypted-data' };
  expect(await store.create(challenge, record, 1000)).toBe(true);
  expect(await store.create(challenge, record, 1000)).toBe(false);
  const results = await Promise.all([store.take(challenge, 1001), store.take(challenge, 1001)]);
  expect(results.map(result => result.state)).toEqual(['ready', 'gone']);
  expect(data.get(`daywearAuthHandoffs/${challenge}`)).toEqual({ consumed: true, expiresAt: 3000 });
  expect(paths.every(path => path === `daywearAuthHandoffs/${challenge}`)).toBe(true);
});
