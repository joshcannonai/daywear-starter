import type { DemoState, Garment } from './demo-types';
import { isRotation16Map } from './garment-rotation';
import { packLocalValue, unpackLocalValue } from './local-persistence';
import { initialDemoState } from './useDemo';
import { isWardrobeFitData } from '../../cloud/fit-profile';

export const MAX_BACKUP_MB = 256;
export const MAX_BACKUP_BYTES = MAX_BACKUP_MB * 1024 * 1024;
export const MAX_ARCHIVE_BYTES = 8 * 1024 * 1024 * 1024;
const ARCHIVE_MAGIC = 'DAYWEAR\n';
const HEADER_BYTES = 12;
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;
const imageType = (type: string) => /^image\/(png|jpeg|webp|avif)$/.test(type);
type ArchiveImage = { id: string; type: string; offset: number; size: number; sha256: string };
type BackupProgress = (message: string) => void;
const failure = () => new Error('This is not a valid DayWear wardrobe backup.');
const categories = ['Tops', 'Layers', 'Bottoms', 'Shoes', 'Accessories'];
const safeImage = (value: unknown) => typeof value === 'string' && /^(blob:|data:image\/(png|jpeg|webp|avif);base64,|https?:\/\/|\/[^/])/.test(value);
const garment = (value: unknown): value is Garment => {
  if (!value || typeof value !== 'object') return false;
  const item = value as Garment;
  const evidence = item.videoEvidence;
  if (item.rotation16Images !== undefined && !isRotation16Map(item.rotation16Images)) return false;
  if (item.estimatedRotation16 !== undefined && typeof item.estimatedRotation16 !== 'boolean') return false;
  if (item.retailerImages !== undefined && (!Array.isArray(item.retailerImages) || !item.retailerImages.every(reference => reference && typeof reference.view === 'string' && reference.view.length > 0 && safeImage(reference.image)))) return false;
  if (evidence?.originalImages && (!safeImage(evidence.originalImages.front) || (evidence.originalImages.back !== undefined && !safeImage(evidence.originalImages.back)))) return false;
  if (evidence?.preparedViews !== undefined && (!Array.isArray(evidence.preparedViews) || !evidence.preparedViews.every(side => side === 'front' || side === 'back'))) return false;
  return typeof item.id === 'string' && !!item.id && ['name', 'subtype', 'color', 'material'].every(key => typeof item[key as keyof Garment] === 'string') && categories.includes(item.category) && ['sample', 'photo', 'video', 'link'].includes(item.source) && safeImage(item.image) && (item.backImage === undefined || safeImage(item.backImage)) && (item.angleImages === undefined || Object.entries(item.angleImages).every(([angle, url]) => /^[0-7]$/.test(angle) && safeImage(url)));
};
function validateState(value: unknown): DemoState {
  if (!value || typeof value !== 'object') throw failure();
  const state = value as DemoState;
  if (!Array.isArray(state.garments) || !state.garments.every(garment) || new Set(state.garments.map(item => item.id)).size !== state.garments.length || !Array.isArray(state.selectedIds) || !state.selectedIds.every(id => typeof id === 'string') || !Array.isArray(state.looks)) throw failure();
  for (const look of state.looks) {
    if (!look || typeof look.id !== 'string' || typeof look.name !== 'string' || !Array.isArray(look.itemIds) || !look.itemIds.every(id => typeof id === 'string') || (look.pieces !== undefined && (!Array.isArray(look.pieces) || !look.pieces.every(garment))) || (look.frames !== undefined && (!Array.isArray(look.frames) || !look.frames.every(frame => Number.isInteger(frame.angle) && frame.angle >= 0 && frame.angle < 8 && safeImage(frame.url) && typeof frame.mimeType === 'string' && frame.mimeType.startsWith('image/'))))) throw failure();
  }
  if (state.fitData != null && (!isWardrobeFitData(state.fitData) || Object.keys(state.fitData.pieces).some(id => !state.garments.some(piece => piece.id === id)))) throw failure();
  const base = initialDemoState();
  return { ...base, garments: state.garments, looks: state.looks, ...(state.fitData !== undefined ? { fitData: state.fitData } : {}), selectedIds: state.selectedIds.filter(id => state.garments.some(item => item.id === id)), theme: state.theme === 'dark' ? 'dark' : 'light', city: typeof state.city === 'string' ? state.city.slice(0, 80) : base.city, stage: 'closet' };
}
const readImage = async (url: string) => { const response = await fetch(url); if (!response.ok) throw new Error('An image could not be included in the backup.'); const blob = await response.blob(); if (!blob.type.startsWith('image/')) throw new Error('An image could not be included in the backup.'); return blob; };
export async function encodeWardrobeBackup(state: DemoState, readBlob = readImage): Promise<string> {
  const packed = await packLocalValue(validateState(state), readBlob);
  const pendingImages = new Map<string, Promise<Blob>>();
  // Local source images also need to survive moving or losing the original files.
  const walk = async (value: unknown): Promise<unknown> => {
    if (typeof value === 'string' && (value.startsWith('/api/local-closet/') || value.startsWith('/api/my-closet/') || value.startsWith('/demo/') || value.startsWith('/dream/'))) {
      if (!packed.blobs[value]) {
        let pending = pendingImages.get(value);
        if (!pending) { pending = readBlob(value); pendingImages.set(value, pending); }
        packed.blobs[value] = await pending;
      }
      return { __daywearBlob: value };
    }
    if (Array.isArray(value)) return Promise.all(value.map(walk));
    if (value && typeof value === 'object') return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([key, item]) => [key, await walk(item)])));
    return value;
  };
  const value = await walk(packed.value);
  const blobs: Record<string, { type: string; data: string }> = {};
  for (const [key, blob] of Object.entries(packed.blobs)) blobs[key] = { type: blob.type, data: '' };
  const backup = { format: 'daywear-wardrobe', version: 1, createdAt: new Date().toISOString(), value, blobs };
  const metadataBytes = new TextEncoder().encode(JSON.stringify(backup)).byteLength;
  const imageBytes = Object.values(packed.blobs).reduce((sum, blob) => sum + 4 * Math.ceil(blob.size / 3), 0);
  if (metadataBytes + imageBytes > MAX_BACKUP_BYTES) throw new Error(`This wardrobe exceeds the ${MAX_BACKUP_MB} MB backup limit.`);
  for (const [key, blob] of Object.entries(packed.blobs)) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = ''; for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    blobs[key] = { type: blob.type, data: btoa(binary) };
  }
  return JSON.stringify(backup);
}
export function decodeWardrobeBackup(text: string, createURL = (blob: Blob) => URL.createObjectURL(blob), revokeURL = (url: string) => URL.revokeObjectURL(url)) {
  if (text.length > MAX_BACKUP_BYTES || new TextEncoder().encode(text).byteLength > MAX_BACKUP_BYTES) throw new Error(`Choose a backup no larger than ${MAX_BACKUP_MB} MB.`);
  let input: { format: string; version: number; value: unknown; blobs: Record<string, { type: string; data: string }> };
  try { input = JSON.parse(text); } catch { throw failure(); }
  if (!input || input.format !== 'daywear-wardrobe' || input.version !== 1 || !input.blobs || typeof input.blobs !== 'object' || Array.isArray(input.blobs)) throw failure();
  const blobs: Record<string, Blob> = {};
  try { for (const [key, entry] of Object.entries(input.blobs)) { if (!entry || !/^image\/(png|jpeg|webp|avif)$/.test(entry.type) || typeof entry.data !== 'string') throw failure(); blobs[key] = new Blob([Uint8Array.from(atob(entry.data), character => character.charCodeAt(0))], { type: entry.type }); } } catch { throw failure(); }
  const urls: string[] = [];
  try {
    const restored = unpackLocalValue<DemoState>({ version: 1, value: input.value, blobs }, blob => { const url = createURL(blob); urls.push(url); return url; });
    return { value: validateState(restored.value), urls };
  } catch { urls.forEach(revokeURL); throw failure(); }
}

