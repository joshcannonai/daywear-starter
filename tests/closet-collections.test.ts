import { expect, test } from 'bun:test';
import type { Garment } from '../src/lib/demo-types';
import { createDemoStore, loadMyClosetCatalog, wardrobeStorageKey } from '../src/lib/useDemo';
import { mergeCloudDocuments } from '../src/lib/wardrobe-cloud';

const garment = (id: string, wardrobeStatus: 'owned' | 'wishlist' = 'owned'): Garment => ({
  id, name: id, category: 'Tops', subtype: 'Tee', color: 'Blue', material: 'Cotton',
  source: wardrobeStatus === 'owned' ? 'video' : 'link', wardrobeStatus, image: `/images/${id}.png`,
});

test('My Closet loads both collections without legacy imports and repeated refresh preserves 102 unique pieces and saved fits', async () => {
  const owned = Array.from({ length: 52 }, (_, index) => ({
    ...garment(`recorded-${index}`), videoEvidence: { recording: 'Test recording', frontSeconds: index, originalImages: { front: `/original/${index}.png` } },
  }));
  const wishlist = Array.from({ length: 50 }, (_, index) => garment(`suggested-${index}`, 'wishlist'));
  const calls: string[] = [];
  const signal = new AbortController().signal;
  const fetcher = (async (url, options) => {
    calls.push(String(url));
    expect(options?.signal).toBe(signal);
    expect(options?.cache).toBe('no-store');
    return Response.json(url === '/dream/catalog.json' ? wishlist : owned);
  }) as typeof fetch;
  const store = createDemoStore();
  const first = await loadMyClosetCatalog(fetcher, signal);
  expect(first.complete).toBe(true);
  expect(calls).toEqual(['/api/my-closet/pieces', '/dream/catalog.json']);
  store.mergeLocalGarments(first.pieces);
  store.actions.selectPieces(['recorded-0']);
  store.actions.saveLook('Keep this fit');
  const look = store.getSnapshot().looks[0];
  store.mergeLocalGarments((await loadMyClosetCatalog(fetcher, signal)).pieces);
  const state = store.getSnapshot();
  expect(new Set(state.garments.map(piece => piece.id)).size).toBe(102);
  expect(state.garments).toHaveLength(102);
  expect(state.garments.filter(piece => piece.wardrobeStatus === 'owned')).toHaveLength(52);
  expect(state.garments.filter(piece => piece.wardrobeStatus === 'wishlist')).toHaveLength(50);
  expect(state.looks).toEqual([look]);
  expect(state.selectedIds).toEqual(['recorded-0']);
  expect(state.garments[0].videoEvidence?.originalImages?.front).toBe('/original/0.png');
  expect(wardrobeStorageKey(true)).not.toBe(wardrobeStorageKey(false));

  store.actions.updateGarment('suggested-0', { wardrobeStatus: 'owned', size: 'XL', material: 'My note', purchasedAt: '2026-10-27' });
  store.actions.setWardrobeFilter('owned');
  store.mergeLocalGarments(first.pieces);
  expect(store.getSnapshot().wardrobeFilter).toBe('owned');
  expect(store.getSnapshot().garments.find(piece => piece.id === 'suggested-0')).toMatchObject({ wardrobeStatus: 'owned', size: 'XL', material: 'My note', purchasedAt: '2026-10-27' });
  expect(store.getSnapshot().looks).toEqual([look]);
});

test('collection loading keeps the available collection when the other fails and defaults new suggestions to wishlist', async () => {
  const catalog = await loadMyClosetCatalog((async url => url === '/dream/catalog.json'
    ? Response.json([garment('new-suggestion')]) : new Response(null, { status: 503 })) as typeof fetch);
  expect(catalog.complete).toBe(false);
  expect(catalog.pieces).toHaveLength(1);
  expect(catalog.pieces[0].wardrobeStatus).toBe('wishlist');
  const store = createDemoStore();
  store.mergeLocalGarments([garment('existing')]);
  store.mergeLocalGarments(catalog.pieces);
  expect(store.getSnapshot().garments.map(piece => piece.id)).toEqual(['existing', 'new-suggestion']);
  expect(store.getSnapshot().wardrobeFilter).toBe('owned');
});

