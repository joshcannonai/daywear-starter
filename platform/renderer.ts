import { readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import type { GapCandidate, GarmentRecord, OutfitLayout } from './schema.js';
import { fitText, measureText, outlineText } from './text-outline.js';

export interface RenderItemInput {
  id: string;
  name: string;
  category: string;
  subtype?: string;
  color_primary: string;
  brand?: string;
  slot?: string;
  imagePath?: string | null;
  fallbackImagePath?: string | null;
  isCandidate?: boolean;
  priceLabel?: string;
}

export interface FlatlayRenderInput {
  title: string;
  subtitle?: string;
  layout?: OutfitLayout;
  items: RenderItemInput[];
  warnings?: string[];
  repoRoot?: string;
  fetchImpl?: typeof fetch;
}

export interface FlatlayRenderResult {
  png: Uint8Array;
  svg: string;
  width: number;
  height: number;
  layout: OutfitLayout;
  mimeType: 'image/png';
  renderedWithImages: boolean;
  placeholderCards: boolean;
  missingImageItemIds: string[];
  warning?: string;
}

export interface ResolvedImageAsset {
  buffer: Buffer;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
}

const REMOTE_IMAGE_TIMEOUT_MS = 5_000;
const MAX_REMOTE_IMAGE_BYTES = 8 * 1024 * 1024; // 8 MB
const MAX_REDIRECTS = 3;
const REMOTE_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const REMOTE_CACHE_MAX_ENTRIES = 32;
const REMOTE_CACHE_MAX_BYTES = 32 * 1024 * 1024; // 32 MB

interface CachedRemoteImage {
  asset: ResolvedImageAsset;
  expiresAt: number;
}

const remoteImageCache = new Map<string, CachedRemoteImage>();

export function clearRemoteImageCache(): void {
  remoteImageCache.clear();
}

function getCachedRemoteImage(url: string): ResolvedImageAsset | null {
  const entry = remoteImageCache.get(url);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    remoteImageCache.delete(url);
    return null;
  }
  return entry.asset;
}

function setCachedRemoteImage(url: string, asset: ResolvedImageAsset): void {
  if (asset.buffer.byteLength > MAX_REMOTE_IMAGE_BYTES) return;
  const now = Date.now();
  // Purge expired entries first
  for (const [k, v] of remoteImageCache.entries()) {
    if (now > v.expiresAt) remoteImageCache.delete(k);
  }
  remoteImageCache.delete(url);
  remoteImageCache.set(url, { asset, expiresAt: now + REMOTE_CACHE_TTL_MS });

  let totalBytes = 0;
  for (const entry of remoteImageCache.values()) {
    totalBytes += entry.asset.buffer.byteLength;
  }
  while (
    remoteImageCache.size > REMOTE_CACHE_MAX_ENTRIES ||
    totalBytes > REMOTE_CACHE_MAX_BYTES
  ) {
    const oldestKey = remoteImageCache.keys().next().value;
    if (!oldestKey) break;
    const oldest = remoteImageCache.get(oldestKey);
    if (oldest) totalBytes -= oldest.asset.buffer.byteLength;
    remoteImageCache.delete(oldestKey);
  }
}

function isPrivateIpv4Parts(a: number, b: number, c: number, d: number): boolean {
  if ([a, b, c, d].some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrReservedIp(host: string): boolean {
  const cleaned = host.replace(/^\[|\]$/g, '').toLowerCase();
  const ipVersion = isIP(cleaned);
  if (ipVersion === 4) {
    const parts = cleaned.split('.').map(n => Number.parseInt(n, 10));
    return parts.length !== 4 || isPrivateIpv4Parts(parts[0], parts[1], parts[2], parts[3]);
  }
  if (ipVersion === 6) {
    if (cleaned === '::' || cleaned === '::1') return true;
    // IPv4-mapped IPv6: ::ffff:a.b.c.d
    const mappedDotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(cleaned);
    if (mappedDotted) {
      return isPrivateOrReservedIp(mappedDotted[1]);
    }
    // IPv4-mapped IPv6 in hex form: ::ffff:7f00:1 or ::ffff:c0a8:101
    const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(cleaned);
    if (mappedHex) {
      const hi = Number.parseInt(mappedHex[1], 16);
      const lo = Number.parseInt(mappedHex[2], 16);
      return isPrivateIpv4Parts((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff);
    }
    if (/^fe[89ab]/i.test(cleaned)) return true; // link-local fe80::/10
    if (/^f[cd]/i.test(cleaned)) return true; // unique local fc00::/7
    if (/^ff/i.test(cleaned)) return true; // multicast ff00::/8
    return false;
  }
  return false;
}

/**
 * Validates that a remote image URL is SSRF-safe:
 * - https: scheme only, no embedded credentials
 * - rejects localhost, loopback, .local, .internal, and private/link-local IP ranges
 */
export function validateRemoteImageUrl(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;

  const rawHost = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  const host = rawHost.replace(/^\[|\]$/g, '');
  if (!host) return null;

  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '::' ||
    host.endsWith('.local') ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal')
  ) {
    return null;
  }

  // Reject bare numeric or hex IP representations
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return null;
  }

  if (isIP(host) !== 0) {
    if (isPrivateOrReservedIp(host)) return null;
  }

  return parsed;
}

export function detectImageMimeFromBytes(
  bytes: Uint8Array,
): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function normalizeAllowedImageContentType(
  contentType: string | null,
): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (!contentType) return null;
  const mediaType = contentType.split(';')[0].trim().toLowerCase();
  if (mediaType === 'image/png') return 'image/png';
  if (mediaType === 'image/jpeg' || mediaType === 'image/jpg') return 'image/jpeg';
  if (mediaType === 'image/webp') return 'image/webp';
  return null;
}

function isDisallowedContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const mediaType = contentType.split(';')[0].trim().toLowerCase();
  return (
    mediaType.startsWith('text/') ||
    mediaType === 'image/svg+xml' ||
    mediaType === 'application/json' ||
    mediaType === 'application/xml' ||
    mediaType === 'application/xhtml+xml'
  );
}

async function readResponseWithLimit(response: Response, maxBytes: number): Promise<Buffer | null> {
  const lengthHeader = response.headers.get('content-length');
  if (lengthHeader) {
    const declared = Number.parseInt(lengthHeader, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      try {
        await response.body?.cancel();
      } catch {
        // ignore cancel error
      }
      return null;
    }
  }

  if (!response.body) {
    const arr = new Uint8Array(await response.arrayBuffer());
    if (arr.byteLength === 0 || arr.byteLength > maxBytes) return null;
    return Buffer.from(arr);
  }

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }

  if (total === 0) return null;
  return Buffer.concat(chunks, total);
}

export async function fetchRemoteImage(
  rawUrl: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number; maxBytes?: number } = {},
): Promise<ResolvedImageAsset | null> {
  const initial = validateRemoteImageUrl(rawUrl);
  if (!initial) return null;

  const cacheKey = initial.href;
  const cached = getCachedRemoteImage(cacheKey);
  if (cached) return cached;

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? REMOTE_IMAGE_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_REMOTE_IMAGE_BYTES;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let currentUrl = initial;
    let response: Response | null = null;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      response = await fetchImpl(currentUrl.href, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Accept: 'image/png, image/jpeg, image/webp, image/*;q=0.8',
        },
      });

      if (
        response.status >= 300 &&
        response.status < 400 &&
        response.headers.get('location')
      ) {
        if (hop === MAX_REDIRECTS) return null;
        const location = response.headers.get('location')!;
        try {
          await response.body?.cancel();
        } catch {
          // ignore
        }
        let nextHref: string;
        try {
          nextHref = new URL(location, currentUrl).href;
        } catch {
          return null;
        }
        const validatedNext = validateRemoteImageUrl(nextHref);
        if (!validatedNext) return null;
        currentUrl = validatedNext;
        continue;
      }
      break;
    }

    if (!response || !response.ok) return null;

    const contentType = response.headers.get('content-type');
    if (isDisallowedContentType(contentType)) {
      try {
        await response.body?.cancel();
      } catch {
        // ignore
      }
      return null;
    }

    const buffer = await readResponseWithLimit(response, maxBytes);
    if (!buffer || buffer.byteLength === 0) return null;

    const magicMime = detectImageMimeFromBytes(buffer);
    const headerMime = normalizeAllowedImageContentType(contentType);
    const mimeType = magicMime ?? headerMime;
    if (!mimeType) return null;

    const asset: ResolvedImageAsset = { buffer, mimeType };
    setCachedRemoteImage(cacheKey, asset);
    return asset;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const COLOR_SWATCH: Record<string, string> = {
  black: '#1f2023',
  charcoal: '#3a3d42',
  gray: '#8a8e94',
  white: '#f4f3ee',
  cream: '#e8e0cf',
  beige: '#d6c6ac',
  khaki: '#b8a586',
  brown: '#6b4c37',
  navy: '#1e2c44',
  indigo: '#243454',
  blue: '#3b6496',
  light_blue: '#8fb3d4',
  olive: '#5b6344',
  burgundy: '#662432',
  maroon: '#68212b',
  red: '#a32828',
  mauve: '#9f838b',
  clear: '#d4dce3',
};

