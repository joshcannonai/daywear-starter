import { afterEach, describe, expect, test } from 'bun:test';
import {
  X509Certificate,
  createPublicKey,
  generateKeyPairSync,
  sign as cryptoSign,
  type KeyObject,
} from 'node:crypto';
import agentMcpEndpoint from '../api/agent/mcp';
import mcpEndpoint from '../api/mcp';
import v1RestEndpoint from '../api/v1';
import {
  clearDefaultVercelAuthCacheForTests,
  createVercelAuthVerifier,
  parseCacheControlMaxAge,
  setDefaultVercelAuthCertFetcherForTests,
} from '../platform/vercel-auth';
import {
  PlatformApiError,
  platformApi,
  setPlatformAuthTokenProvider,
} from '../src/lib/platform-client';

// Minimal ASN.1 DER helpers to construct a real self-signed X.509 PEM certificate for RSA test keys
// without calling external tools or the network.
function derLength(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}
function derSeq(...items: Buffer[]): Buffer {
  return derTag(0x30, Buffer.concat(items));
}
function derSet(...items: Buffer[]): Buffer {
  return derTag(0x31, Buffer.concat(items));
}
function derInteger(bytes: Buffer): Buffer {
  const positive = bytes[0] & 0x80 ? Buffer.concat([Buffer.from([0x00]), bytes]) : bytes;
  return derTag(0x02, positive);
}
function derBitString(bytes: Buffer): Buffer {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), bytes]));
}
function derOid(oidBytes: number[]): Buffer {
  return derTag(0x06, Buffer.from(oidBytes));
}
function derNull(): Buffer {
  return Buffer.from([0x05, 0x00]);
}
function derUtcTime(date: Date): Buffer {
  const pad = (n: number) => String(n).padStart(2, '0');
  const s =
    `${String(date.getUTCFullYear()).slice(-2)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
  return derTag(0x17, Buffer.from(s, 'ascii'));
}
function createSelfSignedX509Pem(publicKey: KeyObject, privateKey: KeyObject): string {
  // sha256WithRSAEncryption OID: 1.2.840.113549.1.1.11
  const sha256WithRsaOid = derSeq(
    derOid([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]),
    derNull(),
  );
  // CN=daywear-test (OID 2.5.4.3)
  const name = derSeq(
    derSet(derSeq(derOid([0x55, 0x04, 0x03]), derTag(0x0c, Buffer.from('daywear-test', 'utf8')))),
  );
  const validity = derSeq(
    derUtcTime(new Date('2025-01-01T00:00:00Z')),
    derUtcTime(new Date('2035-01-01T00:00:00Z')),
  );
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const tbs = derSeq(
    derTag(0xa0, derInteger(Buffer.from([0x02]))), // v3
    derInteger(Buffer.from([0x01])), // serial
    sha256WithRsaOid,
    name,
    validity,
    name,
    spkiDer,
  );
  const sig = cryptoSign('RSA-SHA256', tbs, privateKey);
  const certDer = derSeq(tbs, sha256WithRsaOid, derBitString(sig));
  const b64 = certDer.toString('base64').match(/.{1,64}/g)!.join('\n');
  const pem = `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;
  // Sanity check with Node's X509Certificate parser & createPublicKey
  const parsed = new X509Certificate(pem);
  expect(parsed.subject).toContain('CN=daywear-test');
  expect(createPublicKey(pem).asymmetricKeyType).toBe('rsa');
  return pem;
}

const primaryKeyPair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const primaryCertPem = createSelfSignedX509Pem(primaryKeyPair.publicKey, primaryKeyPair.privateKey);
const alternateKeyPair = generateKeyPairSync('rsa', { modulusLength: 2048 });

const TEST_KID = 'test-kid-1';
const TEST_PROJECT = 'demo-firebase-project';
const OWNER_EMAIL = 'owner@example.com';
const AGENT_API_KEY = 'dw_test_agent_key_0123456789abcdef0123456789abcdef';

