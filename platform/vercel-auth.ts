import { createPublicKey, timingSafeEqual, verify as cryptoVerify } from 'node:crypto';

export const FIREBASE_X509_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const MAX_TOKEN_LENGTH = 16_384;
const DEFAULT_CLOCK_SKEW_SECONDS = 5;
const MIN_UNKNOWN_KID_REFRESH_INTERVAL_MS = 60_000;
const BASE64URL_SEGMENT = /^[A-Za-z0-9_-]+$/;

export interface VerifiedFirebasePrincipal {
  uid: string;
  email?: string;
  emailVerified: boolean;
  issuer: string;
  audience: string;
  issuedAt: number;
  expiresAt: number;
}

export interface CertFetchResult {
  certs: Record<string, string>;
  maxAgeSeconds: number;
}

export type CertFetcher = () => Promise<CertFetchResult>;

export type VercelAuthResult =
  | {
      ok: true;
      mode: 'verified-owner' | 'agent-api-key' | 'local-bypass';
      accountId: string;
      actor: string;
      principal?: VerifiedFirebasePrincipal;
    }
  | {
      ok: false;
      status: 401 | 403;
      error: string;
    };

export interface VercelAuthVerifierOptions {
  certFetcher?: CertFetcher;
  now?: () => number;
  clockSkewSeconds?: number;
}

export interface AuthorizeRequestOptions {
  env?: Record<string, string | undefined>;
  allowLocalBypass?: boolean;
  certFetcher?: CertFetcher;
  now?: () => number;
}

export class FirebaseTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FirebaseTokenError';
  }
}

export function isVercelRuntime(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.VERCEL?.trim() || env.VERCEL_ENV?.trim());
}

export function resolveFirebaseProjectId(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const candidate = (env.DAYWEAR_FIREBASE_PROJECT_ID || env.VITE_FIREBASE_PROJECT_ID || '').trim();
  if (!candidate || !/^[A-Za-z0-9][A-Za-z0-9-]{0,127}$/.test(candidate)) {
    return null;
  }
  return candidate;
}

export function parseOwnerEmailAllowlist(raw: string | undefined): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(',')
      .map(entry => entry.trim().toLowerCase())
      .filter(entry => entry.length > 0 && entry.includes('@')),
  );
}

export function resolveOwnerAccountId(
  env: Record<string, string | undefined> = process.env,
): string {
  const configured = env.DAYWEAR_ACCOUNT_ID?.trim();
  return configured || 'owner-local';
}

export function extractBearerToken(authorizationHeader: string | null): string | null {
  if (!authorizationHeader) return null;
  const match = /^Bearer\s+([^\s]+)$/i.exec(authorizationHeader.trim());
  if (!match) return null;
  const token = match[1];
  if (!token || token.length > MAX_TOKEN_LENGTH) return null;
  return token;
}

export function extractAgentApiKeyHeader(apiKeyHeader: string | null): string | null {
  if (!apiKeyHeader) return null;
  const trimmed = apiKeyHeader.trim();
  if (!trimmed || trimmed.length > MAX_TOKEN_LENGTH) return null;
  return trimmed;
}

