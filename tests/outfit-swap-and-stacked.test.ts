import { afterEach, describe, expect, test } from 'bun:test';
import sharp from 'sharp';
import v1RestEndpoint from '../api/v1';
import { executePlatformTool, platformMcpTools } from '../platform/mcp-tools';
import {
  DEFAULT_OUTFIT_TOKEN_TTL_SECONDS,
  buildOutfitDeepLink,
  signOutfitToken,
  verifyOutfitToken,
} from '../platform/outfit-token';
import { clearRemoteImageCache, renderFlatlayPng } from '../platform/renderer';
import { authorizeApiV1Request, createPlatformRestHandler } from '../platform/rest';
import { OUTFIT_LAYOUTS } from '../platform/schema';
import { DaywearPlatformService } from '../platform/service';
import { LocalPlatformStore } from '../platform/store';
import { authErrorResponse } from '../platform/vercel-auth';

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const TEST_SECRET = 'test-fixture-signing-key-local-only';

async function solidPng(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
  format: 'png' | 'webp' | 'jpeg' = 'png',
): Promise<Buffer> {
  const base = sharp({
    create: { width, height, channels: 4, background: { r, g, b, alpha: 1 } },
  });
  if (format === 'webp') return base.webp().toBuffer();
  if (format === 'jpeg') return base.flatten({ background: { r, g, b } }).jpeg().toBuffer();
  return base.png().toBuffer();
}

function dataTexts(svg: string): string[] {
  return [...svg.matchAll(/data-text="([^"]*)"/g)].map(m =>
    m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'),
  );
}

const savedEnv: Record<string, string | undefined> = {};
const ENV_KEYS = [
  'VERCEL',
  'VERCEL_ENV',
  'DAYWEAR_SHARE_SIGNING_SECRET',
  'DAYWEAR_AGENT_API_KEY',
  'DAYWEAR_OWNER_EMAIL',
  'DAYWEAR_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_PROJECT_ID',
  'DAYWEAR_ACCOUNT_ID',
  'DAYWEAR_APP_ORIGIN',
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
});

