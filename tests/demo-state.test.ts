import { describe, expect, test } from 'bun:test';
import { allGarments, isSampleOutfit, matchesWardrobeFilter } from '../src/lib/demo-data';
import { createDemoStore, initialDemoState, type DemoClock } from '../src/lib/useDemo';

function controlledClock() {
  const jobs: { callback: () => void; canceled: boolean; delay: number }[] = [];
  const clock: DemoClock = {
    schedule(callback, delay) { const job = { callback, canceled: false, delay }; jobs.push(job); return job; },
    cancel(handle) { (handle as typeof jobs[number]).canceled = true; },
  };
  return {
    clock,
    // Include canceled tasks to model a callback already queued by the browser.
    flush(includeCanceled = false) {
      jobs.splice(0).sort((a, b) => a.delay - b.delay).forEach((job) => {
        if (includeCanceled || !job.canceled) job.callback();
      });
    },
  };
}

describe('first-time closet demo', () => {
  test('review imports only the chosen sample pieces and does not duplicate later imports', () => {
    const timer = controlledClock();
    const store = createDemoStore(timer.clock);
    expect(store.getSnapshot()).toEqual(initialDemoState());
    store.actions.setStage('reference');
    store.actions.setReference();
    store.actions.startCapture();
    expect(store.getSnapshot().job?.status).toBe('running');
    timer.flush();
    expect(store.getSnapshot().stage).toBe('review');
    expect(store.getSnapshot().reviewedIds).toHaveLength(15);
    store.actions.toggleReview('hoodie');
    store.actions.confirmCapture();
    expect(store.getSnapshot().garments).toHaveLength(14);
    expect(store.getSnapshot().garments.some((item) => item.id === 'hoodie')).toBe(false);
    store.actions.startCapture(); timer.flush(); store.actions.confirmCapture();
    expect(store.getSnapshot().garments).toHaveLength(15);
    expect(store.getSnapshot().garments.every((item) => item.source === 'sample')).toBe(true);
  });

  test('empty review cannot silently produce an empty completed closet', () => {
    const timer = controlledClock(); const store = createDemoStore(timer.clock);
    store.actions.setReference(); store.actions.startCapture(); timer.flush();
    allGarments.forEach((item) => store.actions.toggleReview(item.id));
    store.actions.confirmCapture();
    expect(store.getSnapshot().stage).toBe('review');
    expect(store.getSnapshot().notice).toContain('at least one');
    expect(store.getSnapshot().garments).toHaveLength(0);
  });

  test('restart returns to fresh onboarding even if old timer callbacks arrive', () => {
    const timer = controlledClock(); const store = createDemoStore(timer.clock);
    store.actions.setReference(); store.actions.startCapture();
    store.actions.setConsent(true); store.actions.setCity('Draper'); store.actions.toggleTheme();
    store.actions.reset(); timer.flush(true);
    expect(store.getSnapshot()).toEqual(initialDemoState());
  });

  test('cancel keeps the capture available without allowing delayed review', () => {
    const timer = controlledClock(); const store = createDemoStore(timer.clock);
    store.actions.setReference(); store.actions.startCapture(); store.actions.cancelJob(); timer.flush(true);
    expect(store.getSnapshot().stage).toBe('capture');
    expect(store.getSnapshot().job).toBeNull();
    expect(store.getSnapshot().reviewedIds).toHaveLength(0);
    expect(store.getSnapshot().garments).toHaveLength(0);
    store.actions.startCapture(); timer.flush();
    expect(store.getSnapshot().stage).toBe('review');
  });
});