interface BoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function computeTileRects(count: number, layout: OutfitLayout, width: number, height: number): BoxRect[] {
  const padX = 48;
  const topY = 128;
  const bottomPad = 68;
  const availW = width - padX * 2;
  const availH = height - topY - bottomPad;
  const gap = 22;

  if (count === 0) return [];

  if (layout === 'editorial' && count >= 2) {
    // Editorial: left hero card + stacked/grid right column
    const leftW = Math.round(availW * 0.46);
    const rightX = padX + leftW + gap;
    const rightW = availW - leftW - gap;
    const rightCount = count - 1;
    const cols = rightCount > 3 ? 2 : 1;
    const rows = Math.ceil(rightCount / cols);
    const cellW = Math.floor((rightW - gap * (cols - 1)) / cols);
    const cellH = Math.floor((availH - gap * (rows - 1)) / rows);
    const rects: BoxRect[] = [{ x: padX, y: topY, w: leftW, h: availH }];
    for (let i = 0; i < rightCount; i++) {
      const r = Math.floor(i / cols);
      const c = i % cols;
      rects.push({
        x: rightX + c * (cellW + gap),
        y: topY + r * (cellH + gap),
        w: cellW,
        h: cellH,
      });
    }
    return rects;
  }

  if (layout === 'classic' && count <= 4) {
    // Classic "Your Fit" layout: top row for tops/outerwear, bottom row for bottoms/footwear/accessories
    const cols = count <= 2 ? count : 2;
    const rows = Math.ceil(count / cols);
    const cellW = Math.floor((availW - gap * (cols - 1)) / cols);
    const cellH = Math.floor((availH - gap * (rows - 1)) / rows);
    return Array.from({ length: count }, (_, idx) => {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      return {
        x: padX + c * (cellW + gap),
        y: topY + r * (cellH + gap),
        w: cellW,
        h: cellH,
      };
    });
  }

  // Grid layout (or >4 items)
  const cols = count <= 2 ? count : count <= 4 ? 2 : 3;
  const rows = Math.ceil(count / cols);
  const cellW = Math.floor((availW - gap * (cols - 1)) / cols);
  const cellH = Math.floor((availH - gap * (rows - 1)) / rows);
  return Array.from({ length: count }, (_, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    return {
      x: padX + c * (cellW + gap),
      y: topY + r * (cellH + gap),
      w: cellW,
      h: cellH,
    };
  });
}

type StackedZone = 'headwear' | 'base' | 'mid' | 'outer' | 'bottom' | 'footwear' | 'accessory';

interface StackedPlacement {
  itemIndex: number;
  zone: StackedZone;
  rect: BoxRect;
  zOrder: number;
}

interface StackedLayoutGeometry {
  stripRects: BoxRect[];
  stageRect: BoxRect;
  placements: StackedPlacement[];
}

const HEADWEAR_RE = /\b(beanie|hat|cap|visor|bucket|fedora|beret|balaclava|trucker|snapback|toque)\b/i;

export function classifyStackedZone(item: RenderItemInput): StackedZone {
  const slot = (item.slot ?? '').toLowerCase();
  const cat = (item.category ?? '').toLowerCase();
  const text = `${item.name} ${item.subtype ?? ''}`;

  if (slot === 'headwear' || ((cat === 'accessory' || slot === 'accessory') && HEADWEAR_RE.test(text))) {
    return 'headwear';
  }
  if (slot === 'footwear' || slot === 'shoes' || cat === 'footwear') {
    return 'footwear';
  }
  if (slot === 'bottom' || cat === 'bottom' || cat === 'swim') {
    return 'bottom';
  }
  if (slot === 'outer' || slot === 'layer' || cat === 'outerwear') {
    return 'outer';
  }
  if (slot === 'mid') {
    return 'mid';
  }
  if (slot === 'accessory' || cat === 'accessory' || cat === 'sock') {
    return 'accessory';
  }
  return 'base';
}

function stackedSlotPillLabel(item: RenderItemInput, zone: StackedZone): string {
  if (item.isCandidate) return 'CANDIDATE';
  switch (zone) {
    case 'headwear':
      return 'HEADWEAR';
    case 'base':
      return 'TOP';
    case 'mid':
    case 'outer':
      return 'LAYER';
    case 'bottom':
      return 'BOTTOM';
    case 'footwear':
      return 'SHOES';
    case 'accessory':
      return 'ACCESSORY';
  }
}