describe('Deliverable 1: Stacked PNG layout (new default)', () => {
  test('OUTFIT_LAYOUTS includes stacked alongside classic, editorial, and grid', () => {
    expect(OUTFIT_LAYOUTS).toContain('stacked');
    expect(OUTFIT_LAYOUTS).toContain('classic');
    expect(OUTFIT_LAYOUTS).toContain('editorial');
    expect(OUTFIT_LAYOUTS).toContain('grid');
  });

  test('renderFlatlayPng defaults to stacked 900x1180 with bundled Inter outlines, zero <text> tags, and composited multi-slot layering', async () => {
    clearRemoteImageCache();
    const hatImg = await solidPng(200, 140, 210, 160, 40, 'png');
    const topImg = await solidPng(320, 380, 220, 35, 35, 'webp');
    const layerImg = await solidPng(340, 400, 30, 150, 70, 'png');
    const bottomImg = await solidPng(300, 440, 25, 60, 210, 'jpeg');
    const shoeImg = await solidPng(280, 160, 150, 40, 180, 'png');
    const accImg = await solidPng(160, 160, 20, 175, 195, 'png');

    const map = new Map<string, { buf: Buffer; mime: string }>([
      ['https://cdn.example.com/hat.png', { buf: hatImg, mime: 'image/png' }],
      ['https://cdn.example.com/top.webp', { buf: topImg, mime: 'image/webp' }],
      ['https://cdn.example.com/layer.png', { buf: layerImg, mime: 'image/png' }],
      ['https://cdn.example.com/bottom.jpg', { buf: bottomImg, mime: 'image/jpeg' }],
      ['https://cdn.example.com/shoes.png', { buf: shoeImg, mime: 'image/png' }],
      ['https://cdn.example.com/watch.png', { buf: accImg, mime: 'image/png' }],
    ]);

    const mockFetch = (async (input: RequestInfo | URL) => {
      const hit = map.get(String(input));
      if (!hit) return new Response('Not found', { status: 404 });
      return new Response(new Uint8Array(hit.buf), {
        status: 200,
        headers: { 'Content-Type': hit.mime },
      });
    }) as typeof fetch;

    const rendered = await renderFlatlayPng({
      title: 'Cabo Evening Fit',
      subtitle: '66–78°F · partly cloudy · San Diego · 6 pieces',
      fetchImpl: mockFetch,
      items: [
        { id: 'hat-1', name: 'Navy Linen Cap', category: 'accessory', subtype: 'Cap', color_primary: 'navy', slot: 'accessory', imagePath: 'https://cdn.example.com/hat.png' },
        { id: 'top-1', name: 'White Essential Tee', category: 'top', color_primary: 'white', slot: 'base', imagePath: 'https://cdn.example.com/top.webp' },
        { id: 'outer-1', name: 'Olive Overshirt', category: 'outerwear', color_primary: 'olive', slot: 'outer', imagePath: 'https://cdn.example.com/layer.png' },
        { id: 'bottom-1', name: 'Indigo Straight Jeans', category: 'bottom', color_primary: 'indigo', slot: 'bottom', imagePath: 'https://cdn.example.com/bottom.jpg' },
        { id: 'shoes-1', name: 'White Leather Sneakers', category: 'footwear', color_primary: 'white', slot: 'footwear', imagePath: 'https://cdn.example.com/shoes.png' },
        { id: 'acc-1', name: 'Black Leather Belt', category: 'accessory', subtype: 'Belt', color_primary: 'black', slot: 'accessory', imagePath: 'https://cdn.example.com/watch.png' },
      ],
    });

    expect(rendered.layout).toBe('stacked');
    expect(rendered.width).toBe(900);
    expect(rendered.height).toBe(1180);
    expect([...rendered.png.subarray(0, 8)]).toEqual(PNG_MAGIC);
    expect(rendered.renderedWithImages).toBe(true);
    expect(rendered.placeholderCards).toBe(false);
    expect(rendered.missingImageItemIds).toEqual([]);

    // Verify real raster dimensions via sharp metadata
    const meta = await sharp(Buffer.from(rendered.png)).metadata();
    expect(meta.width).toBe(900);
    expect(meta.height).toBe(1180);

    // Bundled Inter outlines only — never raw <text> elements
    expect(rendered.svg).not.toContain('<text');
    expect(rendered.svg).not.toContain('font-family');
    const texts = dataTexts(rendered.svg);
    expect(texts).toContain('DAYWEAR · YOUR FIT');
    expect(texts).toContain('PIECES');
    expect(texts).toContain('Cabo Evening Fit');
    expect(texts.some(t => t.includes('Open interactive link to swap pieces'))).toBe(true);

    // Verify actual garment colors were composited into the PNG
    const { data, info } = await sharp(Buffer.from(rendered.png)).raw().toBuffer({ resolveWithObject: true });
    let redPx = 0;
    let greenPx = 0;
    let bluePx = 0;
    let cyanPx = 0;
    for (let i = 0; i < data.length; i += info.channels) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      if (r > 190 && g < 60 && b < 60) redPx++;
      if (g > 130 && r < 60 && b < 90) greenPx++;
      if (b > 180 && r < 60 && g < 90) bluePx++;
      if (g > 150 && b > 170 && r < 50) cyanPx++;
    }
    expect(redPx).toBeGreaterThan(500);
    expect(greenPx).toBeGreaterThan(500);
    expect(bluePx).toBeGreaterThan(500);
    expect(cyanPx).toBeGreaterThan(100);
  });

  test('stacked layout falls back gracefully to silhouettes when images are missing, and classic/editorial/grid still work', async () => {
    const items = [
      { id: 't1', name: 'White Oxford Shirt', category: 'top', color_primary: 'white', slot: 'base' },
      { id: 'b1', name: 'Charcoal Trousers', category: 'bottom', color_primary: 'charcoal', slot: 'bottom' },
    ];

    const stackedMissing = await renderFlatlayPng({ title: 'No Photos', items });
    expect(stackedMissing.layout).toBe('stacked');
    expect(stackedMissing.placeholderCards).toBe(true);
    expect(stackedMissing.missingImageItemIds).toEqual(['t1', 'b1']);
    expect(stackedMissing.svg).not.toContain('<text');
    expect([...stackedMissing.png.subarray(0, 8)]).toEqual(PNG_MAGIC);

    for (const layout of ['classic', 'editorial', 'grid'] as const) {
      const res = await renderFlatlayPng({ title: `Layout ${layout}`, layout, items });
      expect(res.layout).toBe(layout);
      expect([...res.png.subarray(0, 8)]).toEqual(PNG_MAGIC);
      expect(res.svg).not.toContain('<text');
    }
  });
});

