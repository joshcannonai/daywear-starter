import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import {
  type OutfitWidgetPayload,
  normalizeWidgetImageUrl,
  parseOutfitWidgetPayload,
  resolveGarmentViews,
} from '../platform/outfit-widget-data';
import { DaywearPlatformService } from '../platform/service';
import { LocalPlatformStore } from '../platform/store';
import {
  DAYWEAR_ORIGIN,
  DAYWEAR_RESOURCE,
  OUTFIT_WIDGET_META_KEY,
  OUTFIT_WIDGET_RESOURCE,
  createDaywearMcpHandler,
  outfitWidgetHtml,
  outfitWidgetResourceDomains,
} from '../server/daywear-mcp';
import { outfitWidgetRuntime } from '../server/outfit-widget-runtime';
import {
  SPIN_TUNING,
  frameIndexForAngle,
  isBackFacing,
  nearestDetent,
  releaseTarget,
  stepSpin,
} from '../src/outfit-widget/spin-physics';

const TEST_SECRET = 'test-fixture-signing-key-local-only';
const MIME = 'text/html;profile=mcp-app';

function createHandler(options: { authorize?: Parameters<typeof createDaywearMcpHandler>[0]['authorize']; includeOpenDaywear?: boolean } = {}) {
  const store = new LocalPlatformStore({ seedFromCatalogs: true });
  const service = new DaywearPlatformService({ store, env: { DAYWEAR_SHARE_SIGNING_SECRET: TEST_SECRET } });
  const handler = createDaywearMcpHandler({
    platform: service,
    accountId: 'owner-widget-test',
    includeOpenDaywear: options.includeOpenDaywear ?? true,
    ...(options.authorize ? { authorize: options.authorize } : {}),
  });
  const rpc = async (method: string, params: Record<string, unknown> = {}) => {
    const response = await handler(
      new Request('https://daywear.vercel.app/api/agent/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://chatgpt.com' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }),
    );
    return { status: response.status, body: response.status === 200 ? await response.json() : null };
  };
  return { rpc, service };
}