function computeStackedGeometry(
  items: RenderItemInput[],
  width: number,
  height: number,
): StackedLayoutGeometry {
  const padX = 44;
  const availW = width - padX * 2;

  // Top "PIECES" strip cards
  const stripY = 140;
  const stripH = 146;
  const count = items.length;
  const stripRects: BoxRect[] = [];
  if (count > 0) {
    const gap = count >= 5 ? 10 : 12;
    const rawCardW = Math.floor((availW - gap * (count - 1)) / count);
    const cardW = Math.max(72, Math.min(196, rawCardW));
    for (let i = 0; i < count; i++) {
      stripRects.push({
        x: padX + i * (cardW + gap),
        y: stripY,
        w: cardW,
        h: stripH,
      });
    }
  }

  // Main hero stage card
  const stageRect: BoxRect = {
    x: padX,
    y: 306,
    w: availW,
    h: Math.max(400, height - 306 - 84),
  };

  const groups: Record<StackedZone, number[]> = {
    headwear: [],
    base: [],
    mid: [],
    outer: [],
    bottom: [],
    footwear: [],
    accessory: [],
  };

  items.forEach((item, idx) => {
    groups[classifyStackedZone(item)].push(idx);
  });

  const upperEntries: { idx: number; zone: 'base' | 'mid' | 'outer' }[] = [
    ...groups.base.map(idx => ({ idx, zone: 'base' as const })),
    ...groups.mid.map(idx => ({ idx, zone: 'mid' as const })),
    ...groups.outer.map(idx => ({ idx, zone: 'outer' as const })),
  ];

  const hasHeadwear = groups.headwear.length > 0;
  const hasUpper = upperEntries.length > 0;
  const hasBottom = groups.bottom.length > 0;
  const hasFootwear = groups.footwear.length > 0;
  const hasAccessories = groups.accessory.length > 0;

  const innerPadY = 26;
  const innerY = stageRect.y + innerPadY;
  const innerH = stageRect.h - innerPadY * 2;

  // Natural zone heights & overlaps (16-24px natural overlap between upper and lower body)
  const baseHeadH = hasHeadwear ? 104 : 0;
  const baseUpperH = hasUpper ? 312 : 0;
  const baseBottomH = hasBottom ? 326 : 0;
  const baseFootH = hasFootwear ? 132 : 0;

  const headToUpperGap = hasHeadwear && hasUpper ? 4 : 0;
  const upperToBottomOverlap = hasUpper && hasBottom ? -20 : 0;
  const bottomToFootGap = hasBottom && hasFootwear ? 6 : 0;
  const upperToFootGap = !hasBottom && hasUpper && hasFootwear ? 14 : 0;

  const naturalTotal =
    baseHeadH +
    headToUpperGap +
    baseUpperH +
    upperToBottomOverlap +
    baseBottomH +
    bottomToFootGap +
    upperToFootGap +
    baseFootH;

  let scale = 1;
  if (naturalTotal > 0) {
    if (naturalTotal > innerH) {
      scale = innerH / naturalTotal;
    } else {
      scale = Math.min(1.12, innerH / naturalTotal);
    }
  }

  const headH = Math.round(baseHeadH * scale);
  const upperH = Math.round(baseUpperH * scale);
  const bottomH = Math.round(baseBottomH * scale);
  const footH = Math.round(baseFootH * scale);
  const overlapPx = hasUpper && hasBottom ? Math.round(-Math.max(16, Math.min(24, 20 * scale))) : 0;
  const gapHead = hasHeadwear && hasUpper ? Math.round(headToUpperGap * scale) : 0;
  const gapFoot = hasBottom && hasFootwear ? Math.round(bottomToFootGap * scale) : hasUpper && !hasBottom && hasFootwear ? Math.round(upperToFootGap * scale) : 0;

  const totalH = headH + gapHead + upperH + overlapPx + bottomH + gapFoot + footH;
  let cursorY = innerY + Math.max(0, Math.floor((innerH - totalH) / 2));

  const mainCenterX = hasAccessories
    ? Math.round(stageRect.x + stageRect.w * 0.41)
    : Math.round(stageRect.x + stageRect.w * 0.5);
  const mainSpanW = hasAccessories ? Math.round(stageRect.w * 0.64) : Math.round(stageRect.w * 0.82);

  const placements: StackedPlacement[] = [];

  // Headwear zone (zOrder: 60)
  if (hasHeadwear) {
    const hwW = Math.min(186, Math.round(mainSpanW * 0.36));
    groups.headwear.forEach((itemIndex, i) => {
      const offsetX = groups.headwear.length > 1 ? (i - (groups.headwear.length - 1) / 2) * 56 : 0;
      placements.push({
        itemIndex,
        zone: 'headwear',
        rect: {
          x: Math.round(mainCenterX - hwW / 2 + offsetX),
          y: cursorY,
          w: hwW,
          h: headH,
        },
        zOrder: 60 + i,
      });
    });
    cursorY += headH + gapHead;
  }

  // Upper body zone (base zOrder: 30, mid zOrder: 40, outer zOrder: 50)
  if (hasUpper) {
    const upperCount = upperEntries.length;
    if (upperCount === 1) {
      const uW = Math.min(350, Math.round(mainSpanW * 0.66));
      placements.push({
        itemIndex: upperEntries[0].idx,
        zone: upperEntries[0].zone,
        rect: {
          x: Math.round(mainCenterX - uW / 2),
          y: cursorY,
          w: uW,
          h: upperH,
        },
        zOrder: upperEntries[0].zone === 'outer' ? 50 : upperEntries[0].zone === 'mid' ? 40 : 30,
      });
    } else if (upperCount === 2) {
      const pieceW = Math.min(300, Math.round(mainSpanW * 0.54));
      const shift = Math.min(82, Math.round(pieceW * 0.27));
      // Base/first slightly left & behind; outer/layer slightly right & overlapping in front
      placements.push({
        itemIndex: upperEntries[0].idx,
        zone: upperEntries[0].zone,
        rect: {
          x: Math.round(mainCenterX - pieceW / 2 - shift),
          y: cursorY + 4,
          w: pieceW,
          h: Math.max(80, upperH - 8),
        },
        zOrder: 30,
      });
      placements.push({
        itemIndex: upperEntries[1].idx,
        zone: upperEntries[1].zone,
        rect: {
          x: Math.round(mainCenterX - pieceW / 2 + shift),
          y: cursorY,
          w: pieceW,
          h: upperH,
        },
        zOrder: 50,
      });
    } else {
      const pieceW = Math.min(256, Math.round(mainSpanW * 0.46));
      const maxSpread = Math.min(118, Math.round((mainSpanW - pieceW) / 2));
      upperEntries.forEach((entry, i) => {
        const frac = upperCount > 1 ? (i / (upperCount - 1)) * 2 - 1 : 0; // -1 .. +1
        const offsetX = Math.round(frac * maxSpread);
        const z = entry.zone === 'outer' ? 50 + i : entry.zone === 'mid' ? 40 + i : 30 + i;
        placements.push({
          itemIndex: entry.idx,
          zone: entry.zone,
          rect: {
            x: Math.round(mainCenterX - pieceW / 2 + offsetX),
            y: cursorY + (i === 0 ? 6 : 0),
            w: pieceW,
            h: upperH - (i === 0 ? 6 : 0),
          },
          zOrder: z,
        });
      });
    }
    cursorY += upperH + overlapPx;
  }

  // Lower body zone (zOrder: 10 — behind top hem so top overlaps naturally)
  if (hasBottom) {
    const bW = Math.min(330, Math.round(mainSpanW * 0.6));
    groups.bottom.forEach((itemIndex, i) => {
      const offsetX = groups.bottom.length > 1 ? (i - (groups.bottom.length - 1) / 2) * 70 : 0;
      placements.push({
        itemIndex,
        zone: 'bottom',
        rect: {
          x: Math.round(mainCenterX - bW / 2 + offsetX),
          y: cursorY,
          w: bW,
          h: bottomH,
        },
        zOrder: 10 + i,
      });
    });
    cursorY += bottomH + gapFoot;
  }

  // Footwear zone (zOrder: 20)
  if (hasFootwear) {
    const fW = Math.min(264, Math.round(mainSpanW * 0.48));
    groups.footwear.forEach((itemIndex, i) => {
      const offsetX = groups.footwear.length > 1 ? (i - (groups.footwear.length - 1) / 2) * 80 : 0;
      placements.push({
        itemIndex,
        zone: 'footwear',
        rect: {
          x: Math.round(mainCenterX - fW / 2 + offsetX),
          y: cursorY,
          w: fW,
          h: footH,
        },
        zOrder: 20 + i,
      });
    });
  }

  // Accessories neatly placed to the right side of the silhouette (zOrder: 70)
  if (hasAccessories) {
    const accCount = groups.accessory.length;
    const accColX = Math.round(stageRect.x + stageRect.w * 0.74);
    const accW = Math.min(168, Math.round(stageRect.w * 0.22));
    const accGap = 18;
    const maxSlotH = Math.min(156, Math.floor((innerH - 80 - accGap * Math.max(0, accCount - 1)) / accCount));
    const totalAccH = accCount * maxSlotH + accGap * Math.max(0, accCount - 1);
    const accStartY = Math.round(stageRect.y + (stageRect.h - totalAccH) / 2);

    groups.accessory.forEach((itemIndex, i) => {
      placements.push({
        itemIndex,
        zone: 'accessory',
        rect: {
          x: accColX,
          y: accStartY + i * (maxSlotH + accGap),
          w: accW,
          h: maxSlotH,
        },
        zOrder: 70 + i,
      });
    });
  }

  // Sort back-to-front by zOrder
  placements.sort((a, b) => a.zOrder - b.zOrder);

  return { stripRects, stageRect, placements };
}

