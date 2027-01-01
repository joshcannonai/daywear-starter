// Shared, dependency-free outfit geometry. Used by the server PNG renderer and
// the browser outfit widget so both agree on relative garment scale.
//
// Every piece is sized in one body-proportion unit (U): a tee laid flat with
// sleeves out spans 1.0 U. Other garments are sized relative to that tee.

export type BodyZone = 'headwear' | 'base' | 'mid' | 'outer' | 'bottom' | 'footwear' | 'accessory';

export type GarmentShape =
  | 'tee'
  | 'shirt'
  | 'knit'
  | 'hoodie'
  | 'jacket'
  | 'coat'
  | 'trousers'
  | 'shorts'
  | 'skirt'
  | 'headwear'
  | 'footwear'
  | 'accessory';

interface ShapeSpec {
  /** Which dimension the proportion targets. */
  mode: 'width' | 'height' | 'contain';
  size: number;
  maxW: number;
  maxH: number;
  /** Visible content aspect (width / height) used when the image is not measured. */
  defaultAspect: number;
}

/** Flat tee height in units (tee content aspect is ~1.05-1.18). */
export const TEE_HEIGHT_UNITS = 0.9;
/** Full-length trousers are ~1.48x the tee height. */
export const TROUSER_HEIGHT_UNITS = 1.48 * TEE_HEIGHT_UNITS;
/** Waistband sits just above the tee hem so the top overlaps it. */
const WAIST_FROM_COLLAR_UNITS = TEE_HEIGHT_UNITS * 0.9;

export const SHAPE_SPECS: Record<GarmentShape, ShapeSpec> = {
  tee: { mode: 'width', size: 1.0, maxW: 1.0, maxH: 1.2, defaultAspect: 1.1 },
  shirt: { mode: 'height', size: TEE_HEIGHT_UNITS * 1.15, maxW: 1.02, maxH: 1.2, defaultAspect: 0.88 },
  knit: { mode: 'width', size: 1.04, maxW: 1.04, maxH: 1.25, defaultAspect: 1.14 },
  hoodie: { mode: 'width', size: 1.06, maxW: 1.06, maxH: 1.3, defaultAspect: 1.12 },
  jacket: { mode: 'width', size: 1.12, maxW: 1.12, maxH: 1.5, defaultAspect: 1.0 },
  coat: { mode: 'width', size: 1.14, maxW: 1.14, maxH: 1.95, defaultAspect: 0.72 },
  trousers: { mode: 'height', size: TROUSER_HEIGHT_UNITS, maxW: 0.9, maxH: TROUSER_HEIGHT_UNITS, defaultAspect: 0.54 },
  shorts: { mode: 'height', size: 0.62 * TEE_HEIGHT_UNITS, maxW: 0.82, maxH: 0.65 * TEE_HEIGHT_UNITS, defaultAspect: 1.15 },
  skirt: { mode: 'height', size: 0.8 * TEE_HEIGHT_UNITS, maxW: 0.9, maxH: 1.2, defaultAspect: 0.9 },
  headwear: { mode: 'width', size: 0.38, maxW: 0.38, maxH: 0.34, defaultAspect: 1.4 },
  footwear: { mode: 'width', size: 0.62, maxW: 0.62, maxH: 0.36, defaultAspect: 1.8 },
  accessory: { mode: 'contain', size: 0.5, maxW: 0.5, maxH: 0.32, defaultAspect: 1.0 },
};

/** CSS translateZ depth plane per zone, in px, for the 3D widget. */
export const ZONE_DEPTH_PX: Record<BodyZone, number> = {
  bottom: -4,
  footwear: -2,
  base: 0,
  headwear: 6,
  mid: 10,
  outer: 20,
  accessory: 24,
};

/** Back-to-front paint order per zone. */
export const ZONE_Z_ORDER: Record<BodyZone, number> = {
  bottom: 10,
  footwear: 20,
  base: 30,
  mid: 40,
  outer: 50,
  headwear: 60,
  accessory: 70,
};

const HEADWEAR_RE = /\b(beanie|hat|cap|visor|bucket|fedora|beret|balaclava|trucker|snapback|toque)\b/i;

export interface ZoneInput {
  name?: string;
  category?: string;
  subtype?: string;
  slot?: string;
}

/** Maps platform slots/categories (both renderer slots and swap-page slots) to a body zone. */
export function classifyBodyZone(item: ZoneInput): BodyZone {
  const slot = (item.slot ?? '').toLowerCase();
  const cat = (item.category ?? '').toLowerCase();
  const text = `${item.name ?? ''} ${item.subtype ?? ''}`;
  if (slot === 'headwear' || ((cat === 'accessory' || slot === 'accessory') && HEADWEAR_RE.test(text))) {
    return 'headwear';
  }
  if (slot === 'footwear' || slot === 'shoes' || cat === 'footwear') return 'footwear';
  if (slot === 'bottom' || cat === 'bottom' || cat === 'swim') return 'bottom';
  if (slot === 'outer' || cat === 'outerwear') return 'outer';
  if (slot === 'mid') return 'mid';
  if (slot === 'layer') {
    return /\b(cardigan|sweater|knit|jumper|fleece|vest|hoodie|sweatshirt)\b/i.test(text) ? 'mid' : 'outer';
  }
  if (slot === 'accessory' || cat === 'accessory' || cat === 'sock') return 'accessory';
  return 'base';
}