function signJwt(
  claims: Record<string, unknown>,
  options: {
    kid?: string;
    alg?: string;
    privateKey?: KeyObject;
  } = {},
): string {
  const header: Record<string, unknown> = {
    alg: options.alg ?? 'RS256',
    typ: 'JWT',
  };
  if (options.kid !== undefined) {
    if (options.kid) header.kid = options.kid;
  } else {
    header.kid = TEST_KID;
  }
  const headerB64 = Buffer.from(JSON.stringify(header)).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'ascii');
  const sig = cryptoSign('RSA-SHA256', signingInput, options.privateKey ?? primaryKeyPair.privateKey);
  return `${headerB64}.${payloadB64}.${sig.toString('base64url')}`;
}

function makeValidClaims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const nowSec = Math.floor(Date.now() / 1000);
  return {
    aud: TEST_PROJECT,
    iss: `https://securetoken.google.com/${TEST_PROJECT}`,
    sub: 'firebase-uid-owner-123',
    email: OWNER_EMAIL,
    email_verified: true,
    iat: nowSec - 30,
    auth_time: nowSec - 30,
    exp: nowSec + 3600,
    ...overrides,
  };
}

const savedEnv: Record<string, string | undefined> = {};
const ENV_KEYS = [
  'VERCEL',
  'VERCEL_ENV',
  'DAYWEAR_OWNER_EMAIL',
  'DAYWEAR_AGENT_API_KEY',
  'DAYWEAR_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_PROJECT_ID',
  'DAYWEAR_ACCOUNT_ID',
];

function snapshotAndSetEnv(overrides: Record<string, string | undefined>) {
  for (const key of ENV_KEYS) {
    if (!(key in savedEnv)) {
      savedEnv[key] = process.env[key];
    }
    if (key in overrides) {
      if (overrides[key] === undefined) delete process.env[key];
      else process.env[key] = overrides[key];
    }
  }
}

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (key in savedEnv) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
      delete savedEnv[key];
    }
  }
  setDefaultVercelAuthCertFetcherForTests(null);
  clearDefaultVercelAuthCacheForTests();
  setPlatformAuthTokenProvider(null);
});

const CLOSET_LEAK_MARKERS = [
  'demo-01-white-oxford-shirt',
  'starter-city-casual',
  'owned_count',
  'wishlist_count',
  'style_profile',
  'Uniqlo',
  'Reigning Champ',
];

async function expectNoClosetLeak(response: Response) {
  const text = await response.text();
  for (const marker of CLOSET_LEAK_MARKERS) {
    expect(text).not.toContain(marker);
  }
  expect(response.headers.get('cache-control')).toBe('no-store');
}