function renderGarmentSilhouetteSvg(
  zone: StackedZone,
  rect: BoxRect,
  swatch: string,
  label: string,
): string {
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const rx = rect.x + Math.round(rect.w * 0.16);
  const ry = rect.y + Math.round(rect.h * 0.08);
  const rw = Math.round(rect.w * 0.68);
  const rh = Math.round(rect.h * 0.82);

  let shape = '';
  if (zone === 'headwear') {
    const r = Math.min(rw * 0.42, rh * 0.42);
    shape = `<path d="M ${cx - r} ${cy + r * 0.45} A ${r} ${r} 0 0 1 ${cx + r} ${cy + r * 0.45} Z" fill="${swatch}" fill-opacity="0.88" stroke="#e2ded5" stroke-width="1.5"/>
      <rect x="${cx - r * 1.06}" y="${cy + r * 0.35}" width="${r * 2.12}" height="${Math.max(10, r * 0.32)}" rx="5" fill="${swatch}" fill-opacity="0.95"/>`;
  } else if (zone === 'base' || zone === 'mid' || zone === 'outer') {
    const shoulderY = ry + rh * 0.14;
    const sleeveBottomY = ry + rh * (zone === 'outer' ? 0.66 : 0.44);
    const bodyLeft = cx - rw * 0.34;
    const bodyRight = cx + rw * 0.34;
    const sleeveLeft = rx;
    const sleeveRight = rx + rw;
    const hemY = ry + rh;
    shape = `<path d="M ${cx - rw * 0.15} ${ry} Q ${cx} ${ry + rh * 0.09} ${cx + rw * 0.15} ${ry} L ${sleeveRight} ${shoulderY} L ${sleeveRight - rw * 0.08} ${sleeveBottomY} L ${bodyRight} ${ry + rh * 0.36} L ${bodyRight} ${hemY} L ${bodyLeft} ${hemY} L ${bodyLeft} ${ry + rh * 0.36} L ${sleeveLeft + rw * 0.08} ${sleeveBottomY} L ${sleeveLeft} ${shoulderY} Z" fill="${swatch}" fill-opacity="0.88" stroke="#e2ded5" stroke-width="1.5"/>`;
  } else if (zone === 'bottom') {
    const waistLeft = cx - rw * 0.34;
    const waistRight = cx + rw * 0.34;
    const crotchY = ry + rh * 0.34;
    const hemY = ry + rh;
    shape = `<path d="M ${waistLeft} ${ry} L ${waistRight} ${ry} L ${waistRight + rw * 0.04} ${hemY} L ${cx + rw * 0.05} ${hemY} L ${cx} ${crotchY} L ${cx - rw * 0.05} ${hemY} L ${waistLeft - rw * 0.04} ${hemY} Z" fill="${swatch}" fill-opacity="0.88" stroke="#e2ded5" stroke-width="1.5"/>`;
  } else if (zone === 'footwear') {
    const shoeW = Math.min(rw * 0.44, 96);
    const shoeH = Math.min(rh * 0.56, 56);
    const leftX = cx - shoeW - 8;
    const rightX = cx + 8;
    const sy = cy - shoeH / 2;
    shape = `<rect x="${leftX}" y="${sy}" width="${shoeW}" height="${shoeH}" rx="${Math.round(shoeH * 0.36)}" fill="${swatch}" fill-opacity="0.88" stroke="#e2ded5" stroke-width="1.5"/>
      <rect x="${rightX}" y="${sy}" width="${shoeW}" height="${shoeH}" rx="${Math.round(shoeH * 0.36)}" fill="${swatch}" fill-opacity="0.88" stroke="#e2ded5" stroke-width="1.5"/>`;
  } else {
    const r = Math.min(rw, rh) * 0.34;
    shape = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${swatch}" fill-opacity="0.88" stroke="#e2ded5" stroke-width="1.5"/>
      <circle cx="${cx}" cy="${cy}" r="${r + 7}" fill="none" stroke="${swatch}" stroke-opacity="0.25" stroke-width="1.5"/>`;
  }

  const fitted = fitText(label, 11, Math.max(48, rect.w - 20), { weight: 'semibold' }).text;
  const pillW = Math.min(rect.w - 12, Math.ceil(measureText(fitted, 11, { weight: 'semibold' }) + 18));
  const pillY = Math.min(rect.y + rect.h - 24, cy + 12);

  return `<g>
    ${shape}
    <rect x="${Math.round(cx - pillW / 2)}" y="${Math.round(pillY)}" width="${pillW}" height="22" rx="11" fill="#ffffff" fill-opacity="0.92" stroke="#e2ded5" stroke-width="1"/>
    ${outlineText(fitted, {
      x: cx,
      y: Math.round(pillY + 15),
      fontSize: 11,
      weight: 'semibold',
      fill: '#57534e',
      anchor: 'middle',
    })}
  </g>`;
}

function buildStackedSvg(
  input: FlatlayRenderInput,
  width: number,
  height: number,
  geometry: StackedLayoutGeometry,
  resolvedAssets: (ResolvedImageAsset | null)[],
  options: { embedDataUris?: boolean; hasEmbeddedOverride?: boolean[] } = {},
): string {
  const embedDataUris = options.embedDataUris ?? true;
  const hasEmbedded =
    options.hasEmbeddedOverride ?? resolvedAssets.map(asset => Boolean(asset));
  const padX = 44;
  const availW = width - padX * 2;
  const title = fitText(input.title || 'DayWear Fit', 28, availW, { weight: 'semibold' }).text;
  const subtitle = fitText(
    input.subtitle || `${input.items.length} ${input.items.length === 1 ? 'piece' : 'pieces'} · stacked outfit`,
    13.5,
    availW,
  ).text;

  // Top "PIECES" strip cards
  const stripCards = input.items.map((item, idx) => {
    const rect = geometry.stripRects[idx];
    if (!rect) return '';
    const zone = classifyStackedZone(item);
    const swatch = COLOR_SWATCH[item.color_primary] ?? '#6e6a62';
    const isCandidate = Boolean(item.isCandidate);
    const fill = isCandidate ? '#fffaf0' : '#ffffff';
    const stroke = isCandidate ? '#b45309' : '#e2ded5';
    const strokeDash = isCandidate ? ' stroke-dasharray="8 5" stroke-width="2"' : ' stroke-width="1.25"';

    const pillLabel = fitText(
      stackedSlotPillLabel(item, zone),
      9.5,
      Math.max(24, rect.w - 30),
      { weight: 'semibold' },
    ).text;
    const pillW = Math.min(rect.w - 16, Math.max(42, Math.ceil(measureText(pillLabel, 9.5, { weight: 'semibold' }) + 16)));
    const nameText = fitText(item.name, 11.5, Math.max(24, rect.w - 18), { weight: 'semibold' }).text;

    const thumbX = rect.x + 10;
    const thumbY = rect.y + 34;
    const thumbW = Math.max(36, rect.w - 20);
    const thumbH = 78;
    const asset = resolvedAssets[idx];
    const showPlaceholder = !hasEmbedded[idx];

    const thumbImageTag =
      embedDataUris && asset && !showPlaceholder
        ? `<image href="data:${asset.mimeType};base64,${asset.buffer.toString('base64')}" x="${thumbX}" y="${thumbY}" width="${thumbW}" height="${thumbH}" preserveAspectRatio="xMidYMid meet"/>`
        : '';

    const thumbFallback = showPlaceholder
      ? `<circle cx="${Math.round(thumbX + thumbW / 2)}" cy="${Math.round(thumbY + thumbH / 2)}" r="${Math.min(24, Math.round(Math.min(thumbW, thumbH) * 0.3))}" fill="${swatch}" fill-opacity="0.88"/>
         <circle cx="${Math.round(thumbX + thumbW / 2)}" cy="${Math.round(thumbY + thumbH / 2)}" r="${Math.min(30, Math.round(Math.min(thumbW, thumbH) * 0.3) + 6)}" fill="none" stroke="${swatch}" stroke-opacity="0.25" stroke-width="1.5"/>`
      : '';

    return `<g>
      <rect x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}" rx="14" fill="${fill}" stroke="${stroke}"${strokeDash}/>
      <rect x="${rect.x + 9}" y="${rect.y + 9}" width="${pillW}" height="19" rx="9.5" fill="${isCandidate ? '#fef3c7' : '#f1efe9'}"/>
      ${outlineText(pillLabel, {
        x: rect.x + 17,
        y: rect.y + 22,
        fontSize: 9.5,
        weight: 'semibold',
        fill: isCandidate ? '#92400e' : '#57534e',
      })}
      ${thumbImageTag}
      ${thumbFallback}
      ${outlineText(nameText, {
        x: rect.x + 9,
        y: rect.y + rect.h - 12,
        fontSize: 11.5,
        weight: 'semibold',
        fill: '#1c1917',
      })}
    </g>`;
  });

  // Main stacked hero stage items in back-to-front anatomical z-order
  const stageItems = geometry.placements.map(placement => {
    const item = input.items[placement.itemIndex];
    if (!item) return '';
    const asset = resolvedAssets[placement.itemIndex];
    const showPlaceholder = !hasEmbedded[placement.itemIndex];
    const { rect, zone } = placement;

    if (showPlaceholder) {
      const swatch = COLOR_SWATCH[item.color_primary] ?? '#6e6a62';
      return renderGarmentSilhouetteSvg(zone, rect, swatch, item.name);
    }
    if (embedDataUris && asset) {
      return `<image href="data:${asset.mimeType};base64,${asset.buffer.toString('base64')}" x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}" preserveAspectRatio="xMidYMid meet"/>`;
    }
    return '';
  });

  const pieceCaption = fitText(
    input.items.map(item => item.name).join(' · '),
    12,
    availW,
  ).text;

  const hasMissing = hasEmbedded.some(v => !v);
  const footerNote = fitText(
    input.warnings?.length
      ? `Open interactive link to swap pieces · Note: ${input.warnings[0]}`
      : hasMissing
        ? 'Open interactive link to swap pieces · Placeholder silhouette shown where photo is unavailable'
        : 'Open interactive link to swap pieces',
    11.5,
    availW,
  ).text;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" fill="#f7f6f2"/>
    ${outlineText('DAYWEAR · YOUR FIT', { x: padX, y: 44, fontSize: 12, weight: 'bold', letterSpacing: 2, fill: '#78716c' })}
    ${outlineText(title, { x: padX, y: 78, fontSize: 28, weight: 'semibold', fill: '#1c1917' })}
    ${outlineText(subtitle, { x: padX, y: 102, fontSize: 13.5, fill: '#57534e' })}
    ${outlineText('PIECES', { x: padX, y: 130, fontSize: 10, weight: 'bold', letterSpacing: 1.8, fill: '#78716c' })}
    ${stripCards.join('\n')}
    <rect x="${geometry.stageRect.x}" y="${geometry.stageRect.y}" width="${geometry.stageRect.w}" height="${geometry.stageRect.h}" rx="24" fill="#ffffff" stroke="#e2ded5" stroke-width="1.5"/>
    ${stageItems.join('\n')}
    ${outlineText(pieceCaption, { x: padX, y: height - 50, fontSize: 12, fill: '#57534e' })}
    ${outlineText(footerNote, { x: padX, y: height - 26, fontSize: 11.5, fill: '#78716c' })}
  </svg>`;
}

function buildFlatlaySvg(
  input: FlatlayRenderInput,
  width: number,
  height: number,
  rects: BoxRect[],
  resolvedAssets: (ResolvedImageAsset | null)[],
  options: { embedDataUris?: boolean; hasEmbeddedOverride?: boolean[] } = {},
): string {
  const layout = input.layout ?? 'stacked';
  const embedDataUris = options.embedDataUris ?? true;
  const hasEmbedded =
    options.hasEmbeddedOverride ?? resolvedAssets.map(asset => Boolean(asset));
  const headerMaxWidth = width - 96;
  const title = fitText(input.title || 'DayWear Fit', 30, headerMaxWidth, { weight: 'semibold' }).text;
  const subtitle = fitText(
    input.subtitle || `${input.items.length} pieces · ${layout} layout`,
    14,
    headerMaxWidth,
  ).text;
  const warningText = input.warnings?.length
    ? fitText(`Note: ${input.warnings[0]}`, 12, width - 96 - 32, { weight: 'semibold' }).text
    : '';

  const cards = input.items.map((item, idx) => {
    const rect = rects[idx];
    if (!rect) return '';
    const swatch = COLOR_SWATCH[item.color_primary] ?? '#6e6a62';
    const isCandidate = Boolean(item.isCandidate);
    const stroke = isCandidate ? '#b45309' : '#e2ded5';
    const strokeDash = isCandidate ? ' stroke-dasharray="10 7" stroke-width="2.5"' : ' stroke-width="1.5"';
    const fill = isCandidate ? '#fffaf0' : '#ffffff';
    // Fit labels to the card's inner width (16px padding each side) so long
    // garment names end in "…" instead of spilling past the card edge.
    const labelMaxWidth = Math.max(24, rect.w - 32);
    const slotTag = fitText((item.slot || item.category || 'piece').toUpperCase(), 11, Math.max(24, rect.w - 28 - 20), {
      weight: 'semibold',
    }).text;
    const slotTagWidth = measureText(slotTag, 11, { weight: 'semibold' });
    const pillWidth = Math.max(60, Math.ceil(slotTagWidth + 20));
    const nameText = fitText(item.name, 15, labelMaxWidth, { weight: 'semibold' }).text;
    const metaText = fitText(
      [item.brand, item.color_primary.replace(/_/g, ' '), item.priceLabel].filter(Boolean).join(' · '),
      12,
      labelMaxWidth,
    ).text;
    const asset = resolvedAssets[idx];
    const showSilhouette = !hasEmbedded[idx];
    const centerX = rect.x + rect.w / 2;
    const centerY = rect.y + (rect.h - 68) / 2 + 12;
    const imgX = rect.x + 18;
    const imgY = rect.y + 46;
    const imgW = Math.max(48, rect.w - 36);
    const imgH = Math.max(48, rect.h - 104);

    const embeddedImgTag =
      embedDataUris && asset && !showSilhouette
        ? `<image href="data:${asset.mimeType};base64,${asset.buffer.toString('base64')}" x="${imgX}" y="${imgY}" width="${imgW}" height="${imgH}" preserveAspectRatio="xMidYMid meet"/>`
        : '';

    return `<g>
      <rect x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}" rx="18" fill="${fill}" stroke="${stroke}"${strokeDash}/>
      <rect x="${rect.x + 14}" y="${rect.y + 14}" width="${isCandidate ? 124 : pillWidth}" height="24" rx="12" fill="${isCandidate ? '#fef3c7' : '#f1efe9'}"/>
      ${outlineText(isCandidate ? 'CANDIDATE' : slotTag, {
        x: rect.x + 24,
        y: rect.y + 30,
        fontSize: 11,
        weight: 'semibold',
        fill: isCandidate ? '#92400e' : '#57534e',
      })}
      ${embeddedImgTag}
      ${
        showSilhouette
          ? `<circle cx="${centerX}" cy="${centerY - 8}" r="${Math.min(rect.w, rect.h) * 0.18}" fill="${swatch}" opacity="0.9"/>
             <circle cx="${centerX}" cy="${centerY - 8}" r="${Math.min(rect.w, rect.h) * 0.18 + 8}" fill="none" stroke="${swatch}" stroke-opacity="0.25" stroke-width="2"/>
             ${outlineText('Placeholder card · image unavailable', {
               x: centerX,
               y: centerY + Math.min(rect.w, rect.h) * 0.18 + 20,
               fontSize: 11,
               fill: '#78716c',
               anchor: 'middle',
             })}`
          : ''
      }
      ${outlineText(nameText, { x: rect.x + 16, y: rect.y + rect.h - 36, fontSize: 15, weight: 'semibold', fill: '#1c1917' })}
      ${outlineText(metaText, { x: rect.x + 16, y: rect.y + rect.h - 16, fontSize: 12, fill: '#78716c' })}
    </g>`;
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" fill="#f7f6f2"/>
    ${outlineText('DAYWEAR · YOUR FIT', { x: 48, y: 54, fontSize: 13, weight: 'bold', letterSpacing: 2, fill: '#78716c' })}
    ${outlineText(title, { x: 48, y: 88, fontSize: 30, weight: 'semibold', fill: '#1c1917' })}
    ${outlineText(subtitle, { x: 48, y: 112, fontSize: 14, fill: '#57534e' })}
    ${cards.join('\n')}
    ${
      warningText
        ? `<rect x="48" y="${height - 50}" width="${width - 96}" height="32" rx="10" fill="#fef3c7" stroke="#f59e0b" stroke-width="1"/>
           ${outlineText(warningText, { x: 64, y: height - 29, fontSize: 12, weight: 'semibold', fill: '#92400e' })}`
        : outlineText(
            fitText(
              
            hasEmbedded.some(v => !v)
              ? 'Placeholder swatch cards rendered where garment photos are unavailable · On-person try-on requires explicit owner action'
              : 'Flat lay composed from DayWear wardrobe · On-person try-on requires explicit owner action',
              12,
              width - 96,
            ).text,
            { x: 48, y: height - 24, fontSize: 12, fill: '#a8a29e' },
          )}
    }
  </svg>`;
}

