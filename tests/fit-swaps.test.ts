import { expect, test } from 'bun:test';
import type { Garment } from '../src/lib/demo-types';
import { createDemoStore } from '../src/lib/useDemo';
import { replaceFitPiece, targetedSwapOptions } from '../src/lib/fit-swaps';

const piece = (id: string, category: Garment['category'], extra: Partial<Garment> = {}): Garment => ({ id, category, name: `${id} shirt`, subtype: 'Shirt', color: 'White', material: 'Cotton', image: `asset:${id}`, source: 'photo', ...extra });
const top = piece('top', 'Tops'), trousers = piece('trousers', 'Bottoms'), layer = piece('layer', 'Layers');
const alternative = piece('alternative', 'Tops'), wishlist = piece('wishlist', 'Tops', { wardrobeStatus: 'wishlist' });

test('targeted swaps only offer unselected alternatives for the selected category', () => {
  const secondTop = piece('second-top', 'Tops');
  const selected = [top, secondTop, trousers];
  const wardrobe = [...selected, alternative, wishlist, piece('other-bottoms', 'Bottoms'), piece('sample-top', 'Tops', { source: 'sample' })];
  expect(targetedSwapOptions(selected, wardrobe, top.id).map(option => option.piece.id)).toEqual(['alternative']);
  expect(targetedSwapOptions(selected, wardrobe, top.id)[0].replaced?.id).toBe(top.id);
  expect(targetedSwapOptions(selected, wardrobe, top.id, true).map(option => option.piece.id).sort()).toEqual(['alternative', 'wishlist']);
  expect(targetedSwapOptions(selected, wardrobe, 'missing')).toEqual([]);
  expect(targetedSwapOptions([], wardrobe, top.id)).toEqual([]);
  expect(targetedSwapOptions(selected, wardrobe.filter(piece => piece.id !== top.id), top.id)).toEqual([]);
});

test('targeted alternatives stay bounded and work for the sample-only wardrobe', () => {
  const sample = piece('sample', 'Tops', { source: 'sample' });
  const alternatives = Array.from({ length: 6 }, (_, i) => piece(`sample-${i}`, 'Tops', { source: 'sample' }));
  expect(targetedSwapOptions([sample], [sample, ...alternatives], sample.id)).toHaveLength(3);
});

test('replacing a specific piece keeps every other selected piece and its order', () => {
  const anotherLayer = piece('another-layer', 'Layers');
  const replacementLayer = piece('replacement-layer', 'Layers');
  const wardrobe = [top, trousers, layer, anotherLayer, replacementLayer];
  const before = [trousers.id, layer.id, top.id, anotherLayer.id];
  const after = replaceFitPiece(before, wardrobe, layer.id, replacementLayer.id);
  expect(after).toEqual([trousers.id, replacementLayer.id, top.id, anotherLayer.id]);
  expect(before).toEqual([trousers.id, layer.id, top.id, anotherLayer.id]);
  expect(replaceFitPiece(after, wardrobe, replacementLayer.id, layer.id)).toEqual(before);
});

test('invalid and stale replacement requests preserve selection', () => {
  const wardrobe = [top, trousers, alternative, wishlist, piece('sample', 'Tops', { source: 'sample' })];
  const selected = [top.id, trousers.id];
  for (const [target, replacement] of [['missing', alternative.id], [top.id, 'missing'], [alternative.id, top.id], [top.id, trousers.id], [top.id, top.id], [top.id, wishlist.id], [top.id, 'sample']]) {
    expect(replaceFitPiece(selected, wardrobe, target, replacement)).toEqual(selected);
  }
  expect(replaceFitPiece(selected, wardrobe, top.id, wishlist.id, true)).toEqual([wishlist.id, trousers.id]);
});

test('store actions preserve a loaded multi-layer and accessory fit through swap, save and undo', () => {
  const anotherLayer = piece('another-layer', 'Layers');
  const replacementLayer = piece('replacement-layer', 'Layers');
  const hat = piece('hat', 'Accessories'), glasses = piece('glasses', 'Accessories');
  const wardrobe = [top, trousers, layer, anotherLayer, replacementLayer, hat, glasses];
  const before = [trousers.id, layer.id, top.id, anotherLayer.id, hat.id, glasses.id];
  const store = createDemoStore(undefined, { createID: (() => { let id = 0; return () => `look-${++id}`; })() });
  store.restore({ ...store.getSnapshot(), stage: 'closet', garments: wardrobe });
  store.actions.saveLook('Layered original', before);
  const original = store.getSnapshot().looks[0];
  store.actions.loadLook(original.id);
  expect(store.getSnapshot().selectedIds).toEqual(before);
  const after = replaceFitPiece(store.getSnapshot().selectedIds, wardrobe, layer.id, replacementLayer.id);
  store.actions.selectPieces(after, { allowMultiplePerCategory: true });
  expect(store.getSnapshot().selectedIds).toEqual([trousers.id, replacementLayer.id, top.id, anotherLayer.id, hat.id, glasses.id]);
  store.actions.saveLook('Layered swap');
  const savedSwap = store.getSnapshot().looks[1];
  expect(savedSwap.itemIds).toEqual(after);
  expect(savedSwap.pieces?.map(piece => piece.id).sort()).toEqual([...after].sort());
  store.actions.loadLook(savedSwap.id);
  expect(store.getSnapshot().selectedIds).toEqual(after);
  store.actions.selectPieces(before, { allowMultiplePerCategory: true });
  expect(store.getSnapshot().selectedIds).toEqual(before);
  expect(store.getSnapshot().looks.find(look => look.id === original.id)?.itemIds).toEqual(before);
  store.dispose();
});

test('multiple-category opt-in still validates IDs and the existing default keeps one piece per category', () => {
  const anotherLayer = piece('another-layer', 'Layers');
  const hat = piece('hat', 'Accessories'), glasses = piece('glasses', 'Accessories');
  const store = createDemoStore();
  store.restore({ ...store.getSnapshot(), garments: [layer, anotherLayer, hat, glasses] });
  const ids = [layer.id, anotherLayer.id, 'missing', hat.id, glasses.id, layer.id];
  store.actions.selectPieces(ids, { allowMultiplePerCategory: true });
  expect(store.getSnapshot().selectedIds).toEqual([layer.id, anotherLayer.id, hat.id, glasses.id]);
  store.actions.selectPieces(ids);
  expect(store.getSnapshot().selectedIds).toEqual([layer.id, hat.id]);
  store.actions.selectPieces(ids, { allowMultiplePerCategory: false });
  expect(store.getSnapshot().selectedIds).toEqual([layer.id, hat.id]);
  store.dispose();
});