describe('Vercel platform auth: api/v1.ts and api/agent/mcp.ts', () => {
  test('unauthenticated requests to representative /api/v1/* routes and /api/agent/mcp return 401 with no closet data when VERCEL=1', async () => {
    snapshotAndSetEnv({
      VERCEL: '1',
      DAYWEAR_OWNER_EMAIL: OWNER_EMAIL,
      DAYWEAR_FIREBASE_PROJECT_ID: TEST_PROJECT,
    });
    setDefaultVercelAuthCertFetcherForTests(async () => ({
      certs: { [TEST_KID]: primaryCertPem },
      maxAgeSeconds: 3600,
    }));

    const v1Urls = [
      'https://daywear.vercel.app/api/v1/wardrobe/index',
      'https://daywear.vercel.app/api/v1?__path=wardrobe/index',
      'https://daywear.vercel.app/api/v1/items',
      'https://daywear.vercel.app/api/v1?__path=items&category=outerwear',
      'https://daywear.vercel.app/api/v1/outfits',
      'https://daywear.vercel.app/api/v1/gaps',
      'https://daywear.vercel.app/api/v1/style-profile',
      'https://daywear.vercel.app/api/v1/outfits/starter-city-casual/render',
      'https://daywear.vercel.app/api/v1?__path=outfits/starter-city-casual/render',
    ];

    for (const url of v1Urls) {
      const res = await v1RestEndpoint.fetch(new Request(url));
      expect(res.status).toBe(401);
      await expectNoClosetLeak(res);
    }

    const renderPostRes = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/outfits/render', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ outfit_id: 'starter-city-casual' }),
      }),
    );
    expect(renderPostRes.status).toBe(401);
    await expectNoClosetLeak(renderPostRes);

    const mcpRes = await agentMcpEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/agent/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'get_wardrobe_index', arguments: {} },
        }),
      }),
    );
    expect(mcpRes.status).toBe(401);
    expect(mcpRes.headers.get('www-authenticate')).toMatch(/^Bearer\b/i);
    await expectNoClosetLeak(mcpRes);
  });

  test('invalid, expired, wrong-audience/issuer, and non-RSA tokens return 401; non-owner or unverified email returns 403', async () => {
    snapshotAndSetEnv({
      VERCEL: '1',
      DAYWEAR_OWNER_EMAIL: OWNER_EMAIL,
      DAYWEAR_FIREBASE_PROJECT_ID: TEST_PROJECT,
    });
    setDefaultVercelAuthCertFetcherForTests(async () => ({
      certs: { [TEST_KID]: primaryCertPem },
      maxAgeSeconds: 3600,
    }));

    const nowSec = Math.floor(Date.now() / 1000);
    const invalidTokens = [
      'not-a-jwt',
      'a.b',
      signJwt(makeValidClaims({ exp: nowSec - 10 })), // expired
      signJwt(makeValidClaims({ iat: nowSec + 120 })), // future iat
      signJwt(makeValidClaims({ aud: 'other-project' })), // wrong aud
      signJwt(makeValidClaims({ iss: 'https://securetoken.google.com/other-project' })), // wrong iss
      signJwt(makeValidClaims({ sub: '' })), // empty sub
      signJwt(makeValidClaims(), { kid: 'unknown-kid' }), // unknown kid
      signJwt(makeValidClaims(), { alg: 'HS256' }), // wrong alg
      signJwt(makeValidClaims(), { privateKey: alternateKeyPair.privateKey }), // wrong signature
    ];

    for (const token of invalidTokens) {
      const v1Res = await v1RestEndpoint.fetch(
        new Request('https://daywear.vercel.app/api/v1/wardrobe/index', {
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
      expect(v1Res.status).toBe(401);
      await expectNoClosetLeak(v1Res);

      const mcpRes = await agentMcpEndpoint.fetch(
        new Request('https://daywear.vercel.app/api/agent/mcp', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
        }),
      );
      expect(mcpRes.status).toBe(401);
      expect(mcpRes.headers.get('www-authenticate')).toMatch(/^Bearer\b/i);
      await expectNoClosetLeak(mcpRes);
    }

    // Valid token for non-owner verified email -> 403
    const nonOwnerToken = signJwt(
      makeValidClaims({ email: 'stranger@example.com', email_verified: true }),
    );
    const v1Forbidden = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/wardrobe/index', {
        headers: { Authorization: `Bearer ${nonOwnerToken}` },
      }),
    );
    expect(v1Forbidden.status).toBe(403);
    await expectNoClosetLeak(v1Forbidden);

    const mcpForbidden = await agentMcpEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/agent/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${nonOwnerToken}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      }),
    );
    expect(mcpForbidden.status).toBe(403);
    await expectNoClosetLeak(mcpForbidden);

    // Valid token for owner email with email_verified: false -> 403
    const unverifiedOwnerToken = signJwt(
      makeValidClaims({ email: OWNER_EMAIL, email_verified: false }),
    );
    const v1Unverified = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/items', {
        headers: { Authorization: `Bearer ${unverifiedOwnerToken}` },
      }),
    );
    expect(v1Unverified.status).toBe(403);
    await expectNoClosetLeak(v1Unverified);
  });

  test('valid owner token returns 200 on /api/v1/* (including PNG render) and /api/agent/mcp, supporting comma-separated allowlist and VITE_FIREBASE_PROJECT_ID fallback', async () => {
    snapshotAndSetEnv({
      VERCEL: '1',
      DAYWEAR_OWNER_EMAIL: `primary@example.com, ${OWNER_EMAIL.toUpperCase()}`,
      DAYWEAR_FIREBASE_PROJECT_ID: undefined,
      VITE_FIREBASE_PROJECT_ID: TEST_PROJECT,
    });
    setDefaultVercelAuthCertFetcherForTests(async () => ({
      certs: { [TEST_KID]: primaryCertPem },
      maxAgeSeconds: 3600,
    }));

    const ownerToken = signJwt(makeValidClaims());
    const authHeader = { Authorization: `Bearer ${ownerToken}` };

    const indexRes = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/wardrobe/index', { headers: authHeader }),
    );
    expect(indexRes.status).toBe(200);
    const indexBody = await indexRes.json();
    expect(indexBody.owned_count).toBe(18);
    expect(indexBody.wishlist_count).toBe(10);

    const itemsRes = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1?__path=items&category=outerwear', {
        headers: authHeader,
      }),
    );
    expect(itemsRes.status).toBe(200);
    expect((await itemsRes.json()).total).toBeGreaterThan(0);

    const profileRes = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/style-profile', { headers: authHeader }),
    );
    expect(profileRes.status).toBe(200);
    expect((await profileRes.json()).style_profile).toBeTruthy();

    const gapsRes = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/gaps', { headers: authHeader }),
    );
    expect(gapsRes.status).toBe(200);
    expect((await gapsRes.json()).gaps.length).toBeGreaterThan(0);

    const renderRes = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/outfits/starter-city-casual/render', {
        headers: authHeader,
      }),
    );
    expect(renderRes.status).toBe(200);
    expect(renderRes.headers.get('content-type')).toBe('image/png');

    const mcpRes = await agentMcpEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/agent/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeader,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'get_wardrobe_index', arguments: {} },
        }),
      }),
    );
    expect(mcpRes.status).toBe(200);
    const mcpBody = await mcpRes.json();
    expect(mcpBody.result.structuredContent.owned_count).toBe(18);
  });

  test('DAYWEAR_AGENT_API_KEY authenticates via Authorization: Bearer and X-Daywear-Api-Key on /api/v1/* and /api/agent/mcp', async () => {
    snapshotAndSetEnv({
      VERCEL: '1',
      DAYWEAR_AGENT_API_KEY: AGENT_API_KEY,
      DAYWEAR_ACCOUNT_ID: 'owner-agent-test',
      DAYWEAR_OWNER_EMAIL: undefined,
      DAYWEAR_FIREBASE_PROJECT_ID: undefined,
      VITE_FIREBASE_PROJECT_ID: undefined,
    });

    const verifier = createVercelAuthVerifier();

    // Direct verifier check: Bearer agent key
    const bearerAuth = await verifier.authorizeRequest(
      new Request('https://daywear.vercel.app/api/v1/wardrobe/index', {
        headers: { Authorization: `Bearer ${AGENT_API_KEY}` },
      }),
      { env: process.env },
    );
    expect(bearerAuth).toEqual({
      ok: true,
      mode: 'agent-api-key',
      accountId: 'owner-agent-test',
      actor: 'agent-api-key',
    });

    // Direct verifier check: X-Daywear-Api-Key header
    const headerAuth = await verifier.authorizeRequest(
      new Request('https://daywear.vercel.app/api/agent/mcp', {
        headers: { 'X-Daywear-Api-Key': AGENT_API_KEY },
      }),
      { env: process.env },
    );
    expect(headerAuth).toEqual({
      ok: true,
      mode: 'agent-api-key',
      accountId: 'owner-agent-test',
      actor: 'agent-api-key',
    });

    // /api/v1/* with Bearer agent key -> 200
    const v1BearerRes = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/wardrobe/index', {
        headers: { Authorization: `Bearer ${AGENT_API_KEY}` },
      }),
    );
    expect(v1BearerRes.status).toBe(200);
    expect((await v1BearerRes.json()).owned_count).toBe(18);

    // /api/v1/* with X-Daywear-Api-Key -> 200
    const v1HeaderRes = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/items', {
        headers: { 'X-Daywear-Api-Key': AGENT_API_KEY },
      }),
    );
    expect(v1HeaderRes.status).toBe(200);
    expect((await v1HeaderRes.json()).total).toBeGreaterThan(0);

    // /api/agent/mcp with Bearer agent key -> 200
    const mcpBearerRes = await agentMcpEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/agent/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${AGENT_API_KEY}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 11,
          method: 'tools/call',
          params: { name: 'get_wardrobe_index', arguments: {} },
        }),
      }),
    );
    expect(mcpBearerRes.status).toBe(200);
    expect((await mcpBearerRes.json()).result.structuredContent.owned_count).toBe(18);

    // /api/agent/mcp with X-Daywear-Api-Key -> 200
    const mcpHeaderRes = await agentMcpEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/agent/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Daywear-Api-Key': AGENT_API_KEY,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 12,
          method: 'tools/list',
          params: {},
        }),
      }),
    );
    expect(mcpHeaderRes.status).toBe(200);
    expect((await mcpHeaderRes.json()).result.tools.length).toBeGreaterThan(10);
  });

  test('invalid agent API key returns 401 and unset DAYWEAR_AGENT_API_KEY fails closed; non-matching Bearer falls through to Firebase verification', async () => {
    snapshotAndSetEnv({
      VERCEL: '1',
      DAYWEAR_AGENT_API_KEY: AGENT_API_KEY,
      DAYWEAR_OWNER_EMAIL: OWNER_EMAIL,
      DAYWEAR_FIREBASE_PROJECT_ID: TEST_PROJECT,
    });
    setDefaultVercelAuthCertFetcherForTests(async () => ({
      certs: { [TEST_KID]: primaryCertPem },
      maxAgeSeconds: 3600,
    }));

    // Wrong key (same length and different length) via X-Daywear-Api-Key -> 401
    const sameLenWrong = 'x'.repeat(AGENT_API_KEY.length);
    for (const badKey of [sameLenWrong, 'short-wrong-key', '']) {
      const res = await v1RestEndpoint.fetch(
        new Request('https://daywear.vercel.app/api/v1/wardrobe/index', {
          headers: { 'X-Daywear-Api-Key': badKey },
        }),
      );
      expect(res.status).toBe(401);
      await expectNoClosetLeak(res);
    }

    // Wrong key via Bearer -> falls through to Firebase, fails JWT verification -> 401
    const badBearerV1 = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/wardrobe/index', {
        headers: { Authorization: `Bearer ${sameLenWrong}` },
      }),
    );
    expect(badBearerV1.status).toBe(401);
    await expectNoClosetLeak(badBearerV1);

    const badBearerMcp = await agentMcpEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/agent/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Daywear-Api-Key': sameLenWrong,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      }),
    );
    expect(badBearerMcp.status).toBe(401);
    expect(badBearerMcp.headers.get('www-authenticate')).toMatch(/^Bearer\b/i);
    await expectNoClosetLeak(badBearerMcp);

    // Valid Firebase owner ID token still works when DAYWEAR_AGENT_API_KEY is also configured (fallthrough)
    const ownerToken = signJwt(makeValidClaims());
    const firebaseFallthrough = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/wardrobe/index', {
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
    );
    expect(firebaseFallthrough.status).toBe(200);
    expect((await firebaseFallthrough.json()).owned_count).toBe(18);

    // Unset DAYWEAR_AGENT_API_KEY fails closed (401)
    snapshotAndSetEnv({
      VERCEL: '1',
      DAYWEAR_AGENT_API_KEY: undefined,
      DAYWEAR_OWNER_EMAIL: undefined,
      DAYWEAR_FIREBASE_PROJECT_ID: undefined,
      VITE_FIREBASE_PROJECT_ID: undefined,
    });
    const unsetKeyRes = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/wardrobe/index', {
        headers: { 'X-Daywear-Api-Key': AGENT_API_KEY },
      }),
    );
    expect(unsetKeyRes.status).toBe(401);
    await expectNoClosetLeak(unsetKeyRes);

    const unsetBearerRes = await agentMcpEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/agent/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${AGENT_API_KEY}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
      }),
    );
    expect(unsetBearerRes.status).toBe(401);
    await expectNoClosetLeak(unsetBearerRes);
  });

  test('missing DAYWEAR_OWNER_EMAIL or missing project id fails closed', async () => {
    setDefaultVercelAuthCertFetcherForTests(async () => ({
      certs: { [TEST_KID]: primaryCertPem },
      maxAgeSeconds: 3600,
    }));

    const ownerToken = signJwt(makeValidClaims());

    // Missing DAYWEAR_OWNER_EMAIL -> 403 even with valid token
    snapshotAndSetEnv({
      VERCEL: '1',
      DAYWEAR_OWNER_EMAIL: undefined,
      DAYWEAR_FIREBASE_PROJECT_ID: TEST_PROJECT,
    });
    const noOwnerRes = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/wardrobe/index', {
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
    );
    expect(noOwnerRes.status).toBe(403);
    await expectNoClosetLeak(noOwnerRes);

    // Missing both DAYWEAR_FIREBASE_PROJECT_ID and VITE_FIREBASE_PROJECT_ID -> 401
    snapshotAndSetEnv({
      VERCEL: '1',
      DAYWEAR_OWNER_EMAIL: OWNER_EMAIL,
      DAYWEAR_FIREBASE_PROJECT_ID: undefined,
      VITE_FIREBASE_PROJECT_ID: undefined,
    });
    const noProjectRes = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/wardrobe/index', {
        headers: { Authorization: `Bearer ${ownerToken}` },
      }),
    );
    expect(noProjectRes.status).toBe(401);
    await expectNoClosetLeak(noProjectRes);

    const noProjectMcp = await agentMcpEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/agent/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      }),
    );
    expect(noProjectMcp.status).toBe(401);
    expect(noProjectMcp.headers.get('www-authenticate')).toMatch(/^Bearer\b/i);
    await expectNoClosetLeak(noProjectMcp);
  });

  test('local bypass applies only when VERCEL is not set and never applies when VERCEL is set', async () => {
    const verifier = createVercelAuthVerifier({
      certFetcher: async () => ({ certs: { [TEST_KID]: primaryCertPem }, maxAgeSeconds: 3600 }),
    });

    const req = new Request('http://127.0.0.1:5176/api/v1/wardrobe/index');

    // Local dev (no VERCEL) -> allowed
    const localResult = await verifier.authorizeRequest(req, {
      env: {},
      allowLocalBypass: true,
    });
    expect(localResult.ok).toBe(true);
    if (localResult.ok) {
      expect(localResult.mode).toBe('local-bypass');
      expect(localResult.accountId).toBe('owner-local');
    }

    // With VERCEL=1 -> NEVER bypassed even when allowLocalBypass is explicitly true
    const vercelResult = await verifier.authorizeRequest(req, {
      env: { VERCEL: '1', DAYWEAR_OWNER_EMAIL: OWNER_EMAIL, DAYWEAR_FIREBASE_PROJECT_ID: TEST_PROJECT },
      allowLocalBypass: true,
    });
    expect(vercelResult.ok).toBe(false);
    if (!vercelResult.ok) {
      expect(vercelResult.status).toBe(401);
    }

    // With VERCEL_ENV=production -> NEVER bypassed either
    const vercelEnvResult = await verifier.authorizeRequest(req, {
      env: { VERCEL_ENV: 'production', DAYWEAR_OWNER_EMAIL: OWNER_EMAIL, DAYWEAR_FIREBASE_PROJECT_ID: TEST_PROJECT },
      allowLocalBypass: true,
    });
    expect(vercelEnvResult.ok).toBe(false);
    if (!vercelEnvResult.ok) {
      expect(vercelEnvResult.status).toBe(401);
    }
  });

  test('caches signing certs according to Cache-Control max-age and refreshes after expiry', async () => {
    expect(parseCacheControlMaxAge('public, max-age=21456, must-revalidate')).toBe(21456);
    expect(parseCacheControlMaxAge('no-store, max-age=300')).toBe(0);
    expect(parseCacheControlMaxAge(null)).toBe(0);

    let fakeNowMs = 1_760_000_000_000;
    let fetchCount = 0;
    const verifier = createVercelAuthVerifier({
      now: () => fakeNowMs,
      certFetcher: async () => {
        fetchCount += 1;
        return { certs: { [TEST_KID]: primaryCertPem }, maxAgeSeconds: 60 };
      },
    });

    const token = signJwt({
      aud: TEST_PROJECT,
      iss: `https://securetoken.google.com/${TEST_PROJECT}`,
      sub: 'uid-cache-test',
      email: OWNER_EMAIL,
      email_verified: true,
      iat: Math.floor(fakeNowMs / 1000) - 10,
      exp: Math.floor(fakeNowMs / 1000) + 3600,
    });

    const req = () =>
      new Request('https://daywear.vercel.app/api/v1/items', {
        headers: { Authorization: `Bearer ${token}` },
      });
    const env = {
      VERCEL: '1',
      DAYWEAR_OWNER_EMAIL: OWNER_EMAIL,
      DAYWEAR_FIREBASE_PROJECT_ID: TEST_PROJECT,
    };

    const first = await verifier.authorizeRequest(req(), { env });
    expect(first.ok).toBe(true);
    expect(fetchCount).toBe(1);

    // Within max-age (30s later): served from cache
    fakeNowMs += 30_000;
    const second = await verifier.authorizeRequest(req(), { env });
    expect(second.ok).toBe(true);
    expect(fetchCount).toBe(1);

    // Past max-age (61s from initial fetch): re-fetched
    fakeNowMs += 31_000;
    const third = await verifier.authorizeRequest(req(), { env });
    expect(third.ok).toBe(true);
    expect(fetchCount).toBe(2);
  });

  test('CORS on /api/agent/mcp allows Authorization header and preserves open_daywear on api/mcp.ts', async () => {
    snapshotAndSetEnv({
      VERCEL: '1',
      DAYWEAR_OWNER_EMAIL: OWNER_EMAIL,
      DAYWEAR_FIREBASE_PROJECT_ID: TEST_PROJECT,
    });

    const preflight = await agentMcpEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/agent/mcp', {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://daywear.vercel.app',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Authorization, Content-Type',
        },
      }),
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('https://daywear.vercel.app');
    expect(preflight.headers.get('access-control-allow-headers')).toContain('Authorization');
    expect(preflight.headers.get('access-control-allow-headers')).toContain('X-Daywear-Api-Key');
    expect(preflight.headers.get('cache-control')).toBe('no-store');

    const forbiddenOrigin = await agentMcpEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/agent/mcp', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      }),
    );
    expect(forbiddenOrigin.status).toBe(403);

    // api/mcp.ts (UI launcher) remains usable without auth even when VERCEL=1
    const launcherRes = await mcpEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/list', params: {} }),
      }),
    );
    expect(launcherRes.status).toBe(200);
    const launcherBody = await launcherRes.json();
    expect(launcherBody.result.tools).toHaveLength(1);
    expect(launcherBody.result.tools[0].name).toBe('open_daywear');
  });
});

