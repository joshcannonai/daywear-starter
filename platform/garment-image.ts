// Dependency-free garment pixel preparation shared by the sharp renderer and the
// browser widget (canvas ImageData). Operates on straight (non-premultiplied) RGBA.

export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

export interface PixelBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BorderBackdrop {
  color: [number, number, number];
  /** Max RGB euclidean distance still treated as backdrop. */
  tolerance: number;
  /** Fraction of border samples within tolerance of the median. */
  uniformity: number;
}

export interface PreparedGarmentPixels {
  image: RgbaImage;
  bounds: PixelBounds;
  knockedOut: boolean;
  removedFraction: number;
}

/** Tight bounds of pixels with alpha above `threshold`. Null when fully transparent. */
export function alphaBounds(img: RgbaImage, threshold = 16): PixelBounds | null {
  const { width, height, data } = img;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (data[row + x * 4 + 3] > threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** True when the image actually uses transparency (not just an opaque alpha channel). */
export function hasMeaningfulAlpha(img: RgbaImage): boolean {
  const { data } = img;
  const total = img.width * img.height;
  const needed = Math.max(1, Math.floor(total * 0.002));
  let count = 0;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 250 && ++count >= needed) return true;
  }
  return false;
}

export function borderRingWidth(img: RgbaImage): number {
  return Math.max(1, Math.min(4, Math.round(Math.min(img.width, img.height) * 0.01)));
}

export const distRgb = (r: number, g: number, b: number, c: [number, number, number]) => {
  const dr = r - c[0];
  const dg = g - c[1];
  const db = b - c[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
};

/** Detects a near-uniform backdrop color along the image border. */
export function detectUniformBorder(img: RgbaImage, minUniformity = 0.9): BorderBackdrop | null {
  const { width, height, data } = img;
  if (width < 8 || height < 8) return null;
  const ring = borderRingWidth(img);
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const sample = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    rs.push(data[i]);
    gs.push(data[i + 1]);
    bs.push(data[i + 2]);
  };
  const stepX = Math.max(1, Math.floor(width / 256));
  const stepY = Math.max(1, Math.floor(height / 256));
  for (let k = 0; k < ring; k++) {
    for (let x = 0; x < width; x += stepX) {
      sample(x, k);
      sample(x, height - 1 - k);
    }
    for (let y = 0; y < height; y += stepY) {
      sample(k, y);
      sample(width - 1 - k, y);
    }
  }
  const median = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const color: [number, number, number] = [median(rs), median(gs), median(bs)];
  let within = 0;
  let sumDist = 0;
  for (let i = 0; i < rs.length; i++) {
    const d = distRgb(rs[i], gs[i], bs[i], color);
    if (d <= 20) {
      within++;
      sumDist += d;
    }
  }
  const uniformity = within / rs.length;
  if (uniformity < minUniformity) return null;
  // Keep the fill tolerance tight: soft fold shadows on white garments sit only
  // ~10-15 levels away from a light gray backdrop and touch it at the silhouette.
  const noise = within ? sumDist / within : 0;
  const tolerance = Math.min(18, Math.max(6, noise * 3 + 5));
  return { color, tolerance, uniformity };
}

/**
 * Removes a uniform backdrop by flood-filling from the border inward. Only pixels
 * connected to the border through backdrop-colored pixels are removed, so
 * same-colored regions enclosed by the garment (e.g. a light print on a white
 * tee) stay opaque. Returns null when nothing sensible can be removed.
 */
