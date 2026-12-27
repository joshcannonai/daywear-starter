import { afterEach, expect, test } from 'bun:test';
import { registerTools } from '@nekuda/webmcp-sdk';
import { createDemoStore } from '../src/lib/useDemo';
import { activateWardrobePageTools, wardrobePageTools, type PageToolContext } from '../src/lib/wardrobe-page-tools';
import type { DemoController } from '../src/lib/demo-types';
import { trustedToolParent } from '../src/lib/webmcp-runtime';

let release: (() => void) | undefined;
afterEach(() => { release?.(); release = undefined; });
function fixture() {
  const store = createDemoStore(undefined, { createID: () => 'page-test-fit' }, true);
  const effects: string[] = [];
  const context = (): PageToolContext => ({ demo: { ...store.getSnapshot(), ...store.actions, allGarments: store.getSnapshot().garments } as DemoController, scope: 'sample', ready: true, cloudEnabled: false, showWardrobe: () => effects.push('wardrobe'), showFit: () => effects.push('fit'), showSavedFits: () => effects.push('saved'), inspect: piece => effects.push(`inspect:${piece.id}`) });
  release = activateWardrobePageTools(context);
  const call = (name: string, args: Record<string, unknown> = {}) => wardrobePageTools.find(tool => tool.name === name)!.execute(args);
  return { store, effects, call, context };
}
test('all seven tools keep stable identity, closed schemas and no dangerous operations', () => {
  expect(wardrobePageTools).toHaveLength(7);
  expect(new Set(wardrobePageTools.map(tool => tool.stableKey)).size).toBe(7);
  for (const tool of wardrobePageTools) {
    expect(tool.inputSchema?.additionalProperties).toBe(false);
    expect(tool.annotations?.untrustedContentHint).toBe(true);
    expect(tool.name).not.toMatch(/delete|reset|generate|sign.?in/);
  }
});
test('search clears old category refinements and updates real store filters', () => {
  const { store, call, effects } = fixture();
  store.actions.toggleCategory('Shoes');
  const result = call('daywear_search_pieces', { category: 'Tops', query: 'cream', ownership: 'all' }) as { total: number };
  expect(result.total).toBeGreaterThan(0);
  expect(store.getSnapshot().selectedCategories).toEqual(['Tops']);
  expect(store.getSnapshot().query).toBe('cream');
  expect(store.getSnapshot().wardrobeFilter).toBe('all');
  expect(effects).toEqual(['wardrobe']);
});
test('bad search arguments leave visible state unchanged', () => {
  const { store, call } = fixture(); const before = store.getSnapshot();
  for (const args of [{ limit: 0 }, { category: 'Secret' }, { ownership: 'other' }, { query: 5 }, { uid: 'other' }, { ownership: ['owned'] }, { category: ['Tops'] }]) expect(() => call('daywear_search_pieces', args)).toThrow();
  expect(store.getSnapshot()).toBe(before);
});
test('piece inspection returns bounded metadata without original recording evidence or unrelated images', () => {
  const { store, call, effects } = fixture(); const piece = store.getSnapshot().garments[0];
  const result = call('daywear_inspect_piece', { id: piece.id });
  expect(effects).toEqual([`inspect:${piece.id}`]);
  expect(JSON.stringify(result)).not.toContain('videoEvidence');
  expect(JSON.stringify(result)).not.toContain('originalImages');
  expect(() => call('daywear_inspect_piece', { id: 'missing' })).toThrow();
});
test('building a fit preserves requested multi-layer choices and validates every ID before changing selection', () => {
  const { store, call, effects } = fixture(); const pieces = store.getSnapshot().garments;
  const ids = pieces.slice(0, 3).map(piece => piece.id);
  call('daywear_build_fit', { itemIds: ids });
  expect(store.getSnapshot().selectedIds).toEqual(ids);
  const before = store.getSnapshot();
  expect(() => call('daywear_build_fit', { itemIds: [ids[0], 'gone'] })).toThrow();
  expect(() => call('daywear_build_fit', { itemIds: [ids[0], ids[0]] })).toThrow();
  expect(store.getSnapshot()).toBe(before);
  expect(effects).toEqual(['fit']);
});
test('read fit and empty saved results explain the current state', () => {
  const { call, effects } = fixture();
  expect(call('daywear_get_current_fit')).toMatchObject({ itemIds: [], note: 'Your Fit is empty.' });
  expect(call('daywear_list_saved_fits', { query: 'no-such-fit' })).toMatchObject({ total: 0, note: 'No saved fits match.' });
  expect(effects).toEqual(['fit', 'saved']);
});
test('save persists through the real controller once, retains snapshots and reports queued durability honestly', async () => {
  const { store, call } = fixture(); const beforePieces = structuredClone(store.getSnapshot().garments);
  const ids = beforePieces.slice(0, 2).map(piece => piece.id);
  call('daywear_build_fit', { itemIds: ids });
  const result = await call('daywear_save_current_fit', { name: 'Agent reviewed fit' });
  expect(result).toMatchObject({ id: 'page-test-fit', name: 'Agent reviewed fit', itemIds: ids, generated: false });
  expect(JSON.stringify(result)).toContain('queued');
  await call('daywear_save_current_fit', { name: 'Repeated request' });
  expect(store.getSnapshot().looks).toHaveLength(1);
  expect(store.getSnapshot().looks[0].pieces).toHaveLength(2);
  expect(store.getSnapshot().garments).toEqual(beforePieces);
  expect(store.getSnapshot().job).toBeNull();
});
test('save rejects empty selection and malformed names without adding fits', async () => {
  const { store, call } = fixture();
  await expect(call('daywear_save_current_fit', { name: 'Empty' })).rejects.toThrow();
  await expect(call('daywear_save_current_fit', { name: ' ' })).rejects.toThrow();
  expect(store.getSnapshot().looks).toHaveLength(0);
});
test('open saved fit recovers available piece snapshots and never edits the saved fit', async () => {
  const { store, call, effects } = fixture(); const id = store.getSnapshot().garments[0].id;
  call('daywear_build_fit', { itemIds: [id] }); await call('daywear_save_current_fit', { name: 'Reopen' });
  const fits = structuredClone(store.getSnapshot().looks);
  store.actions.selectPieces([]);
  call('daywear_open_saved_fit', { id: 'page-test-fit' });
  expect(store.getSnapshot().selectedIds).toEqual([id]);
  expect(store.getSnapshot().looks).toEqual(fits);
  expect(effects.at(-1)).toBe('fit');
});
test('unmount denies stale tool calls and an older cleanup cannot deactivate a newer account', () => {
  const first = fixture(); const firstRelease = release!;
  const second = fixture(); firstRelease();
  expect(second.call('daywear_get_current_fit')).toMatchObject({ itemIds: [] });
  release!(); release = undefined;
  expect(() => first.call('daywear_get_current_fit')).toThrow('not ready');
});
test('SDK registration invokes the real tools and abort removes every registration', async () => {
  const { store } = fixture(); const registered = new Map<string, { execute: (input: Record<string, unknown>) => Promise<unknown> }>();
  const registration = registerTools(wardrobePageTools, { telemetry: false, modelContext: { async registerTool(tool, options) { registered.set(tool.name, tool); options?.signal?.addEventListener('abort', () => registered.delete(tool.name)); } } });
  expect((await registration.ready).every(result => result.state === 'registered')).toBe(true);
  expect(registered.size).toBe(7);
  await registered.get('daywear_search_pieces')!.execute({ category: 'Shoes' });
  expect(store.getSnapshot().selectedCategories).toEqual(['Shoes']);
  registration.unregister(); expect(registered.size).toBe(0);
});
test('unsupported browsers no-op rather than breaking the human app', async () => {
  const registration = registerTools(wardrobePageTools, { telemetry: false });
  expect((await registration.ready).every(result => result.state === 'unsupported')).toBe(true);
  registration.unregister();
});
test('embedded tools expose only an exact trusted OpenAI parent and telemetry is disabled before SDK startup', () => {
  expect(trustedToolParent('https://chatgpt.com/plugins', true)).toEqual(['https://chatgpt.com']);
  expect(trustedToolParent('https://mcp-app-example.web-sandbox.oaiusercontent.com/', true)).toEqual([]);
  for (const referrer of ['https://evil.example/', 'http://chatgpt.com/', 'https://chatgpt.com.evil.example/', 'https://web-sandbox.oaiusercontent.com.evil.example/', 'https://user@chatgpt.com/', 'invalid']) expect(trustedToolParent(referrer, true)).toEqual([]);
  expect(trustedToolParent('https://chatgpt.com/', false)).toEqual([]);
  expect((globalThis as typeof globalThis & {__WEBMCP_TELEMETRY__?:boolean}).__WEBMCP_TELEMETRY__).toBe(false);
});
