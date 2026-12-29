import { createHmac, timingSafeEqual } from 'node:crypto';
import { isVercelRuntime } from './vercel-auth.js';

export const OUTFIT_TOKEN_VERSION = 1 as const;
export const OUTFIT_TOKEN_SCOPE = 'outfit-swap' as const;
export const DEFAULT_OUTFIT_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
export const MAX_OUTFIT_TOKEN_LENGTH = 4096;
export const MAX_OUTFIT_TOKEN_ITEMS = 12;

const TOKEN_DOMAIN_PREFIX = 'daywear-outfit-token-v1:';
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const MAX_CLOCK_SKEW_SECONDS = 60;

export interface OutfitTokenWeather {
  temp_f?: number;
  low_f?: number;
  high_f?: number;
  conditions?: string[];
}

export interface OutfitTokenPayload {
  v: 1;
  scope: 'outfit-swap';
  accountId: string;
  itemIds: string[];
  title?: string;
  occasion?: string;
  place?: string;
  weather?: OutfitTokenWeather;
  iat: number;
  exp: number;
}

export interface SignOutfitTokenInput {
  accountId: string;
  itemIds: string[];
  title?: string;
  occasion?: string;
  place?: string;
  weather?: OutfitTokenWeather;
}

export interface OutfitTokenOptions {
  env?: Record<string, string | undefined>;
  secret?: string;
  ttlSeconds?: number;
  nowMs?: number;
}

export type VerifyOutfitTokenResult =
  | { ok: true; payload: OutfitTokenPayload }
  | { ok: false; error: string };

/**
 * Resolves the HMAC signing secret for outfit deep-link tokens.
 * Fails closed (returns null) when no secret is configured — never falls back
 * to a hardcoded default, especially on Vercel.
 */
export function resolveOutfitSigningSecret(options: Pick<OutfitTokenOptions, 'env' | 'secret'> = {}): string | null {
  const explicit = options.secret?.trim();
  if (explicit) return explicit;
  const env = options.env ?? process.env;
  const shareSecret = env.DAYWEAR_SHARE_SIGNING_SECRET?.trim();
  if (shareSecret) return shareSecret;
  const agentKey = env.DAYWEAR_AGENT_API_KEY?.trim();
  if (agentKey) return agentKey;
  // Explicitly fail closed on Vercel and everywhere else when no secret is set.
  if (isVercelRuntime(env)) return null;
  return null;
}