export function knockoutBackground(
  img: RgbaImage,
  backdrop: BorderBackdrop | null = detectUniformBorder(img),
): { image: RgbaImage; removedFraction: number } | null {
  if (!backdrop) return null;
  const { width, height, data } = img;
  const total = width * height;
  const { color, tolerance } = backdrop;
  const tol2 = tolerance * tolerance;
  const isBackdrop = (p: number) => {
    const i = p * 4;
    const dr = data[i] - color[0];
    const dg = data[i + 1] - color[1];
    const db = data[i + 2] - color[2];
    return dr * dr + dg * dg + db * db <= tol2;
  };

  const mask = new Uint8Array(total);
  const stack = new Int32Array(total);
  let top = 0;
  const seed = (p: number) => {
    if (!mask[p] && isBackdrop(p)) {
      mask[p] = 1;
      stack[top++] = p;
    }
  };
  for (let x = 0; x < width; x++) {
    seed(x);
    seed((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    seed(y * width);
    seed(y * width + width - 1);
  }
  let removed = top;
  while (top > 0) {
    const p = stack[--top];
    const x = p % width;
    const y = (p - x) / width;
    const visit = (q: number) => {
      if (!mask[q] && isBackdrop(q)) {
        mask[q] = 1;
        stack[top++] = q;
        removed++;
      }
    };
    if (x > 0) visit(p - 1);
    if (x < width - 1) visit(p + 1);
    if (y > 0) visit(p - width);
    if (y < height - 1) visit(p + width);
  }

  const removedFraction = removed / total;
  // A solid swatch or a garment the same color as the backdrop: leave it alone.
  if (removedFraction < 0.01 || removedFraction > 0.97) return null;

  // Distance (in px, up to 2) from each kept pixel to the removed region, for feathering.
  const ring = new Uint8Array(total);
  for (let pass = 1; pass <= 2; pass++) {
    for (let p = 0; p < total; p++) {
      if (mask[p] || ring[p]) continue;
      const x = p % width;
      const y = (p - x) / width;
      const near = (q: number) => mask[q] === 1 || (pass === 2 && ring[q] === 1);
      if (
        (x > 0 && near(p - 1)) ||
        (x < width - 1 && near(p + 1)) ||
        (y > 0 && near(p - width)) ||
        (y < height - 1 && near(p + width))
      ) {
        ring[p] = pass;
      }
    }
  }

  const out = new Uint8Array(data.length);
  out.set(data);
  for (let p = 0; p < total; p++) {
    const i = p * 4;
    if (mask[p]) {
      // Clear RGB as well so later resampling cannot leak the backdrop into edges.
      out[i] = 0;
      out[i + 1] = 0;
      out[i + 2] = 0;
      out[i + 3] = 0;
      continue;
    }
    const r = ring[p];
    if (!r) continue;
    const d = distRgb(data[i], data[i + 1], data[i + 2], color);
    const colorAlpha = Math.min(1, Math.max(0, (d - tolerance) / 24));
    const floor = r === 1 ? 0.2 : 0.65;
    const a = Math.max(floor, colorAlpha) * (data[i + 3] / 255);
    if (a < 1) {
      // Un-mix the backdrop from the edge pixel so no gray halo remains.
      for (let c = 0; c < 3; c++) {
        const v = (data[i + c] - color[c] * (1 - a)) / Math.max(a, 0.01);
        out[i + c] = Math.max(0, Math.min(255, Math.round(v)));
      }
    }
    out[i + 3] = Math.round(a * 255);
  }

  return { image: { width, height, data: out }, removedFraction };
}

const PREP_MAX_EDGE = 720;

/** Destination size that fits `maxEdge` without enlarging. */
export function fitWithinEdge(width: number, height: number, maxEdge = PREP_MAX_EDGE): { w: number; h: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height, 1));
  return { w: Math.max(1, Math.round(width * scale)), h: Math.max(1, Math.round(height * scale)) };
}

/**
 * Bilinear resize in premultiplied alpha so transparent backdrop RGB cannot
 * bleed a light (or dark) halo into garment edges.
 */