export function classifyGarmentShape(item: ZoneInput, zone: BodyZone = classifyBodyZone(item)): GarmentShape {
  const text = `${item.name ?? ''} ${item.subtype ?? ''}`.toLowerCase();
  switch (zone) {
    case 'headwear':
      return 'headwear';
    case 'footwear':
      return 'footwear';
    case 'accessory':
      return 'accessory';
    case 'bottom':
      if (/\bskirt\b/.test(text)) return 'skirt';
      if (/\b(shorts?|trunks?|swim)\b/.test(text)) return 'shorts';
      return 'trousers';
    case 'outer':
    case 'mid':
    case 'base':
      if (/\b(hoodie|hooded|sweatshirt)\b/.test(text)) return 'hoodie';
      if (/\b(overcoat|coat|parka|trench|mac|raincoat|puffer)\b/.test(text)) return 'coat';
      if (/\b(jacket|shell|blazer|anorak|bomber|windbreaker|overshirt|shacket|vest|gilet)\b/.test(text)) return 'jacket';
      if (/\b(tee|t-shirt|tshirt|tank|singlet)\b/.test(text)) return 'tee';
      if (/\b(polo|shirt|button|oxford|henley|flannel|blouse|long[- ]?sleeve)\b/.test(text)) return 'shirt';
      if (/\b(sweater|knit|cardigan|jumper|pullover|fleece|crewneck)\b/.test(text)) return 'knit';
      return zone === 'outer' ? 'jacket' : 'tee';
    default: {
      const exhaustive: never = zone;
      return exhaustive;
    }
  }
}

export interface UnitSize {
  w: number;
  h: number;
}

