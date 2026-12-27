import { loadLocalValue, saveLocalValue } from './local-persistence';
import { normalizeProductSource } from './product-source';
import { isRotation16Map, isRotation16Index, isRotationImage } from './garment-rotation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { allGarments, ANGLE_LABELS, isSampleOutfit, sampleShoppingSources, subtypeOptions } from './demo-data';
import type { DemoController, DemoState, Garment } from './demo-types';
import type { CloudDocument } from './wardrobe-cloud';
import { isFitProfile, isPieceFit, isWardrobeFitData } from '../../cloud/fit-profile';

type DemoActions = Omit<DemoController, keyof DemoState | 'allGarments'>;
type WishlistState = DemoState & { clearedWishlistIds?: string[] };
export type DemoClock = { schedule: (callback: () => void, delay: number) => unknown; cancel: (handle: unknown) => void };
const browserClock: DemoClock = {
  schedule: (callback, delay) => setTimeout(callback, delay),
  cancel: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function initialDemoState(): WishlistState {
  return {
    stage: 'welcome', referenceReady: false, garments: [], selectedIds: [], looks: [], job: null,
    generated: false, generatedItemIds: [], angle: 0, category: 'All', subtype: 'All', selectedCategories: [], categorySubtypes: {}, query: '', wardrobeFilter: 'owned', reviewedIds: [],
    city: 'New York', theme: 'light', notice: '', consent: false, shopping: {}, clearedWishlistIds: [],
  };
}

/** Store engine; the React adapter persists its snapshots on this device. */
export function createDemoStore(clock: DemoClock = browserClock, media: { createURL?: (blob: Blob) => string; revokeURL?: (url: string) => void; createID?: () => string } = {}, startInCloset = false) {
  const ownedPhotoURLs = new Set<string>();
  const ownedOutfitURLs = new Set<string>();
  const createURL = media.createURL ?? ((blob: Blob) => URL.createObjectURL(blob));
  const revokeURL = media.revokeURL ?? ((url: string) => URL.revokeObjectURL(url));
  const createID = media.createID ?? (() => `photo-${crypto.randomUUID()}`);
  const releaseOutfits = () => { ownedOutfitURLs.forEach(revokeURL); ownedOutfitURLs.clear(); };
  const releasePhotos = () => { ownedPhotoURLs.forEach(revokeURL); ownedPhotoURLs.clear(); releaseOutfits(); };
  let state: WishlistState = initialDemoState();
  if (startInCloset) state = {
    ...state, stage: 'closet', referenceReady: true, garments: [...allGarments],
    shopping: Object.fromEntries(allGarments.map(piece => [piece.id, { status: 'ready' as const, sources: sampleShoppingSources(piece) }])),
  };
  let epoch = 0;
  let shoppingEpoch = 0;
  let lookCounter = 0;
  const timers = new Set<unknown>();
  const shoppingTimers = new Set<unknown>();
  const listeners = new Set<() => void>();
  const update = (next: Partial<WishlistState> | ((current: WishlistState) => Partial<WishlistState>)) => {
    const patch=typeof next==='function'?next(state):next;
    if(patch.category!==undefined&&patch.selectedCategories===undefined){patch.selectedCategories=patch.category==='All'?[]:[patch.category];patch.categorySubtypes={};}
    state = { ...state, ...patch };
    listeners.forEach((notify) => notify());
  };
  const stopTimers = () => {
    epoch += 1;
    timers.forEach((handle) => clock.cancel(handle));
    timers.clear();
  };
  const later = (delay: number, callback: () => void) => {
    const jobEpoch = epoch;
    const handle = clock.schedule(() => {
      timers.delete(handle);
      if (jobEpoch === epoch) callback();
    }, delay);
    timers.add(handle);
  };
  const stopShopping = () => {
    shoppingEpoch += 1;
    shoppingTimers.forEach((handle) => clock.cancel(handle));
    shoppingTimers.clear();
  };
  const shoppingLater = (delay: number, callback: () => void) => {
    const currentEpoch = shoppingEpoch;
    const handle = clock.schedule(() => {
      shoppingTimers.delete(handle);
      if (currentEpoch === shoppingEpoch) callback();
    }, delay);
    shoppingTimers.add(handle);
  };
  const prepareShopping = (items: Garment[]) => {
    const pending = items.filter((item) => !state.shopping[item.id]);
    if (!pending.length) return;
    update({ shopping: { ...state.shopping, ...Object.fromEntries(pending.map((item) => [item.id, { status: 'queued' as const, sources: [] }])) } });
    pending.forEach((item, index) => {
      shoppingLater(100 + index * 140, () => {
        if (state.garments.some(piece => piece.id === item.id)) update({ shopping: { ...state.shopping, [item.id]: { status: 'loading', sources: [] } } });
      });
      shoppingLater(1200 + index * 140, () => {
        const current = state.garments.find((garment) => garment.id === item.id);
        if (current) update({ shopping: { ...state.shopping, [item.id]: { status: 'ready', sources: sampleShoppingSources(current) } } });
      });
    });
  };
  const invalidatePreview = () => {
    if (state.job?.kind === 'tryon') stopTimers();
    return { generated: false, generatedItemIds: [], angle: 0, ...(state.job?.kind === 'tryon' ? { job: null } : {}) };
  };
  const addGarments = (items: Garment[]) => {
    const existing = new Map(state.garments.map((item) => [item.id, item]));
    items.forEach((item) => { if (!existing.has(item.id)) existing.set(item.id, { ...item }); });
    return [...existing.values()];
  };

  const actions: DemoActions & { clearWishlist: () => void } = {
    setStage(stage) {
      if (state.job?.status === 'running') stopTimers();
      update({ stage, ...(state.job?.status === 'running' ? { job: null } : {}) });
    },
    setReference() {
      stopTimers();
      update({ referenceReady: true, stage: 'capture', job: null, notice: 'Sample reference ready. This demo uses a fictional person; no photo was uploaded.', ...invalidatePreview() });
    },
    startCapture() {
      if (!state.referenceReady) {
        update({ stage: 'reference', notice: 'Choose the sample reference first.' });
        return;
      }
      stopTimers();
      update({ stage: 'capture', reviewedIds: [], notice: 'Simulating video import with 15 sample pieces. No video is uploaded or analyzed.', job: { kind: 'capture', status: 'running', progress: 8, phase: 'Reading the sample video' } });
      later(450, () => update({ job: { kind: 'capture', status: 'running', progress: 32, phase: 'Checking sample view availability' } }));
      later(1000, () => update({ job: { kind: 'capture', status: 'running', progress: 65, phase: 'Pairing the sample pieces' } }));
      later(1650, () => update({ job: { kind: 'capture', status: 'running', progress: 90, phase: 'Preparing your sample closet' } }));
      later(2200, () => update({ stage: 'review', reviewedIds: allGarments.map((item) => item.id), job: { kind: 'capture', status: 'review', progress: 100, phase: '15 sample pieces ready to review' }, notice: 'Choose sample pieces to add. Prepared front cutouts are provided; back views are unavailable. No video was processed in this demo.' }));
    },
    toggleReview(id) {
      if (state.stage !== 'review' || !allGarments.some((item) => item.id === id)) return;
      update({ reviewedIds: state.reviewedIds.includes(id) ? state.reviewedIds.filter((itemId) => itemId !== id) : [...state.reviewedIds, id] });
    },
    confirmCapture() {
      if (state.stage !== 'review') return;
      const items = allGarments.filter((item) => state.reviewedIds.includes(item.id));
      if (!items.length) { update({ notice: 'Select at least one sample piece to add.' }); return; }
      stopTimers();
      update({ garments: addGarments(items), stage: 'closet', job: null, category: 'All', subtype: 'All', query: '', notice: `${items.length} sample ${items.length === 1 ? 'piece' : 'pieces'} added to your closet.` });
      prepareShopping(items);
    },
    importLink(rawUrl) {
      let url: URL;
      try { url = new URL(rawUrl.trim()); }
      catch { update({ notice: 'Enter a full product link beginning with https:// or http://.' }); return; }
      if (!['https:', 'http:'].includes(url.protocol) || !url.hostname) {
        update({ notice: 'Use an https:// or http:// product link.' }); return;
      }
      stopTimers();
      update({ job: { kind: 'link', status: 'running', progress: 20, phase: 'Opening the sample product import' }, notice: 'Demo import: your link is validated locally. The site is not fetched; a sample shirt will be added.' });
      later(550, () => update({ job: { kind: 'link', status: 'running', progress: 65, phase: 'Preparing a sample product image' } }));
      later(1150, () => {
        const garment: Garment = { ...allGarments.find((item) => item.id === 'print-shirt')!, id: 'link-demo-print-shirt', source: 'link', wardrobeStatus: 'wishlist' };
        const alreadyPresent = state.garments.some((item) => item.id === garment.id);
        update({ stage: 'closet', garments: addGarments([garment]), wardrobeFilter: 'all', category: 'Tops', subtype: 'All', query: '', job: { kind: 'link', status: 'complete', progress: 100, phase: 'Sample product ready' }, notice: alreadyPresent ? 'The sample vacation shirt is already in your closet. No product page was fetched.' : 'Sample vacation shirt added. This is a fixture, not an image from the supplied product link.' });
        prepareShopping([garment]);
      });
    },
    addPhotoGarment(input) {
      const localURL = (value: unknown): value is string => typeof value === 'string' && value.startsWith('blob:') && value.length > 5;
      if (!input || !['Tops', 'Layers', 'Bottoms', 'Shoes', 'Accessories'].includes(input.category) || !localURL(input.image) || (input.backImage !== undefined && !localURL(input.backImage))) return false;
      const sourceUrl = normalizeProductSource(input.sourceUrl);
      if (input.sourceUrl && !sourceUrl) return false;
      const id = createID();
      if (state.garments.some(item => item.id === id)) return false;
      const text = (value: unknown, limit: number, fallback = '') => typeof value === 'string' ? value.trim().slice(0, limit) || fallback : fallback;
      const item: Garment = {
        id, source: 'photo', wardrobeStatus: input.wardrobeStatus === 'wishlist' ? 'wishlist' : 'owned', sourceUrl, image: input.image, backImage: input.backImage,
        name: text(input.name, 120, 'My new piece'), category: input.category,
        subtype: text(input.subtype, 60, 'Other'), color: text(input.color, 80, 'Not specified'),
        material: text(input.material, 120, 'Not specified'), size: text(input.size, 40) || undefined,
        brand: text(input.brand, 80) || undefined,
      };
      stopTimers();
      ownedPhotoURLs.add(item.image); if (item.backImage) ownedPhotoURLs.add(item.backImage);
      update({
        garments: addGarments([item]), wardrobeFilter: item.wardrobeStatus, stage: 'closet', category: item.category, subtype: 'All', query: '', job: null,
        shopping: { ...state.shopping, [id]: { status: 'ready', sources: sampleShoppingSources(item) } },
        notice: `${item.name} added to your ${item.wardrobeStatus === 'wishlist' ? 'wishlist' : 'closet'}. Photos are saved on this device.`,
      });
      return true;
    },
    toggleGarment(id) {
      const item = state.garments.find((garment) => garment.id === id);
      if (!item) return;
      const selectedIds = state.selectedIds.includes(id)
        ? state.selectedIds.filter((itemId) => itemId !== id)
        : [...state.selectedIds.filter((itemId) => state.garments.find((garment) => garment.id === itemId)?.category !== item.category), id];
      const wasGenerated = state.generated || state.job?.kind === 'tryon';
      update({ ...invalidatePreview(), selectedIds, notice: wasGenerated ? 'Selection changed. Preview this combination to continue the demo.' : '' });
    },
    generate() {
      if (!state.referenceReady) { update({ stage: 'reference', notice: 'Choose a sample reference before previewing an outfit.' }); return; }
      if (!state.selectedIds.length) { update({ notice: 'Select at least one piece for your sample outfit.' }); return; }
      stopTimers();
      const requestedIds = [...state.selectedIds];
      update({ generated: false, generatedItemIds: [], angle: 0, job: { kind: 'tryon', status: 'running', progress: 12, phase: 'Preparing the sample preview' }, notice: 'This demo plays a prerecorded sample. It does not call an image model.' });
      later(600, () => update({ job: { kind: 'tryon', status: 'running', progress: 48, phase: 'Loading sample outfit views' } }));
      later(1300, () => update({ job: { kind: 'tryon', status: 'running', progress: 82, phase: 'Preparing all eight sample angles' } }));
      later(2000, () => update({ generated: true, generatedItemIds: requestedIds, angle: 0, job: { kind: 'tryon', status: 'complete', progress: 100, phase: 'Prerecorded sample preview ready' }, notice: isSampleOutfit(requestedIds) ? 'Prerecorded sample: charcoal tee and gray joggers on a fictional person. No new image was generated.' : 'Prerecorded sample only: the image shows a charcoal tee and gray joggers, not your selected combination. Your selection is saved separately.' }));
    },
    selectPieces(ids, options) {
      const categories = new Set<string>(), seenIds = new Set<string>();
      const selectedIds = ids.filter(id => {
        const piece = state.garments.find(item => item.id === id);
        if (!piece || seenIds.has(id) || (!options?.allowMultiplePerCategory && categories.has(piece.category))) return false;
        seenIds.add(id); categories.add(piece.category); return true;
      });
      update({ ...invalidatePreview(), selectedIds });
    },
    saveLook(name, itemIds = state.selectedIds) {
      const ids = [...new Set(itemIds)].filter(id => state.garments.some(piece => piece.id === id));
      if (!ids.length) { update({ notice: 'Choose pieces to save a look.' }); return; }
      const existing = state.looks.find(look => look.source === 'saved' && look.itemIds.length === ids.length && look.itemIds.every(id => ids.includes(id)));
      if (existing) { update({ notice: `Already saved as ${existing.name}.` }); return; }
      lookCounter += 1;
      const nextName = name?.trim().slice(0, 80) || `Look ${String(lookCounter).padStart(2, '0')}`;
      update({ looks: [...state.looks, { id: createID(), name: nextName, itemIds: ids, pieces: state.garments.filter(piece => ids.includes(piece.id)).map(piece => ({ ...piece, angleImages: { ...piece.angleImages }, ...(piece.rotation16Images ? { rotation16Images: { ...piece.rotation16Images } } : {}) })), angle: state.angle, createdAt: new Date().toISOString(), source: 'saved' }], notice: `“${nextName}” saved. No generation used.` });
    },
    loadLook(id) {
      const look = state.looks.find(item => item.id === id); if (!look) return;
      if (look.inspirationImage) { update({ notice: 'This look was generated from outfit inspiration. View its saved images in Outfits.' }); return; }
      const clearedIds = new Set(state.clearedWishlistIds);
      const garments = addGarments((look.pieces ?? []).filter(piece => piece.wardrobeStatus !== 'wishlist' && !clearedIds.has(piece.id)));
      const selectedIds = look.itemIds.filter(itemId => garments.some(piece => piece.id === itemId));
      const notice = selectedIds.length === look.itemIds.length ? `“${look.name}” loaded.` : `Some pieces from “${look.name}” are no longer in your wardrobe.`;
      update({ ...invalidatePreview(), garments, selectedIds, stage: 'closet', notice });
    },
    removeLook(id) { update({ looks: state.looks.filter(look => look.id !== id) }); },
    updateLook(id, patch) {
      update({ looks: state.looks.map(look => look.id === id ? { ...look, ...(typeof patch.note === 'string' ? {note: patch.note.slice(0, 1000)} : {}), ...(typeof patch.favorite === 'boolean' ? {favorite: patch.favorite} : {}), ...(patch.name?.trim() ? { name: patch.name.trim().slice(0, 80) } : {}), ...(['accurate', 'identity', 'garment', 'proportions', 'needs-work'].includes(patch.feedback ?? '') ? { feedback: patch.feedback } : {}) } : look) });
    },
    addImportedGarment(input) {
      const validImage = (url: string | undefined) => !!url && /^(blob:|https?:\/\/|data:image\/|\/)/.test(url);
      if (!input || !validImage(input.image) || !['Tops', 'Layers', 'Bottoms', 'Shoes', 'Accessories'].includes(input.category)) return null;
      if (input.rotation16Images !== undefined && !isRotation16Map(input.rotation16Images)) return null;
      const sourceUrl = normalizeProductSource(input.sourceUrl);
      if (input.sourceUrl && !sourceUrl) return null;
      const duplicate = state.garments.find(piece => sourceUrl && piece.sourceUrl === sourceUrl && piece.name.trim().toLowerCase() === input.name.trim().toLowerCase() && piece.color.trim().toLowerCase() === input.color.trim().toLowerCase());
      if (duplicate) { update({ notice: `${duplicate.name} is already in your wardrobe.` }); return duplicate.id; }
      const id = input.id || createID(); if (state.garments.some(piece => piece.id === id)) return null;
      const item: Garment = { ...input, id, sourceUrl, name: input.name.trim().slice(0, 120) || 'New piece', wardrobeStatus: input.wardrobeStatus ?? 'owned' };
      for (const url of [item.image, item.backImage, ...Object.values(item.angleImages ?? {}), ...Object.values(item.rotation16Images ?? {})]) if (url?.startsWith('blob:')) ownedPhotoURLs.add(url);
      update({ garments: addGarments([item]), stage: 'closet', selectedCategories: [], categorySubtypes: {}, category: 'All', subtype: 'All', wardrobeFilter: 'all', query: '', notice: `${item.name} added to your wardrobe.`, shopping: { ...state.shopping, [id]: { status: 'ready', sources: sampleShoppingSources(item) } } });
      return id;
    },
    recordGeneratedFrame(key, itemIds, angle, blob, referenceSignature) {
      if (!key || !itemIds.length || !Number.isInteger(angle) || angle < 0 || angle > 7 || !blob.size || !blob.type.startsWith('image/')) return;
      if (itemIds.length !== state.selectedIds.length || new Set(itemIds).size !== itemIds.length || itemIds.some(id => !state.selectedIds.includes(id))) return;
      const existing = state.looks.find(look => look.generationKey === key);
      if (existing?.frames?.some(frame => frame.angle === angle)) return;
      // Own a separate URL so fitting-room eviction/unmount never breaks the saved outfit.
      const url = createURL(blob); ownedOutfitURLs.add(url);
      const frame = { angle, url, mimeType: blob.type };
      if (existing) {
        update({ looks: state.looks.map(look => look.id === existing.id ? {...look, frames: [...(look.frames ?? []), frame].sort((a,b)=>a.angle-b.angle)} : look) });
      } else {
        lookCounter += 1;
        const name = `Outfit ${String(lookCounter).padStart(2, '0')}`;
        update({ looks: [...state.looks, { id: createID(), name, itemIds: [...itemIds], pieces: state.garments.filter(piece => itemIds.includes(piece.id)).map(piece => ({ ...piece })), angle: 0, createdAt: new Date().toISOString(), source: 'seedream', generationKey: key, referenceSignature, frames: [frame] }], notice: `${name} added to Outfits. More angles appear as they finish.` });
      }
    },
    recordInspiredFrame(key, sourceImage, angle, blob, referenceSignature) {
      if (!key || !/^data:image\/(png|jpeg|webp|avif);base64,/.test(sourceImage) || !Number.isInteger(angle) || angle < 0 || angle > 7 || !blob.size || !blob.type.startsWith('image/')) return;
      const existing = state.looks.find(look => look.generationKey === key);
      if (existing && (!existing.inspirationImage || existing.inspirationImage !== sourceImage || existing.referenceSignature !== referenceSignature || existing.frames?.some(frame => frame.angle === angle))) return;
      const url = createURL(blob); ownedOutfitURLs.add(url);
      const frame = { angle, url, mimeType: blob.type };
      if (existing) {
        update({ looks: state.looks.map(look => look.id === existing.id ? { ...look, frames: [...(look.frames ?? []), frame].sort((a, b) => a.angle - b.angle) } : look) });
      } else {
        lookCounter += 1;
        const id = createID();
        update({ looks: [...state.looks, {
          id, name: `Inspired look ${String(lookCounter).padStart(2, '0')}`, itemIds: [], angle: 0,
          createdAt: new Date().toISOString(), source: 'seedream', generationKey: key, referenceSignature,
          inspirationImage: sourceImage,
          pieces: [{ id: `inspiration-${id}`, name: 'Inspired outfit', image: sourceImage, source: 'photo', category: 'Tops', subtype: 'Outfit inspiration', color: 'From reference', material: 'Not identified' }],
          frames: [frame],
        }], notice: 'Inspired look saved to Outfits. Your wardrobe selection is unchanged.' });
      }
    },
    saveGeneratedLook(itemIds, angle) {
      // A late completion must never save the pieces from a newer selection.
      if (!itemIds.length || itemIds.length !== state.selectedIds.length || new Set(itemIds).size !== itemIds.length || itemIds.some(id => !state.selectedIds.includes(id))) return;
      lookCounter += 1;
      const name = `Look ${String(lookCounter).padStart(2, '0')}`;
      update({ looks: [...state.looks, { id: createID(), name, itemIds: [...itemIds], pieces: state.garments.filter(piece => itemIds.includes(piece.id)).map(piece => ({ ...piece })), angle: Number.isFinite(angle) ? ((Math.trunc(angle) % 8) + 8) % 8 : 0, createdAt: new Date().toISOString(), source: 'seedream' }], notice: `“${name}” pieces saved for this session. Download a generated view to keep the image.` });
    },
    setAngle(angle) { if (Number.isFinite(angle)) update({ angle: ((Math.trunc(angle) % ANGLE_LABELS.length) + ANGLE_LABELS.length) % ANGLE_LABELS.length }); },
    setCategory(category) { update({ category, subtype: 'All' }); },
    toggleCategory(category) {
      if(category==='All'){update({category:'All',subtype:'All',selectedCategories:[],categorySubtypes:{}});return;}
      const selectedCategories=state.selectedCategories.includes(category)?state.selectedCategories.filter(value=>value!==category):[...state.selectedCategories,category];
      const categorySubtypes={...state.categorySubtypes};delete categorySubtypes[category];
      update({selectedCategories,categorySubtypes,category:selectedCategories.at(-1)??'All',subtype:'All'});
    },
    toggleCategorySubtype(category,subtype) {
      if(!subtypeOptions(category,state.garments).includes(subtype))return;
      const selectedCategories=state.selectedCategories.includes(category)?state.selectedCategories:[...state.selectedCategories,category];
      const categorySubtypes={...state.categorySubtypes};
      if(categorySubtypes[category]===subtype||subtype==='All')delete categorySubtypes[category];else categorySubtypes[category]=subtype;
      update({selectedCategories,categorySubtypes,category,subtype:categorySubtypes[category]??'All'});
    },
    setSubtype(subtype) {
      if (subtypeOptions(state.category, state.garments).includes(subtype)) update({ subtype, categorySubtypes:state.category==='All'?{}:{...state.categorySubtypes,[state.category]:subtype} });
    },
    updateGarment(id, patch) {
      const current = state.garments.find((garment) => garment.id === id);
      if (!current) return;
      const clean: Partial<Garment> = {};
      for (const key of ['image', 'backImage', 'sourceUrl'] as const) if (typeof patch[key] === 'string' && /^(blob:|https?:\/\/|data:image\/|\/)/.test(patch[key]!)) { clean[key] = patch[key]; if (patch[key]!.startsWith('blob:')) ownedPhotoURLs.add(patch[key]!); }
      if (patch.angleImages) { clean.angleImages = { ...current.angleImages }; for (const [angle, url] of Object.entries(patch.angleImages)) if (/^[0-7]$/.test(angle) && typeof url === 'string' && /^(blob:|https?:\/\/|data:image\/|\/)/.test(url)) { clean.angleImages[Number(angle) as 0] = url; if (url.startsWith('blob:')) ownedPhotoURLs.add(url); } }
      if (patch.rotation16Images) { clean.rotation16Images = { ...current.rotation16Images }; for (const [angle, url] of Object.entries(patch.rotation16Images)) if (isRotation16Index(angle) && isRotationImage(url)) { clean.rotation16Images[Number(angle) as 0] = url; if (url.startsWith('blob:')) ownedPhotoURLs.add(url); } }
      if (typeof patch.estimatedRotation16 === 'boolean') clean.estimatedRotation16 = patch.estimatedRotation16;

      if (patch.wardrobeStatus === 'owned' || patch.wardrobeStatus === 'wishlist') clean.wardrobeStatus = patch.wardrobeStatus;
      if (patch.size !== undefined) clean.size = patch.size.trim().slice(0, 40) || undefined;
      if (patch.material !== undefined) clean.material = patch.material.trim().slice(0, 120);
      if (patch.purchasedAt !== undefined) {
        const value = patch.purchasedAt.trim();
        if (value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(`${value}T12:00:00Z`)) || new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) !== value)) {
          update({ notice: 'Enter a valid purchase date.' }); return;
        }
        clean.purchasedAt = value || undefined;
      }
      const fitChanged = 'size' in clean && clean.size !== current.size && state.selectedIds.includes(id);
      update({ ...(fitChanged ? invalidatePreview() : {}), garments: state.garments.map((garment) => garment.id === id ? { ...garment, ...clean } : garment), notice: fitChanged ? 'Item details saved on this device. Size changed; preview this outfit again.' : 'Item details saved on this device.' });
    },
    saveBodyMeasurements(profile) {
      if (!isFitProfile(profile)) return;
      update({ fitData: { pieces: state.fitData?.pieces ?? {}, profile: structuredClone(profile) } });
    },
    savePieceFit(id, fit) {
      if (!state.garments.some(piece => piece.id === id) || !isPieceFit(fit)) return;
      const pieces = { ...state.fitData?.pieces, [id]: structuredClone(fit) };
      if (!Object.keys(fit).length) delete pieces[id];
      const fitData = { ...(state.fitData?.profile ? { profile: state.fitData.profile } : {}), pieces };
      if (isWardrobeFitData(fitData)) update({ fitData });
    },
    setWardrobeFilter(wardrobeFilter) {
      if (['all', 'owned', 'wishlist'].includes(wardrobeFilter)) update({ wardrobeFilter });
    },
    clearWishlist() {
      const ids = new Set(state.garments.filter(piece => piece.wardrobeStatus === 'wishlist').map(piece => piece.id));
      if (!ids.size) return;
      const selectedIds = state.selectedIds.filter(id => !ids.has(id));
      const fitData = state.fitData;
      const removedFitDetails = fitData && Object.keys(fitData.pieces).some(id => ids.has(id));
      update({
        ...(selectedIds.length !== state.selectedIds.length ? invalidatePreview() : {}),
        garments: state.garments.filter(piece => !ids.has(piece.id)),
        selectedIds,
        ...(removedFitDetails ? { fitData: { ...fitData, pieces: Object.fromEntries(Object.entries(fitData.pieces).filter(([id]) => !ids.has(id))) } } : {}),
        shopping: Object.fromEntries(Object.entries(state.shopping).filter(([id]) => !ids.has(id))),
        clearedWishlistIds: [...new Set([...(state.clearedWishlistIds ?? []), ...ids])],
        notice: `Removed ${ids.size} ${ids.size === 1 ? 'piece' : 'pieces'} from your wishlist.`,
      });
    },
    setQuery(query) { update({ query }); },
    setCity(city) {
      const value = city.trim().slice(0, 80);
      if (value) update({ city: value, notice: 'Demo location updated. Weather is illustrative sample data, not a live forecast.' });
    },
    toggleTheme() { update({ theme: state.theme === 'light' ? 'dark' : 'light' }); },
    setConsent(consent) { update({ consent, notice: consent ? 'Illustrative preference only. This demo does not sign in to ChatGPT or access account knowledge.' : '' }); },
    reset() {
      stopTimers(); stopShopping(); releasePhotos(); lookCounter = 0;
      update({ ...initialDemoState(), ...(state.fitData !== undefined ? { fitData: null } : {}) });
    },
    loadSample() {
      stopTimers();
      update({ ...initialDemoState(), stage: 'closet', referenceReady: true, garments: addGarments(allGarments), looks: state.looks, shopping: state.shopping, theme: state.theme, clearedWishlistIds: state.clearedWishlistIds, notice: 'Sample closet loaded with a fictional reference. Your saved pieces and outfits remain on this device.' });
      prepareShopping(allGarments);
      lookCounter = state.looks.length;
    },
    cancelJob() {
      const isCapture = state.job?.kind === 'capture';
      const wasRunning = state.job?.status === 'running';
      stopTimers();
      update({ job: null, ...(isCapture && wasRunning ? { stage: 'capture' as const, reviewedIds: [] } : {}), notice: wasRunning ? 'Demo action canceled. Nothing will finish in the background.' : '' });
    },
    clearNotice() { update({ notice: '' }); },
  };

  return {
    reportStorageError: () => update({ notice: 'Device storage is unavailable or full. Keep this page open and download important images.' }),
    mergeLocalGarments: (pieces: Garment[]) => {
      const incoming = new Map(pieces.map(piece => [piece.id, piece]));
      const previous = new Map(state.garments.map(piece => [piece.id, piece]));
      const localImage = (image?: string) => !!image && /^(blob:|data:)/.test(image);
      const refresh = (piece: Garment, existed: boolean): Garment => {
        const fresh = incoming.get(piece.id);
        if (!fresh) return piece;
        const angles = fresh.angleImages && Object.keys(fresh.angleImages).length
          ? { angleImages: { ...piece.angleImages, ...Object.fromEntries(Object.entries(fresh.angleImages).map(([angle, image]) => [angle, localImage(piece.angleImages?.[Number(angle) as 0]) ? piece.angleImages?.[Number(angle) as 0] : image])) }, estimatedAngles: fresh.estimatedAngles ?? piece.estimatedAngles }
          : {};
        const rotation16 = isRotation16Map(fresh.rotation16Images) && Object.keys(fresh.rotation16Images).length
          ? { rotation16Images: { ...piece.rotation16Images, ...Object.fromEntries(Object.entries(fresh.rotation16Images).map(([angle, image]) => [angle, localImage(piece.rotation16Images?.[Number(angle) as 0]) ? piece.rotation16Images?.[Number(angle) as 0] : image])) }, estimatedRotation16: fresh.estimatedRotation16 ?? piece.estimatedRotation16 }
          : {};
        const image = piece.source === 'sample' || localImage(piece.image) ? piece.image : fresh.image;
        const retailerImages = fresh.retailerImages?.map(reference => {
          const restored = piece.retailerImages?.find(previous => previous.view === reference.view || (!!reference.sourceImageUrl && previous.sourceImageUrl === reference.sourceImageUrl));
          return { ...reference, image: localImage(restored?.image) ? restored!.image : reference.image };
        }) ?? piece.retailerImages;
        if (!fresh.videoEvidence) return { ...piece, ...angles, ...rotation16, image, retailerImages, backImage: localImage(piece.backImage) ? piece.backImage : fresh.backImage ?? piece.backImage };
        const baseline = piece.videoSourceDetails;
        const unconfirmed = (value?: string) => !value || /^(not confirmed|not specified|unknown)$/i.test(value);
        const refreshSize = !existed || (baseline ? piece.size === baseline.size : unconfirmed(piece.size));
        const refreshMaterial = !existed || (baseline ? piece.material === baseline.material : unconfirmed(piece.material));
        return {
          ...piece, ...angles, ...rotation16, image, retailerImages,
          name: fresh.name, brand: fresh.brand, color: fresh.color, category: fresh.category, subtype: fresh.subtype,
          catalogDescription: fresh.catalogDescription ?? piece.catalogDescription,
          catalogFitNote: fresh.catalogFitNote ?? piece.catalogFitNote,
          size: refreshSize ? fresh.size : piece.size, material: refreshMaterial ? fresh.material : piece.material,
          backImage: localImage(piece.backImage) ? piece.backImage : fresh.backImage,
          videoEvidence: {
            ...fresh.videoEvidence,
            preparedViews: (['front', 'back'] as const).filter(side =>
              (localImage(side === 'front' ? piece.image : piece.backImage) ? piece.videoEvidence : fresh.videoEvidence)?.preparedViews?.includes(side)),
            ...((fresh.videoEvidence.originalImages || localImage(piece.videoEvidence?.originalImages?.front)) ? { originalImages: {
              front: localImage(piece.videoEvidence?.originalImages?.front) ? piece.videoEvidence!.originalImages!.front : fresh.videoEvidence.originalImages!.front,
              back: localImage(piece.videoEvidence?.originalImages?.back) ? piece.videoEvidence!.originalImages!.back : fresh.videoEvidence.originalImages?.back,
            } } : {}),
          },
          videoSourceDetails: { size: fresh.size, material: fresh.material },
        };
      };
      const availablePieces = state.clearedWishlistIds?.length ? pieces.filter(piece => piece.wardrobeStatus !== 'wishlist') : pieces;
      const garments = addGarments(availablePieces).map(piece => refresh(piece, previous.has(piece.id)));
      update({ garments, looks: state.looks.map(look => ({ ...look, pieces: look.pieces?.map(piece => refresh(piece, true)) })) });
    },
    restore: (saved: WishlistState, urls: string[] = []) => {
      urls.forEach(url => ownedPhotoURLs.add(url));
      lookCounter = saved.looks?.length ?? 0;
      update({ ...initialDemoState(), ...saved, fitData: saved.fitData, job: null, notice: '', shopping: Object.fromEntries(Object.entries(saved.shopping ?? {}).map(([id, entry]) => [id, { ...entry, status: 'ready', sources: entry.sources ?? [] }])) });
    },
    getSnapshot: () => state,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    actions,
    dispose: () => { stopTimers(); stopShopping(); releasePhotos(); },
  };
}

