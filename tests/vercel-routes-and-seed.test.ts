import { describe, expect, test } from 'bun:test';
import { execFile } from 'node:child_process';
import { access, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { deflateSync } from 'node:zlib';
import type { SupabaseClient } from '@supabase/supabase-js';
import mcpEndpoint from '../api/mcp';
import agentMcpEndpoint from '../api/agent/mcp';
import v1RestEndpoint from '../api/v1';
import { platformMcpTools } from '../platform/mcp-tools';
import {
  clearRemoteImageCache,
  detectImageMimeFromBytes,
  renderFlatlayPng,
  validateRemoteImageUrl,
} from '../platform/renderer';
import { createPlatformRestHandler } from '../platform/rest';
import { BUNDLED_SEED_META, getBundledOwnedCatalog, getBundledWishlistCatalog } from '../platform/seed-catalogs';
import { DaywearPlatformService } from '../platform/service';
import {
  LocalPlatformStore,
  SupabasePlatformStore,
  createConfiguredPlatformStore,
  loadSeedCatalogs,
} from '../platform/store';
import type { PlatformState } from '../platform/schema';
import { createDaywearMcpHandler } from '../server/daywear-mcp';
import { migrateWardrobe } from '../scripts/migrate-wardrobe';

const execFileAsync = promisify(execFile);

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function assertValidPng(bytes: Uint8Array) {
  expect(bytes.byteLength).toBeGreaterThan(200);
  expect([...bytes.subarray(0, 8)]).toEqual(PNG_MAGIC);
}

// Helper to construct a tiny valid 2x2 RGBA PNG in memory for remote photo tests
function makeTinyTestPng(r = 30, g = 80, b = 160): Buffer {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (bytes: Uint8Array) => {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, 2);
  dv.setUint32(4, 2);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = new Uint8Array(2 * (1 + 2 * 4));
  for (let y = 0; y < 2; y++) {
    const row = y * 9;
    raw[row] = 0;
    for (let x = 0; x < 2; x++) {
      raw[row + 1 + x * 4] = r;
      raw[row + 1 + x * 4 + 1] = g;
      raw[row + 1 + x * 4 + 2] = b;
      raw[row + 1 + x * 4 + 3] = 255;
    }
  }
  const sig = new Uint8Array(PNG_MAGIC);
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', new Uint8Array(deflateSync(raw))),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

describe('Vercel serverless routes: api/v1.ts, api/agent/mcp.ts, api/mcp.ts', () => {
  test('api/v1.ts serves REST endpoints for both direct paths and Vercel rewritten multi-segment paths', async () => {
    const idxRes = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/wardrobe/index'),
    );
    expect(idxRes.status).toBe(200);
    const idxBody = await idxRes.json();
    expect(idxBody.owned_count).toBe(18);
    expect(idxBody.wishlist_count).toBe(10);

    // Simulate Vercel's vercel.json rewrite: /api/v1/(.*) -> /api/v1?__path=$1
    const vercelConfig = JSON.parse(
      await readFile(path.join(process.cwd(), 'vercel.json'), 'utf8'),
    ) as { rewrites?: { source: string; destination: string }[] };
    expect(vercelConfig.rewrites).toContainEqual({
      source: '/api/v1/(.*)',
      destination: '/api/v1?__path=$1',
    });

    const rewrittenPaths = [
      { url: 'https://daywear.vercel.app/api/v1?__path=wardrobe/index', check: (b: any) => expect(b.owned_count).toBe(18) },
      { url: 'https://daywear.vercel.app/api/v1?__path=wardrobe%2Findex&wardrobe_status=wishlist', check: (b: any) => expect(b.wishlist_count).toBe(10) },
      { url: 'https://daywear.vercel.app/api/v1?__path=items&category=outerwear', check: (b: any) => expect(b.total).toBeGreaterThan(0) },
      { url: 'https://daywear.vercel.app/api/v1?__path=items/demo-10-navy-down-puffer', check: (b: any) => expect(b.item.id).toBe('demo-10-navy-down-puffer') },
      { url: 'https://daywear.vercel.app/api/v1?__path=items/demo-10-navy-down-puffer/image&kind=cutout', check: (b: any) => expect(b.item_id).toBe('demo-10-navy-down-puffer') },
      { url: 'https://daywear.vercel.app/api/v1?__path=style-profile', check: (b: any) => expect(b.style_profile).toBeTruthy() },
      { url: 'https://daywear.vercel.app/api/v1?__path=outfits', check: (b: any) => expect(b.total).toBeGreaterThanOrEqual(6) },
      { url: 'https://daywear.vercel.app/api/v1?__path=outfits/starter-city-casual', check: (b: any) => expect(b.outfit.id).toBe('starter-city-casual') },
      { url: 'https://daywear.vercel.app/api/v1?__path=gaps', check: (b: any) => expect(b.gaps.length).toBeGreaterThan(0) },
      { url: 'https://daywear.vercel.app/api/v1?__path=products/search&query=loafer', check: (b: any) => expect(Array.isArray(b.candidates)).toBe(true) },
    ];
    for (const entry of rewrittenPaths) {
      const res = await v1RestEndpoint.fetch(new Request(entry.url));
      expect(res.status).toBe(200);
      entry.check(await res.json());
    }

    const outfitsRes = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/outfits'),
    );
    expect(outfitsRes.status).toBe(200);
    const outfitsBody = await outfitsRes.json();
    expect(outfitsBody.total).toBeGreaterThanOrEqual(6);

    const firstStarter = outfitsBody.outfits.find((o: { id: string }) => o.id === 'starter-city-casual');
    expect(firstStarter).toBeTruthy();
    expect(firstStarter.flatlay_url).toBe('/api/v1/outfits/starter-city-casual/render');

    const renderRes = await v1RestEndpoint.fetch(
      new Request(`https://daywear.vercel.app${firstStarter.flatlay_url}`),
    );
    expect(renderRes.status).toBe(200);
    expect(renderRes.headers.get('content-type')).toBe('image/png');
    assertValidPng(new Uint8Array(await renderRes.arrayBuffer()));

    const rewrittenRenderRes = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1?__path=outfits/starter-city-casual/render&layout=editorial'),
    );
    expect(rewrittenRenderRes.status).toBe(200);
    expect(rewrittenRenderRes.headers.get('content-type')).toBe('image/png');
    assertValidPng(new Uint8Array(await rewrittenRenderRes.arrayBuffer()));

    const missingRes = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1/does-not-exist'),
    );
    expect(missingRes.status).toBe(404);

    const bareV1Res = await v1RestEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/v1'),
    );
    expect(bareV1Res.status).toBe(404);
  });

  test('api/agent/mcp.ts exposes all 22 platform tools + open_daywear over JSON-RPC', async () => {
    const rpc = async (method: string, params: Record<string, unknown> = {}) => {
      const response = await agentMcpEndpoint.fetch(
        new Request('https://daywear.vercel.app/api/agent/mcp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        }),
      );
      expect(response.status).toBe(200);
      return response.json();
    };

    const init = await rpc('initialize', { protocolVersion: '2025-11-25' });
    expect(init.result.serverInfo.name).toBe('daywear-platform');

    const listed = await rpc('tools/list');
    const names = listed.result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain('open_daywear');
    expect(platformMcpTools).toHaveLength(22);
    for (const tool of platformMcpTools) {
      expect(names).toContain(tool.name);
    }

    const indexCall = await rpc('tools/call', { name: 'get_wardrobe_index', arguments: {} });
    expect(indexCall.result.structuredContent.owned_count).toBe(18);

    const outfitsCall = await rpc('tools/call', { name: 'list_outfits', arguments: {} });
    expect(outfitsCall.result.structuredContent.total).toBeGreaterThanOrEqual(6);
  });

  test('api/mcp.ts continues to expose open_daywear cleanly', async () => {
    const response = await mcpEndpoint.fetch(
      new Request('https://daywear.vercel.app/api/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
      }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.result.tools).toHaveLength(1);
    expect(body.result.tools[0].name).toBe('open_daywear');
  });
});

