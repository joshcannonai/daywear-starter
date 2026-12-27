import { Readable } from 'node:stream';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { OAuth2Client } from 'google-auth-library';
import sharp from 'sharp';
import type { OAuthStore } from './oauth-store.js';
import { type CloudMedia, type CloudStore, InvalidImageError, type Principal } from './handler.js';
import { createAuthHandoff, type HandoffRecord, type HandoffStore } from './auth-handoff.js';

export function googleDependencies(config: { projectID: string; bucket: string; ownerEmail?: string; googleClientID?: string; handoffSecret?: string }) {
  initializeApp({ credential: applicationDefault(), projectId: config.projectID, storageBucket: config.bucket });
  const auth = getAuth(); const db = getFirestore(); const bucket = getStorage().bucket();
  const wardrobe = (uid: string) => db.doc(`platformUsers/${uid}/products/daywear/wardrobes/main`);
  const assetPath = (uid: string, hash: string, variant: 'full' | 'thumbnail') => `${uid}/daywear/${hash}/${variant}`;
  const store: CloudStore = {
    async entitled(principal) {
      const membership = db.doc(`platformUsers/${principal.uid}/products/daywear`);
      if (config.ownerEmail && principal.emailVerified && principal.email?.toLowerCase() === config.ownerEmail.toLowerCase()) {
        await db.runTransaction(async transaction => {
          const current = await transaction.get(membership);
          if (!current.exists) transaction.create(membership, { active: true, role: 'owner' });
        });
      }
      return (await membership.get()).data()?.active === true;
    },
    async read(uid) { const item = await wardrobe(uid).get(); return item.exists ? { revision: item.data()!.revision, document: item.data()!.document } : { revision: 0, document: null }; },
    async write(uid, expectedRevision, document) {
      return db.runTransaction(async transaction => {
        const reference = wardrobe(uid); const existing = await transaction.get(reference); const revision = existing.exists ? existing.data()!.revision : 0;
        if (revision !== expectedRevision) return null;
        const saved = { revision: revision + 1, document };
        transaction.set(reference, saved); return saved;
      });
    },
  };
  const saveImmutable = async (path: string, bytes: Buffer | Uint8Array, type: string) => {
    try { await bucket.file(path).save(Buffer.from(bytes), { contentType: type, resumable: false, preconditionOpts: { ifGenerationMatch: 0 }, metadata: { cacheControl: 'private,max-age=300' } }); }
    catch (error) { if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 412) throw error; }
  };
  const media: CloudMedia = {
    async exists(uid, hash) { const [[full], [thumbnail]] = await Promise.all([bucket.file(assetPath(uid, hash, 'full')).exists(), bucket.file(assetPath(uid, hash, 'thumbnail')).exists()]); return full && thumbnail; },
    async put(uid, hash, bytes, type) {
      if (await media.exists(uid, hash)) return;
      const thumbnail = await prepareThumbnail(bytes, type);
      await saveImmutable(assetPath(uid, hash, 'full'), bytes, type);
      await saveImmutable(assetPath(uid, hash, 'thumbnail'), thumbnail, 'image/webp');
    },
    async get(uid, hash, variant) {
      const file = bucket.file(assetPath(uid, hash, variant));
      try { const [metadata] = await file.getMetadata(); return { body: Readable.toWeb(file.createReadStream()) as unknown as ReadableStream<Uint8Array>, type: metadata.contentType ?? 'application/octet-stream' }; }
      catch (error) { if (error && typeof error === 'object' && 'code' in error && error.code === 404) return null; throw error; }
    },
  };
  const oauth = new OAuth2Client();
  const handoff = config.googleClientID && config.handoffSecret ? createAuthHandoff({
    store: firestoreHandoffStore(db), secret: config.handoffSecret,
    async verifyGoogleAccount(principal, token) {
      if (!config.ownerEmail) throw new Error('Browser sign-in is limited to the configured owner.');
      const [ticket, user] = await Promise.all([oauth.verifyIdToken({ idToken: token, audience: config.googleClientID }), auth.getUser(principal.uid)]);
      const google = ticket.getPayload();
      assertGoogleHandoffIdentity(principal, config.googleClientID!, google, user, config.ownerEmail);
    },
  }) : undefined;
  return { store, media, handoff, oauthStore: firestoreOAuthStore(db), async verifyPrincipal(uid: string, grantCreatedAt: number): Promise<Principal> {
    const user = await auth.getUser(uid);
    if (user.disabled || (user.tokensValidAfterTime && Date.parse(user.tokensValidAfterTime) > grantCreatedAt)) throw new Error('This agent identity is disabled or revoked.');
    return { uid: user.uid, email: user.email, emailVerified: user.emailVerified };
  }, async verifyToken(token: string): Promise<Principal> {
    const claims = await auth.verifyIdToken(token, true);
    return { uid: claims.uid, email: claims.email, emailVerified: claims.email_verified === true };
  } };
}