describe('outfit consistency', () => {
  test('live generation saves the matching pieces without marking the fixture as generated', () => {
    const store = createDemoStore(); store.actions.loadSample();
    store.actions.toggleGarment('blue-tee');
    store.actions.saveGeneratedLook(['blue-tee'], 3);
    expect(store.getSnapshot().looks[0]).toMatchObject({ itemIds: ['blue-tee'], angle: 3, source: 'seedream' });
    expect(store.getSnapshot().generated).toBe(false);
    store.actions.toggleGarment('charcoal-tee');
    store.actions.saveGeneratedLook(['blue-tee'], 0);
    expect(store.getSnapshot().looks).toHaveLength(1);
    store.actions.reset();
    expect(store.getSnapshot().looks).toEqual([]);
    store.dispose();
  });

  test('one piece per category, with independent layering and shoes', () => {
    const store = createDemoStore(); store.actions.loadSample();
    ['blue-tee', 'hoodie', 'jeans', 'white-shoes', 'charcoal-tee', 'gray-joggers'].forEach(store.actions.toggleGarment);
    expect(store.getSnapshot().selectedIds).toEqual(['hoodie', 'white-shoes', 'charcoal-tee', 'gray-joggers']);
    store.actions.toggleGarment('hoodie');
    expect(store.getSnapshot().selectedIds).toEqual(['white-shoes', 'charcoal-tee', 'gray-joggers']);
    store.actions.toggleGarment('not-in-closet');
    expect(store.getSnapshot().selectedIds).toHaveLength(3);
  });

  test('changing a selection invalidates a pending preview and late results', () => {
    const timer = controlledClock(); const store = createDemoStore(timer.clock); store.actions.loadSample();
    store.actions.toggleGarment('charcoal-tee'); store.actions.toggleGarment('gray-joggers'); store.actions.generate();
    store.actions.toggleGarment('blue-tee'); timer.flush(true);
    expect(store.getSnapshot().generated).toBe(false);
    expect(store.getSnapshot().generatedItemIds).toEqual([]);
    expect(store.getSnapshot().job).toBeNull();
    expect(store.getSnapshot().selectedIds).toEqual(['gray-joggers', 'blue-tee']);
  });

  test('mismatched sample stays explicit and saved looks preserve requested item IDs', () => {
    const timer = controlledClock(); const store = createDemoStore(timer.clock); store.actions.loadSample();
    store.actions.toggleGarment('blue-tee'); store.actions.toggleGarment('jeans'); store.actions.generate(); timer.flush();
    expect(store.getSnapshot().generatedItemIds).toEqual(['blue-tee', 'jeans']);
    expect(store.getSnapshot().notice).toContain('not your selected combination');
    expect(isSampleOutfit(store.getSnapshot().generatedItemIds)).toBe(false);
    store.actions.setAngle(7); store.actions.saveLook('City arrival');
    store.actions.toggleGarment('white-tee');
    expect(store.getSnapshot().looks[0]).toMatchObject({ name: 'City arrival', itemIds: ['blue-tee', 'jeans'], angle: 7 });
    expect(store.getSnapshot().generated).toBe(false);
    store.actions.reset(); expect(store.getSnapshot().looks).toEqual([]);
  });

  test('sample selection is recognized regardless of selection order, without implying live generation', () => {
    const timer = controlledClock(); const store = createDemoStore(timer.clock); store.actions.loadSample();
    store.actions.toggleGarment('gray-joggers'); store.actions.toggleGarment('charcoal-tee');
    store.actions.generate(); timer.flush();
    expect(isSampleOutfit(store.getSnapshot().generatedItemIds)).toBe(true);
    expect(store.getSnapshot().notice).toContain('No new image was generated');
    store.actions.setAngle(8); expect(store.getSnapshot().angle).toBe(0);
    store.actions.setAngle(-1); expect(store.getSnapshot().angle).toBe(7);
  });
});