describe('migrate-wardrobe.ts: demo seeding, --catalog import, and non-overwrite protection', () => {
  test('seeds 18 demo owned + 10 wishlist + StyleProfile + 6 dynamic starter outfits idempotently', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'daywear-migrate-'));
    try {
      const storePath = path.join(tmpDir, 'daywear-platform-store.json');
      const result = await migrateWardrobe({
        repoRoot: process.cwd(),
        accountId: 'owner-local',
        localFilePath: storePath,
        nowIso: '2026-12-19T12:00:00.000Z',
        env: {},
      });

      expect(result.owned_count).toBe(18);
      expect(result.wishlist_count).toBe(10);
      expect(result.total_count).toBe(28);
      expect(result.seeded_outfits_count).toBe(6);
      expect(result.total_outfits_count).toBe(6);

      const raw = JSON.parse(await readFile(storePath, 'utf8')) as Record<string, PlatformState>;
      const state = raw['owner-local'];
      expect(state).toBeTruthy();
      expect(state.garments.filter(g => g.wardrobe_status === 'owned')).toHaveLength(18);
      expect(state.garments.filter(g => g.wardrobe_status === 'wishlist')).toHaveLength(10);
      expect(state.outfits).toHaveLength(6);

      for (const outfit of state.outfits) {
        expect(outfit.status).toBe('proposed');
        expect(outfit.created_by).toBe('agent:daywear');
        expect(outfit.itemIds.length).toBeGreaterThanOrEqual(2);
        expect(Object.keys(outfit.slots).length).toBeGreaterThanOrEqual(2);
        expect(outfit.context.place).toBeTruthy();
        expect(outfit.context.weather?.temp_f).toBeTypeOf('number');
        expect(outfit.rationale.length).toBeGreaterThan(20);
        expect(outfit.flatlay_url).toBe(`/api/v1/outfits/${encodeURIComponent(outfit.id)}/render`);
      }

      // Re-running migration is idempotent (still exactly 6 seeded outfits)
      const secondRun = await migrateWardrobe({
        repoRoot: process.cwd(),
        accountId: 'owner-local',
        localFilePath: storePath,
        nowIso: '2026-12-19T12:05:00.000Z',
        env: {},
      });
      expect(secondRun.total_outfits_count).toBe(6);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  test('imports a custom --catalog JSON and refuses to overwrite non-demo garments with demo seed data', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'daywear-custom-migrate-'));
    try {
      const storePath = path.join(tmpDir, 'store.json');
      const customCatalogPath = path.join(tmpDir, 'custom-closet.json');
      await writeFile(
        customCatalogPath,
        JSON.stringify([
          {
            id: 'custom-01-olive-overshirt',
            name: 'Olive Cotton Overshirt',
            category: 'Layers',
            subtype: 'Jacket',
            color: 'Olive',
            material: '100% cotton',
            brand: 'Alex Mill',
            wardrobeStatus: 'owned',
          },
          {
            id: 'custom-02-white-tee',
            name: 'White Heavy Tee',
            category: 'Tops',
            subtype: 'T-shirt',
            color: 'White',
            material: '100% cotton',
            wardrobeStatus: 'owned',
          },
          {
            id: 'custom-03-black-jeans',
            name: 'Black Straight Jeans',
            category: 'Bottoms',
            subtype: 'Jeans',
            color: 'Black',
            material: '100% cotton denim',
            wardrobeStatus: 'owned',
          },
        ]),
        'utf8',
      );

      const imported = await migrateWardrobe({
        repoRoot: tmpDir,
        accountId: 'user-custom',
        localFilePath: storePath,
        catalogPath: customCatalogPath,
        env: {},
      });
      expect(imported.owned_count).toBe(3);
      expect(imported.seeded_outfits_count).toBeGreaterThan(0);

      // Attempting to run default demo seed without --force must NOT overwrite custom garments
      await expect(
        migrateWardrobe({
          repoRoot: tmpDir,
          accountId: 'user-custom',
          localFilePath: storePath,
          env: {},
        }),
      ).rejects.toThrow(/refusing to overwrite/i);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('SupabasePlatformStore persistence and non-overwrite guarantees', () => {
  test('reads and writes cleanly to Supabase and never overwrites an existing account with demo data', async () => {
    const tables: Record<string, Record<string, unknown>[]> = {
      daywear_garments: [
        {
          account_id: 'acct-supabase',
          id: 'real-user-jacket',
          name: 'User Custom Leather Jacket',
          wardrobe_status: 'owned',
          category: 'outerwear',
          ui_category: 'Layers',
          subtype: 'Jacket',
          layer_role: 'outer',
          warmth: 4,
          temp_min_f: 35,
          temp_max_f: 65,
          weather_ok: ['cold', 'wind'],
          formality: 'smart_casual',
          fit: 'regular',
          length: 'regular',
          color_primary: 'black',
          color_secondary: [],
          pattern: 'solid',
          material: 'Lambskin leather',
          material_status: 'confirmed',
          brand: 'Schott',
          size: 'M',
          size_system: 'US_ALPHA',
          preference: 'favorite',
          condition: 'good',
          condition_notes: '',
          quantity: 1,
          laundry_status: 'clean',
          location: 'closet',
          packed_in: null,
          photo_url: 'https://abc.supabase.co/storage/v1/object/public/closet-photos/jacket.png',
          cutout_url: 'https://abc.supabase.co/storage/v1/object/public/closet-photos/jacket.png',
          back_cutout_url: null,
          views: {},
          product_url: null,
          price: null,
          currency: null,
          price_checked_at: null,
          field_confidence: {},
          owner_confirmed_fields: ['brand'],
          evidence: [],
          wear_count: 3,
          last_worn_at: null,
          outfit_ids: [],
          legacy_metadata: {},
          updated_by: 'owner',
          updated_at: '2026-12-20T00:00:00.000Z',
        },
      ],
      daywear_style_profiles: [],
      daywear_outfits: [],
      daywear_item_proposals: [],
      daywear_wear_events: [],
      daywear_pack_lists: [],
    };
    const upsertCalls: { table: string; rows: unknown; opts: unknown }[] = [];

    const mockClient = {
      from(table: string) {
        return {
          select() {
            return {
              eq(_col: string, val: string) {
                const matching = (tables[table] ?? []).filter(r => r.account_id === val);
                return {
                  maybeSingle: async () => ({ data: matching[0] ?? null, error: null }),
                  then: (resolve: (v: unknown) => void) => resolve({ data: matching, error: null }),
                };
              },
            };
          },
          upsert(rows: unknown, opts?: unknown) {
            upsertCalls.push({ table, rows, opts });
            const list = Array.isArray(rows) ? rows : [rows];
            for (const row of list as Record<string, unknown>[]) {
              const target = tables[table] ?? (tables[table] = []);
              const idx = target.findIndex(
                existing =>
                  existing.account_id === row.account_id &&
                  (table === 'daywear_style_profiles' || existing.id === row.id),
              );
              if (idx >= 0) target[idx] = row;
              else target.push(row);
            }
            return Promise.resolve({ data: list, error: null });
          },
        };
      },
    } as unknown as SupabaseClient;

    const store = new SupabasePlatformStore({ client: mockClient });

    // Loading existing account returns ONLY the real Supabase garment, never demo seed data
    const loaded = await store.load('acct-supabase');
    expect(loaded.garments).toHaveLength(1);
    expect(loaded.garments[0].id).toBe('real-user-jacket');
    expect(loaded.garments.some(g => g.id.startsWith('demo-'))).toBe(false);

    // Loading an empty account also returns empty garments rather than silently writing demo rows
    const emptyAcct = await store.load('acct-brand-new');
    expect(emptyAcct.garments).toHaveLength(0);
    expect(upsertCalls).toHaveLength(0);

    // Saving updates cleanly with explicit onConflict keys and preserves price_checked_at safety
    loaded.garments[0].price = 450;
    loaded.garments[0].price_checked_at = null; // must be sanitized to null before upsert
    await store.save('acct-supabase', loaded);

    const garmentUpsert = upsertCalls.find(c => c.table === 'daywear_garments');
    expect(garmentUpsert).toBeTruthy();
    expect(garmentUpsert?.opts).toEqual({ onConflict: 'account_id,id' });
    expect((garmentUpsert?.rows as Record<string, unknown>[])[0].price).toBeNull();
  });
});

describe('Flat-lay renderer: remote HTTPS photos, SSRF validation, caching, size/timeout limits', () => {
  test('validateRemoteImageUrl allows public HTTPS URLs and blocks HTTP, loopback, .local, and private IPv4/IPv6 ranges', () => {
    expect(
      validateRemoteImageUrl(
        'https://xyzref.supabase.co/storage/v1/object/public/closet-photos/oxford.png',
      )?.href,
    ).toBe('https://xyzref.supabase.co/storage/v1/object/public/closet-photos/oxford.png');

    const blocked = [
      'http://xyzref.supabase.co/storage/v1/object/public/closet-photos/oxford.png',
      'https://localhost/image.png',
      'https://127.0.0.1/image.png',
      'https://0.0.0.0/image.png',
      'https://[::1]/image.png',
      'https://myhost.local/image.png',
      'https://10.0.0.5/image.png',
      'https://172.16.0.1/image.png',
      'https://172.31.255.254/image.png',
      'https://192.168.1.42/image.png',
      'https://169.254.169.254/latest/meta-data/',
      'https://user:pass@cdn.example.com/image.png',
      'file:///etc/passwd',
      'javascript:alert(1)',
    ];
    for (const url of blocked) {
      expect(validateRemoteImageUrl(url)).toBeNull();
    }
  });

  test('fetches remote HTTPS PNG photos, embeds them into SVG and PNG, caches them, and falls back on errors/oversized/non-image', async () => {
    clearRemoteImageCache();
    const tinyPng = makeTinyTestPng(20, 90, 210);
    expect(detectImageMimeFromBytes(tinyPng)).toBe('image/png');

    const photoUrl = 'https://demo.supabase.co/storage/v1/object/public/closet-photos/shirt.png';
    const oversizedUrl = 'https://demo.supabase.co/storage/v1/object/public/closet-photos/huge.png';
    const htmlUrl = 'https://demo.supabase.co/storage/v1/object/public/closet-photos/not-image.png';
    const redirectPrivateUrl = 'https://demo.supabase.co/storage/v1/object/public/closet-photos/redir.png';

    let fetchCount = 0;
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      fetchCount += 1;
      if (url === photoUrl) {
        return new Response(new Uint8Array(tinyPng), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      if (url === oversizedUrl) {
        return new Response(new Uint8Array([0x89, 0x50]), {
          status: 200,
          headers: {
            'Content-Type': 'image/png',
            'Content-Length': String(9 * 1024 * 1024),
          },
        });
      }
      if (url === htmlUrl) {
        return new Response('<html>not an image</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      }
      if (url === redirectPrivateUrl) {
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://169.254.169.254/secret' },
        });
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    // 1. Valid remote HTTPS PNG -> embedded into both SVG and PNG
    const rendered = await renderFlatlayPng({
      title: 'Supabase Photo Flat-Lay',
      layout: 'classic',
      fetchImpl: mockFetch,
      items: [
        {
          id: 'demo-01-white-oxford-shirt',
          name: 'White Oxford Button-Down Shirt',
          category: 'top',
          color_primary: 'white',
          imagePath: photoUrl,
        },
      ],
    });
    assertValidPng(rendered.png);
    expect(rendered.renderedWithImages).toBe(true);
    expect(rendered.placeholderCards).toBe(false);
    expect(rendered.missingImageItemIds).toEqual([]);
    expect(rendered.svg).toContain('href="data:image/png;base64,');
    expect(rendered.svg).not.toContain('Placeholder card');
    expect(fetchCount).toBe(1);

    // 2. Second render hits in-memory cache (no additional network fetch)
    const cachedRender = await renderFlatlayPng({
      title: 'Supabase Photo Flat-Lay Cached',
      layout: 'classic',
      fetchImpl: mockFetch,
      items: [
        {
          id: 'demo-01-white-oxford-shirt',
          name: 'White Oxford Button-Down Shirt',
          category: 'top',
          color_primary: 'white',
          imagePath: photoUrl,
        },
      ],
    });
    expect(cachedRender.renderedWithImages).toBe(true);
    expect(fetchCount).toBe(1);

    // 3. Oversized (>8 MB), HTML content-type, and SSRF redirect fall back gracefully to placeholder cards
    const degraded = await renderFlatlayPng({
      title: 'Fallback Check',
      layout: 'grid',
      fetchImpl: mockFetch,
      items: [
        { id: 'oversized', name: 'Huge', category: 'top', color_primary: 'black', imagePath: oversizedUrl },
        { id: 'html', name: 'Html', category: 'bottom', color_primary: 'navy', imagePath: htmlUrl },
        { id: 'redir', name: 'Redir', category: 'footwear', color_primary: 'white', imagePath: redirectPrivateUrl },
      ],
    });
    assertValidPng(degraded.png);
    expect(degraded.renderedWithImages).toBe(false);
    expect(degraded.placeholderCards).toBe(true);
    expect(degraded.missingImageItemIds).toEqual(['oversized', 'html', 'redir']);
    expect(degraded.svg).toContain('Placeholder card');
  });
});

describe('propose_items URL auto-enrichment', () => {
  test('enriches missing brand, price, currency, photo_url, and name from retailer HTML and attaches price_checked_at', async () => {
    const sampleHtml = `<!doctype html><html><head>
      <title>Merino Polo</title>
      <meta property="og:image" content="https://cdn.example.com/merino-polo.jpg" />
      <script type="application/ld+json">${JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: 'Fine Merino Knit Polo',
        brand: { '@type': 'Brand', name: 'Buck Mason' },
        color: 'Charcoal',
        material: '100% Merino Wool',
        image: ['https://cdn.example.com/merino-polo.jpg'],
        offers: { '@type': 'Offer', price: '148.00', priceCurrency: 'USD' },
      })}</script>
    </head><body></body></html>`;

    const store = new LocalPlatformStore({ filePath: null, seedFromCatalogs: false });
    let fetchCalls = 0;
    const service = new DaywearPlatformService({
      store,
      now: () => '2026-12-19T15:00:00.000Z',
      fetchPublic: async url => {
        fetchCalls += 1;
        return { body: Buffer.from(sampleHtml, 'utf8'), type: 'text/html; charset=utf-8', url };
      },
    });

    const enriched = await service.proposeItems('acct-url', [
      {
        source_kind: 'url',
        source_url: 'https://shop.example.com/products/merino-polo',
        rationale: 'Smart-casual knit top for dinners',
        item: { name: '' },
      },
    ]);

    expect(fetchCalls).toBe(1);
    const prop = enriched.proposals[0];
    expect(prop.item.name).toBe('Fine Merino Knit Polo');
    expect(prop.item.brand).toBe('Buck Mason');
    expect(prop.item.price).toBe(148);
    expect(prop.item.currency).toBe('USD');
    expect(prop.item.price_checked_at).toBe('2026-12-19T15:00:00.000Z');
    expect(prop.item.photo_url).toBe('https://cdn.example.com/merino-polo.jpg');
    expect(prop.item.product_url).toBe('https://shop.example.com/products/merino-polo');

    // Respects fetch_url: false (skips network fetch)
    const skipped = await service.proposeItems('acct-url', [
      {
        source_kind: 'url',
        source_url: 'https://shop.example.com/products/skip-me',
        fetch_url: false,
        item: { name: 'Manual Override Jacket', brand: 'ManualBrand' },
      },
    ]);
    expect(fetchCalls).toBe(1);
    expect(skipped.proposals[0].item.name).toBe('Manual Override Jacket');
    expect(skipped.proposals[0].item.brand).toBe('ManualBrand');
  });

  test('catches network errors gracefully so offline/test runs never fail', async () => {
    const store = new LocalPlatformStore({ filePath: null, seedFromCatalogs: false });
    const service = new DaywearPlatformService({
      store,
      now: () => '2026-12-19T15:00:00.000Z',
      fetchPublic: async () => {
        throw new Error('ENOTFOUND offline.example.invalid');
      },
    });

    const res = await service.proposeItems('acct-offline', [
      {
        source_kind: 'url',
        source_url: 'https://offline.example.invalid/item',
        item: { name: 'Offline Resort Shirt', brand: 'Todd Snyder' },
      },
    ]);

    expect(res.pending_count).toBe(1);
    expect(res.proposals[0].item.name).toBe('Offline Resort Shirt');
    expect(res.proposals[0].item.brand).toBe('Todd Snyder');
    expect(res.proposals[0].item.product_url).toBe('https://offline.example.invalid/item');
  });
});

describe('Vercel deployment simulation: VERCEL=1, bundled generic demo seed & honest image degradation', () => {
  test('seeds 18 owned, 10 wishlist, and 6 starter outfits with VERCEL=1 and degrades honestly without photos', async () => {
    const emptyVercelRoot = await mkdtemp(path.join(os.tmpdir(), 'daywear-vercel-sim-'));
    const vercelStorePath = path.join(emptyVercelRoot, 'tmp-store.json');
    try {
      const catalogs = await loadSeedCatalogs(emptyVercelRoot);
      expect(catalogs.owned).toHaveLength(18);
      expect(catalogs.wishlist).toHaveLength(10);

      const store = createConfiguredPlatformStore({
        env: { VERCEL: '1' },
        repoRoot: emptyVercelRoot,
        localFilePath: vercelStorePath,
      });
      const platform = new DaywearPlatformService({
        store,
        appOrigin: 'https://daywear.vercel.app',
        repoRoot: emptyVercelRoot,
      });
      const restHandler = createPlatformRestHandler(platform);
      const mcpHandler = createDaywearMcpHandler({
        platform,
        accountId: 'owner-local',
        includeOpenDaywear: true,
      });

      const indexRes = await restHandler(
        new Request('https://daywear.vercel.app/api/v1/wardrobe/index'),
        'owner-local',
        'owner',
      );
      expect(indexRes?.status).toBe(200);
      const indexBody = await indexRes!.json();
      expect(indexBody.owned_count).toBe(18);
      expect(indexBody.wishlist_count).toBe(10);

      const outfitsRes = await restHandler(
        new Request('https://daywear.vercel.app/api/v1/outfits'),
        'owner-local',
        'owner',
      );
      expect(outfitsRes?.status).toBe(200);
      const outfitsBody = await outfitsRes!.json();
      expect(outfitsBody.total).toBe(6);

      const rpc = async (method: string, params: Record<string, unknown> = {}) => {
        const res = await mcpHandler(
          new Request('https://daywear.vercel.app/api/agent/mcp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          }),
        );
        expect(res.status).toBe(200);
        return res.json();
      };

      const mcpIdx = await rpc('tools/call', { name: 'get_wardrobe_index', arguments: {} });
      expect(mcpIdx.result.structuredContent.owned_count).toBe(18);
      expect(mcpIdx.result.structuredContent.wishlist_count).toBe(10);

      const mcpOutfits = await rpc('tools/call', { name: 'list_outfits', arguments: {} });
      expect(mcpOutfits.result.structuredContent.total).toBe(6);

      // get_item_image degrades honestly when demo item has no uploaded photo URL yet
      const ownedImgRes = await restHandler(
        new Request(
          'https://daywear.vercel.app/api/v1/items/demo-10-navy-down-puffer/image?kind=cutout&include_base64=true',
        ),
        'owner-local',
        'owner',
      );
      expect(ownedImgRes?.status).toBe(200);
      const ownedImg = await ownedImgRes!.json();
      expect(ownedImg.item_id).toBe('demo-10-navy-down-puffer');
      expect(ownedImg.category).toBe('outerwear');
      expect(ownedImg.image_available).toBe(false);
      expect(ownedImg.degraded).toBe(true);
      expect(ownedImg.base64).toBeUndefined();

      // render_outfit degrades honestly to placeholder swatch cards via MCP
      const renderedMcp = await rpc('tools/call', {
        name: 'render_outfit',
        arguments: { outfit_id: 'starter-city-casual', include_svg: true },
      });
      const renderedStruct = renderedMcp.result.structuredContent;
      assertValidPng(new Uint8Array(Buffer.from(renderedStruct.png_base64, 'base64')));
      expect(renderedStruct.rendered_with_images).toBe(false);
      expect(renderedStruct.placeholder_cards).toBe(true);
      expect(renderedStruct.missing_image_item_ids.length).toBeGreaterThanOrEqual(2);
      expect(renderedStruct.warning).toMatch(/placeholder/i);
      expect(renderedStruct.svg).toContain('Placeholder card');

      // render_outfit degrades honestly via REST JSON and raw PNG endpoints
      const restRenderJsonRes = await restHandler(
        new Request('https://daywear.vercel.app/api/v1/outfits/render', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ outfit_id: 'starter-city-casual' }),
        }),
        'owner-local',
        'owner',
      );
      expect(restRenderJsonRes?.status).toBe(200);
      const restRenderJson = await restRenderJsonRes!.json();
      assertValidPng(new Uint8Array(Buffer.from(restRenderJson.png_base64, 'base64')));
      expect(restRenderJson.rendered_with_images).toBe(false);
      expect(restRenderJson.placeholder_cards).toBe(true);
      expect(restRenderJson.warning).toMatch(/placeholder/i);

      const restRenderPngRes = await restHandler(
        new Request('https://daywear.vercel.app/api/v1/outfits/starter-city-casual/render'),
        'owner-local',
        'owner',
      );
      expect(restRenderPngRes?.status).toBe(200);
      expect(restRenderPngRes?.headers.get('content-type')).toBe('image/png');
      expect(restRenderPngRes?.headers.get('x-daywear-rendered-with-images')).toBe('false');
      expect(restRenderPngRes?.headers.get('x-daywear-placeholder-cards')).toBe('true');
      assertValidPng(new Uint8Array(await restRenderPngRes!.arrayBuffer()));
    } finally {
      await rm(emptyVercelRoot, { recursive: true, force: true });
    }
  });

  test('uses /tmp store path when VERCEL=1 and default localFilePath is omitted', async () => {
    const emptyVercelRoot = await mkdtemp(path.join(os.tmpdir(), 'daywear-vercel-tmp-'));
    const defaultTmpStore = '/tmp/daywear-platform-store.json';
    const hadExistingTmp = await access(defaultTmpStore).then(() => true, () => false);
    const previousTmpContent = hadExistingTmp ? await readFile(defaultTmpStore, 'utf8') : null;
    try {
      await rm(defaultTmpStore, { force: true });
      const store = createConfiguredPlatformStore({
        env: { VERCEL: '1' },
        repoRoot: emptyVercelRoot,
      });
      const state = await store.load('owner-local');
      expect(state.garments.filter(g => g.wardrobe_status === 'owned')).toHaveLength(18);
      expect(state.garments.filter(g => g.wardrobe_status === 'wishlist')).toHaveLength(10);
      expect(state.outfits).toHaveLength(6);
      await expect(access(defaultTmpStore)).resolves.toBeNull();
      await expect(
        access(path.join(emptyVercelRoot, '.local', 'daywear-platform-store.json')),
      ).rejects.toThrow();
    } finally {
      await rm(emptyVercelRoot, { recursive: true, force: true });
      if (hadExistingTmp && previousTmpContent !== null) {
        await writeFile(defaultTmpStore, previousTmpContent, 'utf8');
      } else {
        await rm(defaultTmpStore, { force: true });
      }
    }
  });

  test('bundles clean generic demo catalog with zero personal closet files', async () => {
    const owned = getBundledOwnedCatalog();
    const wishlist = getBundledWishlistCatalog();
    expect(owned).toHaveLength(BUNDLED_SEED_META.ownedCount);
    expect(wishlist).toHaveLength(BUNDLED_SEED_META.wishlistCount);
    expect(owned).toHaveLength(18);
    expect(wishlist).toHaveLength(10);

    const serialized = JSON.stringify({ owned, wishlist });
    expect(serialized).not.toMatch(/my-closet|josh/i);
    expect(owned.every(item => item.id.startsWith('demo-'))).toBe(true);
    expect(wishlist.every(item => item.id.startsWith('demo-wish-'))).toBe(true);

    await expect(access(path.join(process.cwd(), 'assets', 'my-closet'))).rejects.toThrow();
  });
});

async function listTsFilesRecursive(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await listTsFilesRecursive(fullPath)));
    } else if (entry.isFile() && /\.(?:ts|tsx|js|mjs)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

function extractRelativeSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  const patterns = [
    /(?:^|[\n;])\s*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]/g,
    /\bimport\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      specifiers.push(match[1]);
    }
  }
  return specifiers;
}