function inferMimeFromPath(filePath: string): 'image/png' | 'image/jpeg' | 'image/webp' {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

async function resolveCutoutSource(
  imagePath: string | null | undefined,
  repoRoot: string,
  fetchImpl?: typeof fetch,
): Promise<ResolvedImageAsset | null> {
  if (!imagePath) return null;
  const cleaned = imagePath.trim();
  if (!cleaned || cleaned.startsWith('asset:')) {
    return null;
  }

  // Remote HTTPS garment image (e.g. Supabase Storage public URL)
  if (/^https?:\/\//i.test(cleaned)) {
    return fetchRemoteImage(cleaned, { fetchImpl });
  }

  const candidates: string[] = [];
  if (cleaned.startsWith('/')) {
    candidates.push(path.join(repoRoot, 'public', cleaned.slice(1)));
  } else {
    candidates.push(path.join(repoRoot, cleaned));
    candidates.push(path.join(repoRoot, 'public', cleaned));
  }

  const rootResolved = path.resolve(repoRoot);
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (!resolved.startsWith(rootResolved + path.sep)) continue;
    try {
      const bytes = await readFile(resolved);
      if (bytes.length > 0) {
        const mimeType = detectImageMimeFromBytes(bytes) ?? inferMimeFromPath(resolved);
        return { buffer: bytes, mimeType };
      }
    } catch {
      // Try next candidate path
    }
  }
  return null;
}