describe('outfit widget data contract', () => {
  test('reads 8-frame, 16-frame, back and front views from garment view maps', () => {
    const eight = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`angle_${i}`, `https://cdn.example.com/a${i}.png`]));
    const v8 = resolveGarmentViews({ views: eight, back_cutout_url: null }, null);
    expect(v8.front).toBe('https://cdn.example.com/a0.png');
    expect(v8.back).toBe('https://cdn.example.com/a4.png');
    expect(v8.frames).toHaveLength(8);

    const sixteen = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`angle_${i}`, `/r/${i}.png`]));
    const v16 = resolveGarmentViews({ views: sixteen }, '/cutout.png', DAYWEAR_ORIGIN);
    expect(v16.front).toBe(`${DAYWEAR_ORIGIN}/cutout.png`);
    expect(v16.back).toBe(`${DAYWEAR_ORIGIN}/r/8.png`);
    expect(v16.frames?.[15]).toBe(`${DAYWEAR_ORIGIN}/r/15.png`);

    const rotation16 = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`rotation16_${i}`, `https://cdn.example.com/s${i}.webp`]));
    expect(resolveGarmentViews({ views: { ...rotation16, angle_0: 'https://cdn.example.com/f.png' } }, null).frames).toHaveLength(16);

    const frontBack = resolveGarmentViews({ views: { angle_0: 'https://cdn.example.com/f.png', angle_4: 'https://cdn.example.com/b.png' } }, null);
    expect(frontBack).toEqual({ front: 'https://cdn.example.com/f.png', back: 'https://cdn.example.com/b.png', frames: null });

    const frontOnly = resolveGarmentViews({ views: {}, back_cutout_url: null }, 'https://cdn.example.com/only.png');
    expect(frontOnly.back).toBeNull();
    expect(frontOnly.frames).toBeNull();

    const partial = resolveGarmentViews({ views: { angle_0: '/a.png', angle_1: '/b.png', angle_4: '/c.png' } }, null);
    expect(partial.frames).toBeNull();

    const packed = resolveGarmentViews({
      views: { angles8: JSON.stringify(Array.from({ length: 8 }, (_, i) => `https://cdn.example.com/pack${i}.webp`)) },
    }, null);
    expect(packed.frames).toHaveLength(8);
    expect(packed.front).toBe('https://cdn.example.com/pack0.webp');
    expect(packed.back).toBe('https://cdn.example.com/pack4.webp');
  });

  test('only keeps https and root-relative image URLs', () => {
    expect(normalizeWidgetImageUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeWidgetImageUrl('http://insecure.example.com/a.png')).toBeNull();
    expect(normalizeWidgetImageUrl('//evil.example.com/a.png')).toBeNull();
    expect(normalizeWidgetImageUrl('asset:private/a.png')).toBeNull();
    expect(normalizeWidgetImageUrl('/demo/a.png', 'https://daywear.vercel.app/')).toBe('https://daywear.vercel.app/demo/a.png');

    const payload = parseOutfitWidgetPayload({
      version: 1,
      title: 'Fit',
      looks: [{ title: 'Fit', item_ids: ['a', 'ghost'], open_url: 'javascript:alert(1)' }],
      pieces: {
        a: { name: 'Tee', slot: 'top', front: 'javascript:alert(1)', back: 'https://cdn.example.com/b.png', frames: ['https://x.example/1.png'] },
        bad: { name: 'Nope', slot: 'wings' },
      },
      alternatives: { top: ['a', 'bad'] },
    });
    expect(payload).not.toBeNull();
    expect(payload!.looks[0]).toEqual({ title: 'Fit', item_ids: ['a'] });
    expect(payload!.pieces.a.front).toBeNull();
    expect(payload!.pieces.a.back).toBe('https://cdn.example.com/b.png');
    expect(payload!.pieces.a.frames).toBeNull();
    expect(payload!.pieces.bad).toBeUndefined();
    expect(payload!.alternatives.top).toEqual(['a']);
    expect(parseOutfitWidgetPayload({ version: 2, title: 'x', looks: [], pieces: {} })).toBeNull();
  });
});

describe('spin physics', () => {
  test('detents, face swap and frame indices', () => {
    expect(nearestDetent(80)).toBe(0);
    expect(nearestDetent(100)).toBe(180);
    expect(nearestDetent(-260)).toBe(-180);
    expect(isBackFacing(89)).toBe(false);
    expect(isBackFacing(91)).toBe(true);
    expect(isBackFacing(-91)).toBe(true);
    expect(isBackFacing(269)).toBe(true);
    expect(frameIndexForAngle(0, 8)).toBe(0);
    expect(frameIndexForAngle(180, 8)).toBe(4);
    expect(frameIndexForAngle(-45, 8)).toBe(7);
    expect(frameIndexForAngle(22.5, 16)).toBe(1);
    expect(frameIndexForAngle(359, 16)).toBe(0);
  });

  test('a released spin coasts with inertia and settles on a detent', () => {
    expect(releaseTarget(150, 0)).toBe(180);
    expect(releaseTarget(10, 700)).toBe(180);
    expect(releaseTarget(90, 0)).toBeNull();

    // A flick that projects near the back snaps to it with the spring carrying the momentum.
    let state = { angle: 20, velocity: 560, target: releaseTarget(20, 560) };
    expect(state.target).toBe(180);
    let resting = false;
    for (let i = 0; i < 600 && !resting; i++) ({ state, resting } = stepSpin(state, 1 / 60));
    expect(resting).toBe(true);
    expect(state.angle).toBe(180);

    // A flick that lands far from a detent coasts to rest at a side angle.
    let coast = { angle: 20, velocity: 900, target: releaseTarget(20, 900) };
    expect(coast.target).toBeNull();
    resting = false;
    for (let i = 0; i < 600 && !resting; i++) ({ state: coast, resting } = stepSpin(coast, 1 / 60));
    expect(resting).toBe(true);
    expect(coast.angle).toBeGreaterThan(200);
    expect(coast.velocity).toBe(0);

    let spring = { angle: 160, velocity: 0, target: 180 as number | null };
    let maxAngle = 0;
    for (let i = 0; i < 600; i++) {
      const r = stepSpin(spring, 1 / 60);
      spring = r.state;
      maxAngle = Math.max(maxAngle, spring.angle);
      if (r.resting) break;
    }
    expect(spring.angle).toBe(180);
    expect(maxAngle - 180).toBeLessThan(SPIN_TUNING.snapRange);
  });
});