test('clearing the wishlist removes all 50 entries and keeps owned pieces, fit details and saved fits', () => {
  const store = createDemoStore();
  const owned = { ...garment('owned'), size: 'XL' };
  const wishlist = Array.from({ length: 50 }, (_, index) => garment(`suggested-${index}`, 'wishlist'));
  store.mergeLocalGarments([owned, ...wishlist]);
  store.actions.updateGarment(wishlist[0].id, { wardrobeStatus: 'owned' });
  store.actions.selectPieces([owned.id, wishlist[0].id], { allowMultiplePerCategory: true });
  store.actions.saveLook('Saved before clearing');
  store.actions.updateGarment(wishlist[0].id, { wardrobeStatus: 'wishlist' });
  store.actions.savePieceFit(owned.id, { score: 5 });
  store.actions.savePieceFit(wishlist[0].id, { description: 'Wishlist notes' });
  const before = store.getSnapshot();

  store.actions.clearWishlist();
  const cleared = store.getSnapshot();
  expect(cleared.garments).toEqual(before.garments.filter(piece => piece.id === owned.id));
  expect(cleared.selectedIds).toEqual([owned.id]);
  expect(cleared.looks).toBe(before.looks);
  expect(cleared.fitData?.pieces).toEqual({ [owned.id]: { score: 5 } });
  expect(cleared.notice).toBe('Removed 50 pieces from your wishlist.');
  store.actions.clearWishlist();
  expect(store.getSnapshot()).toBe(cleared);

  const restored = createDemoStore();
  restored.restore(structuredClone(cleared));
  restored.mergeLocalGarments([owned, ...wishlist]);
  restored.actions.loadLook(cleared.looks[0].id);
  expect(restored.getSnapshot().garments).toEqual(cleared.garments);
  expect(restored.getSnapshot().looks).toEqual(cleared.looks);
  expect(restored.getSnapshot().selectedIds).toEqual([owned.id]);
  const added = restored.actions.addImportedGarment(garment('my-next-pick', 'wishlist'));
  expect(restored.getSnapshot().garments.filter(piece => piece.wardrobeStatus === 'wishlist').map(piece => piece.id)).toEqual([added!]);

  const document = { garments: before.garments, looks: before.looks, fitData: before.fitData };
  const remoteAddition = garment('added-on-another-device', 'wishlist');
  expect(mergeCloudDocuments(document, cleared, { ...document, garments: [...document.garments, remoteAddition] })).toEqual({
    garments: [...cleared.garments, remoteAddition], looks: before.looks, fitData: cleared.fitData,
  });
  restored.dispose();
  store.dispose();
});

test('supplementary retailer references refresh saved fits and preserve restored photos and ownership edits', () => {
  const store = createDemoStore();
  const original: Garment = { ...garment('retailer', 'wishlist'), backImage: '/old-back.png', retailerImages: [{ view: 'side', image: '/old-side.png' }] };
  store.mergeLocalGarments([original]);
  store.actions.updateGarment(original.id, { wardrobeStatus: 'owned', size: 'XL' });
  store.actions.selectPieces([original.id]);
  store.actions.saveLook('Retailer fit');
  const fresh: Garment = { ...original, backImage: '/new-back.png', retailerImages: [{ view: 'side', image: '/new-side.png' }, { view: 'detail', image: '/new-detail.png' }], angleImages: { 1: '/new-angle.png' } };
  store.mergeLocalGarments([fresh]);
  expect(store.getSnapshot().garments[0]).toMatchObject({ backImage: fresh.backImage, retailerImages: fresh.retailerImages, wardrobeStatus: 'owned', size: 'XL' });
  expect(store.getSnapshot().looks[0].pieces?.[0].retailerImages).toEqual(fresh.retailerImages);
  const restored: Garment = { ...store.getSnapshot().garments[0], image: 'blob:front', backImage: 'data:image/png;base64,back', angleImages: { 1: 'blob:angle' }, retailerImages: [{ view: 'side', image: 'blob:side' }] };
  store.restore({ ...store.getSnapshot(), garments: [restored], looks: [{ ...store.getSnapshot().looks[0], pieces: [restored] }] });
  store.mergeLocalGarments([fresh]);
  for (const piece of [store.getSnapshot().garments[0], store.getSnapshot().looks[0].pieces![0]]) {
    expect(piece).toMatchObject({ image: 'blob:front', backImage: 'data:image/png;base64,back', angleImages: { 1: 'blob:angle' }, wardrobeStatus: 'owned', size: 'XL' });
    expect(piece.retailerImages).toEqual([{ view: 'side', image: 'blob:side' }, { view: 'detail', image: '/new-detail.png' }]);
  }
});


test("fresh wardrobes start with owned pieces while restored collection choices remain intact", () => {
  const store = createDemoStore();
  expect(store.getSnapshot().wardrobeFilter).toBe("owned");
  store.restore({ ...store.getSnapshot(), wardrobeFilter: "all" });
  expect(store.getSnapshot().wardrobeFilter).toBe("all");
  store.actions.setWardrobeFilter("wishlist");
  expect(store.getSnapshot().wardrobeFilter).toBe("wishlist");
  store.dispose();
});