describe('Owner app platform-client.ts auth header integration', () => {
  test('attaches Bearer token when provider is configured and throws PlatformApiError on 401/403', async () => {
    const originalFetch = globalThis.fetch;
    const seenHeaders: Headers[] = [];
    let nextStatus = 200;
    let nextBody: unknown = { style_profile: { palette_likes: ['black'] }, revision: 1 };

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      seenHeaders.push(new Headers(init?.headers));
      return Response.json(nextBody, { status: nextStatus });
    }) as typeof fetch;

    try {
      // Signed in -> attaches Authorization header
      setPlatformAuthTokenProvider(async () => 'firebase-id-token-abc');
      const res = await platformApi.getStyleProfile();
      expect(res.revision).toBe(1);
      expect(seenHeaders[0].get('authorization')).toBe('Bearer firebase-id-token-abc');

      // Signed out (provider returns null) -> omits Authorization header and surfaces PlatformApiError(401)
      setPlatformAuthTokenProvider(async () => null);
      nextStatus = 401;
      nextBody = { error: 'Authentication required.' };
      let caught: unknown;
      try {
        await platformApi.getStyleProfile();
      } catch (err) {
        caught = err;
      }
      expect(seenHeaders[1].get('authorization')).toBeNull();
      expect(caught).toBeInstanceOf(PlatformApiError);
      expect((caught as PlatformApiError).status).toBe(401);

      // Local dev (no provider registered) -> omits Authorization header
      setPlatformAuthTokenProvider(null);
      nextStatus = 200;
      nextBody = { gaps: [], owned_count: 18, revision: 1 };
      const gaps = await platformApi.analyzeGaps();
      expect(gaps.owned_count).toBe(18);
      expect(seenHeaders[2].get('authorization')).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
