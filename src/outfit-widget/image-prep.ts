import { prepareGarmentPixels } from '../../platform/garment-image';

export interface PreparedImage {
  /** Display source: a trimmed/knocked-out data URL, or the original URL when pixels are unreadable. */
  src: string;
  /** Visible content aspect (width / height); untrimmed natural aspect when unprocessed. */
  aspect: number | null;
  processed: boolean;
  knockedOut: boolean;
}

const MAX_EDGE = 720;
const cache = new Map<string, Promise<PreparedImage>>();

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

async function prepare(url: string): Promise<PreparedImage> {
  let img: HTMLImageElement;
  try {
    img = await loadImage(url, true);
  } catch {
    // The host may not send CORS headers; still show the garment, unprocessed.
    const plain = await loadImage(url, false);
    return { src: url, aspect: plain.naturalWidth / Math.max(1, plain.naturalHeight), processed: false, knockedOut: false };
  }
  const natural = img.naturalWidth / Math.max(1, img.naturalHeight);
  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('No 2D context');
    ctx.drawImage(img, 0, 0, w, h);
    const pixels = ctx.getImageData(0, 0, w, h);
    const prepared = prepareGarmentPixels({ width: w, height: h, data: pixels.data });
    const { bounds } = prepared;
    const out = document.createElement('canvas');
    out.width = bounds.w;
    out.height = bounds.h;
    const outCtx = out.getContext('2d');
    if (!outCtx) throw new Error('No 2D context');
    const data = new ImageData(new Uint8ClampedArray(prepared.image.data), w, h);
    outCtx.putImageData(data, -bounds.x, -bounds.y);
    // data: URLs are allowed by the MCP Apps sandbox CSP (blob: is not).
    const webp = out.toDataURL('image/webp', 0.9);
    const src = webp.startsWith('data:image/webp') ? webp : out.toDataURL('image/png');
    return { src, aspect: bounds.w / bounds.h, processed: true, knockedOut: prepared.knockedOut };
  } catch {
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

/** Warms the browser cache for rotation frames without processing them. */
export function preloadFrames(urls: string[]): Promise<void> {
  return Promise.all(urls.map(url => loadImage(url, false).then(img => img.decode?.().catch(() => undefined)).catch(() => undefined))).then(
    () => undefined,
  );
}
