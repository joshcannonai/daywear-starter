import { describe, expect, test } from 'bun:test';
import sharp from 'sharp';
import {
  type RgbaImage,
  alphaBounds,
  detectUniformBorder,
  hasMeaningfulAlpha,
  defringeGarment,
  knockoutBackground,
  prepareGarmentBuffer,
  prepareGarmentPixels,
  resizeRgbaPremultiplied,
} from '../platform/garment-image';
import {
  TEE_HEIGHT_UNITS,
  classifyBodyZone,
  classifyGarmentShape,
  garmentSizeInUnits,
  layoutStackedOutfit,
} from '../platform/outfit-geometry';
import {
  clearPreparedGarmentCache,
  computeStackedGeometry,
  computeTileImageRects,
  prepareGarmentAsset,
  renderFlatlayPng,
} from '../platform/renderer';

const BACKDROP: [number, number, number] = [222, 225, 231];

function blank(width: number, height: number, rgba: [number, number, number, number]): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return { width, height, data };
}

function fillRect(img: RgbaImage, x0: number, y0: number, w: number, h: number, rgba: [number, number, number, number]) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) img.data.set(rgba, (y * img.width + x) * 4);
  }
}

const alphaAt = (img: RgbaImage, x: number, y: number) => img.data[(y * img.width + x) * 4 + 3];

/** White tee silhouette (body + sleeves) on an opaque light-gray backdrop, with an
 * enclosed print the exact backdrop color and soft gray fold shadows. */
function syntheticWhiteTeeOnGray(): RgbaImage {
  const img = blank(200, 180, [...BACKDROP, 255]);
  fillRect(img, 50, 20, 100, 150, [250, 250, 249, 255]); // body
  fillRect(img, 10, 20, 40, 50, [250, 250, 249, 255]); // left sleeve
  fillRect(img, 150, 20, 40, 50, [250, 250, 249, 255]); // right sleeve
  fillRect(img, 85, 60, 30, 20, [...BACKDROP, 255]); // enclosed print matching the backdrop
  fillRect(img, 52, 100, 6, 68, [236, 236, 235, 255]); // fold shadow touching the hem edge
  fillRect(img, 49, 72, 1, 98, [236, 238, 240, 255]); // anti-aliased silhouette edge (tee blended with backdrop)
  return img;
}

async function pngFromRgba(img: RgbaImage): Promise<Buffer> {
  return sharp(Buffer.from(img.data), { raw: { width: img.width, height: img.height, channels: 4 } }).png().toBuffer();
}

describe('garment trimming', () => {
  test('alphaBounds finds visible content inside transparent padding', () => {
    const img = blank(200, 100, [0, 0, 0, 0]);
    fillRect(img, 54, 10, 92, 80, [30, 60, 200, 255]);
    expect(alphaBounds(img)).toEqual({ x: 54, y: 10, w: 92, h: 80 });
    expect(alphaBounds(blank(10, 10, [0, 0, 0, 0]))).toBeNull();
    expect(hasMeaningfulAlpha(img)).toBe(true);
  });

  test('prepareGarmentAsset trims ~27% transparent side padding and reports the content aspect', async () => {
    clearPreparedGarmentCache();
    const img = blank(400, 300, [0, 0, 0, 0]);
    fillRect(img, 108, 20, 184, 260, [40, 90, 160, 255]); // 27% padding each side
    const prepared = await prepareGarmentAsset({ buffer: await pngFromRgba(img), mimeType: 'image/png' });
    expect(prepared).not.toBeNull();
    expect(prepared!.trimmed).toBe(true);
    expect(prepared!.knockedOut).toBe(false);
    expect(prepared!.width).toBe(184);
    expect(prepared!.height).toBe(260);
    expect(prepared!.aspect).toBeCloseTo(184 / 260, 3);
    const meta = await sharp(prepared!.asset.buffer).metadata();
    expect([meta.width, meta.height]).toEqual([184, 260]);
  });
});

