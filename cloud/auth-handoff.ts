import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Principal } from './handler.js';

export const HANDOFF_LIFETIME_MS = 2 * 60 * 1000;
export type HandoffRecord = { uid: string; expiresAt: number; nonce: string; ciphertext: string };
export type HandoffTake = { state: 'pending' } | { state: 'gone' } | { state: 'ready'; record: HandoffRecord };
export interface HandoffStore {
  create(challenge: string, record: HandoffRecord, now: number): Promise<boolean>;
  take(challenge: string, now: number): Promise<HandoffTake>;
}
export class HandoffError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export interface AuthHandoff {
  complete(principal: Principal, challenge: unknown, googleIdToken: unknown): Promise<void>;
  claim(verifier: unknown): Promise<{ state: 'pending' } | { state: 'gone' } | { state: 'ready'; googleIdToken: string; uid: string }>;
}
function canonicalSecret(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value) && Buffer.from(value, 'base64url').length === 32 && Buffer.from(value, 'base64url').toString('base64url') === value;
}
export function handoffChallenge(verifier: string) {
  if (!canonicalSecret(verifier)) throw new HandoffError(400, 'This sign-in request is invalid.');
  return createHash('sha256').update(verifier, 'utf8').digest('base64url');
}
export function createAuthHandoff(options: {
  store: HandoffStore;
  secret: string;
  verifyGoogleAccount(principal: Principal, googleIdToken: string): Promise<void>;
  now?: () => number;
}): AuthHandoff {
  if (Buffer.byteLength(options.secret) < 32) throw new Error('A strong handoff encryption secret is required.');
  const key = createHash('sha256').update('daywear-auth-handoff:v1\0').update(options.secret).digest();
  const now = options.now ?? Date.now;
  const aad = (challenge: string, record: Pick<HandoffRecord, 'uid' | 'expiresAt'>) => Buffer.from(JSON.stringify(['daywear-auth-handoff:v1', challenge, record.uid, record.expiresAt]));
  return {
    async complete(principal, challenge, token) {
      if (!canonicalSecret(challenge) || typeof token !== 'string' || !token.length || token.length > 8192) throw new HandoffError(400, 'This sign-in request is invalid.');
      if (!principal.emailVerified) throw new HandoffError(403, 'Use a verified Google account to connect this sidebar.');
      try { await options.verifyGoogleAccount(principal, token); }
      catch { throw new HandoffError(403, 'The Google account does not match the signed-in DayWear account.'); }
      const record = { uid: principal.uid, expiresAt: now() + HANDOFF_LIFETIME_MS, nonce: randomBytes(12).toString('base64url'), ciphertext: '' };
      const cipher = createCipheriv('aes-256-gcm', key, Buffer.from(record.nonce, 'base64url'));
      cipher.setAAD(aad(challenge, record));
      record.ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64url');
      if (!(await options.store.create(challenge, record, now()))) throw new HandoffError(409, 'This sign-in request has already been completed. Start again from the sidebar.');
    },
    async claim(verifier) {
      if (!canonicalSecret(verifier)) throw new HandoffError(400, 'This sign-in request is invalid.');
      const challenge = handoffChallenge(verifier);
      const result = await options.store.take(challenge, now());
      if (result.state !== 'ready') return result;
      const record = result.record;
      if (!Number.isSafeInteger(record.expiresAt) || record.expiresAt <= now()) return { state: 'gone' };
      try {
        const bytes = Buffer.from(record.ciphertext, 'base64url');
        if (bytes.length < 17 || Buffer.from(record.nonce, 'base64url').length !== 12) throw new Error('Invalid encrypted handoff.');
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(record.nonce, 'base64url'));
        decipher.setAAD(aad(challenge, record));
        decipher.setAuthTag(bytes.subarray(-16));
        const googleIdToken = Buffer.concat([decipher.update(bytes.subarray(0, -16)), decipher.final()]).toString('utf8');
        return { state: 'ready', googleIdToken, uid: record.uid };
      } catch { throw new HandoffError(410, 'This sign-in request is no longer available. Start again from the sidebar.'); }
    },
  };
}