async function resolveItemImage(
  item: RenderItemInput,
  repoRoot: string,
  fetchImpl?: typeof fetch,
): Promise<ResolvedImageAsset | null> {
  const primary = await resolveCutoutSource(item.imagePath, repoRoot, fetchImpl);
  if (primary) return primary;
  if (item.fallbackImagePath && item.fallbackImagePath !== item.imagePath) {
    return resolveCutoutSource(item.fallbackImagePath, repoRoot, fetchImpl);
  }
  return null;
}

// Pure-JS valid PNG encoder & decoder (zero external dependencies)
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [
    Number.parseInt(h.slice(0, 2), 16) || 247,
    Number.parseInt(h.slice(2, 4), 16) || 246,
    Number.parseInt(h.slice(4, 6), 16) || 242,
  ];
}

interface DecodedRgbaImage {
  width: number;
  height: number;
  rgba: Uint8Array;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePngToRgba(bytes: Uint8Array): DecodedRgbaImage | null {
  if (detectImageMimeFromBytes(bytes) !== 'image/png') return null;
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 8;
    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = 0;
    let interlace = 0;
    let palette: Uint8Array | null = null;
    let trns: Uint8Array | null = null;
    const idatParts: Uint8Array[] = [];

    while (offset + 12 <= bytes.length) {
      const length = view.getUint32(offset);
      const type = String.fromCharCode(
        bytes[offset + 4],
        bytes[offset + 5],
        bytes[offset + 6],
        bytes[offset + 7],
      );
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      if (dataEnd + 4 > bytes.length) return null;
      const chunkData = bytes.subarray(dataStart, dataEnd);

      if (type === 'IHDR') {
        if (length < 13) return null;
        width = view.getUint32(dataStart);
        height = view.getUint32(dataStart + 4);
        bitDepth = chunkData[8];
        colorType = chunkData[9];
        interlace = chunkData[12];
      } else if (type === 'PLTE') {
        palette = chunkData;
      } else if (type === 'tRNS') {
        trns = chunkData;
      } else if (type === 'IDAT') {
        idatParts.push(chunkData);
      } else if (type === 'IEND') {
        break;
      }
      offset = dataEnd + 4;
    }

    if (
      width <= 0 ||
      height <= 0 ||
      width > 4096 ||
      height > 4096 ||
      bitDepth !== 8 ||
      interlace !== 0 ||
      idatParts.length === 0
    ) {
      return null;
    }

    const channels =
      colorType === 0
        ? 1
        : colorType === 2
          ? 3
          : colorType === 3
            ? 1
            : colorType === 4
              ? 2
              : colorType === 6
                ? 4
                : 0;
    if (channels === 0) return null;
    if (colorType === 3 && !palette) return null;

    const totalIdat = idatParts.reduce((sum, p) => sum + p.length, 0);
    const compressed = new Uint8Array(totalIdat);
    let pos = 0;
    for (const part of idatParts) {
      compressed.set(part, pos);
      pos += part.length;
    }

    const inflated = new Uint8Array(inflateSync(compressed));
    const stride = width * channels;
    if (inflated.length < height * (stride + 1)) return null;

    const recon = new Uint8Array(height * stride);
    for (let y = 0; y < height; y++) {
      const filterType = inflated[y * (stride + 1)];
      const rowSrc = y * (stride + 1) + 1;
      const rowDst = y * stride;
      for (let x = 0; x < stride; x++) {
        const raw = inflated[rowSrc + x];
        const a = x >= channels ? recon[rowDst + x - channels] : 0;
        const b = y > 0 ? recon[rowDst - stride + x] : 0;
        const c = x >= channels && y > 0 ? recon[rowDst - stride + x - channels] : 0;
        let val = raw;
        if (filterType === 1) val = (raw + a) & 0xff;
        else if (filterType === 2) val = (raw + b) & 0xff;
        else if (filterType === 3) val = (raw + ((a + b) >> 1)) & 0xff;
        else if (filterType === 4) val = (raw + paethPredictor(a, b, c)) & 0xff;
        else if (filterType !== 0) return null;
        recon[rowDst + x] = val;
      }
    }

    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const dst = (y * width + x) * 4;
        const src = y * stride + x * channels;
        if (colorType === 6) {
          rgba[dst] = recon[src];
          rgba[dst + 1] = recon[src + 1];
          rgba[dst + 2] = recon[src + 2];
          rgba[dst + 3] = recon[src + 3];
        } else if (colorType === 2) {
          rgba[dst] = recon[src];
          rgba[dst + 1] = recon[src + 1];
          rgba[dst + 2] = recon[src + 2];
          rgba[dst + 3] = 255;
        } else if (colorType === 0) {
          const g = recon[src];
          rgba[dst] = g;
          rgba[dst + 1] = g;
          rgba[dst + 2] = g;
          rgba[dst + 3] = 255;
        } else if (colorType === 4) {
          const g = recon[src];
          rgba[dst] = g;
          rgba[dst + 1] = g;
          rgba[dst + 2] = g;
          rgba[dst + 3] = recon[src + 1];
        } else if (colorType === 3 && palette) {
          const idx = recon[src];
          rgba[dst] = palette[idx * 3] ?? 0;
          rgba[dst + 1] = palette[idx * 3 + 1] ?? 0;
          rgba[dst + 2] = palette[idx * 3 + 2] ?? 0;
          rgba[dst + 3] = trns && idx < trns.length ? trns[idx] : 255;
        }
      }
    }
    return { width, height, rgba };
  } catch {
    return null;
  }
}