describe('product link simulation', () => {
  test('non-web links cannot begin import and a valid URL adds a fixed disclosed fixture once', () => {
    const timer = controlledClock(); const store = createDemoStore(timer.clock);
    for (const url of ['javascript:alert(1)', 'file:///private/photo.jpg', 'not a url']) {
      store.actions.importLink(url); expect(store.getSnapshot().job).toBeNull();
    }
    store.actions.importLink('https://shop.example/shirt'); timer.flush();
    expect(store.getSnapshot().garments.map((item) => item.id)).toEqual(['link-demo-print-shirt']);
    expect(store.getSnapshot().notice).toContain('not an image from the supplied product link');
    store.actions.importLink('https://another.example/product'); timer.flush();
    expect(store.getSnapshot().garments).toHaveLength(1);
    expect(store.getSnapshot().notice).toContain('already in your closet');
  });

  test('replacing import with sample loading cannot write stale import results', () => {
    const timer = controlledClock(); const store = createDemoStore(timer.clock);
    store.actions.importLink('https://shop.example/shirt'); store.actions.loadSample(); timer.flush(true);
    expect(store.getSnapshot().category).toBe('All');
    expect(store.getSnapshot().garments).toHaveLength(15);
    expect(store.getSnapshot().job).toBeNull();
    expect(store.getSnapshot().notice).toContain('Sample closet loaded');
  });

  test('disposing a page invalidates every pending callback', () => {
    const timer = controlledClock(); const store = createDemoStore(timer.clock);
    store.actions.importLink('https://shop.example/shirt');
    const before = store.getSnapshot(); store.dispose(); timer.flush(true);
    expect(store.getSnapshot()).toBe(before);
  });
});

describe('background shopping preparation', () => {
  test('prepares three unverified search destinations once per imported item', () => {
    const timer = controlledClock(); const store = createDemoStore(timer.clock);
    store.actions.loadSample();
    expect(Object.values(store.getSnapshot().shopping).every((entry) => entry.status === 'queued')).toBe(true);
    timer.flush();
    const ready = store.getSnapshot().shopping;
    expect(Object.keys(ready)).toHaveLength(15);
    expect(Object.values(ready).every((entry) => entry.status === 'ready' && entry.sources.length === 3)).toBe(true);
    expect(Object.values(ready).flatMap((entry) => entry.sources).every((source) => source.kind === 'search' && !source.verified && !source.price && !source.checkedAt)).toBe(true);
    store.actions.loadSample(); timer.flush();
    expect(store.getSnapshot().shopping).toBe(ready);
    store.actions.importLink('https://shop.example/another-shirt'); timer.flush(); timer.flush();
    expect(store.getSnapshot().shopping['print-shirt']).toBe(ready['print-shirt']);
  });

  test('a new import prepares only its new item and does not restart existing entries', () => {
    const timer = controlledClock(); const store = createDemoStore(timer.clock);
    store.actions.setReference(); store.actions.startCapture(); timer.flush();
    store.actions.toggleReview('print-shirt'); store.actions.confirmCapture(); timer.flush();
    const previous = store.getSnapshot().shopping['hoodie'];
    expect(store.getSnapshot().shopping['print-shirt']).toBeUndefined();
    store.actions.importLink('https://shop.example/shirt'); timer.flush();
    expect(store.getSnapshot().shopping['link-demo-print-shirt'].status).toBe('queued');
    expect(store.getSnapshot().shopping['hoodie']).toBe(previous);
    timer.flush();
    expect(store.getSnapshot().shopping['link-demo-print-shirt'].status).toBe('ready');
  });

  test('canceling a preview does not cancel independent shopping preparation', () => {
    const timer = controlledClock(); const store = createDemoStore(timer.clock);
    store.actions.loadSample(); store.actions.toggleGarment('charcoal-tee'); store.actions.generate();
    store.actions.cancelJob(); timer.flush(true);
    expect(store.getSnapshot().generated).toBe(false);
    expect(store.getSnapshot().job).toBeNull();
    expect(Object.values(store.getSnapshot().shopping).every((entry) => entry.status === 'ready')).toBe(true);
  });

  test('reset blocks old enrichment callbacks without corrupting a new session', () => {
    const timer = controlledClock(); const store = createDemoStore(timer.clock);
    store.actions.loadSample(); store.actions.reset(); timer.flush(true);
    expect(store.getSnapshot()).toEqual(initialDemoState());
    store.actions.loadSample(); timer.flush();
    expect(Object.values(store.getSnapshot().shopping).every((entry) => entry.status === 'ready')).toBe(true);
  });
});