describe('Deliverable 2a: Expiring signed outfit deep-link tokens', () => {
  test('signs and verifies valid tokens with default 7-day TTL and full context payload', () => {
    const nowMs = 1_760_000_000_000;
    const token = signOutfitToken(
      {
        accountId: 'owner-josh',
        itemIds: ['demo-01-white-oxford-shirt', 'demo-11-charcoal-relaxed-trousers'],
        title: 'Cabo Dinner',
        occasion: 'smart_casual_dinner',
        place: 'San Diego',
        weather: { temp_f: 74, low_f: 66, high_f: 78, conditions: ['partly cloudy'] },
      },
      { secret: TEST_SECRET, nowMs },
    );

    const verified = verifyOutfitToken(token, { secret: TEST_SECRET, nowMs: nowMs + 60_000 });
    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.payload.v).toBe(1);
      expect(verified.payload.scope).toBe('outfit-swap');
      expect(verified.payload.accountId).toBe('owner-josh');
      expect(verified.payload.itemIds).toEqual([
        'demo-01-white-oxford-shirt',
        'demo-11-charcoal-relaxed-trousers',
      ]);
      expect(verified.payload.title).toBe('Cabo Dinner');
      expect(verified.payload.place).toBe('San Diego');
      expect(verified.payload.weather).toEqual({
        temp_f: 74,
        low_f: 66,
        high_f: 78,
        conditions: ['partly cloudy'],
      });
      expect(verified.payload.exp - verified.payload.iat).toBe(DEFAULT_OUTFIT_TOKEN_TTL_SECONDS);
    }
  });

  test('rejects expired, tampered, wrong-scope, oversized, and wrong-secret tokens', () => {
    const nowMs = 1_760_000_000_000;
    const token = signOutfitToken(
      {
        accountId: 'owner-josh',
        itemIds: ['demo-01-white-oxford-shirt'],
      },
      { secret: TEST_SECRET, ttlSeconds: 300, nowMs },
    );

    // Expired
    const expired = verifyOutfitToken(token, { secret: TEST_SECRET, nowMs: nowMs + 301_000 });
    expect(expired.ok).toBe(false);

    // Wrong secret
    const wrongSecret = verifyOutfitToken(token, { secret: 'different-secret', nowMs });
    expect(wrongSecret.ok).toBe(false);

    // Tampered payload
    const [payloadB64, sigB64] = token.split('.');
    const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    decoded.accountId = 'victim-account';
    const tamperedPayload = Buffer.from(JSON.stringify(decoded)).toString('base64url');
    expect(verifyOutfitToken(`${tamperedPayload}.${sigB64}`, { secret: TEST_SECRET, nowMs }).ok).toBe(false);

    // Tampered signature
    const flippedSig = sigB64.slice(0, -2) + (sigB64.endsWith('aa') ? 'bb' : 'aa');
    expect(verifyOutfitToken(`${payloadB64}.${flippedSig}`, { secret: TEST_SECRET, nowMs }).ok).toBe(false);

    // Wrong scope (even if signed with the same secret)
    const { createHmac } = require('node:crypto');
    const wrongScopePayload = Buffer.from(
      JSON.stringify({
        v: 1,
        scope: 'admin-all',
        accountId: 'owner-josh',
        itemIds: ['demo-01-white-oxford-shirt'],
        iat: Math.floor(nowMs / 1000),
        exp: Math.floor(nowMs / 1000) + 600,
      }),
    ).toString('base64url');
    const wrongScopeSig = createHmac('sha256', TEST_SECRET)
      .update(`daywear-outfit-token-v1:${wrongScopePayload}`, 'utf8')
      .digest('base64url');
    expect(verifyOutfitToken(`${wrongScopePayload}.${wrongScopeSig}`, { secret: TEST_SECRET, nowMs }).ok).toBe(false);

    // Oversized token
    expect(verifyOutfitToken(`${'a'.repeat(5000)}.${sigB64}`, { secret: TEST_SECRET, nowMs }).ok).toBe(false);
  });

  test('fails closed on Vercel and when no signing secret is configured', () => {
    const emptyVercelEnv = { VERCEL: '1' };
    expect(() =>
      signOutfitToken(
        { accountId: 'owner-local', itemIds: ['demo-01-white-oxford-shirt'] },
        { env: emptyVercelEnv },
      ),
    ).toThrow(/signing secret/i);

    expect(
      buildOutfitDeepLink(
        'https://daywear.vercel.app',
        { accountId: 'owner-local', itemIds: ['demo-01-white-oxford-shirt'] },
        { env: emptyVercelEnv },
      ),
    ).toBeNull();

    const verified = verifyOutfitToken('abc.def', { env: emptyVercelEnv });
    expect(verified.ok).toBe(false);

    // Falls back to DAYWEAR_AGENT_API_KEY when DAYWEAR_SHARE_SIGNING_SECRET is unset
    const link = buildOutfitDeepLink(
      'https://daywear.vercel.app/',
      { accountId: 'owner-local', itemIds: ['demo-01-white-oxford-shirt'] },
      { env: { VERCEL: '1', DAYWEAR_AGENT_API_KEY: TEST_SECRET } },
    );
    expect(link).toMatch(/^https:\/\/daywear\.vercel\.app\/o\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  });
});