function encodeFallbackFlatlayPng(
  items: RenderItemInput[],
  rects: BoxRect[],
  width: number,
  height: number,
  resolvedAssets: (ResolvedImageAsset | null)[],
): { png: Uint8Array; blittedIndices: Set<number> } {
  // Render at 1/2 scale for fast pure-JS fallback while preserving layout geometry
  const scale = 2;
  const w = Math.floor(width / scale);
  const h = Math.floor(height / scale);
  const stride = w * 4 + 1;
  const raw = new Uint8Array(stride * h);

  // Fill Atelier background (#f7f6f2)
  for (let y = 0; y < h; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < w; x++) {
      const idx = rowStart + 1 + x * 4;
      raw[idx] = 247;
      raw[idx + 1] = 246;
      raw[idx + 2] = 242;
      raw[idx + 3] = 255;
    }
  }

  const fillRect = (rx: number, ry: number, rw: number, rh: number, rgb: [number, number, number]) => {
    const x0 = Math.max(0, Math.floor(rx / scale));
    const y0 = Math.max(0, Math.floor(ry / scale));
    const x1 = Math.min(w, Math.floor((rx + rw) / scale));
    const y1 = Math.min(h, Math.floor((ry + rh) / scale));
    for (let y = y0; y < y1; y++) {
      const rowStart = y * stride;
      for (let x = x0; x < x1; x++) {
        const idx = rowStart + 1 + x * 4;
        raw[idx] = rgb[0];
        raw[idx + 1] = rgb[1];
        raw[idx + 2] = rgb[2];
        raw[idx + 3] = 255;
      }
    }
  };

  const blittedIndices = new Set<number>();

  for (let i = 0; i < items.length; i++) {
    const rect = rects[i];
    if (!rect) continue;
    const item = items[i];
    const borderRgb: [number, number, number] = item.isCandidate ? [180, 83, 9] : [226, 222, 213];
    const cardRgb: [number, number, number] = item.isCandidate ? [255, 250, 240] : [255, 255, 255];
    fillRect(rect.x, rect.y, rect.w, rect.h, borderRgb);
    fillRect(rect.x + 4, rect.y + 4, rect.w - 8, rect.h - 8, cardRgb);

    const asset = resolvedAssets[i];
    const decoded = asset ? decodePngToRgba(asset.buffer) : null;
    if (decoded) {
      const boxX = Math.floor((rect.x + 18) / scale);
      const boxY = Math.floor((rect.y + 46) / scale);
      const boxW = Math.max(16, Math.floor((rect.w - 36) / scale));
      const boxH = Math.max(16, Math.floor((rect.h - 104) / scale));
      const fitScale = Math.min(boxW / decoded.width, boxH / decoded.height);
      const drawW = Math.max(1, Math.round(decoded.width * fitScale));
      const drawH = Math.max(1, Math.round(decoded.height * fitScale));
      const startX = boxX + Math.floor((boxW - drawW) / 2);
      const startY = boxY + Math.floor((boxH - drawH) / 2);

      for (let dy = 0; dy < drawH; dy++) {
        const dstY = startY + dy;
        if (dstY < 0 || dstY >= h) continue;
        const srcY = Math.min(decoded.height - 1, Math.floor((dy / drawH) * decoded.height));
        const rowStart = dstY * stride;
        for (let dx = 0; dx < drawW; dx++) {
          const dstX = startX + dx;
          if (dstX < 0 || dstX >= w) continue;
          const srcX = Math.min(decoded.width - 1, Math.floor((dx / drawW) * decoded.width));
          const srcIdx = (srcY * decoded.width + srcX) * 4;
          const alpha = decoded.rgba[srcIdx + 3] / 255;
          if (alpha <= 0) continue;
          const dstIdx = rowStart + 1 + dstX * 4;
          raw[dstIdx] = Math.round(decoded.rgba[srcIdx] * alpha + raw[dstIdx] * (1 - alpha));
          raw[dstIdx + 1] = Math.round(decoded.rgba[srcIdx + 1] * alpha + raw[dstIdx + 1] * (1 - alpha));
          raw[dstIdx + 2] = Math.round(decoded.rgba[srcIdx + 2] * alpha + raw[dstIdx + 2] * (1 - alpha));
          raw[dstIdx + 3] = 255;
        }
      }
      blittedIndices.add(i);
    } else {
      const swatch = hexToRgb(COLOR_SWATCH[item.color_primary] ?? '#6e6a62');
      const pad = Math.round(Math.min(rect.w, rect.h) * 0.22);
      fillRect(rect.x + pad, rect.y + pad, rect.w - pad * 2, Math.max(20, rect.h - pad * 2 - 30), swatch);
    }
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, w);
  ihdrView.setUint32(4, h);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = deflateSync(raw);
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks = [
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', new Uint8Array(compressed)),
    pngChunk('IEND', new Uint8Array(0)),
  ];
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const png = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    png.set(chunk, offset);
    offset += chunk.length;
  }
  return { png, blittedIndices };
}

type SharpFactory = (input?: unknown, options?: unknown) => {
  resize: (w: number, h: number, opts?: unknown) => { png: () => { toBuffer: () => Promise<Buffer> } };
  composite: (layers: { input: Buffer; left: number; top: number }[]) => { png: () => { toBuffer: () => Promise<Buffer> } };
  png: () => { toBuffer: () => Promise<Buffer> };
};
let sharpLoader: Promise<SharpFactory | null> | null = null;

async function getSharp(): Promise<SharpFactory | null> {
  if (!sharpLoader) {
    sharpLoader = (async () => {
      try {
        // Literal specifier so Vercel's Node file tracing bundles sharp (and its
        // native @img/* binaries) into the serverless functions.
        const mod = await import('sharp');
        return (mod.default ?? mod) as unknown as SharpFactory;
      } catch {
        return null;
      }
    })();
  }
  return sharpLoader;
}

function buildPlaceholderWarning(
  totalCount: number,
  missingCount: number,
  sharpAvailable: boolean,
  hasNonPngRemoteInSvg: boolean,
): string | undefined {
  if (missingCount === 0) return undefined;
  if (!sharpAvailable && hasNonPngRemoteInSvg) {
    return 'Fetched garment photos are embedded in SVG; install sharp to composite JPEG/WebP photos into raster PNG flat lays (placeholder swatch cards used in PNG for non-PNG photos).';
  }
  if (!sharpAvailable && missingCount >= totalCount) {
    return 'Garment image files are unavailable in this runtime; rendered placeholder swatch cards instead of garment photos.';
  }
  if (missingCount >= totalCount) {
    return 'Garment image files are unavailable in this runtime; rendered placeholder swatch cards instead of garment photos.';
  }
  return `${missingCount} of ${totalCount} garment image file(s) unavailable in this runtime; rendered placeholder swatch cards for missing items.`;
}

