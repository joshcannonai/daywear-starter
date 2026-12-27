import { readFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import type { GapCandidate, GarmentRecord, OutfitLayout } from './schema.js';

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

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function truncate(value: string, max = 32): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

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

function buildFlatlaySvg(
  input: FlatlayRenderInput,
  width: number,
  height: number,
  rects: BoxRect[],
  resolvedAssets: (ResolvedImageAsset | null)[],
  options: { embedDataUris?: boolean; hasEmbeddedOverride?: boolean[] } = {},
): string {
  const layout = input.layout ?? 'classic';
  const embedDataUris = options.embedDataUris ?? true;
  const hasEmbedded =
    options.hasEmbeddedOverride ?? resolvedAssets.map(asset => Boolean(asset));
  const title = escapeXml(truncate(input.title || 'DayWear Fit', 54));
  const subtitle = escapeXml(truncate(input.subtitle || `${input.items.length} pieces · ${layout} layout`, 76));
  const warningText = input.warnings?.length ? escapeXml(truncate(`Note: ${input.warnings[0]}`, 86)) : '';

  const cards = input.items.map((item, idx) => {
    const rect = rects[idx];
    if (!rect) return '';
    const swatch = COLOR_SWATCH[item.color_primary] ?? '#6e6a62';
    const isCandidate = Boolean(item.isCandidate);
    const stroke = isCandidate ? '#b45309' : '#e2ded5';
    const strokeDash = isCandidate ? ' stroke-dasharray="10 7" stroke-width="2.5"' : ' stroke-width="1.5"';
    const fill = isCandidate ? '#fffaf0' : '#ffffff';
    const slotTag = escapeXml((item.slot || item.category || 'piece').toUpperCase());
    const nameText = escapeXml(truncate(item.name, 28));
    const metaText = escapeXml(
      truncate(
        [item.brand, item.color_primary.replace(/_/g, ' '), item.priceLabel].filter(Boolean).join(' · '),
        34,
      ),
    );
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
      <rect x="${rect.x + 14}" y="${rect.y + 14}" width="${isCandidate ? 124 : 92}" height="24" rx="12" fill="${isCandidate ? '#fef3c7' : '#f1efe9'}"/>
      <text x="${rect.x + 24}" y="${rect.y + 30}" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="11" font-weight="600" fill="${isCandidate ? '#92400e' : '#57534e'}">${isCandidate ? 'CANDIDATE' : slotTag}</text>
      ${embeddedImgTag}
      ${
        showSilhouette
          ? `<circle cx="${centerX}" cy="${centerY - 8}" r="${Math.min(rect.w, rect.h) * 0.18}" fill="${swatch}" opacity="0.9"/>
             <circle cx="${centerX}" cy="${centerY - 8}" r="${Math.min(rect.w, rect.h) * 0.18 + 8}" fill="none" stroke="${swatch}" stroke-opacity="0.25" stroke-width="2"/>
             <text x="${centerX}" y="${centerY + Math.min(rect.w, rect.h) * 0.18 + 20}" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="11" font-weight="500" fill="#78716c">Placeholder card · image unavailable</text>`
          : ''
      }
      <text x="${rect.x + 16}" y="${rect.y + rect.h - 36}" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="15" font-weight="600" fill="#1c1917">${nameText}</text>
      <text x="${rect.x + 16}" y="${rect.y + rect.h - 16}" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="12" fill="#78716c">${metaText}</text>
    </g>`;
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" fill="#f7f6f2"/>
    <text x="48" y="54" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="13" font-weight="700" letter-spacing="2" fill="#78716c">DAYWEAR · YOUR FIT</text>
    <text x="48" y="88" font-family="Georgia, serif" font-size="30" font-weight="600" fill="#1c1917">${title}</text>
    <text x="48" y="112" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="14" fill="#57534e">${subtitle}</text>
    ${cards.join('\n')}
    ${
      warningText
        ? `<rect x="48" y="${height - 50}" width="${width - 96}" height="32" rx="10" fill="#fef3c7" stroke="#f59e0b" stroke-width="1"/>
           <text x="64" y="${height - 29}" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="12" font-weight="600" fill="#92400e">${warningText}</text>`
        : `<text x="48" y="${height - 24}" font-family="-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="12" fill="#a8a29e">${
            hasEmbedded.some(v => !v)
              ? 'Placeholder swatch cards rendered where garment photos are unavailable · On-person try-on requires explicit owner action'
              : 'Flat lay composed from DayWear wardrobe · On-person try-on requires explicit owner action'
          }</text>`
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
  const layout: OutfitLayout = input.layout ?? 'classic';
  const width = layout === 'editorial' ? 1200 : 1080;
  const height = input.items.length > 4 ? 1080 : 900;
  const repoRoot = input.repoRoot ?? process.cwd();
  const rects = computeTileRects(input.items.length, layout, width, height);

  const [sharp, resolvedAssets] = await Promise.all([
    getSharp(),
    Promise.all(input.items.map(item => resolveItemImage(item, repoRoot, input.fetchImpl))),
  ]);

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
