import { expect, test } from 'bun:test';
import { packLocalValue, unpackLocalValue } from '../src/lib/local-persistence';
import { createDemoStore } from '../src/lib/useDemo';

test('blob images survive serialization with shared URL references restored once', async () => {
  const blob = new Blob(['pixels'], { type: 'image/png' });
  let reads = 0;
  const packed = await packLocalValue({ garment: { image: 'blob:front' }, look: { image: 'blob:front' }, sample: '/demo/tee.png' }, async () => { reads++; return blob; });
  let created = 0;
  const restored = unpackLocalValue<{ garment: { image: string }; look: { image: string }; sample: string }>(packed, () => `blob:restored-${++created}`);
  expect(reads).toBe(1);
  expect(created).toBe(1);
  expect(restored.value.garment.image).toBe(restored.value.look.image);
  expect(restored.value.sample).toBe('/demo/tee.png');
  expect(await packed.blobs['blob:front'].text()).toBe('pixels');
});

test('missing blob fails restoration instead of returning a broken saved image', () => {
  expect(() => unpackLocalValue({ version: 1, value: { __daywearBlob: 'missing' }, blobs: {} })).toThrow('missing');
});

test('free saved looks retain piece snapshots, load, rename and remove without generation', () => {
  const store = createDemoStore(undefined, {}, true);
  store.actions.toggleGarment('blue-tee');
  store.actions.saveLook('Everyday');
  const saved = store.getSnapshot().looks[0];
  expect(saved.source).toBe('saved');
  expect(saved.frames).toBeUndefined();
  expect(saved.pieces?.[0].material).toBe('Cotton');
  store.actions.updateGarment('blue-tee', { material: 'Linen' });
  expect(saved.pieces?.[0].material).toBe('Cotton');
  store.actions.toggleGarment('white-tee');
  store.actions.loadLook(saved.id);
  expect(store.getSnapshot().selectedIds).toEqual(['blue-tee']);
  store.actions.updateLook(saved.id, { name: 'Daily', feedback: 'garment' });
  expect(store.getSnapshot().looks[0].name).toBe('Daily');
  expect(store.getSnapshot().looks[0].feedback).toBe('garment');
  store.actions.loadSample();
  expect(store.getSnapshot().looks).toHaveLength(1);
  store.actions.removeLook(saved.id);
  expect(store.getSnapshot().looks).toHaveLength(0);
  store.dispose();
});

test('restored library keeps generated views and angle updates through future saves', async () => {
  let i = 0;
  const first = createDemoStore(undefined, { createURL: () => `blob:generated-${++i}` }, true);
  first.actions.toggleGarment('blue-tee');
  first.actions.recordGeneratedFrame('fit-key', ['blue-tee'], 0, new Blob(['view'], { type: 'image/png' }));
  first.actions.updateGarment('blue-tee', { angleImages: { 1: 'data:image/png;base64,YQ==' } });
  const packed = await packLocalValue(first.getSnapshot(), async () => new Blob(['view'], { type: 'image/png' }));
  const restored = unpackLocalValue<ReturnType<typeof first.getSnapshot>>(packed, () => 'blob:restored');
  const second = createDemoStore();
  second.restore(restored.value, restored.urls);
  expect(second.getSnapshot().looks[0].frames?.[0].url).toBe('blob:restored');
  expect(second.getSnapshot().garments.find(piece => piece.id === 'blue-tee')?.angleImages?.[1]).toBe('data:image/png;base64,YQ==');
  second.actions.saveLook('Another');
  expect(new Set(second.getSnapshot().looks.map(look => look.id)).size).toBe(2);
  first.dispose(); second.dispose();
});

test('inspiration frames persist without adding pretend pieces or changing selection', async () => {
  let n = 0;
  const store = createDemoStore(undefined, { createURL: () => `blob:inspired-${++n}` }, true);
  store.actions.toggleGarment('blue-tee');
  const beforeCount = store.getSnapshot().garments.length;
  const source = 'data:image/png;base64,YQ==';
  const frame = new Blob(['view'], { type: 'image/png' });
  store.actions.recordInspiredFrame('inspired', source, 0, frame, 'person-one');
  store.actions.recordInspiredFrame('inspired', source, 4, frame, 'person-one');
  store.actions.recordInspiredFrame('inspired', source, 4, frame, 'person-one');
  store.actions.recordInspiredFrame('inspired', source, 1, frame, 'person-two');
  const look = store.getSnapshot().looks[0];
  expect(look.frames?.map(item => item.angle)).toEqual([0, 4]);
  expect(look.itemIds).toEqual([]);
  expect(look.pieces?.[0].name).toBe('Inspired outfit');
  expect(look.inspirationImage).toBe(source);
  store.actions.loadLook(look.id);
  expect(store.getSnapshot().garments).toHaveLength(beforeCount);
  expect(store.getSnapshot().selectedIds).toEqual(['blue-tee']);
  const packed = await packLocalValue(store.getSnapshot(), async () => frame);
  const restored = unpackLocalValue<ReturnType<typeof store.getSnapshot>>(packed, () => `blob:restored-${++n}`);
  expect(restored.value.looks[0].frames).toHaveLength(2);
  expect(restored.value.looks[0].inspirationImage).toBe(source);
  store.dispose();
});

test('restored saved-piece snapshot shares the current garment image URL', async () => {
  const store = createDemoStore(undefined, { createID: () => 'uploaded' });
  store.actions.addPhotoGarment({ name: 'Tee', image: 'blob:garment-front', backImage: 'blob:garment-back', category: 'Tops', subtype: 'Tee', color: 'White', material: 'Cotton' });
  store.actions.toggleGarment('uploaded');
  store.actions.saveLook('Snapshot');
  const packed = await packLocalValue(store.getSnapshot(), async () => new Blob(['pixels'], { type: 'image/png' }));
  let count = 0;
  const restored = unpackLocalValue<ReturnType<typeof store.getSnapshot>>(packed, () => `blob:restored-${++count}`);
  expect(restored.value.looks[0].pieces?.[0].image).toBe(restored.value.garments[0].image);
  expect(restored.value.looks[0].pieces?.[0].backImage).toBe(restored.value.garments[0].backImage);
  expect(count).toBe(2);
  store.dispose();
});


test('local angle refresh preserves user edits and survives a later catalog merge', () => {
  const store = createDemoStore(undefined, {}, true);
  const original = { ...store.getSnapshot().garments[0], id: 'local-angle-test', source: 'link' as const };
  store.mergeLocalGarments([original]);
  store.actions.updateGarment(original.id, { size: 'XL', material: 'My correction' });
  store.mergeLocalGarments([{ ...original, angleImages: { 0: '/api/local-closet/generated/test/0', 7: '/api/local-closet/generated/test/7' }, estimatedAngles: true }]);
  store.mergeLocalGarments([original]);
  const piece = store.getSnapshot().garments.find(item => item.id === original.id)!;
  expect(piece.size).toBe('XL');
  expect(piece.material).toBe('My correction');
  expect(piece.angleImages?.[7]).toBe('/api/local-closet/generated/test/7');
  expect(piece.estimatedAngles).toBe(true);
  store.dispose();
});
