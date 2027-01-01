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

function borderRingWidth(img: RgbaImage): number {
  return Math.max(1, Math.min(4, Math.round(Math.min(img.width, img.height) * 0.01)));
}

const dist = (r: number, g: number, b: number, c: [number, number, number]) => {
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
    const d = dist(rs[i], gs[i], bs[i], color);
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
      out[i + 3] = 0;
      continue;
    }
    const r = ring[p];
    if (!r) continue;
    const d = dist(data[i], data[i + 1], data[i + 2], color);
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

/**
 * Knocks out a uniform backdrop when the image has no real transparency, then
 * measures the visible alpha bounds for trimming.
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
  const bounds = alphaBounds(image) ?? { x: 0, y: 0, w: img.width, h: img.height };
  return { image, bounds, knockedOut, removedFraction };
}