export async function renderFlatlayPng(input: FlatlayRenderInput): Promise<FlatlayRenderResult> {
  const layout: OutfitLayout = input.layout ?? 'stacked';
  const width = layout === 'stacked' ? 900 : layout === 'editorial' ? 1200 : 1080;
  const height = layout === 'stacked' ? 1180 : input.items.length > 4 ? 1080 : 900;
  const repoRoot = input.repoRoot ?? process.cwd();

  const [sharp, resolvedAssets] = await Promise.all([
    getSharp(),
    Promise.all(input.items.map(item => resolveItemImage(item, repoRoot, input.fetchImpl))),
  ]);

  if (layout === 'stacked') {
    const geometry = computeStackedGeometry(input.items, width, height);

    if (sharp) {
      try {
        const sharpFn = sharp as unknown as (input?: unknown, options?: unknown) => {
          resize: (w: number, h: number, opts?: unknown) => { png: () => { toBuffer: () => Promise<Buffer> } };
          composite: (layers: { input: Buffer; left: number; top: number }[]) => { png: () => { toBuffer: () => Promise<Buffer> } };
          png: () => { toBuffer: () => Promise<Buffer> };
        };
        const composites: { input: Buffer; left: number; top: number }[] = [];
        const embeddedIndices = new Set<number>();

        // 1. Top "PIECES" strip thumbnails
        for (let i = 0; i < input.items.length; i++) {
          const asset = resolvedAssets[i];
          const rect = geometry.stripRects[i];
          if (!asset || !rect) continue;
          const thumbW = Math.max(36, rect.w - 20);
          const thumbH = 78;
          try {
            const resized = await sharpFn(asset.buffer)
              .resize(thumbW, thumbH, {
                fit: 'contain',
                background: { r: 0, g: 0, b: 0, alpha: 0 },
              })
              .png()
              .toBuffer();
            composites.push({
              input: resized,
              left: rect.x + 10,
              top: rect.y + 34,
            });
            embeddedIndices.add(i);
          } catch {
            // Invalid image bytes fall back to swatch silhouette
          }
        }

        // 2. Main hero stage worn-order stack (back-to-front z-order)
        for (const placement of geometry.placements) {
          const asset = resolvedAssets[placement.itemIndex];
          if (!asset) continue;
          const { rect, zone } = placement;
          const fitPosition =
            zone === 'headwear' || zone === 'base' || zone === 'mid' || zone === 'outer'
              ? 'south'
              : zone === 'bottom' || zone === 'footwear'
                ? 'north'
                : 'centre';
          try {
            const resized = await sharpFn(asset.buffer)
              .resize(Math.max(32, rect.w), Math.max(32, rect.h), {
                fit: 'contain',
                position: fitPosition,
                background: { r: 0, g: 0, b: 0, alpha: 0 },
              })
              .png()
              .toBuffer();
            composites.push({
              input: resized,
              left: rect.x,
              top: rect.y,
            });
            embeddedIndices.add(placement.itemIndex);
          } catch {
            // Skip invalid image bytes
          }
        }

        const hasEmbedded = input.items.map((_, i) => embeddedIndices.has(i));
        const baseSvgForSharp = buildStackedSvg(input, width, height, geometry, resolvedAssets, {
          embedDataUris: false,
          hasEmbeddedOverride: hasEmbedded,
        });
        const svg = buildStackedSvg(input, width, height, geometry, resolvedAssets, {
          embedDataUris: true,
          hasEmbeddedOverride: hasEmbedded,
        });
        const baseSvgBuffer = Buffer.from(baseSvgForSharp, 'utf8');
        const finalBuffer = composites.length
          ? await sharpFn(baseSvgBuffer).composite(composites).png().toBuffer()
          : await sharpFn(baseSvgBuffer).png().toBuffer();

        const missingImageItemIds = input.items
          .filter((_, i) => !embeddedIndices.has(i))
          .map(item => item.id);
        const placeholderCards = missingImageItemIds.length > 0;
        const warning = buildPlaceholderWarning(
          input.items.length,
          missingImageItemIds.length,
          true,
          false,
        );

        return {
          png: new Uint8Array(finalBuffer),
          svg,
          width,
          height,
          layout,
          mimeType: 'image/png',
          renderedWithImages: embeddedIndices.size > 0,
          placeholderCards,
          missingImageItemIds,
          ...(warning ? { warning } : {}),
        };
      } catch {
        // Fall through to pure-JS fallback
      }
    }

    // Pure-JS fallback for stacked layout if sharp is unavailable
    const fallbackRects = input.items.map((_, idx) => {
      const found = geometry.placements.find(p => p.itemIndex === idx);
      return found?.rect ?? geometry.stripRects[idx] ?? { x: 44, y: 306, w: 200, h: 200 };
    });
    const { png, blittedIndices } = encodeFallbackFlatlayPng(
      input.items,
      fallbackRects,
      width,
      height,
      resolvedAssets,
    );
    const svgEmbeddedIndices = new Set<number>();
    for (let i = 0; i < resolvedAssets.length; i++) {
      if (resolvedAssets[i]) svgEmbeddedIndices.add(i);
    }
    const svg = buildStackedSvg(input, width, height, geometry, resolvedAssets, {
      embedDataUris: true,
    });
    const missingImageItemIds = input.items
      .filter((_, i) => !svgEmbeddedIndices.has(i))
      .map(item => item.id);
    const hasNonPngInSvg = [...svgEmbeddedIndices].some(i => !blittedIndices.has(i));
    const renderedWithImages = svgEmbeddedIndices.size > 0;
    const placeholderCards = missingImageItemIds.length > 0 || hasNonPngInSvg;
    const warning = buildPlaceholderWarning(
      input.items.length,
      placeholderCards ? Math.max(missingImageItemIds.length, input.items.length - blittedIndices.size) : 0,
      false,
      hasNonPngInSvg,
    );

    return {
      png,
      svg,
      width,
      height,
      layout,
      mimeType: 'image/png',
      renderedWithImages,
      placeholderCards,
      missingImageItemIds,
      ...(warning ? { warning } : {}),
    };
  }

  const rects = computeTileRects(input.items.length, layout, width, height);

  if (sharp) {
    try {
      const sharpFn = sharp as unknown as (input?: unknown, options?: unknown) => {
        resize: (w: number, h: number, opts?: unknown) => { png: () => { toBuffer: () => Promise<Buffer> } };
        composite: (layers: { input: Buffer; left: number; top: number }[]) => { png: () => { toBuffer: () => Promise<Buffer> } };
        png: () => { toBuffer: () => Promise<Buffer> };
      };
      const composites: { input: Buffer; left: number; top: number }[] = [];
      const embeddedIndices = new Set<number>();

      for (let i = 0; i < input.items.length; i++) {
        const asset = resolvedAssets[i];
        const rect = rects[i];
        if (!asset || !rect) continue;
        const innerW = Math.max(48, rect.w - 36);
        const innerH = Math.max(48, rect.h - 104);
        try {
          const resized = await sharpFn(asset.buffer)
            .resize(innerW, innerH, { fit: 'inside', withoutEnlargement: false })
            .png()
            .toBuffer();
          composites.push({
            input: resized,
            left: rect.x + 18,
            top: rect.y + 46,
          });
          embeddedIndices.add(i);
        } catch {
          // Skip invalid image bytes and keep vector placeholder card
        }
      }

      const hasEmbedded = input.items.map((_, i) => embeddedIndices.has(i));
      const baseSvgForSharp = buildFlatlaySvg(input, width, height, rects, resolvedAssets, {
        embedDataUris: false,
        hasEmbeddedOverride: hasEmbedded,
      });
      const svg = buildFlatlaySvg(input, width, height, rects, resolvedAssets, {
        embedDataUris: true,
        hasEmbeddedOverride: hasEmbedded,
      });
      const baseSvgBuffer = Buffer.from(baseSvgForSharp, 'utf8');
      const finalBuffer = composites.length
        ? await sharpFn(baseSvgBuffer).composite(composites).png().toBuffer()
        : await sharpFn(baseSvgBuffer).png().toBuffer();

      const missingImageItemIds = input.items
        .filter((_, i) => !embeddedIndices.has(i))
        .map(item => item.id);
      const placeholderCards = missingImageItemIds.length > 0;
      const warning = buildPlaceholderWarning(
        input.items.length,
        missingImageItemIds.length,
        true,
        false,
      );

      return {
        png: new Uint8Array(finalBuffer),
        svg,
        width,
        height,
        layout,
        mimeType: 'image/png',
        renderedWithImages: embeddedIndices.size > 0,
        placeholderCards,
        missingImageItemIds,
        ...(warning ? { warning } : {}),
      };
    } catch {
      // Fall through to zero-dependency PNG renderer
    }
  }

  const { png, blittedIndices } = encodeFallbackFlatlayPng(
    input.items,
    rects,
    width,
    height,
    resolvedAssets,
  );
  const svgEmbeddedIndices = new Set<number>();
  for (let i = 0; i < resolvedAssets.length; i++) {
    if (resolvedAssets[i]) svgEmbeddedIndices.add(i);
  }
  const svg = buildFlatlaySvg(input, width, height, rects, resolvedAssets, {
    embedDataUris: true,
  });
  const missingImageItemIds = input.items
    .filter((_, i) => !svgEmbeddedIndices.has(i))
    .map(item => item.id);
  const hasNonPngInSvg = [...svgEmbeddedIndices].some(i => !blittedIndices.has(i));
  const renderedWithImages = svgEmbeddedIndices.size > 0;
  const placeholderCards = missingImageItemIds.length > 0 || hasNonPngInSvg;
  const warning = buildPlaceholderWarning(
    input.items.length,
    placeholderCards ? Math.max(missingImageItemIds.length, input.items.length - blittedIndices.size) : 0,
    false,
    hasNonPngInSvg,
  );

  return {
    png,
    svg,
    width,
    height,
    layout,
    mimeType: 'image/png',
    renderedWithImages,
    placeholderCards,
    missingImageItemIds,
    ...(warning ? { warning } : {}),
  };
}

export const renderFlatlay = renderFlatlayPng;

export function garmentToRenderItem(garment: GarmentRecord, slot?: string): RenderItemInput {
  return {
    id: garment.id,
    name: garment.name,
    category: garment.category,
    subtype: garment.subtype,
    color_primary: garment.color_primary,
    brand: garment.brand || undefined,
    slot: slot ?? garment.layer_role,
    imagePath: garment.cutout_url ?? garment.photo_url,
    fallbackImagePath: garment.photo_url ?? garment.cutout_url,
    isCandidate: false,
  };
}

export function candidateToRenderItem(candidate: GapCandidate): RenderItemInput {
  const priceLabel =
    candidate.product.price !== null &&
    candidate.product.price !== undefined &&
    candidate.product.price_checked_at
      ? `$${candidate.product.price.toFixed(0)}`
      : undefined;
  return {
    id: candidate.product.id,
    name: candidate.product.name,
    category: candidate.product.category,
    subtype: candidate.product.subtype,
    color_primary: candidate.product.color_primary,
    brand: candidate.product.brand,
    slot: candidate.slot,
    imagePath: candidate.product.image_url,
    isCandidate: true,
    priceLabel,
  };
}