describe('Deliverable 2b: /api/v1/outfit-session auth, weather ranking, and save persistence', () => {
  test('enforces strict auth on api/v1.ts: 401 without auth, 401 with bad/expired token, 401 when outfit-swap token is used on unrelated endpoints', async () => {
    snapshotAndSetEnv({
      VERCEL: '1',
      DAYWEAR_SHARE_SIGNING_SECRET: TEST_SECRET,
      DAYWEAR_ACCOUNT_ID: 'owner-local',
    });

    const validToken = signOutfitToken(
      {
        accountId: 'owner-local',
        itemIds: ['demo-01-white-oxford-shirt', 'demo-11-charcoal-relaxed-trousers'],
        title: 'Test Fit',
      },
      { secret: TEST_SECRET },
    );

    const expiredToken = signOutfitToken(
      {
        accountId: 'owner-local',
        itemIds: ['demo-01-white-oxford-shirt'],
      },
      { secret: TEST_SECRET, nowMs: Date.now() - 3600_000, ttlSeconds: 60 },
    );

    // 1. No auth -> 401 with Cache-Control: no-store
    const noAuthGet = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/outfit-session'),
    );
    expect(noAuthGet.status).toBe(401);
    expect(noAuthGet.headers.get('cache-control')).toBe('no-store');

    const noAuthSave = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/outfit-session/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item_ids: ['demo-01-white-oxford-shirt'] }),
      }),
    );
    expect(noAuthSave.status).toBe(401);
    expect(noAuthSave.headers.get('cache-control')).toBe('no-store');

    // 2. Bad / expired token -> 401
    for (const bad of ['invalid.token', expiredToken]) {
      const res = await v1RestEndpoint.fetch(
        new Request('https://daywear.vercel.app/api/v1/outfit-session', {
          headers: { 'X-Daywear-Outfit-Token': bad },
        }),
      );
      expect(res.status).toBe(401);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }

    // 3. Valid outfit-swap token MUST be rejected (401) on ALL other /api/v1/* endpoints!
    const forbiddenPaths = [
      '/api/v1/closet',
      '/api/v1/items',
      '/api/v1/wardrobe/index',
      '/api/v1/outfits',
      '/api/v1/style-profile',
    ];
    for (const p of forbiddenPaths) {
      const resHeader = await v1RestEndpoint.fetch(
        new Request(`https://daywear.vercel.app${p}`, {
          headers: { 'X-Daywear-Outfit-Token': validToken },
        }),
      );
      expect(resHeader.status).toBe(401);
      expect(resHeader.headers.get('cache-control')).toBe('no-store');

      const resAuth = await v1RestEndpoint.fetch(
        new Request(`https://daywear.vercel.app${p}`, {
          headers: { Authorization: `OutfitToken ${validToken}` },
        }),
      );
      expect(resAuth.status).toBe(401);
      expect(resAuth.headers.get('cache-control')).toBe('no-store');
    }

    // 4. Valid outfit-swap token succeeds (200) on GET /api/v1/outfit-session via either header
    const sessionViaHeader = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/outfit-session', {
        headers: { 'X-Daywear-Outfit-Token': validToken },
      }),
    );
    expect(sessionViaHeader.status).toBe(200);
    const sessionBody = await sessionViaHeader.json();
    expect(sessionBody.session.title).toBe('Test Fit');
    expect(sessionBody.current_items.map((i: { id: string }) => i.id)).toEqual([
      'demo-01-white-oxford-shirt',
      'demo-11-charcoal-relaxed-trousers',
    ]);

    const sessionViaAuth = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/outfit-session', {
        headers: { Authorization: `OutfitToken ${validToken}` },
      }),
    );
    expect(sessionViaAuth.status).toBe(200);
  });

  test('ranks weather-appropriate candidates first, excludes stained/disliked items, and persists saved swapped outfits', async () => {
    const store = new LocalPlatformStore({ seedFromCatalogs: true });
    const env = { VERCEL: '1', DAYWEAR_SHARE_SIGNING_SECRET: TEST_SECRET };
    const service = new DaywearPlatformService({
      store,
      appOrigin: 'https://daywear.vercel.app',
      env,
    });
    const restHandler = createPlatformRestHandler(service);
    const accountId = 'owner-swap-test';

    // Mark one item stained and one disliked so we can assert they are excluded from swap candidates
    await service.updateItem(accountId, 'demo-02-black-crewneck-tee', { condition: 'stained' }, { updated_by: 'owner' });
    await service.updateItem(accountId, 'demo-05-light-blue-dress-shirt', { preference: 'disliked' }, { updated_by: 'owner' });

    const hotToken = signOutfitToken(
      {
        accountId,
        itemIds: [
          'demo-03-white-essential-tee',
          'demo-14-navy-swim-shorts',
          'demo-15-white-leather-sneakers',
        ],
        title: 'Cabo Day',
        occasion: 'beach',
        place: 'San Diego',
        weather: { low_f: 74, high_f: 86, conditions: ['hot', 'sun'] },
      },
      { env },
    );

    const runEndpoint = async (request: Request): Promise<Response> => {
      const auth = await authorizeApiV1Request(request, { env });
      if (!auth.ok) return authErrorResponse(auth);
      return (
        (await restHandler(request, auth.accountId, auth.actor, {
          outfitTokenPayload: auth.outfitTokenPayload,
        })) ?? Response.json({ error: 'Not found' }, { status: 404 })
      );
    };

    const getRes = await runEndpoint(
      new Request('https://daywear.vercel.app/api/v1/outfit-session', {
        headers: { 'X-Daywear-Outfit-Token': hotToken },
      }),
    );
    expect(getRes.status).toBe(200);
    const data = await getRes.json();

    // All 6 slot keys exist
    expect(Object.keys(data.slots).sort()).toEqual([
      'accessory',
      'bottom',
      'footwear',
      'headwear',
      'layer',
      'top',
    ]);

    // Stained & disliked items are excluded from swap candidates
    const topIds = data.slots.top.map((c: { id: string }) => c.id);
    expect(topIds).not.toContain('demo-02-black-crewneck-tee');
    expect(topIds).not.toContain('demo-05-light-blue-dress-shirt');

    // Weather-appropriate items are ranked before non-weather-fit items
    const layerCandidates = data.slots.layer as { id: string; weather_fit: boolean; temp_max_f: number }[];
    const firstNonFitIdx = layerCandidates.findIndex(c => !c.weather_fit);
    if (firstNonFitIdx >= 0) {
      for (let i = firstNonFitIdx; i < layerCandidates.length; i++) {
        expect(layerCandidates[i].weather_fit).toBe(false);
      }
    }
    // Heavy down puffer (cold weather only) should NOT be marked weather_fit for 80°F Cabo
    const puffer = layerCandidates.find(c => c.id === 'demo-10-navy-down-puffer');
    expect(puffer).toBeTruthy();
    expect(puffer!.weather_fit).toBe(false);

    // Save a swapped outfit -> 201 and persisted to store
    const saveRes = await runEndpoint(
      new Request('https://daywear.vercel.app/api/v1/outfit-session/save', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Daywear-Outfit-Token': hotToken,
        },
        body: JSON.stringify({
          item_ids: [
            'demo-04-navy-merino-polo',
            'demo-11-charcoal-relaxed-trousers',
            'demo-15-white-leather-sneakers',
          ],
          name: 'Cabo Dinner Swapped',
          occasion: 'smart_casual_dinner',
          place: 'San Diego',
          weather: { low_f: 66, high_f: 78, conditions: ['partly cloudy'] },
        }),
      }),
    );
    expect(saveRes.status).toBe(201);
    const saved = await saveRes.json();
    expect(saved.outfit.name).toBe('Cabo Dinner Swapped');
    expect(saved.outfit.itemIds).toEqual([
      'demo-04-navy-merino-polo',
      'demo-11-charcoal-relaxed-trousers',
      'demo-15-white-leather-sneakers',
    ]);
    expect(saved.outfit.layout).toBe('stacked');
    expect(saved.outfit.status).toBe('saved');

    // Persisted in store
    const listed = await service.listOutfits(accountId);
    expect(listed.outfits.some(o => o.id === saved.id)).toBe(true);

    // Saving unknown item_id fails cleanly (400)
    const badSave = await runEndpoint(
      new Request('https://daywear.vercel.app/api/v1/outfit-session/save', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Daywear-Outfit-Token': hotToken,
        },
        body: JSON.stringify({ item_ids: ['non-existent-garment'] }),
      }),
    );
    expect(badSave.status).toBe(400);
  });
});