describe('background detection and knockout', () => {
  test('detects a uniform light gray border and rejects a busy border', () => {
    const backdrop = detectUniformBorder(syntheticWhiteTeeOnGray());
    expect(backdrop).not.toBeNull();
    expect(backdrop!.color).toEqual(BACKDROP);
    expect(backdrop!.uniformity).toBeGreaterThan(0.9);

    const busy = blank(64, 64, [0, 0, 0, 255]);
    for (let p = 0; p < 64 * 64; p++) busy.data.set([(p * 37) % 256, (p * 91) % 256, (p * 13) % 256, 255], p * 4);
    expect(detectUniformBorder(busy)).toBeNull();
  });

  test('flood-fills only border-connected backdrop, keeping the white tee and its enclosed print opaque', () => {
    const img = syntheticWhiteTeeOnGray();
    const result = knockoutBackground(img);
    expect(result).not.toBeNull();
    const out = result!.image;
    expect(alphaAt(out, 0, 0)).toBe(0);
    expect(alphaAt(out, 100, 5)).toBe(0); // above shoulders
    expect(alphaAt(out, 30, 120)).toBe(0); // under the sleeve, beside the body
    expect(alphaAt(out, 100, 70)).toBe(255); // enclosed backdrop-colored print
    expect(alphaAt(out, 100, 140)).toBe(255); // tee body
    expect(alphaAt(out, 55, 130)).toBe(255); // fold shadow beside the silhouette edge
    expect(alphaAt(out, 50, 130)).toBe(255); // crisp white edge stays opaque
    // Soft feathered edge: the blended boundary pixel becomes partially transparent
    // and its backdrop tint is un-mixed back toward the garment white.
    const edge = alphaAt(out, 49, 130);
    expect(edge).toBeGreaterThan(40);
    expect(edge).toBeLessThan(230);
    const i = (130 * out.width + 49) * 4;
    expect(out.data[i]).toBeGreaterThan(240);
    expect(result!.removedFraction).toBeGreaterThan(0.2);
    expect(result!.removedFraction).toBeLessThan(0.7);
  });

  test('defringe removes a light halo without eating a white tee or a dark hoodie', () => {
    const tee = blank(40, 40, [0, 0, 0, 0]);
    fillRect(tee, 10, 8, 20, 24, [246, 245, 242, 253]);
    // Faint light fringe around the silhouette.
    for (let x = 9; x <= 30; x++) {
      tee.data.set([252, 252, 250, 40], (7 * 40 + x) * 4);
      tee.data.set([252, 252, 250, 40], (32 * 40 + x) * 4);
    }
    const cleanedTee = defringeGarment(tee);
    expect(alphaAt(cleanedTee, 20, 20)).toBe(255);
    expect(alphaAt(cleanedTee, 20, 7)).toBe(0);
    expect(cleanedTee.data[(20 * 40 + 20) * 4]).toBeGreaterThan(240);

    const hoodie = blank(40, 40, [0, 0, 0, 0]);
    fillRect(hoodie, 10, 8, 20, 24, [28, 30, 34, 255]);
    for (let y = 8; y < 32; y++) hoodie.data.set([230, 230, 228, 72], (y * 40 + 9) * 4);
    hoodie.data.set([230, 230, 228, 140], (16 * 40 + 9) * 4);
    const cleanedHoodie = defringeGarment(hoodie);
    expect(alphaAt(cleanedHoodie, 9, 12)).toBe(0);
    expect(alphaAt(cleanedHoodie, 20, 16)).toBe(255);
    expect(cleanedHoodie.data[(16 * 40 + 20) * 4]).toBeLessThan(40);
    // Remaining edge pixels keep coverage but take the dark interior color.
    expect(cleanedHoodie.data[(16 * 40 + 9) * 4]).toBeLessThan(40);
  });

  test('premultiplied resize does not leak white backdrop into a dark edge', () => {
    const img = blank(8, 8, [255, 255, 255, 0]);
    fillRect(img, 2, 2, 4, 4, [20, 22, 24, 255]);
    const resized = resizeRgbaPremultiplied(img, 4, 4);
    const i = (1 * 4 + 1) * 4;
    expect(resized.data[i + 3]).toBeGreaterThan(200);
    expect(resized.data[i]).toBeLessThan(40);
  });

  test('prepareGarmentBuffer skips knockout when the cutout already has alpha', () => {
    const cutout = blank(32, 32, [240, 240, 240, 0]);
    fillRect(cutout, 8, 8, 16, 16, [18, 18, 20, 255]);
    const prepared = prepareGarmentBuffer(cutout, 32);
    expect(prepared.knockedOut).toBe(false);
    expect(prepared.bounds.w).toBeLessThanOrEqual(16);
  });

  test('leaves solid swatches and real cutouts untouched', () => {
    const solid = blank(80, 80, [200, 30, 30, 255]);
    expect(knockoutBackground(solid)).toBeNull();
    expect(prepareGarmentPixels(solid).knockedOut).toBe(false);

    const cutout = blank(80, 80, [...BACKDROP, 0]);
    fillRect(cutout, 20, 20, 40, 40, [...BACKDROP, 255]);
    const prepared = prepareGarmentPixels(cutout);
    expect(prepared.knockedOut).toBe(false);
    expect(prepared.bounds).toEqual({ x: 20, y: 20, w: 40, h: 40 });
  });

  test('renders an opaque gray-backdrop WebP without the gray box', async () => {
    clearPreparedGarmentCache();
    const shorts = blank(300, 240, [...BACKDROP, 255]);
    fillRect(shorts, 60, 30, 180, 60, [184, 165, 134, 255]); // waistband + seat
    fillRect(shorts, 60, 90, 80, 120, [184, 165, 134, 255]); // left leg
    fillRect(shorts, 160, 90, 80, 120, [184, 165, 134, 255]); // right leg
    const webp = await sharp(Buffer.from(shorts.data), { raw: { width: 300, height: 240, channels: 4 } })
      .removeAlpha()
      .webp({ quality: 90 })
      .toBuffer();
    expect((await sharp(webp).metadata()).hasAlpha).toBe(false);

    const fetchImpl = (async () =>
      new Response(new Uint8Array(webp), { headers: { 'Content-Type': 'image/webp' } })) as unknown as typeof fetch;
    const rendered = await renderFlatlayPng({
      title: 'Backdrop',
      fetchImpl,
      items: [
        { id: 's', name: 'Khaki Chino Shorts', category: 'bottom', subtype: 'Shorts', color_primary: 'khaki', slot: 'bottom', imagePath: 'https://cdn.example.com/shorts.webp' },
      ],
    });
    expect(rendered.renderedWithImages).toBe(true);
    const { data, info } = await sharp(Buffer.from(rendered.png)).raw().toBuffer({ resolveWithObject: true });
    let grayBox = 0;
    let khaki = 0;
    for (let i = 0; i < data.length; i += info.channels) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      if (Math.abs(r - 222) <= 3 && Math.abs(g - 225) <= 3 && Math.abs(b - 231) <= 3) grayBox++;
      if (Math.abs(r - 184) <= 6 && Math.abs(g - 165) <= 6 && Math.abs(b - 134) <= 6) khaki++;
    }
    expect(khaki).toBeGreaterThan(5000);
    expect(grayBox).toBeLessThan(200);
  });
});