describe('ChatGPT / MCP Apps outfit widget resource', () => {
  test('lists and reads both UI resources with the MCP App MIME type and widget CSP', async () => {
    const { rpc } = createHandler();
    const list = await rpc('resources/list');
    const resources = list.body.result.resources as { uri: string; mimeType: string }[];
    expect(resources.map(r => r.uri)).toEqual([DAYWEAR_RESOURCE, OUTFIT_WIDGET_RESOURCE]);
    expect(resources.every(r => r.mimeType === MIME)).toBe(true);

    const read = await rpc('resources/read', { uri: OUTFIT_WIDGET_RESOURCE });
    const content = read.body.result.contents[0];
    expect(content.uri).toBe(OUTFIT_WIDGET_RESOURCE);
    expect(content.mimeType).toBe(MIME);
    expect(content.text).toBe(outfitWidgetHtml);
    expect(content.text).toContain(outfitWidgetRuntime);
    expect(content.text).toContain('<div id="root"></div>');
    const domains = content._meta.ui.csp.resourceDomains as string[];
    expect(domains).toContain(DAYWEAR_ORIGIN);
    expect(domains.some(d => d.includes('supabase.co'))).toBe(true);
    expect(content._meta.ui.csp.connectDomains).toEqual([]);
    expect(content._meta['openai/widgetCSP'].resource_domains).toEqual(domains);
    expect(content._meta['openai/widgetDomain']).toBe(DAYWEAR_ORIGIN);

    expect((await rpc('resources/read', { uri: 'ui://daywear/outfit-widget-v0' })).body.error.code).toBe(-32002);
    expect((await rpc('resources/read', { uri: DAYWEAR_RESOURCE })).body.result.contents[0].uri).toBe(DAYWEAR_RESOURCE);
  });

  test('scopes image CSP to the configured Supabase project', () => {
    expect(outfitWidgetResourceDomains({ SUPABASE_URL: 'https://abcd1234.supabase.co/' })).toEqual([DAYWEAR_ORIGIN, 'https://abcd1234.supabase.co']);
    expect(outfitWidgetResourceDomains({})).toEqual([DAYWEAR_ORIGIN, 'https://*.supabase.co']);
    expect(outfitWidgetResourceDomains({ SUPABASE_URL: 'not a url' })).toEqual([DAYWEAR_ORIGIN, 'https://*.supabase.co']);
  });

  test('attaches the output template only to suggest_outfits and render_outfit, keeping OAuth metadata', async () => {
    const { rpc } = createHandler();
    const tools = (await rpc('tools/list')).body.result.tools as { name: string; _meta: Record<string, unknown> }[];
    for (const name of ['suggest_outfits', 'render_outfit']) {
      const tool = tools.find(t => t.name === name)!;
      expect(tool._meta['openai/outputTemplate']).toBe(OUTFIT_WIDGET_RESOURCE);
      expect((tool._meta.ui as { resourceUri: string }).resourceUri).toBe(OUTFIT_WIDGET_RESOURCE);
      expect(tool._meta['openai/widgetAccessible']).toBe(true);
      expect(tool._meta.securitySchemes).toEqual([{ type: 'oauth2', scopes: ['daywear.read'] }]);
    }
    expect(tools.find(t => t.name === 'open_daywear')!._meta['openai/outputTemplate']).toBe(DAYWEAR_RESOURCE);
    for (const tool of tools.filter(t => !['suggest_outfits', 'render_outfit', 'open_daywear'].includes(t.name))) {
      expect(tool._meta['openai/outputTemplate']).toBeUndefined();
      expect(tool._meta.ui).toBeUndefined();
    }
  });

  test('tool results keep the PNG and signed open_url and add a model-hidden widget payload', async () => {
    const { rpc } = createHandler();
    const suggest = await rpc('tools/call', {
      name: 'suggest_outfits',
      arguments: { weather: { low_f: 58, high_f: 70, conditions: ['partly cloudy'] }, occasion: 'casual', place: 'Sample city', count: 2 },
    });
    const suggestResult = suggest.body.result;
    expect(suggestResult.structuredContent.suggestions).toHaveLength(2);
    expect(suggestResult.structuredContent.suggestions[0].open_url).toMatch(/^https:\/\/daywear\.vercel\.app\/o\//);
    const suggestWidget = parseOutfitWidgetPayload(suggestResult._meta[OUTFIT_WIDGET_META_KEY]) as OutfitWidgetPayload;
    expect(suggestWidget).not.toBeNull();
    expect(suggestWidget.looks).toHaveLength(2);
    expect(suggestWidget.looks[0].item_ids).toEqual(suggestResult.structuredContent.suggestions[0].itemIds);
    expect(suggestWidget.looks[0].open_url).toBe(suggestResult.structuredContent.suggestions[0].open_url);
    expect(suggestWidget.place).toBe('Sample city');
    expect(suggestWidget.alternatives.bottom.length).toBeGreaterThan(1);
    expect(JSON.stringify(suggestResult.structuredContent)).not.toContain('"alternatives"');

    const itemIds = suggestResult.structuredContent.suggestions[0].itemIds as string[];
    const render = await rpc('tools/call', { name: 'render_outfit', arguments: { item_ids: itemIds, title: 'Widget Fit' } });
    const renderResult = render.body.result;
    expect(renderResult.structuredContent.png_base64.length).toBeGreaterThan(100);
    expect(renderResult.structuredContent.open_url).toMatch(/^https:\/\/daywear\.vercel\.app\/o\//);
    const renderWidget = parseOutfitWidgetPayload(renderResult._meta[OUTFIT_WIDGET_META_KEY]) as OutfitWidgetPayload;
    expect(renderWidget.looks).toEqual([{ title: 'Widget Fit', item_ids: itemIds, open_url: renderResult.structuredContent.open_url }]);
    for (const id of itemIds) expect(renderWidget.pieces[id]).toBeDefined();

    const other = await rpc('tools/call', { name: 'get_style_profile', arguments: {} });
    expect(other.body.result._meta).toBeUndefined();
  }, 20_000);

  test('auth is enforced before resources and tools; private handler exposes no UI resources', async () => {
    const { rpc } = createHandler({ authorize: async () => ({ ok: false, status: 401, error: 'Missing credentials' }) });
    expect((await rpc('resources/read', { uri: OUTFIT_WIDGET_RESOURCE })).status).toBe(401);
    expect((await rpc('resources/list')).status).toBe(401);
    expect((await rpc('tools/call', { name: 'suggest_outfits', arguments: {} })).status).toBe(401);

    const privateOnly = createHandler({ includeOpenDaywear: false });
    expect((await privateOnly.rpc('resources/list')).body.result.resources).toEqual([]);
    expect((await privateOnly.rpc('resources/read', { uri: OUTFIT_WIDGET_RESOURCE })).body.error.code).toBe(-32002);
  });

  test('committed widget runtime matches its sources', () => {
    const check = Bun.spawnSync({
      cmd: [process.execPath, join(import.meta.dir, '../scripts/build-outfit-widget.ts'), '--check'],
      stdout: 'pipe',
      stderr: 'pipe',
    });
    expect(check.stderr.toString()).toBe('');
    expect(check.exitCode).toBe(0);
    expect(outfitWidgetRuntime).not.toContain('</script');
    expect(outfitWidgetRuntime).toContain('ui/initialize');
    expect(outfitWidgetRuntime).toContain('ui/notifications/tool-result');
  });
});