describe('Deliverable 4: MCP + Service open_url and default stacked layout', () => {
  test('suggest_outfits and render_outfit return open_url and default to stacked layout', async () => {
    const store = new LocalPlatformStore({ seedFromCatalogs: true });
    const env = { DAYWEAR_SHARE_SIGNING_SECRET: TEST_SECRET };
    const service = new DaywearPlatformService({ store, env });
    const accountId = 'owner-mcp-test';

    // Default appOrigin is https://daywear.vercel.app
    const suggested = (await executePlatformTool(service, accountId, 'suggest_outfits', {
      weather: { low_f: 66, high_f: 78, conditions: ['mild'] },
      occasion: 'smart_casual_dinner',
      place: 'San Diego',
      count: 2,
    })) as { suggestions: { itemIds: string[]; open_url?: string }[] };

    expect(suggested.suggestions.length).toBe(2);
    for (const s of suggested.suggestions) {
      expect(s.open_url).toMatch(/^https:\/\/daywear\.vercel\.app\/o\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
      const token = s.open_url!.split('/o/')[1];
      const verified = verifyOutfitToken(token, { env });
      expect(verified.ok).toBe(true);
      if (verified.ok) {
        expect(verified.payload.itemIds).toEqual(s.itemIds);
        expect(verified.payload.place).toBe('San Diego');
      }
    }

    // render_outfit defaults to stacked and returns open_url
    const rendered = (await executePlatformTool(service, accountId, 'render_outfit', {
      item_ids: suggested.suggestions[0].itemIds,
      title: 'Cabo Dinner',
      occasion: 'smart_casual_dinner',
      place: 'San Diego',
      weather: { low_f: 66, high_f: 78, conditions: ['partly cloudy'] },
      include_svg: true,
    })) as {
      layout: string;
      width: number;
      height: number;
      open_url?: string;
      png_base64: string;
      svg?: string;
    };

    expect(rendered.layout).toBe('stacked');
    expect(rendered.width).toBe(900);
    expect(rendered.height).toBe(1180);
    expect(rendered.open_url).toMatch(/^https:\/\/daywear\.vercel\.app\/o\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(rendered.svg).not.toContain('<text');
    expect([...Buffer.from(rendered.png_base64, 'base64').subarray(0, 8)]).toEqual(PNG_MAGIC);

    // Tool catalog preserves all 22 platform tools (23 with open_daywear) and documents stacked + open_url
    expect(platformMcpTools).toHaveLength(22);
    const renderDef = platformMcpTools.find(t => t.name === 'render_outfit');
    const suggestDef = platformMcpTools.find(t => t.name === 'suggest_outfits');
    expect(renderDef?.description).toContain('stacked');
    expect(renderDef?.description).toContain('open_url');
    expect(suggestDef?.description).toContain('open_url');
  });
});