export function matchesAgentApiKey(
  candidate: string | null | undefined,
  configuredKey: string | undefined,
): boolean {
  const expected = configuredKey?.trim() ?? '';
  if (!expected || !candidate) return false;
  const candidateBuf = Buffer.from(candidate, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (candidateBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(candidateBuf, expectedBuf);
}

export function parseCacheControlMaxAge(cacheControl: string | null): number {
  if (!cacheControl) return 0;
  if (/\bno-store\b/i.test(cacheControl) || /\bno-cache\b/i.test(cacheControl)) {
    return 0;
  }
  const match = /\bmax-age=(\d+)\b/i.exec(cacheControl);
  if (!match) return 0;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
}

export async function fetchGoogleFirebaseCerts(
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<CertFetchResult> {
  const response = await fetchImpl(FIREBASE_X509_CERTS_URL, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new FirebaseTokenError(`Unable to fetch signing certificates (${response.status}).`);
  }
  const parsed = (await response.json()) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new FirebaseTokenError('Signing certificate response is invalid.');
  }
  const certs: Record<string, string> = {};
  for (const [kid, pem] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof kid === 'string' && kid.length > 0 && typeof pem === 'string' && pem.trim().length > 0) {
      certs[kid] = pem;
    }
  }
  if (Object.keys(certs).length === 0) {
    throw new FirebaseTokenError('Signing certificate response contained no certificates.');
  }
  const maxAgeSeconds = parseCacheControlMaxAge(response.headers.get('cache-control'));
  return { certs, maxAgeSeconds };
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> {
  if (!BASE64URL_SEGMENT.test(segment)) {
    throw new FirebaseTokenError('Malformed JWT segment.');
  }
  let parsed: unknown;
  try {
    const raw = Buffer.from(segment, 'base64url').toString('utf8');
    parsed = JSON.parse(raw);
  } catch {
    throw new FirebaseTokenError('Malformed JWT JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new FirebaseTokenError('JWT segment must decode to a JSON object.');
  }
  return parsed as Record<string, unknown>;
}

export function createVercelAuthVerifier(options: VercelAuthVerifierOptions = {}) {
  const clockSkewSeconds = options.clockSkewSeconds ?? DEFAULT_CLOCK_SKEW_SECONDS;
  const getNowMs = () => options.now?.() ?? Date.now();
  let customCertFetcher: CertFetcher | undefined = options.certFetcher;
  let cache: { certs: Record<string, string>; expiresAtMs: number; fetchedAtMs: number } | null = null;
  let inFlight: Promise<Record<string, string>> | null = null;

  const loadCerts = async (forceRefresh: boolean): Promise<Record<string, string>> => {
    const nowMs = getNowMs();
    if (!forceRefresh && cache && nowMs < cache.expiresAtMs) {
      return cache.certs;
    }
    if (inFlight) {
      return inFlight;
    }
    const fetcher = customCertFetcher ?? (() => fetchGoogleFirebaseCerts());
    const promise = fetcher()
      .then(result => {
        const fetchedAtMs = getNowMs();
        const maxAgeMs = Math.max(0, result.maxAgeSeconds) * 1000;
        cache = {
          certs: { ...result.certs },
          fetchedAtMs,
          expiresAtMs: fetchedAtMs + maxAgeMs,
        };
        return cache.certs;
      })
      .finally(() => {
        if (inFlight === promise) {
          inFlight = null;
        }
      });
    inFlight = promise;
    return promise;
  };

  const getCertForKid = async (kid: string): Promise<string | null> => {
    const certs = await loadCerts(false);
    if (certs[kid]) return certs[kid];

    // If a key was rotated before Cache-Control max-age expired, allow one bounded refresh.
    const nowMs = getNowMs();
    if (!cache || nowMs - cache.fetchedAtMs >= MIN_UNKNOWN_KID_REFRESH_INTERVAL_MS) {
      const refreshed = await loadCerts(true);
      if (refreshed[kid]) return refreshed[kid];
    }
    return null;
  };

  async function verifyFirebaseIdToken(
    token: string,
    projectId: string,
  ): Promise<VerifiedFirebasePrincipal> {
    if (!token || token.length > MAX_TOKEN_LENGTH) {
      throw new FirebaseTokenError('Invalid token length.');
    }
    const parts = token.split('.');
    if (parts.length !== 3 || parts.some(part => !part)) {
      throw new FirebaseTokenError('Malformed JWT.');
    }
    const [headerB64, payloadB64, signatureB64] = parts;
    if (!BASE64URL_SEGMENT.test(signatureB64)) {
      throw new FirebaseTokenError('Malformed JWT signature.');
    }

    const header = decodeBase64UrlJson(headerB64);
    if (header.alg !== 'RS256') {
      throw new FirebaseTokenError('Unsupported JWT algorithm.');
    }
    if (typeof header.kid !== 'string' || !header.kid.trim()) {
      throw new FirebaseTokenError('Missing JWT key identifier.');
    }

    const payload = decodeBase64UrlJson(payloadB64);
    const nowSeconds = Math.floor(getNowMs() / 1000);

    const exp = payload.exp;
    if (typeof exp !== 'number' || !Number.isFinite(exp) || exp <= nowSeconds) {
      throw new FirebaseTokenError('Token has expired.');
    }

    const iat = payload.iat;
    if (typeof iat !== 'number' || !Number.isFinite(iat) || iat > nowSeconds + clockSkewSeconds) {
      throw new FirebaseTokenError('Token issued-at timestamp is invalid.');
    }

    if (payload.auth_time !== undefined) {
      const authTime = payload.auth_time;
      if (
        typeof authTime !== 'number' ||
        !Number.isFinite(authTime) ||
        authTime > nowSeconds + clockSkewSeconds
      ) {
        throw new FirebaseTokenError('Token auth_time is invalid.');
      }
    }

    if (payload.aud !== projectId) {
      throw new FirebaseTokenError('Token audience mismatch.');
    }

    const expectedIssuer = `https://securetoken.google.com/${projectId}`;
    if (payload.iss !== expectedIssuer) {
      throw new FirebaseTokenError('Token issuer mismatch.');
    }

    const sub = payload.sub;
    if (typeof sub !== 'string' || !sub.trim() || sub.length > 128) {
      throw new FirebaseTokenError('Token subject is missing or invalid.');
    }

    const certPem = await getCertForKid(header.kid);
    if (!certPem) {
      throw new FirebaseTokenError('Signing certificate not found for key identifier.');
    }

    let publicKey;
    try {
      publicKey = createPublicKey(certPem);
    } catch {
      throw new FirebaseTokenError('Invalid signing certificate.');
    }
    if (publicKey.asymmetricKeyType !== 'rsa') {
      throw new FirebaseTokenError('Signing certificate must use an RSA key.');
    }

    const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'ascii');
    const signature = Buffer.from(signatureB64, 'base64url');
    const verified = cryptoVerify('RSA-SHA256', signingInput, publicKey, signature);
    if (!verified) {
      throw new FirebaseTokenError('Invalid token signature.');
    }

    return {
      uid: sub,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      emailVerified: payload.email_verified === true,
      issuer: expectedIssuer,
      audience: projectId,
      issuedAt: iat,
      expiresAt: exp,
    };
  }

  async function authorizeRequest(
    request: Request,
    authOptions: Omit<AuthorizeRequestOptions, 'certFetcher' | 'now'> = {},
  ): Promise<VercelAuthResult> {
    const env = authOptions.env ?? process.env;
    const accountId = resolveOwnerAccountId(env);
    const onVercel = isVercelRuntime(env);

    if (!onVercel && authOptions.allowLocalBypass !== false) {
      return {
        ok: true,
        mode: 'local-bypass',
        accountId,
        actor: 'owner',
      };
    }

    const apiKeyHeader = extractAgentApiKeyHeader(request.headers.get('x-daywear-api-key'));
    const token = extractBearerToken(request.headers.get('authorization'));
    const configuredAgentKey = env.DAYWEAR_AGENT_API_KEY?.trim();

    if (
      configuredAgentKey &&
      (matchesAgentApiKey(apiKeyHeader, configuredAgentKey) ||
        matchesAgentApiKey(token, configuredAgentKey))
    ) {
      return {
        ok: true,
        mode: 'agent-api-key',
        accountId,
        actor: 'agent-api-key',
      };
    }

    if (!token) {
      return {
        ok: false,
        status: 401,
        error: apiKeyHeader ? 'Invalid API key.' : 'Authentication required.',
      };
    }

    const projectId = resolveFirebaseProjectId(env);
    if (!projectId) {
      return {
        ok: false,
        status: 401,
        error: 'Authentication is not configured.',
      };
    }

    let principal: VerifiedFirebasePrincipal;
    try {
      principal = await verifyFirebaseIdToken(token, projectId);
    } catch {
      return {
        ok: false,
        status: 401,
        error: 'Invalid or expired authentication token.',
      };
    }

    const allowlist = parseOwnerEmailAllowlist(env.DAYWEAR_OWNER_EMAIL);
    if (
      allowlist.size === 0 ||
      !principal.emailVerified ||
      !principal.email ||
      !allowlist.has(principal.email.trim().toLowerCase())
    ) {
      return {
        ok: false,
        status: 403,
        error: 'Access denied.',
      };
    }

    return {
      ok: true,
      mode: 'verified-owner',
      accountId,
      actor: 'owner',
      principal,
    };
  }

  return {
    verifyFirebaseIdToken,
    authorizeRequest,
    clearCache() {
      cache = null;
      inFlight = null;
    },
    setCertFetcher(fetcher: CertFetcher | undefined) {
      customCertFetcher = fetcher;
      cache = null;
      inFlight = null;
    },
  };
}

const defaultVerifier = createVercelAuthVerifier();

export async function authorizeVercelRequest(
  request: Request,
  options: AuthorizeRequestOptions = {},
): Promise<VercelAuthResult> {
  if (options.certFetcher || options.now) {
    const verifier = createVercelAuthVerifier({
      certFetcher: options.certFetcher,
      now: options.now,
    });
    return verifier.authorizeRequest(request, {
      env: options.env,
      allowLocalBypass: options.allowLocalBypass,
    });
  }
  return defaultVerifier.authorizeRequest(request, {
    env: options.env,
    allowLocalBypass: options.allowLocalBypass,
  });
}

export function setDefaultVercelAuthCertFetcherForTests(fetcher: CertFetcher | null): void {
  defaultVerifier.setCertFetcher(fetcher ?? undefined);
}

export function clearDefaultVercelAuthCacheForTests(): void {
  defaultVerifier.clearCache();
}

export function authErrorResponse(
  result: { status: 401 | 403; error: string },
  options: { includeWwwAuthenticate?: boolean; corsHeaders?: HeadersInit } = {},
): Response {
  const headers = new Headers(options.corsHeaders);
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  if (result.status === 401 && options.includeWwwAuthenticate) {
    headers.set('WWW-Authenticate', 'Bearer');
  }
  return Response.json({ error: result.error }, { status: result.status, headers });
}