describe('editable item records', () => {
  test('saving metadata preserves selection slots and unrelated item records', () => {
    const store = createDemoStore(); store.actions.loadSample();
    store.actions.toggleGarment('charcoal-tee'); store.actions.toggleGarment('gray-joggers');
    const before = store.getSnapshot().garments.find((item) => item.id === 'gray-joggers');
    store.actions.updateGarment('charcoal-tee', { size: ' XL ', material: 'Cotton blend', purchasedAt: '2024-02-29' });
    expect(store.getSnapshot().garments.find((item) => item.id === 'charcoal-tee')).toMatchObject({ size: 'XL', material: 'Cotton blend', purchasedAt: '2024-02-29' });
    expect(store.getSnapshot().selectedIds).toEqual(['charcoal-tee', 'gray-joggers']);
    expect(store.getSnapshot().garments.find((item) => item.id === 'gray-joggers')).toBe(before);
    store.dispose();
  });

  test('purchase dates reject impossible days and can be cleared', () => {
    const store = createDemoStore(); store.actions.loadSample();
    store.actions.updateGarment('charcoal-tee', { purchasedAt: '2026-02-30' });
    expect(store.getSnapshot().garments.find((item) => item.id === 'charcoal-tee')?.purchasedAt).toBeUndefined();
    expect(store.getSnapshot().notice).toContain('valid purchase date');
    store.actions.updateGarment('charcoal-tee', { purchasedAt: '2026-09-30' });
    store.actions.updateGarment('charcoal-tee', { purchasedAt: '' });
    expect(store.getSnapshot().garments.find((item) => item.id === 'charcoal-tee')?.purchasedAt).toBeUndefined();
    store.dispose();
  });

  test('editing selected size invalidates pending fit while a date edit preserves completed preview', () => {
    const timer = controlledClock(); const store = createDemoStore(timer.clock); store.actions.loadSample();
    store.actions.toggleGarment('charcoal-tee'); store.actions.generate();
    store.actions.updateGarment('charcoal-tee', { size: 'XL' }); timer.flush(true);
    expect(store.getSnapshot().generated).toBe(false);
    store.actions.generate(); timer.flush();
    store.actions.updateGarment('charcoal-tee', { purchasedAt: '2026-09-30' });
    expect(store.getSnapshot().generated).toBe(true);
    expect(store.getSnapshot().selectedIds).toEqual(['charcoal-tee']);
  });

  test('subtypes are constrained to the category and clear when the category changes', () => {
    const store = createDemoStore(); store.actions.loadSample();
    store.actions.setCategory('Tops'); store.actions.setSubtype('Collared');
    expect(store.getSnapshot().subtype).toBe('Collared');
    store.actions.setSubtype('Joggers'); expect(store.getSnapshot().subtype).toBe('Collared');
    store.actions.setCategory('Bottoms'); expect(store.getSnapshot().subtype).toBe('All');
    store.actions.setSubtype('Joggers'); expect(store.getSnapshot().subtype).toBe('Joggers');
    store.dispose();
  });
});

