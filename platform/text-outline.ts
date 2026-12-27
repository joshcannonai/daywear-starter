// Renders flat-lay text as vector outlines using a bundled Inter font.
//
// Why: the PNG flat-lay is produced by rasterizing an SVG with sharp
// (librsvg/Pango/fontconfig). Vercel's serverless Linux runtime ships no system
// fonts, so every <text> glyph came out as an empty "tofu" box. Converting text
// to <path> outlines makes rendering independent of installed fonts, so the PNG
// looks the same on macOS, Linux, and Vercel.
import { parse, type Font } from 'opentype.js';
import { INTER_REGULAR_BASE64 } from './fonts/inter-regular.js';
import { INTER_SEMIBOLD_BASE64 } from './fonts/inter-semibold.js';
import { INTER_BOLD_BASE64 } from './fonts/inter-bold.js';

export type OutlineWeight = 'regular' | 'semibold' | 'bold';

const FONT_BASE64: Record<OutlineWeight, string> = {
  regular: INTER_REGULAR_BASE64,
  semibold: INTER_SEMIBOLD_BASE64,
  bold: INTER_BOLD_BASE64,
};

const fontCache = new Map<OutlineWeight, Font>();

function decodeBase64(value: string): ArrayBuffer {
  const buffer = Buffer.from(value, 'base64');
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

export function getOutlineFont(weight: OutlineWeight): Font {
  let font = fontCache.get(weight);
  if (!font) {
    font = parse(decodeBase64(FONT_BASE64[weight]));
    fontCache.set(weight, font);
  }
  return font;
}

/** Drop characters the bundled font cannot draw so they never become .notdef boxes. */
function sanitize(font: Font, text: string): string {
  let out = '';
  for (const ch of text) {
    if (ch === '\n' || ch === '\r' || ch === '\t') {
      out += ' ';
      continue;
    }
    out += font.hasChar(ch) ? ch : '';
  }
  return out;
}

export interface TextMeasureOptions {
  weight?: OutlineWeight;
  letterSpacing?: number;
}

export function measureText(text: string, fontSize: number, options: TextMeasureOptions = {}): number {
  const font = getOutlineFont(options.weight ?? 'regular');
  const clean = sanitize(font, text);
  if (!clean) return 0;
  const chars = Array.from(clean);
  const spacing = (options.letterSpacing ?? 0) * Math.max(0, chars.length - 1);
  return font.getAdvanceWidth(clean, fontSize, { kerning: true }) + spacing;
}

export interface FitTextResult {
  text: string;
  truncated: boolean;
  width: number;
}

/** Truncate with a single ellipsis so the rendered text never exceeds maxWidth. */
export function fitText(
  text: string,
  fontSize: number,
  maxWidth: number,
  options: TextMeasureOptions = {},
): FitTextResult {
  const full = measureText(text, fontSize, options);
  if (full <= maxWidth) return { text, truncated: false, width: full };
  const chars = Array.from(text.trimEnd());
  for (let keep = chars.length - 1; keep > 0; keep--) {
    const candidate = `${chars.slice(0, keep).join('').trimEnd()}…`;
    const width = measureText(candidate, fontSize, options);
    if (width <= maxWidth) return { text: candidate, truncated: true, width };
  }
  const ellipsis = '…';
  return { text: ellipsis, truncated: true, width: measureText(ellipsis, fontSize, options) };
}

export interface OutlineTextOptions {
  x: number;
  y: number;
  fontSize: number;
  weight?: OutlineWeight;
  fill: string;
  anchor?: 'start' | 'middle' | 'end';
  letterSpacing?: number;
  opacity?: number;
}

/** Return an SVG <path> (glyph outlines) for a run of text. Empty string for blank text. */
export function outlineText(text: string, options: OutlineTextOptions): string {
  const weight = options.weight ?? 'regular';
  const font = getOutlineFont(weight);
  const clean = sanitize(font, text);
  if (!clean.trim()) return '';
  const spacing = options.letterSpacing ?? 0;
  const width = measureText(clean, options.fontSize, { weight, letterSpacing: spacing });
  let x = options.x;
  if (options.anchor === 'middle') x -= width / 2;
  else if (options.anchor === 'end') x -= width;

  let d = '';
  if (!spacing) {
    d = font.getPath(clean, x, options.y, options.fontSize, { kerning: true }).toPathData(2);
  } else {
    const chars = Array.from(clean);
    const parts: string[] = [];
    let cursor = x;
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      parts.push(font.getPath(ch, cursor, options.y, options.fontSize).toPathData(2));
      cursor += font.getAdvanceWidth(ch, options.fontSize);
      if (i < chars.length - 1) {
        cursor += font.getKerningValue(font.charToGlyph(ch), font.charToGlyph(chars[i + 1])) * (options.fontSize / font.unitsPerEm);
        cursor += spacing;
      }
    }
    d = parts.join('');
  }
  if (!d) return '';
  const opacity = options.opacity !== undefined ? ` fill-opacity="${options.opacity}"` : '';
  return `<path d="${d}" fill="${options.fill}"${opacity} data-text="${escapeAttr(text)}"/>`;
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