export const wardrobeStorageKey = (myCloset: boolean) => myCloset ? 'wardrobe-my-closet' : 'wardrobe';
export async function loadMyClosetCatalog(fetcher: typeof fetch = fetch, signal?: AbortSignal) {
  const results = await Promise.allSettled(['/api/my-closet/pieces', '/dream/catalog.json'].map(async url => {
    const response = await fetcher(url, { signal, cache: 'no-store' });
    if (!response.ok) throw new Error('Collection unavailable');
    const pieces: Garment[] = await response.json();
    if (!Array.isArray(pieces) || pieces.some(piece => piece.rotation16Images !== undefined && !isRotation16Map(piece.rotation16Images))) throw new Error('Invalid collection');
    return url === '/dream/catalog.json' ? pieces.map(piece => ({ ...piece, wardrobeStatus: 'wishlist' as const })) : pieces;
  }));
  return { pieces: results.flatMap(result => result.status === 'fulfilled' ? result.value : []), complete: results.every(result => result.status === 'fulfilled') };
}
export function useDemo(myCloset = false, cloud?: {scope:string;userId:string}) {
  const [catalogStatus, setCatalogStatus] = useState<'loading' | 'ready' | 'error'>(cloud?'ready':'loading');
  const [catalogRevision, setCatalogRevision] = useState(0);
  const storageKey = cloud ? `wardrobe-cloud:${cloud.scope}:${cloud.userId}` : wardrobeStorageKey(myCloset);
  const [libraryReady, setLibraryReady] = useState(false);
  const storeRef = useRef<ReturnType<typeof createDemoStore> | null>(null);
  if (!storeRef.current) {
    storeRef.current = createDemoStore(undefined, {}, !cloud && !myCloset && import.meta.env.DEV && new URLSearchParams(window.location.search).get('onboarding') !== '1');
    if (myCloset || cloud) storeRef.current.actions.setStage('closet');
  }
  const store = storeRef.current;
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useEffect(() => {
    let active = true;
    let unsubscribe = () => {};
    let restoredSuccessfully = false;
    loadLocalValue<WishlistState>(storageKey).then(saved => {
      if (!active) { saved?.urls.forEach(url => URL.revokeObjectURL(url)); return; }
      if (saved) {
        if (!Array.isArray(saved.value.garments) || !Array.isArray(saved.value.looks)) {
          saved.urls.forEach(url => URL.revokeObjectURL(url));
          throw new Error('Saved wardrobe could not be read');
        }
        store.restore(saved.value, saved.urls);
      }
      restoredSuccessfully = true;
    }).catch(() => { if (active) store.reportStorageError(); }).finally(() => {
      if (!active) return;
      const durableSnapshot = () => ({ ...store.getSnapshot(), job: null, notice: '', query: '', category: 'All' as const, subtype: 'All', selectedCategories: [], categorySubtypes: {}, wardrobeFilter: 'all' as const, reviewedIds: [] });
      let previous = JSON.stringify(durableSnapshot());
      if (restoredSuccessfully) unsubscribe = store.subscribe(() => {
        const snapshot = durableSnapshot();
        const signature = JSON.stringify(snapshot);
        if (signature === previous) return;
        previous = signature;
        saveLocalValue(storageKey, snapshot).catch(() => { if (active) store.reportStorageError(); });
      });
      setLibraryReady(true);
      if (!cloud && !myCloset) fetch('/dream/catalog.json').then(response => response.ok ? response.json() : []).then((pieces: Garment[]) => {
        if (active && Array.isArray(pieces) && pieces.length) store.mergeLocalGarments(pieces);
      }).catch(() => {});
      if (!cloud && import.meta.env.DEV && !myCloset) {
        fetch('/api/local-closet/pieces').then(response => response.ok ? response.json() : []).then((pieces: Garment[]) => {
          if (active && Array.isArray(pieces) && pieces.length) store.mergeLocalGarments(pieces);
        }).catch(() => {});
      }
    });
    return () => { active = false; unsubscribe(); store.dispose(); };
  }, [store, storageKey, myCloset, cloud]);
  useEffect(() => {
    if (cloud || !myCloset || !libraryReady) return;
    const controller = new AbortController();
    setCatalogStatus('loading');
    loadMyClosetCatalog(fetch, controller.signal)
      .then(({ pieces, complete }) => {
        if (controller.signal.aborted) return;
        store.mergeLocalGarments(pieces);
        setCatalogStatus(complete ? 'ready' : 'error');
      }).catch(() => { if (!controller.signal.aborted) setCatalogStatus('error'); });
    return () => controller.abort();
  }, [store, libraryReady, myCloset, catalogRevision, cloud]);
  return { ...state, libraryStorageKey:storageKey, applyCloudLibrary:(document:CloudDocument,metadata:DemoState['cloudSync'])=>store.restore({...store.getSnapshot(),...document,fitData:document.fitData,selectedIds:store.getSnapshot().selectedIds.filter(id=>document.garments.some(piece=>piece.id===id)),cloudSync:metadata}), allGarments: state.garments, ...store.actions, libraryReady, catalogStatus, refreshCatalog: () => setCatalogRevision(value => value + 1) };
}