async function imageHash(blob: Blob) {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Version 2 keeps image bytes in Blob parts, never in a multi-gigabyte JSON string. */
export async function createWardrobeArchive(state: DemoState, readBlob = readImage, progress: BackupProgress = () => {}) {
  const sources = new Map<string, string>();
  const walk = (item: unknown, imageField = false): unknown => {
    if (typeof item === 'string' && (/^(blob:|data:image\/|\/api\/(local-closet|my-closet)\/|\/demo\/|\/dream\/)/.test(item) || (imageField && /^https?:\/\//.test(item)))) {
      if (!sources.has(item)) sources.set(item, `image-${sources.size}`);
      return { __daywearBlob: sources.get(item) };
    }
    if (Array.isArray(item)) return item.map(value => walk(value, imageField));
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).map(([key, value]) => [key, walk(value, imageField || /^(image|thumbnailImage|backImage|inspirationImage|url|angleImages|rotation16Images|originalImages)$/.test(key))]));
    return item;
  };
  const value = walk(validateState(state));
  const entries = [...sources];
  const blobs: Blob[] = new Array(entries.length);
  const hashes: string[] = new Array(entries.length);
  let next = 0, completed = 0, totalBytes = 0;
  // Bound network and hashing work even for a thousand-image wardrobe.
  const results = await Promise.allSettled(Array.from({ length: Math.min(4, entries.length) }, async () => {
    while (next < entries.length) {
      const index = next++;
      const blob = await readBlob(entries[index][0]);
      if (!imageType(blob.type) || !blob.size) throw new Error('A wardrobe image is empty or unsupported. Nothing was exported.');
      totalBytes += blob.size;
      if (totalBytes > MAX_ARCHIVE_BYTES - MAX_MANIFEST_BYTES - HEADER_BYTES) throw new Error('This wardrobe exceeds the 8 GiB backup limit.');
      blobs[index] = blob;
      hashes[index] = await imageHash(blob);
      progress(`Preparing images: ${++completed} of ${entries.length}`);
    }
  }));
  for (const result of results) if (result.status === 'rejected') throw result.reason;
  let offset = 0;
  const images: ArchiveImage[] = entries.map(([, id], index) => {
    const image = { id, type: blobs[index].type, offset, size: blobs[index].size, sha256: hashes[index] };
    offset += image.size;
    return image;
  });
  const manifest = new TextEncoder().encode(JSON.stringify({ format: 'daywear-wardrobe', version: 2, createdAt: new Date().toISOString(), value, images }));
  if (manifest.byteLength > MAX_MANIFEST_BYTES) throw new Error('The wardrobe metadata exceeds the 16 MiB backup limit.');
  const header = new Uint8Array(HEADER_BYTES);
  header.set(new TextEncoder().encode(ARCHIVE_MAGIC));
  new DataView(header.buffer).setUint32(8, manifest.byteLength, true);
  return new Blob([header, manifest, ...blobs], { type: 'application/octet-stream' });
}

export async function readWardrobeBackup(file: Blob, createURL = (blob: Blob) => URL.createObjectURL(blob), revokeURL = (url: string) => URL.revokeObjectURL(url), progress: BackupProgress = () => {}) {
  if (file.size > MAX_ARCHIVE_BYTES) throw new Error('Choose a backup no larger than 8 GiB.');
  const header = new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer());
  if (new TextDecoder().decode(header.slice(0, 8)) !== ARCHIVE_MAGIC) {
    if (file.size > MAX_BACKUP_BYTES) throw new Error(`Legacy JSON backups must be no larger than ${MAX_BACKUP_MB} MB. Choose a .daywear backup for a larger wardrobe.`);
    return decodeWardrobeBackup(await file.text(), createURL, revokeURL);
  }
  if (header.length !== HEADER_BYTES) throw failure();
  const manifestSize = new DataView(header.buffer).getUint32(8, true);
  const payloadStart = HEADER_BYTES + manifestSize;
  if (!manifestSize || manifestSize > MAX_MANIFEST_BYTES || payloadStart > file.size) throw failure();
  let manifest: { format: string; version: number; value: unknown; images: ArchiveImage[] };
  try { manifest = JSON.parse(await file.slice(HEADER_BYTES, payloadStart).text()); } catch { throw failure(); }
  if (!manifest || manifest.format !== 'daywear-wardrobe' || manifest.version !== 2 || !Array.isArray(manifest.images)) throw failure();
  const blobs: Record<string, Blob> = Object.create(null);
  let offset = 0;
  for (const image of manifest.images) {
    if (!image || typeof image.id !== 'string' || !/^image-\d+$/.test(image.id) || Object.hasOwn(blobs, image.id) || typeof image.type !== 'string' || !imageType(image.type) || !Number.isSafeInteger(image.offset) || image.offset !== offset || !Number.isSafeInteger(image.size) || image.size <= 0 || image.size > file.size - payloadStart - offset || typeof image.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(image.sha256)) throw failure();
    blobs[image.id] = file.slice(payloadStart + offset, payloadStart + offset + image.size, image.type);
    offset += image.size;
  }
  if (payloadStart + offset !== file.size) throw failure();
  for (let index = 0; index < manifest.images.length; index++) {
    const image = manifest.images[index];
    if (await imageHash(blobs[image.id]) !== image.sha256) throw new Error('A backup image is damaged. Your current wardrobe has not been replaced.');
    progress(`Verifying images: ${index + 1} of ${manifest.images.length}`);
  }
  const urls: string[] = [];
  try {
    const restored = unpackLocalValue<DemoState>({ version: 1, value: manifest.value, blobs }, blob => {
      const url = createURL(blob); urls.push(url); return url;
    });
    const value = validateState(restored.value);
    return { value, urls };
  } catch (reason) { urls.forEach(revokeURL); throw reason; }
}
