import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { HandoffError, type AuthHandoff } from './auth-handoff.js';
import { isDeepStrictEqual } from 'node:util';
import { isWardrobeFitData, type WardrobeFitData } from './fit-profile.js';
import { createPlatformRestHandler } from '../platform/rest.js';
import { DaywearPlatformService } from '../platform/service.js';
import { CloudStorePlatformAdapter } from '../platform/store.js';

export type CloudDocument = { garments: Record<string, unknown>[]; looks: Record<string, unknown>[]; fitData?: WardrobeFitData | null };
export type Snapshot = { revision: number; document: CloudDocument | null };
export type Principal = { uid: string; email?: string; emailVerified?: boolean };
export interface CloudStore {
  entitled(principal: Principal): Promise<boolean>;
  read(uid: string): Promise<Snapshot>;
  write(uid: string, expectedRevision: number, document: CloudDocument): Promise<Snapshot | null>;
}
export interface CloudMedia {
  exists(uid: string, hash: string): Promise<boolean>;
  put(uid: string, hash: string, bytes: Uint8Array, type: string): Promise<void>;
  get(uid: string, hash: string, variant: 'full' | 'thumbnail'): Promise<{ body: BodyInit; type: string } | null>;
}
export type CloudDependencies = {
  verifyToken(token: string): Promise<Principal>;
  store: CloudStore;
  media: CloudMedia;
  origins: string[];
  signingSecret: string;
  now?: () => number;
  publicOrigin?: string;
  handoff?: AuthHandoff;
  remote?: (request: Request) => Promise<Response | null>;
  platform?: DaywearPlatformService;
};
export class InvalidImageError extends Error {}
export const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
export const MAX_DOCUMENT_BYTES = 800 * 1024;
const MAX_MEDIA_SECONDS = 15 * 60;
const hashPattern = /^[a-f0-9]{64}$/;
const assetPattern = /^asset:([a-f0-9]{64})$/;
const imageType = /^(image\/png|image\/jpeg|image\/webp|image\/avif)$/;
class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const shortString = (value: unknown, maximum = 2000) => typeof value === 'string' && value.length <= maximum;
const stableID = (value: unknown) => shortString(value, 200) && !!value;
const catalogMetadataFields = ['catalogDescription', 'catalogFitNote'] as const;
const isCatalogText = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 320 && !!value.trim();
function uniqueIDs(entries: Record<string, unknown>[]) {
  return entries.every(entry => stableID(entry.id)) && new Set(entries.map(entry => entry.id)).size === entries.length;
}
export function validateDocument(value: unknown): { document: CloudDocument; hashes: string[] } {
  if (!object(value) || Object.keys(value).some(key => key !== 'garments' && key !== 'looks' && key !== 'fitData') || !Array.isArray(value.garments) || !Array.isArray(value.looks) || value.garments.length > 2000 || value.looks.length > 2000 || !value.garments.every(object) || !value.looks.every(object)) throw new ApiError(400, 'The wardrobe document is invalid.');
  const document = value as CloudDocument;
  if (!uniqueIDs(document.garments) || !uniqueIDs(document.looks)) throw new ApiError(400, 'Pieces and fits need distinct stable IDs.');
  if (document.fitData != null) {
    const garmentIds = new Set(document.garments.map(piece => piece.id));
    if (!isWardrobeFitData(document.fitData) || Object.keys(document.fitData.pieces).some(id => !garmentIds.has(id))) throw new ApiError(400, 'The fit measurements or garment references are invalid.');
  }
  const validPiece = (piece: unknown): piece is Record<string, unknown> => {
    if (!object(piece) || !stableID(piece.id) || !shortString(piece.name) || !['Tops', 'Layers', 'Bottoms', 'Shoes', 'Accessories'].includes(String(piece.category)) || !['sample', 'video', 'link', 'photo'].includes(String(piece.source)) || !shortString(piece.subtype) || !shortString(piece.color) || !shortString(piece.material) || typeof piece.image !== 'string' || !assetPattern.test(piece.image)) return false;
    if (catalogMetadataFields.some(key => piece[key] !== undefined && !isCatalogText(piece[key]))) return false;
    if (piece.backImage !== undefined && (typeof piece.backImage !== 'string' || !assetPattern.test(piece.backImage))) return false;
    for (const [key, maximum] of [['angleImages', 7], ['rotation16Images', 15]] as const) {
      const map = piece[key];
      if (map !== undefined && (!object(map) || Object.entries(map).some(([angle, image]) => !/^(0|[1-9]\d*)$/.test(angle) || Number(angle) > maximum || typeof image !== 'string' || !assetPattern.test(image)))) return false;
    }
    if (piece.retailerImages !== undefined && (!Array.isArray(piece.retailerImages) || !piece.retailerImages.every(reference => object(reference) && shortString(reference.view) && typeof reference.image === 'string' && assetPattern.test(reference.image)))) return false;
    return true;
  };
  if (!document.garments.every(validPiece)) throw new ApiError(400, 'A clothing record is invalid.');
  for (const fit of document.looks) {
    if (!shortString(fit.name) || !Array.isArray(fit.itemIds) || !fit.itemIds.every(stableID) || (fit.pieces !== undefined && (!Array.isArray(fit.pieces) || !fit.pieces.every(validPiece))) || (fit.frames !== undefined && (!Array.isArray(fit.frames) || !fit.frames.every(frame => object(frame) && Number.isInteger(frame.angle) && Number(frame.angle) >= 0 && Number(frame.angle) < 8 && typeof frame.url === 'string' && assetPattern.test(frame.url) && imageType.test(String(frame.mimeType)))))) throw new ApiError(400, 'A saved fit is invalid.');
  }
  const hashes = new Set<string>();
  const walk = (item: unknown, imageField = false, depth = 0) => {
    if (depth > 30) throw new ApiError(400, 'The wardrobe document is too deeply nested.');
    if (imageField && typeof item !== 'string' && !Array.isArray(item) && !object(item)) throw new ApiError(400, 'A private image reference is invalid.');
    if (typeof item === 'string') {
      if (imageField) {
        const match = assetPattern.exec(item);
        if (!match) throw new ApiError(400, 'Images must use private cloud asset IDs.');
        hashes.add(match[1]);
      }
      return;
    }
    if (Array.isArray(item)) { for (const child of item) walk(child, imageField, depth + 1); return; }
    if (object(item)) for (const [key, child] of Object.entries(item)) {
      if (key === 'originalImages') throw new ApiError(400, 'Original recording frames must remain local.');
      walk(child, imageField || /^(image|backImage|inspirationImage|angleImages|rotation16Images|url)$/.test(key), depth + 1);
    }
  };
  walk(document);
  return { document, hashes: [...hashes] };
}
async function readBody(request: Request, maximum: number) {
  const advertised = request.headers.get('content-length');
  if (advertised && (!/^\d+$/.test(advertised) || Number(advertised) > maximum)) throw new ApiError(413, 'The request is too large.');
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts: Uint8Array[] = []; let total = 0;
  try {
    for (;;) {
      if (request.signal.aborted) throw new ApiError(400, 'The request was interrupted.');
      const { done, value } = await reader.read(); if (done) break;
      total += value.length;
      if (total > maximum) { await reader.cancel(); throw new ApiError(413, 'The request is too large.'); }
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  return bytes;
}
export function createCloudHandler(deps: CloudDependencies) {
  if (Buffer.byteLength(deps.signingSecret) < 32) throw new Error('A media signing secret of at least 32 bytes is required.');
  const origins = new Set(deps.origins.map(origin => {
    const parsed = new URL(origin);
    if (parsed.origin !== origin || !['https:', 'http:'].includes(parsed.protocol) || (parsed.protocol === 'http:' && !['127.0.0.1', 'localhost'].includes(parsed.hostname))) throw new Error('Use exact HTTPS origins or local development origins.');
    return origin;
  }));
  if (deps.publicOrigin && (new URL(deps.publicOrigin).origin !== deps.publicOrigin || new URL(deps.publicOrigin).protocol !== 'https:')) throw new Error('Use the exact public HTTPS API origin.');
  const now = () => Math.floor((deps.now?.() ?? Date.now()) / 1000);
  const platformService = deps.platform ?? new DaywearPlatformService({
    store: new CloudStorePlatformAdapter(deps.store, () => new Date(deps.now?.() ?? Date.now()).toISOString()),
    apiOrigin: deps.publicOrigin ?? '',
    now: () => new Date(deps.now?.() ?? Date.now()).toISOString(),
  });
  const platformRest = createPlatformRestHandler(platformService);
  const signature = (uid: string, hash: string, variant: string, expires: number) => createHmac('sha256', deps.signingSecret).update(JSON.stringify([uid, hash, variant, expires])).digest('hex');
  const mediaURL = (origin: string, uid: string, hash: string, variant: string, expires: number) => `${origin}/v1/media/${encodeURIComponent(uid)}/${hash}/${variant}?expires=${expires}&sig=${signature(uid, hash, variant, expires)}`;
  const snapshotResponse = (request: Request, uid: string, snapshot: Snapshot) => {
    const expires = Math.floor(now() / 600) * 600 + MAX_MEDIA_SECONDS;
    const hashes = snapshot.document ? validateDocument(snapshot.document).hashes : [];
    const origin = deps.publicOrigin ?? new URL(request.url).origin;
    const media = Object.fromEntries(hashes.map(hash => [hash, { full: mediaURL(origin, uid, hash, 'full', expires), thumbnail: mediaURL(origin, uid, hash, 'thumbnail', expires) }]));
    return { ...snapshot, media };
  };
  return async (request: Request): Promise<Response> => {
    const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Vary': 'Origin' });
    const origin = request.headers.get('origin');
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: new Headers([...headers, ['Content-Type', 'application/json']]) });
    if (origin && !origins.has(origin)) return json({ error: 'This origin is not allowed.' }, 403);
    if (origin) headers.set('Access-Control-Allow-Origin', origin);
    if (request.method === 'OPTIONS') {
      if (!origin) return json({ error: 'An allowed origin is required.' }, 403);
      headers.set('Access-Control-Allow-Methods', 'GET, PUT, POST, PATCH, OPTIONS'); headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, MCP-Protocol-Version'); headers.set('Access-Control-Max-Age', '600');
      return new Response(null, { status: 204, headers });
    }
    const url = new URL(request.url);
    try {
      if (deps.remote) {
        const response = await deps.remote(request);
        if (response) { for (const [key, value] of headers) response.headers.set(key, value); return response; }
      }
      if (url.pathname === '/health' && request.method === 'GET') return json({ status: 'ok' });
      if (url.pathname === '/v1/auth/claim' && request.method === 'POST') {
        if (!deps.handoff) throw new ApiError(503, 'Browser sign-in is not configured.');
        if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new ApiError(415, 'Use a JSON sign-in request.');
        let body: unknown;
        try { body = JSON.parse(new TextDecoder().decode(await readBody(request, 1024))); }
        catch (error) { if (error instanceof ApiError) throw error; throw new ApiError(400, 'This sign-in request is invalid.'); }
        if (!object(body) || Object.keys(body).length !== 1 || !('verifier' in body)) throw new ApiError(400, 'This sign-in request is invalid.');
        const result = await deps.handoff.claim(body.verifier);
        if (result.state === 'pending') return json({ status: 'pending' }, 202);
        if (result.state === 'gone') return json({ error: 'This sign-in request is no longer available. Start again from the sidebar.' }, 410);
        return json({ googleIdToken: result.googleIdToken, uid: result.uid });
      }
      const mediaPath = /^\/v1\/media\/([A-Za-z0-9_-]{1,128})\/([a-f0-9]{64})\/(full|thumbnail)$/.exec(url.pathname);
      if (mediaPath && request.method === 'GET') {
        const [, uid, hash, variant] = mediaPath;
        const expiresText = url.searchParams.get('expires') ?? ''; const sig = url.searchParams.get('sig') ?? '';
        const expires = Number(expiresText);
        if (!/^\d+$/.test(expiresText) || !Number.isSafeInteger(expires) || expires <= now() || expires > now() + MAX_MEDIA_SECONDS || !hashPattern.test(sig) || !timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(signature(uid, hash, variant, expires), 'hex'))) throw new ApiError(403, 'This image link is invalid or expired.');
        const image = await deps.media.get(uid, hash, variant as 'full' | 'thumbnail');
        if (!image) throw new ApiError(404, 'The image is unavailable.');
        headers.set('Content-Type', image.type); headers.set('Cache-Control', `private, max-age=${Math.min(300, expires - now())}`); headers.set('Referrer-Policy', 'no-referrer');
        return new Response(image.body, { headers });
      }
      const authorization = request.headers.get('authorization') ?? '';
      const match = /^Bearer ([^\s]+)$/.exec(authorization);
      if (!match) throw new ApiError(401, 'Sign in to access your wardrobe.');
      let principal: Principal;
      try { principal = await deps.verifyToken(match[1]); } catch { throw new ApiError(401, 'Your sign-in expired or could not be verified.'); }
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(principal.uid) || !(await deps.store.entitled(principal))) throw new ApiError(403, 'This account does not have Daywear access.');
      const { uid } = principal;
      if (url.pathname.startsWith('/api/v1/')) {
        const restResponse = await platformRest(request, uid, 'owner');
        if (restResponse) {
          for (const [key, value] of headers) restResponse.headers.set(key, value);
          return restResponse;
        }
      }
      if (url.pathname === '/v1/auth/handoff' && request.method === 'POST') {
        if (!deps.handoff) throw new ApiError(503, 'Browser sign-in is not configured.');
        if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new ApiError(415, 'Use a JSON sign-in request.');
        let body: unknown;
        try { body = JSON.parse(new TextDecoder().decode(await readBody(request, 10 * 1024))); }
        catch (error) { if (error instanceof ApiError) throw error; throw new ApiError(400, 'This sign-in request is invalid.'); }
        if (!object(body) || Object.keys(body).some(key => key !== 'challenge' && key !== 'googleIdToken')) throw new ApiError(400, 'This sign-in request is invalid.');
        await deps.handoff.complete(principal, body.challenge, body.googleIdToken);
        return json({ status: 'ready' });
      }
      if (url.pathname === '/v1/wardrobe' && request.method === 'GET') return json(snapshotResponse(request, uid, await deps.store.read(uid)));
      if (url.pathname === '/v1/wardrobe' && request.method === 'PUT') {
        let body: unknown;
        try { body = JSON.parse(new TextDecoder().decode(await readBody(request, MAX_DOCUMENT_BYTES))); } catch (error) { if (error instanceof ApiError) throw error; throw new ApiError(400, 'The request is not valid JSON.'); }
        if (!object(body) || !Number.isSafeInteger(body.expectedRevision) || Number(body.expectedRevision) < 0) throw new ApiError(400, 'A valid expected revision is required.');
        const current = await deps.store.read(uid);
        if (current.revision !== body.expectedRevision) throw new ApiError(409, 'Your wardrobe changed on another device. Keep your edits and merge the latest version.');
        const { document, hashes } = validateDocument(body.document);
        // Preserve descriptive metadata omitted by older clients on matching garments.
        const previousById = new Map(current.document?.garments.map(piece => [piece.id, piece]));
        let preservedMetadata = false;
        for (const piece of document.garments) {
          const previous = previousById.get(piece.id);
          for (const key of catalogMetadataFields) {
            const stored = previous?.[key];
            if (piece[key] === undefined && isCatalogText(stored)) {
              piece[key] = stored;
              preservedMetadata = true;
            }
          }
        }
        if (document.fitData === undefined && current.document?.fitData !== undefined) {
          const savedFitData = current.document.fitData;
          if (savedFitData) {
            const retained = new Set(document.garments.map(piece => piece.id));
            document.fitData = { ...savedFitData, pieces: Object.fromEntries(Object.entries(savedFitData.pieces).filter(([id]) => retained.has(id))) };
          } else {
            document.fitData = null;
          }
          preservedMetadata = true;
        }
        if (preservedMetadata) {
          if (isDeepStrictEqual(current.document, document)) return json(snapshotResponse(request, uid, current));
          if (Buffer.byteLength(JSON.stringify(document)) > MAX_DOCUMENT_BYTES) throw new ApiError(413, 'The wardrobe metadata limit has been reached.');
        }
        // Committed references already passed this account's immutable asset check.
        // No API deletes assets; metadata edits therefore need no GCS rechecks.
        const committedHashes = new Set(current.document ? validateDocument(current.document).hashes : []);
        const newHashes = hashes.filter(hash => !committedHashes.has(hash));
        let nextHash = 0; let failed = false;
        const checks = await Promise.allSettled(Array.from({ length: Math.min(8, newHashes.length) }, async () => {
          while (!failed && nextHash < newHashes.length) {
            const hash = newHashes[nextHash++];
            try {
              if (!(await deps.media.exists(uid, hash))) throw new ApiError(400, 'An image has not finished uploading to this account.');
            } catch (error) { failed = true; throw error; }
          }
        }));
        for (const check of checks) if (check.status === 'rejected') throw check.reason;
        const saved = await deps.store.write(uid, Number(body.expectedRevision), document);
        if (!saved) throw new ApiError(409, 'Your wardrobe changed on another device. Keep your edits and merge the latest version.');
        return json(snapshotResponse(request, uid, saved));
      }
      const assetPath = /^\/v1\/assets\/([a-f0-9]{64})$/.exec(url.pathname);
      if (assetPath && request.method === 'PUT') {
        const type = request.headers.get('content-type') ?? '';
        if (!imageType.test(type)) throw new ApiError(415, 'Use PNG, JPEG, WebP or AVIF clothing images.');
        const bytes = await readBody(request, MAX_IMAGE_BYTES);
        if (!bytes.length || createHash('sha256').update(bytes).digest('hex') !== assetPath[1]) throw new ApiError(400, 'The image bytes do not match their asset ID.');
        await deps.media.put(uid, assetPath[1], bytes, type);
        return json({ asset: `asset:${assetPath[1]}` });
      }
      return json({ error: 'This endpoint or method is unavailable.' }, 404);
    } catch (error) {
      return error instanceof InvalidImageError ? json({ error: 'This file is not a supported clothing image.' }, 400) : error instanceof ApiError || error instanceof HandoffError ? json({ error: error.message }, error.status) : json({ error: 'The cloud operation could not finish. Your local edits are still available.' }, 503);
    }
  };
}