export function resizeRgbaPremultiplied(img: RgbaImage, destW: number, destH: number): RgbaImage {
  if (destW === img.width && destH === img.height) return img;
  const src = img.data;
  const out = new Uint8ClampedArray(destW * destH * 4);
  const xRatio = img.width / destW;
  const yRatio = img.height / destH;
  const sample = (x: number, y: number, c: number) => src[(y * img.width + x) * 4 + c];
  for (let y = 0; y < destH; y++) {
    const sy = Math.min(img.height - 1, Math.max(0, (y + 0.5) * yRatio - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(img.height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < destW; x++) {
      const sx = Math.min(img.width - 1, Math.max(0, (x + 0.5) * xRatio - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(img.width - 1, x0 + 1);
      const fx = sx - x0;
      const i = (y * destW + x) * 4;
      let a = 0;
      const premul = [0, 0, 0];
      for (const [cx, cy, w] of [
        [x0, y0, (1 - fx) * (1 - fy)],
        [x1, y0, fx * (1 - fy)],
        [x0, y1, (1 - fx) * fy],
        [x1, y1, fx * fy],
      ] as const) {
        const alpha = sample(cx, cy, 3) / 255;
        a += alpha * w;
        premul[0] += sample(cx, cy, 0) * alpha * w;
        premul[1] += sample(cx, cy, 1) * alpha * w;
        premul[2] += sample(cx, cy, 2) * alpha * w;
      }
      if (a <= 0.0001) {
        out[i] = 0;
        out[i + 1] = 0;
        out[i + 2] = 0;
        out[i + 3] = 0;
        continue;
      }
      out[i] = Math.max(0, Math.min(255, Math.round(premul[0] / a)));
      out[i + 1] = Math.max(0, Math.min(255, Math.round(premul[1] / a)));
      out[i + 2] = Math.max(0, Math.min(255, Math.round(premul[2] / a)));
      out[i + 3] = Math.max(0, Math.min(255, Math.round(a * 255)));
    }
  }
  return { width: destW, height: destH, data: out };
}

/**
 * Removes a ~1px fringe left by knockout or a prior cutout, then copies nearby
 * interior garment color onto remaining edge pixels so a light stage cannot
 * show a halo around dark cloth. White garments keep their own interior color.
 */
export function defringeGarment(img: RgbaImage): RgbaImage {
  const { width, height, data } = img;
  const total = width * height;
  const exterior = new Uint8Array(total);
  const stack = new Int32Array(total);
  let top = 0;
  const clear = (p: number) => data[p * 4 + 3] < 12;
  const seed = (p: number) => {
    if (!exterior[p] && clear(p)) {
      exterior[p] = 1;
      stack[top++] = p;
    }
  };
  for (let x = 0; x < width; x++) {
    seed(x);
    seed((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    seed(y * width);
    seed(y * width + width - 1);
  }
  while (top > 0) {
    const p = stack[--top];
    const x = p % width;
    const y = (p - x) / width;
    if (x > 0) seed(p - 1);
    if (x < width - 1) seed(p + 1);
    if (y > 0) seed(p - width);
    if (y < height - 1) seed(p + width);
  }

  const out = new Uint8ClampedArray(data.length);
  out.set(data);
  const at = (x: number, y: number) => (y * width + x) * 4;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const i = p * 4;
      if (exterior[p] || data[i + 3] === 0) {
        out[i] = 0;
        out[i + 1] = 0;
        out[i + 2] = 0;
        out[i + 3] = 0;
        continue;
      }
      let touchesExterior = x === 0 || y === 0 || x === width - 1 || y === height - 1;
      if (!touchesExterior) {
        touchesExterior =
          exterior[p - 1] === 1 || exterior[p + 1] === 1 || exterior[p - width] === 1 || exterior[p + width] === 1;
      }
      if (!touchesExterior) {
        if (out[i + 3] >= 248) out[i + 3] = 255;
        continue;
      }
      if (data[i + 3] < 96) {
        out[i] = 0;
        out[i + 1] = 0;
        out[i + 2] = 0;
        out[i + 3] = 0;
        continue;
      }
      let found = false;
      let ir = 0;
      let ig = 0;
      let ib = 0;
      for (let oy = -2; oy <= 2 && !found; oy++) {
        for (let ox = -2; ox <= 2; ox++) {
          const nx = x + ox;
          const ny = y + oy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const ni = at(nx, ny);
          if (data[ni + 3] >= 220 && !exterior[ny * width + nx]) {
            ir = data[ni];
            ig = data[ni + 1];
            ib = data[ni + 2];
            found = true;
            break;
          }
        }
      }
      if (found) {
        out[i] = ir;
        out[i + 1] = ig;
        out[i + 2] = ib;
      }
    }
  }
  return { width, height, data: out };
}

export interface PreparedGarmentBuffer {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  bounds: PixelBounds;
  knockedOut: boolean;
  removedFraction: number;
}

/**
 * Resize (premultiplied), knock out only opaque uniform backdrops, defringe,
 * and report trim bounds. Shared by the widget worker and the main-thread fallback.
 */
export function prepareGarmentBuffer(img: RgbaImage, maxEdge = PREP_MAX_EDGE): PreparedGarmentBuffer {
  const size = fitWithinEdge(img.width, img.height, maxEdge);
  const resized = size.w === img.width && size.h === img.height ? img : resizeRgbaPremultiplied(img, size.w, size.h);
  const prepared = prepareGarmentPixels(resized);
  return {
    width: prepared.image.width,
    height: prepared.image.height,
    data: prepared.image.data instanceof Uint8ClampedArray ? prepared.image.data : new Uint8ClampedArray(prepared.image.data),
    bounds: prepared.bounds,
    knockedOut: prepared.knockedOut,
    removedFraction: prepared.removedFraction,
  };
}

/**
 * Knocks out a uniform backdrop when the image has no real transparency, then
 * defringes cutout edges and measures the visible alpha bounds for trimming.
 */
export function prepareGarmentPixels(img: RgbaImage): PreparedGarmentPixels {
  let image = img;
  let knockedOut = false;
  let removedFraction = 0;
  if (!hasMeaningfulAlpha(img)) {
    const result = knockoutBackground(img);
    if (result) {
      image = result.image;
      knockedOut = true;
      removedFraction = result.removedFraction;
    }
  }
  image = defringeGarment(image);
  const bounds = alphaBounds(image) ?? { x: 0, y: 0, w: img.width, h: img.height };
  return { image, bounds, knockedOut, removedFraction };
}