function sanitizeWeather(weather: OutfitTokenWeather | undefined): OutfitTokenWeather | undefined {
  if (!weather || typeof weather !== 'object' || Array.isArray(weather)) return undefined;
  const cleaned: OutfitTokenWeather = {};
  if (typeof weather.temp_f === 'number' && Number.isFinite(weather.temp_f)) {
    cleaned.temp_f = Math.round(weather.temp_f);
  }
  if (typeof weather.low_f === 'number' && Number.isFinite(weather.low_f)) {
    cleaned.low_f = Math.round(weather.low_f);
  }
  if (typeof weather.high_f === 'number' && Number.isFinite(weather.high_f)) {
    cleaned.high_f = Math.round(weather.high_f);
  }
  if (Array.isArray(weather.conditions)) {
    const conds = weather.conditions
      .filter((c): c is string => typeof c === 'string' && c.trim().length > 0 && c.length <= 40)
      .slice(0, 8)
      .map(c => c.trim());
    if (conds.length > 0) cleaned.conditions = conds;
  }
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

function validateItemIds(itemIds: unknown): string[] | null {
  if (!Array.isArray(itemIds) || itemIds.length === 0 || itemIds.length > MAX_OUTFIT_TOKEN_ITEMS) {
    return null;
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of itemIds) {
    if (typeof id !== 'string') return null;
    const trimmed = id.trim();
    if (!trimmed || trimmed.length > 200) return null;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out.length > 0 && out.length <= MAX_OUTFIT_TOKEN_ITEMS ? out : null;
}

function computeTokenHmac(payloadB64: string, secret: string): Buffer {
  return createHmac('sha256', secret)
    .update(`${TOKEN_DOMAIN_PREFIX}${payloadB64}`, 'utf8')
    .digest();
}

export function signOutfitToken(
  input: SignOutfitTokenInput,
  options: OutfitTokenOptions = {},
): string {
  const secret = resolveOutfitSigningSecret(options);
  if (!secret) {
    throw new Error('Outfit token signing secret is not configured.');
  }

  const accountId = typeof input.accountId === 'string' ? input.accountId.trim() : '';
  if (!accountId || accountId.length > 128) {
    throw new Error('Valid accountId is required to sign an outfit token.');
  }

  const itemIds = validateItemIds(input.itemIds);
  if (!itemIds) {
    throw new Error(`itemIds must be a non-empty array of at most ${MAX_OUTFIT_TOKEN_ITEMS} item IDs.`);
  }

  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const ttl =
    typeof options.ttlSeconds === 'number' && Number.isFinite(options.ttlSeconds) && options.ttlSeconds > 0
      ? Math.floor(options.ttlSeconds)
      : DEFAULT_OUTFIT_TOKEN_TTL_SECONDS;

  const payload: OutfitTokenPayload = {
    v: OUTFIT_TOKEN_VERSION,
    scope: OUTFIT_TOKEN_SCOPE,
    accountId,
    itemIds,
    ...(input.title?.trim() ? { title: input.title.trim().slice(0, 140) } : {}),
    ...(input.occasion?.trim() ? { occasion: input.occasion.trim().slice(0, 120) } : {}),
    ...(input.place?.trim() ? { place: input.place.trim().slice(0, 120) } : {}),
    ...(sanitizeWeather(input.weather) ? { weather: sanitizeWeather(input.weather) } : {}),
    iat: nowSec,
    exp: nowSec + ttl,
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = computeTokenHmac(payloadB64, secret).toString('base64url');
  const token = `${payloadB64}.${sigB64}`;
  if (token.length > MAX_OUTFIT_TOKEN_LENGTH) {
    throw new Error('Signed outfit token exceeds maximum allowed length.');
  }
  return token;
}

export function verifyOutfitToken(
  token: string | null | undefined,
  options: Omit<OutfitTokenOptions, 'ttlSeconds'> = {},
): VerifyOutfitTokenResult {
  if (typeof token !== 'string' || !token.trim()) {
    return { ok: false, error: 'Missing outfit token.' };
  }
  const trimmed = token.trim();
  if (trimmed.length > MAX_OUTFIT_TOKEN_LENGTH) {
    return { ok: false, error: 'Outfit token exceeds maximum length.' };
  }

  const secret = resolveOutfitSigningSecret(options);
  if (!secret) {
    return { ok: false, error: 'Outfit token verification is not configured.' };
  }

  const parts = trimmed.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, error: 'Malformed outfit token.' };
  }
  const [payloadB64, sigB64] = parts;
  if (!BASE64URL_RE.test(payloadB64) || !BASE64URL_RE.test(sigB64)) {
    return { ok: false, error: 'Malformed outfit token encoding.' };
  }

  const expectedSig = computeTokenHmac(payloadB64, secret);
  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return { ok: false, error: 'Malformed outfit token signature.' };
  }

  if (providedSig.length !== expectedSig.length || !timingSafeEqual(providedSig, expectedSig)) {
    return { ok: false, error: 'Invalid outfit token signature.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, error: 'Malformed outfit token payload.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Invalid outfit token payload.' };
  }
  const data = parsed as Record<string, unknown>;

  if (data.v !== OUTFIT_TOKEN_VERSION) {
    return { ok: false, error: 'Unsupported outfit token version.' };
  }
  if (data.scope !== OUTFIT_TOKEN_SCOPE) {
    return { ok: false, error: 'Invalid outfit token scope.' };
  }
  if (typeof data.accountId !== 'string' || !data.accountId.trim() || data.accountId.length > 128) {
    return { ok: false, error: 'Invalid outfit token account.' };
  }

  const itemIds = validateItemIds(data.itemIds);
  if (!itemIds) {
    return { ok: false, error: 'Invalid outfit token items.' };
  }

  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (typeof data.iat !== 'number' || !Number.isFinite(data.iat) || data.iat > nowSec + MAX_CLOCK_SKEW_SECONDS) {
    return { ok: false, error: 'Invalid outfit token issued-at time.' };
  }
  if (typeof data.exp !== 'number' || !Number.isFinite(data.exp) || data.exp <= nowSec || data.exp <= data.iat) {
    return { ok: false, error: 'Outfit link has expired.' };
  }

  const payload: OutfitTokenPayload = {
    v: OUTFIT_TOKEN_VERSION,
    scope: OUTFIT_TOKEN_SCOPE,
    accountId: data.accountId.trim(),
    itemIds,
    ...(typeof data.title === 'string' && data.title.trim() ? { title: data.title.trim().slice(0, 140) } : {}),
    ...(typeof data.occasion === 'string' && data.occasion.trim() ? { occasion: data.occasion.trim().slice(0, 120) } : {}),
    ...(typeof data.place === 'string' && data.place.trim() ? { place: data.place.trim().slice(0, 120) } : {}),
    ...(sanitizeWeather(data.weather as OutfitTokenWeather | undefined)
      ? { weather: sanitizeWeather(data.weather as OutfitTokenWeather | undefined) }
      : {}),
    iat: data.iat,
    exp: data.exp,
  };

  return { ok: true, payload };
}

export function buildOutfitDeepLink(
  appOrigin: string,
  input: SignOutfitTokenInput,
  options: OutfitTokenOptions = {},
): string | null {
  const secret = resolveOutfitSigningSecret(options);
  if (!secret) return null;
  const origin = appOrigin.trim().replace(/\/+$/, '');
  if (!origin) return null;
  try {
    const token = signOutfitToken(input, { ...options, secret });
    return `${origin}/o/${token}`;
  } catch {
    return null;
  }
}

export function extractOutfitTokenFromRequest(request: Request): string | null {
  const direct = request.headers.get('x-daywear-outfit-token');
  if (direct && direct.trim()) {
    const trimmed = direct.trim();
    return trimmed.length <= MAX_OUTFIT_TOKEN_LENGTH ? trimmed : trimmed;
  }
  const auth = request.headers.get('authorization');
  if (auth) {
    const match = /^OutfitToken\s+([^\s]+)$/i.exec(auth.trim());
    if (match && match[1]) {
      return match[1];
    }
  }
  return null;
}