export function assertGoogleHandoffIdentity(principal: Principal, clientID: string, google: { sub?: string; aud?: string; email?: string; email_verified?: boolean } | undefined, user: { uid: string; email?: string; emailVerified: boolean; disabled: boolean; providerData: { providerId: string; uid: string }[] }, ownerEmail?: string) {
  if (ownerEmail && (principal.email?.toLowerCase() !== ownerEmail.toLowerCase() || user.email?.toLowerCase() !== ownerEmail.toLowerCase())) throw new Error('Browser sign-in is limited to the configured owner.');
  if (!google || google.aud !== clientID || !principal.emailVerified || google.email_verified !== true || !google.email || user.uid !== principal.uid || !user.emailVerified || user.disabled || google.email.toLowerCase() !== user.email?.toLowerCase() || !user.providerData.some(provider => provider.providerId === 'google.com' && provider.uid === google.sub)) throw new Error('Google identity mismatch.');
}

export function firestoreHandoffStore(db: Pick<Firestore, 'doc' | 'collection' | 'runTransaction'>): HandoffStore {
  const path = (challenge: string) => db.doc(`daywearAuthHandoffs/${challenge}`);
  return {
    async create(challenge, record, now) {
      const created = await db.runTransaction(async transaction => {
        const reference = path(challenge);
        if ((await transaction.get(reference)).exists) return false;
        transaction.create(reference, record);
        return true;
      });
      if (created) {
        try {
          const expired = await db.collection('daywearAuthHandoffs').where('expiresAt', '<=', now).limit(10).get();
          await Promise.all(expired.docs.map(item => item.ref.delete()));
        } catch { /* A cleanup failure must not invalidate an already committed one-time handoff. */ }
      }
      return created;
    },
    async take(challenge, now) {
      return db.runTransaction(async transaction => {
        const reference = path(challenge); const snapshot = await transaction.get(reference);
        if (!snapshot.exists) return { state: 'pending' as const };
        const value = snapshot.data()!;
        if (value.consumed === true) return { state: 'gone' as const };
        const valid = typeof value.uid === 'string' && typeof value.nonce === 'string' && typeof value.ciphertext === 'string' && Number.isSafeInteger(value.expiresAt);
        transaction.set(reference, { consumed: true, expiresAt: valid ? value.expiresAt : now });
        if (!valid || value.expiresAt <= now) return { state: 'gone' as const };
        return { state: 'ready' as const, record: value as HandoffRecord };
      });
    },
  };
}

export async function prepareThumbnail(bytes: Uint8Array, type: string) {
  try {
    const image = sharp(bytes, { limitInputPixels: 64 * 1024 * 1024, animated: false });
    const metadata = await image.metadata();
    const expected: Record<string, string[]> = { 'image/png': ['png'], 'image/jpeg': ['jpeg'], 'image/webp': ['webp'], 'image/avif': ['avif', 'heif'] };
    if (!metadata.format || !expected[type]?.includes(metadata.format) || !metadata.width || !metadata.height) throw new Error('Unsupported image.');
    return await image.rotate().resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
  } catch { throw new InvalidImageError('The image format or dimensions are unsupported.'); }
}

export function firestoreOAuthStore(db: Pick<Firestore, 'doc' | 'collection' | 'runTransaction'>, clock: () => number = Date.now): OAuthStore {
  let nextCleanupAt = 0;
  const cleanupExpired = async (now: number) => {
    const expired = await db.collection('daywearOAuth').where('expiresAt', '<=', now).limit(10).get();
    let deleted = 0;
    for (const item of expired.docs) {
      const removed = await db.runTransaction(async transaction => {
        const fresh = await transaction.get(item.ref);
        const expiry = fresh.data()?.expiresAt;
        if (!fresh.exists || typeof expiry !== 'number' || expiry > now) return false;
        transaction.delete(item.ref); return true;
      });
      if (removed) deleted++;
    }
    return deleted;
  };
  return { cleanupExpired, async transaction(action) {
    let createdCredential = false;
    const result = await db.runTransaction(async transaction => {
      const pending = new Map<string, Record<string, unknown>>();
      const value = await action({
        async get(key) {
          if (!/^[A-Za-z0-9_-]{1,200}$/.test(key)) throw new Error('Invalid OAuth record key.');
          if (pending.has(key)) return structuredClone(pending.get(key)!);
          const snapshot = await transaction.get(db.doc(`daywearOAuth/${key}`));
          return snapshot.exists ? snapshot.data()! : null;
        },
        put(key, item) {
          if (!/^[A-Za-z0-9_-]{1,200}$/.test(key)) throw new Error('Invalid OAuth record key.');
          pending.set(key, structuredClone(item));
        },
      });
      createdCredential = [...pending.keys()].some(key => key.startsWith('request_') || key.startsWith('access_'));
      for (const [key, item] of pending) transaction.set(db.doc(`daywearOAuth/${key}`), item);
      return value;
    });
    if (createdCredential && clock() >= nextCleanupAt) {
      nextCleanupAt = clock() + 60_000;
      try { await cleanupExpired(clock()); } catch { /* Cleanup cannot invalidate a committed one-use consent request. */ }
    }
    return result;
  } };
}