describe('real clothing photo import', () => {
  const upload = { name: ' My navy shirt ', category: 'Tops' as const, subtype: 'Collared', color: 'Navy', material: 'Cotton', size: ' XL ', brand: ' Example ', image: 'blob:front', backImage: 'blob:back' };
  test('adds real photos with metadata, filters, selectable pieces and honest search destinations', () => {
    const timer = controlledClock(); const revoked: string[] = [];
    const store = createDemoStore(timer.clock, { createID: () => 'photo-test', revokeURL: url => revoked.push(url) });
    expect(store.actions.addPhotoGarment(upload)).toBe(true);
    expect(store.getSnapshot().stage).toBe('closet');
    expect(store.getSnapshot().garments).toEqual([expect.objectContaining({ id: 'photo-test', name: 'My navy shirt', source: 'photo', image: 'blob:front', backImage: 'blob:back', size: 'XL', brand: 'Example' })]);
    expect(store.getSnapshot().category).toBe('Tops');
    store.actions.setSubtype('Collared'); expect(store.getSnapshot().subtype).toBe('Collared');
    store.actions.toggleGarment('photo-test'); expect(store.getSnapshot().selectedIds).toEqual(['photo-test']);
    const sources = store.getSnapshot().shopping['photo-test'].sources;
    expect(sources).toHaveLength(3); expect(sources.every(source => source.kind === 'search' && !source.verified && !source.price)).toBe(true);
    expect(sources[0].url).toContain('Example%20My%20navy%20shirt'); expect(revoked).toEqual([]);
    store.dispose(); expect(revoked).toEqual(['blob:front', 'blob:back']);
  });
  test('front-only import remains owned through sample loading and generated-look selection', () => {
    const timer = controlledClock(); const revoked: string[] = [];
    const store = createDemoStore(timer.clock, { createID: () => 'photo-test', revokeURL: url => revoked.push(url) });
    store.actions.addPhotoGarment({ ...upload, backImage: undefined }); store.actions.loadSample();
    expect(store.getSnapshot().garments).toHaveLength(16); expect(revoked).toEqual([]);
    store.actions.toggleGarment('photo-test'); store.actions.saveGeneratedLook(['photo-test'], 0);
    expect(store.getSnapshot().looks[0].itemIds).toEqual(['photo-test']);
    store.actions.reset(); timer.flush(true); expect(store.getSnapshot()).toEqual(initialDemoState()); expect(revoked).toEqual(['blob:front']);
    store.dispose(); expect(revoked).toEqual(['blob:front']);
  });
  test('rejecting invalid photo input does not assume ownership or mutate the closet', () => {
    const revoked: string[] = []; const store = createDemoStore(undefined, { revokeURL: url => revoked.push(url) });
    expect(store.actions.addPhotoGarment({ ...upload, image: 'https://retailer.example/image.png' })).toBe(false);
    expect(store.actions.addPhotoGarment({ ...upload, backImage: 'data:image/png;base64,abc' })).toBe(false);
    expect(store.actions.addPhotoGarment({ ...upload, category: 'All' as never })).toBe(false);
    expect(store.getSnapshot()).toEqual(initialDemoState()); store.dispose(); expect(revoked).toEqual([]);
  });
  test('discarding a duplicate ID leaves new photo ownership with the caller', () => {
    const revoked: string[] = []; const store = createDemoStore(undefined, { createID: () => 'photo-test', revokeURL: url => revoked.push(url) });
    expect(store.actions.addPhotoGarment(upload)).toBe(true);
    expect(store.actions.addPhotoGarment({ ...upload, image: 'blob:unclaimed', backImage: undefined })).toBe(false);
    store.actions.reset(); expect(revoked).toEqual(['blob:front', 'blob:back']);
  });
});

test('partial generated outfits accumulate unique angles and reject stale selections',()=>{
 let serial=0;const revoked:string[]=[];
 const store=createDemoStore(undefined,{createURL:()=>`blob:saved-${++serial}`,revokeURL:url=>revoked.push(url)});
 store.actions.loadSample();store.actions.toggleGarment('blue-tee');
 const image=new Blob(['fixture'],{type:'image/png'});
 store.actions.recordGeneratedFrame('first',['blue-tee'],0,image);
 store.actions.recordGeneratedFrame('first',['blue-tee'],0,image);
 store.actions.recordGeneratedFrame('first',['blue-tee'],3,image);
 expect(store.getSnapshot().looks).toHaveLength(1);expect(store.getSnapshot().looks[0].frames?.map(frame=>frame.angle)).toEqual([0,3]);expect(serial).toBe(2);
 store.actions.toggleGarment('white-tee');
 store.actions.recordGeneratedFrame('first',['blue-tee'],4,image);expect(serial).toBe(2);
 store.actions.recordGeneratedFrame('second',['white-tee'],0,image);expect(store.getSnapshot().looks).toHaveLength(2);
 store.dispose();expect(revoked).toHaveLength(3);
});


