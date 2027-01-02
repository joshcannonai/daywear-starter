import { type PreparedGarmentBuffer, type RgbaImage, prepareGarmentBuffer } from '../../platform/garment-image';

export interface PreparedImage {
  /** Display source: a trimmed/knocked-out data URL, or the original URL when pixels are unreadable. */
  src: string;
  /** Visible content aspect (width / height); untrimmed natural aspect when unprocessed. */
  aspect: number | null;
  processed: boolean;
  knockedOut: boolean;
}

const MAX_EDGE = 720;
const PREP_CACHE_VERSION = 'v3';
const cache = new Map<string, Promise<PreparedImage>>();
const decoded = new Set<string>();
const IDB_NAME = 'daywear-garment-prep';
const IDB_STORE = 'prepared';

function loadImage(url: string, crossOrigin: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${url}`));
    img.src = url;
  });
}

/** Decode a display source so the first paint never shows a blank frame. */
export async function decodeDisplaySrc(src: string): Promise<void> {
  if (!src || decoded.has(src)) return;
  try {
    const img = await loadImage(src, false);
    await img.decode?.().catch(() => undefined);
    decoded.add(src);
  } catch {
    // A missing image still resolves so the widget can fall back to a placeholder.
  }
}

export function isDisplaySrcDecoded(src: string): boolean {
  return decoded.has(src);
}

/** Ask Supabase Storage for a widget-sized bitmap when the URL is a public object. */
export function sizedGarmentUrl(url: string, width = MAX_EDGE): string {
  try {
    const parsed = new URL(url, typeof location === 'undefined' ? 'https://daywear.vercel.app' : location.href);
    if (!parsed.pathname.includes('/storage/v1/object/')) return url;
    parsed.pathname = parsed.pathname.replace('/storage/v1/object/', '/storage/v1/render/image/');
    parsed.searchParams.set('width', String(width));
    parsed.searchParams.set('resize', 'contain');
    return parsed.toString();
  } catch {
    return url;
  }
}

export function preloadGarmentUrls(urls: (string | null | undefined)[]): void {
  if (typeof document === 'undefined') return;
  for (const url of urls) {
    if (!url) continue;
    const href = sizedGarmentUrl(url);
    const marker = href.replace(/"/g, '');
    if (document.head.querySelector(`link[data-dw-preload="${marker}"]`)) continue;
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'image';
    link.href = href;
    link.dataset.dwPreload = marker;
    document.head.append(link);
  }
}

function openPrepDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readPersistent(url: string): Promise<PreparedImage | null> {
  const db = await openPrepDb();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(`${PREP_CACHE_VERSION}:${url}`);
      req.onsuccess = () => {
        const value = req.result as PreparedImage | undefined;
        resolve(value?.src ? value : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writePersistent(url: string, value: PreparedImage): Promise<void> {
  if (!value.processed) return;
  const db = await openPrepDb();
  if (!db) return;
  await new Promise<void>(resolve => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, `${PREP_CACHE_VERSION}:${url}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function yieldToMain(): Promise<void> {
  return new Promise(resolve => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
    else setTimeout(resolve, 0);
  });
}

async function runPrep(img: RgbaImage): Promise<PreparedGarmentBuffer> {
  await yieldToMain();
  return prepareGarmentBuffer(img, MAX_EDGE);
}

async function rasterize(img: HTMLImageElement): Promise<RgbaImage> {
  const scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(img, {
        resizeWidth: w,
        resizeHeight: h,
        resizeQuality: 'high',
      });
      const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true }) as
        | OffscreenCanvasRenderingContext2D
        | CanvasRenderingContext2D
        | null;
      if (!ctx) throw new Error('No 2D context');
      ctx.drawImage(bitmap, 0, 0, w, h);
      bitmap.close();
      const pixels = ctx.getImageData(0, 0, w, h);
      return { width: w, height: h, data: pixels.data };
    } catch {
      // Fall through to a DOM canvas.
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No 2D context');
  ctx.drawImage(img, 0, 0, w, h);
  const pixels = ctx.getImageData(0, 0, w, h);
  return { width: w, height: h, data: pixels.data };
}

function encodePrepared(prepared: PreparedGarmentBuffer): { src: string; aspect: number } {
  const { bounds } = prepared;
  const out = document.createElement('canvas');
  out.width = bounds.w;
  out.height = bounds.h;
  const outCtx = out.getContext('2d');
  if (!outCtx) throw new Error('No 2D context');
  const data = new ImageData(new Uint8ClampedArray(prepared.data), prepared.width, prepared.height);
  outCtx.putImageData(data, -bounds.x, -bounds.y);
  const webp = out.toDataURL('image/webp', 0.9);
  const src = webp.startsWith('data:image/webp') ? webp : out.toDataURL('image/png');
  return { src, aspect: bounds.w / bounds.h };
}

async function loadPreparedSource(url: string): Promise<HTMLImageElement> {
  const sized = sizedGarmentUrl(url);
  if (sized !== url) {
    try {
      return await loadImage(sized, true);
    } catch {
      // Image transforms may be disabled; keep the original object URL.
    }
  }
  return loadImage(url, true);
}

async function prepare(url: string): Promise<PreparedImage> {
  const cached = await readPersistent(url);
  if (cached) {
    await decodeDisplaySrc(cached.src);
    return cached;
  }
  let img: HTMLImageElement;
  try {
    img = await loadPreparedSource(url);
    await img.decode?.().catch(() => undefined);
  } catch {
    const plain = await loadImage(url, false);
    await plain.decode?.().catch(() => undefined);
    decoded.add(url);
    return { src: url, aspect: plain.naturalWidth / Math.max(1, plain.naturalHeight), processed: false, knockedOut: false };
  }
  const natural = img.naturalWidth / Math.max(1, img.naturalHeight);
  try {
    const raster = await rasterize(img);
    const prepared = await runPrep(raster);
    const encoded = encodePrepared(prepared);
    await decodeDisplaySrc(encoded.src);
    const result = { src: encoded.src, aspect: encoded.aspect, processed: true, knockedOut: prepared.knockedOut };
    void writePersistent(url, result);
    return result;
  } catch {
    decoded.add(url);
    return { src: url, aspect: natural, processed: false, knockedOut: false };
  }
}

export function prepareGarmentImage(url: string): Promise<PreparedImage> {
  let pending = cache.get(url);
  if (!pending) {
    pending = prepare(url);
    cache.set(url, pending);
    pending.catch(() => cache.delete(url));
  }
  return pending;
}

export function peekPreparedImage(url: string): Promise<PreparedImage> | undefined {
  return cache.get(url);
}

export function preparedImageCacheSize(): number {
  return cache.size;
}

export function clearPreparedImageCache(): void {
  cache.clear();
  decoded.clear();
}

/** Prepare, trim, and decode every URL, reusing the shared cache. */
export function prepareAndDecode(urls: (string | null | undefined)[]): Promise<PreparedImage[]> {
  const unique = [...new Set(urls.filter((url): url is string => Boolean(url)))];
  return Promise.all(unique.map(url => prepareGarmentImage(url)));
}

/** Warms the browser cache for rotation frames without processing them. */
export function preloadFrames(urls: string[]): Promise<void> {
  return Promise.all(urls.map(url => decodeDisplaySrc(url))).then(() => undefined);
}