/** Size of a garment in body units given its visible content aspect (width / height). */
export function garmentSizeInUnits(shape: GarmentShape, aspect?: number | null): UnitSize {
  const spec = SHAPE_SPECS[shape];
  const a = typeof aspect === 'number' && Number.isFinite(aspect) && aspect > 0 ? Math.min(5, Math.max(0.2, aspect)) : spec.defaultAspect;
  let w: number;
  let h: number;
  if (spec.mode === 'width') {
    w = spec.size;
    h = w / a;
  } else if (spec.mode === 'height') {
    h = spec.size;
    w = h * a;
  } else {
    w = spec.maxW;
    h = w / a;
  }
  if (w > spec.maxW) {
    const s = spec.maxW / w;
    w *= s;
    h *= s;
  }
  if (h > spec.maxH) {
    const s = spec.maxH / h;
    w *= s;
    h *= s;
  }
  return { w, h };
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface StackPieceInput {
  zone: BodyZone;
  shape: GarmentShape;
  aspect?: number | null;
}

export interface StackPlacement {
  index: number;
  zone: BodyZone;
  shape: GarmentShape;
  rect: Box;
  zOrder: number;
  depth: number;
}

export interface StackLayoutOptions {
  /** Horizontal spread between stacked upper layers, in units (0 = worn exactly on top of each other). */
  upperSpread?: number;
  /** Fraction of the anatomical shin gap kept between shorts and shoes (1 = as worn). */
  legGapScale?: number;
  /** Maximum px per unit so small outfits are not blown up. */
  maxUnitPx?: number;
}

export interface StackLayout {
  unit: number;
  placements: StackPlacement[];
}

interface UnitRect {
  index: number;
  zone: BodyZone;
  shape: GarmentShape;
  x: number;
  y: number;
  w: number;
  h: number;
  zOrder: number;
}

/**
 * Lays pieces out as worn (head → torso → legs → feet) in body units, then fits
 * the whole figure into `box` with one shared px-per-unit scale.
 */
export function layoutStackedOutfit(
  pieces: StackPieceInput[],
  box: Box,
  options: StackLayoutOptions = {},
): StackLayout {
  const spread = options.upperSpread ?? 0;
  const legGapScale = options.legGapScale ?? 0.6;
  const sizes = pieces.map(p => garmentSizeInUnits(p.shape, p.aspect));
  const byZone = (zones: BodyZone[]) =>
    pieces.map((p, index) => ({ p, index })).filter(({ p }) => zones.includes(p.zone));

  const heads = byZone(['headwear']);
  const uppers = [...byZone(['base']), ...byZone(['mid']), ...byZone(['outer'])];
  const bottoms = byZone(['bottom']);
  const feet = byZone(['footwear']);
  const accs = byZone(['accessory']);

  const rects: UnitRect[] = [];
  const push = (index: number, cx: number, y: number, extraZ = 0) => {
    const { w, h } = sizes[index];
    const zone = pieces[index].zone;
    rects.push({ index, zone, shape: pieces[index].shape, x: cx - w / 2, y, w, h, zOrder: ZONE_Z_ORDER[zone] + extraZ });
  };
  const spreadOffsets = (count: number, step: number) =>
    Array.from({ length: count }, (_, i) => (count > 1 ? (i - (count - 1) / 2) * step : 0));

  let y = 0;
  if (heads.length) {
    const offsets = spreadOffsets(heads.length, 0.42);
    heads.forEach(({ index }, i) => push(index, offsets[i], y, i));
    y += Math.max(...heads.map(({ index }) => sizes[index].h)) + 0.06;
  }

  const collarY = y;
  let waistY = y;
  if (uppers.length) {
    const offsets = spreadOffsets(uppers.length, spread);
    uppers.forEach(({ index }, i) => push(index, offsets[i], collarY, i));
    waistY = collarY + WAIST_FROM_COLLAR_UNITS;
  }

  let hemY = waistY;
  if (bottoms.length) {
    const offsets = spreadOffsets(bottoms.length, 0.3);
    bottoms.forEach(({ index }, i) => push(index, offsets[i], waistY, i));
    hemY = waistY + Math.max(...bottoms.map(({ index }) => sizes[index].h));
  }

  if (feet.length) {
    const shoeH = Math.max(...feet.map(({ index }) => sizes[index].h));
    let shoeTop: number;
    if (bottoms.length) {
      const anatomicalAnkle = waistY + TROUSER_HEIGHT_UNITS;
      const legGap = Math.max(0, anatomicalAnkle - hemY) * legGapScale;
      shoeTop = hemY + legGap - shoeH * 0.22;
    } else if (uppers.length) {
      shoeTop = waistY + TROUSER_HEIGHT_UNITS * legGapScale;
    } else {
      shoeTop = y;
    }
    const offsets = spreadOffsets(feet.length, 0.5);
    feet.forEach(({ index }, i) => push(index, offsets[i], shoeTop, i));
  }

  if (accs.length) {
    const figure = rects.length ? rects : [{ x: -0.5, y: 0, w: 1, h: 1 }];
    const figureRight = Math.max(...figure.map(r => r.x + r.w));
    const accW = Math.max(...accs.map(({ index }) => sizes[index].w));
    const cx = figureRight + 0.16 + accW / 2;
    let accY = collarY + 0.05;
    accs.forEach(({ index }, i) => {
      push(index, cx, accY, i);
      accY += sizes[index].h + 0.1;
    });
  }

  if (!rects.length) return { unit: 0, placements: [] };

  const minX = Math.min(...rects.map(r => r.x));
  const maxX = Math.max(...rects.map(r => r.x + r.w));
  const minY = Math.min(...rects.map(r => r.y));
  const maxY = Math.max(...rects.map(r => r.y + r.h));
  const spanW = Math.max(0.01, maxX - minX);
  const spanH = Math.max(0.01, maxY - minY);
  let unit = Math.min(box.w / spanW, box.h / spanH);
  if (options.maxUnitPx) unit = Math.min(unit, options.maxUnitPx);
  const offsetX = box.x + (box.w - spanW * unit) / 2;
  const offsetY = box.y + (box.h - spanH * unit) / 2;

  const placements = rects
    .map(r => ({
      index: r.index,
      zone: r.zone,
      shape: r.shape,
      rect: {
        x: Math.round(offsetX + (r.x - minX) * unit),
        y: Math.round(offsetY + (r.y - minY) * unit),
        w: Math.max(1, Math.round(r.w * unit)),
        h: Math.max(1, Math.round(r.h * unit)),
      },
      zOrder: r.zOrder,
      depth: ZONE_DEPTH_PX[r.zone],
    }))
    .sort((a, b) => a.zOrder - b.zOrder);

  return { unit, placements };
}

/**
 * Places each piece inside its own card box using one shared px-per-unit scale,
 * so a tee and trousers keep their real relative size across tiles.
 */
export function layoutTilesWithSharedUnit(
  pieces: { shape: GarmentShape; aspect?: number | null }[],
  boxes: Box[],
): { unit: number; rects: Box[] } {
  const sizes = pieces.map(p => garmentSizeInUnits(p.shape, p.aspect));
  let unit = Number.POSITIVE_INFINITY;
  sizes.forEach((s, i) => {
    const b = boxes[i];
    if (!b) return;
    unit = Math.min(unit, b.w / s.w, b.h / s.h);
  });
  if (!Number.isFinite(unit)) unit = 0;
  const rects = sizes.map((s, i) => {
    const b = boxes[i] ?? { x: 0, y: 0, w: 0, h: 0 };
    const w = Math.max(1, Math.round(s.w * unit));
    const h = Math.max(1, Math.round(s.h * unit));
    return { x: Math.round(b.x + (b.w - w) / 2), y: Math.round(b.y + (b.h - h) / 2), w, h };
  });
  return { unit, rects };
}