async function resolveSourceFile(fromFile: string, specifier: string): Promise<string | null> {
  const dir = path.dirname(fromFile);
  const candidates: string[] = [];
  if (specifier.endsWith('.js')) {
    const base = specifier.slice(0, -3);
    candidates.push(`${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.mjs`);
  } else if (specifier.endsWith('.mjs') || specifier.endsWith('.json')) {
    candidates.push(specifier);
  } else {
    candidates.push(`${specifier}.ts`, `${specifier}.tsx`, `${specifier}.js`, `${specifier}/index.ts`, `${specifier}/index.js`);
  }
  for (const candidate of candidates) {
    const full = path.resolve(dir, candidate);
    try {
      await access(full);
      return full;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

describe('Vercel Node ESM compatibility for api/ serverless functions', () => {
  test('every file reachable from api/ uses explicit extensions on all relative imports and exports', async () => {
    const repoRoot = process.cwd();
    const apiFiles = await listTsFilesRecursive(path.join(repoRoot, 'api'));
    expect(apiFiles.length).toBeGreaterThanOrEqual(6);

    const visited = new Set<string>();
    const queue = [...apiFiles];
    const violations: string[] = [];

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (visited.has(current)) continue;
      visited.add(current);

      const source = await readFile(current, 'utf8');
      for (const specifier of extractRelativeSpecifiers(source)) {
        if (!/\.(?:js|mjs|cjs|json)$/.test(specifier)) {
          violations.push(`${path.relative(repoRoot, current)} -> ${specifier}`);
        }
        const resolved = await resolveSourceFile(current, specifier);
        if (!resolved) {
          violations.push(`${path.relative(repoRoot, current)} -> unresolved ${specifier}`);
        } else if (!visited.has(resolved) && /\.(?:ts|tsx|js|mjs)$/.test(resolved)) {
          queue.push(resolved);
        }
      }
    }

    expect(visited.size).toBeGreaterThan(10);
    expect(violations).toEqual([]);
  });

  test('compiled api/ modules load and execute under real Node native ESM with VERCEL=1', async () => {
    const repoRoot = process.cwd();
    const apiFiles = (await listTsFilesRecursive(path.join(repoRoot, 'api'))).sort();
    const tmpOut = await mkdtemp(path.join(os.tmpdir(), 'daywear-node-esm-'));
    const emptyCwd = await mkdtemp(path.join(os.tmpdir(), 'daywear-node-cwd-'));
    const defaultTmpStore = '/tmp/daywear-platform-store.json';
    const hadExistingTmp = await access(defaultTmpStore).then(() => true, () => false);
    const previousTmpContent = hadExistingTmp ? await readFile(defaultTmpStore, 'utf8') : null;

    try {
      await rm(defaultTmpStore, { force: true });
      const tscBin = path.join(repoRoot, 'node_modules', '.bin', 'tsc');
      await execFileAsync(
        tscBin,
        [
          '--ignoreConfig',
          ...apiFiles,
          '--target',
          'ES2022',
          '--module',
          'NodeNext',
          '--moduleResolution',
          'NodeNext',
          '--types',
          'node',
          '--rootDir',
          repoRoot,
          '--outDir',
          tmpOut,
          '--skipLibCheck',
          '--esModuleInterop',
          '--resolveJsonModule',
        ],
        { cwd: repoRoot },
      );

      await symlink(path.join(repoRoot, 'node_modules'), path.join(tmpOut, 'node_modules'));
      await writeFile(path.join(tmpOut, 'package.json'), JSON.stringify({ type: 'module' }), 'utf8');

      const runnerScript = `
        import assert from 'node:assert/strict';
        import { generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
        import { pathToFileURL } from 'node:url';
        import { createClient } from '@supabase/supabase-js';

        assert.equal(typeof createClient, 'function');

        const base = ${JSON.stringify(tmpOut)};
        const load = async rel => (await import(pathToFileURL(base + '/' + rel).href)).default;

        const v1 = await load('api/v1.js');
        const agentMcp = await load('api/agent/mcp.js');
        const mcp = await load('api/mcp.js');
        const lookShare = await load('api/look-share.js');
        const productImport = await load('api/product-import.js');
        const tryOn = await load('api/try-on.js');

        for (const mod of [v1, agentMcp, mcp, lookShare, productImport, tryOn]) {
          assert.equal(typeof mod.fetch, 'function');
        }

        // Verify SupabasePlatformStore also instantiates cleanly in native Node ESM
        const storeMod = await import(pathToFileURL(base + '/platform/store.js').href);
        const sbStore = new storeMod.SupabasePlatformStore({
          url: 'https://example.supabase.co',
          key: 'test-anon-key',
        });
        assert.equal(typeof sbStore.load, 'function');

        // With VERCEL=1, unauthenticated requests to api/v1 and api/agent/mcp must return 401 with no closet data
        const unauthV1 = await v1.fetch(new Request('https://daywear.vercel.app/api/v1?__path=wardrobe/index'));
        assert.equal(unauthV1.status, 401);
        assert.equal(unauthV1.headers.get('cache-control'), 'no-store');
        const unauthV1Text = await unauthV1.text();
        assert.ok(!unauthV1Text.includes('owned_count'));

        const unauthMcp = await agentMcp.fetch(
          new Request('https://daywear.vercel.app/api/agent/mcp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
          }),
        );
        assert.equal(unauthMcp.status, 401);
        assert.match(unauthMcp.headers.get('www-authenticate') || '', /^Bearer\\b/i);
        assert.equal(unauthMcp.headers.get('cache-control'), 'no-store');

        // Agent API key works in native Node ESM
        const agentKeyRes = await v1.fetch(
          new Request('https://daywear.vercel.app/api/v1?__path=wardrobe/index', {
            headers: { 'X-Daywear-Api-Key': 'node-esm-agent-key-secret' },
          }),
        );
        assert.equal(agentKeyRes.status, 200);

        // Inject a test RSA keypair through platform/vercel-auth.js (no network) and sign an owner token
        const authMod = await import(pathToFileURL(base + '/platform/vercel-auth.js').href);
        const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
        const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
        authMod.setDefaultVercelAuthCertFetcherForTests(async () => ({
          certs: { 'node-esm-kid': publicPem },
          maxAgeSeconds: 3600,
        }));
        const nowSec = Math.floor(Date.now() / 1000);
        const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'node-esm-kid' })).toString('base64url');
        const payloadB64 = Buffer.from(JSON.stringify({
          aud: 'demo-firebase-project',
          iss: 'https://securetoken.google.com/demo-firebase-project',
          sub: 'owner-uid-esm',
          email: 'owner@example.com',
          email_verified: true,
          iat: nowSec - 10,
          exp: nowSec + 3600,
        })).toString('base64url');
        const sigB64 = cryptoSign('RSA-SHA256', Buffer.from(headerB64 + '.' + payloadB64, 'ascii'), privateKey).toString('base64url');
        const authHeaders = { Authorization: 'Bearer ' + headerB64 + '.' + payloadB64 + '.' + sigB64 };

        // Multi-segment & single-segment Vercel rewritten routes (authenticated owner)
        const idxRes = await v1.fetch(new Request('https://daywear.vercel.app/api/v1?__path=wardrobe/index', { headers: authHeaders }));
        assert.equal(idxRes.status, 200);
        const idx = await idxRes.json();
        assert.equal(idx.owned_count, 18);
        assert.equal(idx.wishlist_count, 10);

        const outfitsRes = await v1.fetch(new Request('https://daywear.vercel.app/api/v1?__path=outfits', { headers: authHeaders }));
        assert.equal(outfitsRes.status, 200);
        const outfits = await outfitsRes.json();
        assert.equal(outfits.total, 6);

        const gapsRes = await v1.fetch(new Request('https://daywear.vercel.app/api/v1?__path=gaps', { headers: authHeaders }));
        assert.equal(gapsRes.status, 200);
        const gaps = await gapsRes.json();
        assert.ok(gaps.gaps.length > 0);

        const itemImgRes = await v1.fetch(
          new Request('https://daywear.vercel.app/api/v1?__path=items/demo-10-navy-down-puffer/image&kind=cutout', { headers: authHeaders }),
        );
        assert.equal(itemImgRes.status, 200);
        const itemImg = await itemImgRes.json();
        assert.equal(itemImg.item_id, 'demo-10-navy-down-puffer');
        assert.equal(itemImg.degraded, true);

        const renderRes = await v1.fetch(
          new Request('https://daywear.vercel.app/api/v1?__path=outfits/starter-city-casual/render', { headers: authHeaders }),
        );
        assert.equal(renderRes.status, 200);
        assert.equal(renderRes.headers.get('content-type'), 'image/png');
        const pngBytes = new Uint8Array(await renderRes.arrayBuffer());
        assert.ok(pngBytes.byteLength > 200);
        assert.deepEqual([...pngBytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

        // POST /api/agent/mcp (authenticated owner)
        const mcpRes = await agentMcp.fetch(
          new Request('https://daywear.vercel.app/api/agent/mcp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
          }),
        );
        assert.equal(mcpRes.status, 200);
        const mcpBody = await mcpRes.json();
        assert.equal(mcpBody.result.tools.length, 23);

        const mcpIdxRes = await agentMcp.fetch(
          new Request('https://daywear.vercel.app/api/agent/mcp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 2,
              method: 'tools/call',
              params: { name: 'get_wardrobe_index', arguments: {} },
            }),
          }),
        );
        assert.equal(mcpIdxRes.status, 200);
        const mcpIdxBody = await mcpIdxRes.json();
        assert.equal(mcpIdxBody.result.structuredContent.owned_count, 18);

        console.log(JSON.stringify({ ok: true, owned: idx.owned_count, outfits: outfits.total, tools: mcpBody.result.tools.length }));
      `;

      const runnerPath = path.join(tmpOut, 'verify-node-esm.mjs');
      await writeFile(runnerPath, runnerScript, 'utf8');
      const { stdout } = await execFileAsync('node', [runnerPath], {
        cwd: emptyCwd,
        env: {
          ...process.env,
          VERCEL: '1',
          DAYWEAR_OWNER_EMAIL: 'owner@example.com',
          DAYWEAR_AGENT_API_KEY: 'node-esm-agent-key-secret',
          DAYWEAR_FIREBASE_PROJECT_ID: 'demo-firebase-project',
          SUPABASE_URL: '',
          SUPABASE_SERVICE_ROLE_KEY: '',
          SUPABASE_ANON_KEY: '',
        },
      });
      const parsed = JSON.parse(stdout.trim());
      expect(parsed).toEqual({ ok: true, owned: 18, outfits: 6, tools: 23 });
    } finally {
      await rm(tmpOut, { recursive: true, force: true });
      await rm(emptyCwd, { recursive: true, force: true });
      if (hadExistingTmp && previousTmpContent !== null) {
        await writeFile(defaultTmpStore, previousTmpContent, 'utf8');
      } else {
        await rm(defaultTmpStore, { force: true });
      }
    }
  });
});