describe('owned and wishlist collections', () => {
  test('legacy items default owned and edits move between filters without removing fit selection', () => {
    const store = createDemoStore(undefined, {}, true);
    const item = store.getSnapshot().garments[0];
    expect(matchesWardrobeFilter(item, 'owned')).toBe(true);
    expect(matchesWardrobeFilter(item, 'wishlist')).toBe(false);
    store.actions.toggleGarment(item.id);
    store.actions.updateGarment(item.id, { wardrobeStatus: 'wishlist' });
    store.actions.setWardrobeFilter('wishlist');
    const state = store.getSnapshot();
    expect(state.wardrobeFilter).toBe('wishlist');
    expect(state.garments.filter(g => matchesWardrobeFilter(g, state.wardrobeFilter)).map(g => g.id)).toEqual([item.id]);
    expect(state.selectedIds).toEqual([item.id]);
    store.actions.updateGarment(item.id, { wardrobeStatus: 'owned' });
    expect(store.getSnapshot().garments.filter(g => matchesWardrobeFilter(g, 'wishlist'))).toHaveLength(0);
    store.actions.reset(); expect(store.getSnapshot().wardrobeFilter).toBe('owned');
    store.dispose();
  });
  test('product links default wishlist without changing owned sample, photos default owned', () => {
    const timer = controlledClock();
    const store = createDemoStore(timer.clock, { createID: () => 'photo-status' }, true);
    store.actions.importLink('https://example.com/item'); timer.flush();
    const state = store.getSnapshot();
    expect(state.garments.find(g => g.id === 'link-demo-print-shirt')?.wardrobeStatus).toBe('wishlist');
    expect(matchesWardrobeFilter(state.garments.find(g => g.id === 'print-shirt')!, 'owned')).toBe(true);
    expect(store.actions.addPhotoGarment({ name:'New shirt',category:'Tops',subtype:'Tee',color:'Blue',material:'Cotton',image:'blob:fixture' })).toBe(true);
    expect(store.getSnapshot().garments.find(g => g.id === 'photo-status')?.wardrobeStatus).toBe('owned');
    store.dispose();
  });
});

describe('multi-select category filters',()=>{
  test('combines categories, removes independently, and resets to all',()=>{
    const store=createDemoStore(undefined,{},true);
    store.actions.toggleCategory('Tops');
    store.actions.toggleCategory('Layers');
    expect(store.getSnapshot().selectedCategories).toEqual(['Tops','Layers']);
    store.actions.toggleCategory('Tops');
    expect(store.getSnapshot().selectedCategories).toEqual(['Layers']);
    store.actions.toggleCategory('Layers');
    expect(store.getSnapshot().selectedCategories).toEqual([]);
    store.actions.toggleCategory('Shoes');
    store.actions.toggleCategory('All');
    expect(store.getSnapshot().selectedCategories).toEqual([]);
    store.dispose();
  });
  test('subtypes are scoped to a category and reset with that category',()=>{
    const store=createDemoStore(undefined,{},true);
    store.actions.toggleCategorySubtype('Tops','Collared');
    store.actions.toggleCategory('Layers');
    expect(store.getSnapshot().categorySubtypes).toEqual({Tops:'Collared'});
    expect(store.getSnapshot().selectedCategories).toEqual(['Tops','Layers']);
    store.actions.toggleCategory('Tops');
    expect(store.getSnapshot().categorySubtypes).toEqual({});
    store.actions.setCategory('Bottoms');
    expect(store.getSnapshot().selectedCategories).toEqual(['Bottoms']);
    store.actions.setCategory('All');
    expect(store.getSnapshot().selectedCategories).toEqual([]);
    store.dispose();
  });
});