describe('body-proportion scaling', () => {
  test('classifies shapes from names and subtypes', () => {
    const shape = (name: string, category: string, slot?: string) =>
      classifyGarmentShape({ name, category, slot });
    expect(shape('White Essential Tee', 'top', 'base')).toBe('tee');
    expect(shape('Charcoal Pullover Hoodie', 'top', 'mid')).toBe('hoodie');
    expect(shape('Black Packable Rain Shell', 'outerwear', 'outer')).toBe('jacket');
    expect(shape('Navy Down Puffer', 'outerwear', 'outer')).toBe('coat');
    expect(shape('Indigo Straight Jeans', 'bottom')).toBe('trousers');
    expect(shape('Khaki Chino Shorts', 'bottom')).toBe('shorts');
    expect(shape('Charcoal Merino Beanie', 'accessory')).toBe('headwear');
    expect(shape('White Oxford Button-Down Shirt', 'top', 'base')).toBe('shirt');
    expect(classifyBodyZone({ name: 'Rain Shell', slot: 'layer' })).toBe('outer');
    expect(classifyBodyZone({ name: 'Oatmeal Cardigan', slot: 'layer' })).toBe('mid');
  });

  test('unit sizes follow the body ratios', () => {
    const tee = garmentSizeInUnits('tee', 1.1);
    const jeans = garmentSizeInUnits('trousers', 0.52);
    const shorts = garmentSizeInUnits('shorts', 1.15);
    const hoodie = garmentSizeInUnits('hoodie', 1.12);
    const jacket = garmentSizeInUnits('jacket', 1.0);
    const hat = garmentSizeInUnits('headwear', 1.4);
    expect(tee.w).toBeCloseTo(1, 5);
    expect(jeans.h / TEE_HEIGHT_UNITS).toBeCloseTo(1.48, 2);
    expect(jeans.w).toBeGreaterThan(0.55);
    expect(jeans.w).toBeLessThan(0.75);
    expect(shorts.h / TEE_HEIGHT_UNITS).toBeGreaterThanOrEqual(0.58);
    expect(shorts.h / TEE_HEIGHT_UNITS).toBeLessThanOrEqual(0.65);
    expect(hoodie.w).toBeGreaterThan(tee.w);
    expect(jacket.w).toBeGreaterThan(hoodie.w);
    expect(hat.w).toBeCloseTo(0.38, 5);
  });

  test('stacked layout keeps a tee, jeans and shorts in proportion with the hem over the waistband', () => {
    const box = { x: 0, y: 0, w: 600, h: 900 };
    const jeansFit = layoutStackedOutfit(
      [
        { zone: 'base', shape: 'tee', aspect: 1.1 },
        { zone: 'bottom', shape: 'trousers', aspect: 0.55 },
        { zone: 'footwear', shape: 'footwear', aspect: 1.8 },
      ],
      box,
    );
    const tee = jeansFit.placements.find(p => p.shape === 'tee')!.rect;
    const jeans = jeansFit.placements.find(p => p.shape === 'trousers')!.rect;
    expect(jeans.h / tee.h).toBeGreaterThan(1.42);
    expect(jeans.h / tee.h).toBeLessThan(1.54);
    expect(jeans.w / tee.w).toBeGreaterThan(0.5);
    expect(jeans.w / tee.w).toBeLessThan(0.8);
    expect(tee.y + tee.h).toBeGreaterThan(jeans.y); // tee hem overlaps the waistband
    expect(jeans.y).toBeGreaterThan(tee.y);
    // Bottoms are drawn before the top.
    const order = jeansFit.placements.map(p => p.shape);
    expect(order.indexOf('trousers')).toBeLessThan(order.indexOf('tee'));

    const shortsFit = layoutStackedOutfit(
      [
        { zone: 'base', shape: 'tee', aspect: 1.1 },
        { zone: 'bottom', shape: 'shorts', aspect: 1.2 },
      ],
      box,
    );
    const tee2 = shortsFit.placements.find(p => p.shape === 'tee')!.rect;
    const shorts = shortsFit.placements.find(p => p.shape === 'shorts')!.rect;
    expect(shorts.h / tee2.h).toBeGreaterThan(0.55);
    expect(shorts.h / tee2.h).toBeLessThan(0.68);
  });

  test('renderer geometry uses one unit for stacked and tile layouts', () => {
    const items = [
      { id: 't', name: 'Blue Tee', category: 'top', subtype: 'T-shirt', color_primary: 'blue', slot: 'base' },
      { id: 'j', name: 'Jeans', category: 'bottom', subtype: 'Jeans', color_primary: 'indigo', slot: 'bottom' },
      { id: 's', name: 'Gray Shorts', category: 'bottom', subtype: 'Shorts', color_primary: 'gray', slot: 'bottom' },
    ];
    const aspects = [1.12, 0.54, 1.18];
    const stacked = computeStackedGeometry(items.slice(0, 2), 900, 1180, aspects);
    const rect = (i: number) => stacked.placements.find(p => p.itemIndex === i)!.rect;
    expect(rect(1).h / rect(0).h).toBeGreaterThan(1.42);
    expect(rect(1).h / rect(0).h).toBeLessThan(1.56);

    const cards = [0, 1, 2].map(i => ({ x: i * 340, y: 0, w: 320, h: 420 }));
    const tiles = computeTileImageRects(items, cards, aspects);
    expect(tiles[1].h / tiles[0].h).toBeGreaterThan(1.42);
    expect(tiles[1].h / tiles[0].h).toBeLessThan(1.56);
    expect(tiles[2].h / tiles[0].h).toBeGreaterThan(0.55);
    expect(tiles[2].h / tiles[0].h).toBeLessThan(0.7);
    // Tee spans ~1 unit; trousers waist is much narrower than the tee.
    expect(tiles[1].w / tiles[0].w).toBeLessThan(0.75);
  });
});
