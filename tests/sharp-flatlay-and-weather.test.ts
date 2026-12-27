import { describe, expect, test } from 'bun:test';
import sharp from 'sharp';
import { clearRemoteImageCache, renderFlatlayPng } from '../platform/renderer';
import { resolveSuggestTempF, suggestOutfits } from '../platform/stylist';
import { DaywearPlatformService } from '../platform/service';
import { LocalPlatformStore } from '../platform/store';

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

async function solid(format: 'webp' | 'jpeg', r: number, g: number, b: number): Promise<Buffer> {
  const base = sharp({ create: { width: 320, height: 420, channels: 3, background: { r, g, b } } });
  return format === 'webp' ? base.webp().toBuffer() : base.jpeg().toBuffer();
}

describe('sharp PNG flat-lay compositing for WebP/JPEG photos', () => {
  test('composites remote WebP and JPEG garment photos into a real raster PNG', async () => {
    clearRemoteImageCache();
    const webp = await solid('webp', 220, 30, 30);
    const jpeg = await solid('jpeg', 20, 40, 210);
    const webpUrl = 'https://demo.supabase.co/storage/v1/object/public/closet-photos/red.webp';
    const jpegUrl = 'https://demo.supabase.co/storage/v1/object/public/closet-photos/blue.jpg';
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === webpUrl) return new Response(new Uint8Array(webp), { status: 200, headers: { 'Content-Type': 'image/webp' } });
      if (url === jpegUrl) return new Response(new Uint8Array(jpeg), { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const rendered = await renderFlatlayPng({
      title: 'WebP and JPEG flat-lay',
      layout: 'classic',
      fetchImpl: mockFetch,
      items: [
        { id: 'demo-red-webp', name: 'Red WebP top', category: 'top', color_primary: 'red', imagePath: webpUrl },
        { id: 'demo-blue-jpeg', name: 'Blue JPEG bottom', category: 'bottom', color_primary: 'blue', imagePath: jpegUrl },
      ],
    });

    expect([...rendered.png.subarray(0, 8)]).toEqual(PNG_MAGIC);
    expect(rendered.placeholderCards).toBe(false);
    expect(rendered.renderedWithImages).toBe(true);
    expect(rendered.missingImageItemIds).toEqual([]);
    expect(rendered.warning).toBeUndefined();

    // The garment colours must actually appear in the raster PNG pixels.
    const { data, info } = await sharp(Buffer.from(rendered.png)).raw().toBuffer({ resolveWithObject: true });
    let redPixels = 0;
    let bluePixels = 0;
    for (let i = 0; i < data.length; i += info.channels) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      if (r > 190 && g < 60 && b < 60) redPixels++;
      if (b > 180 && r < 50 && g < 70) bluePixels++;
    }
    expect(redPixels).toBeGreaterThan(500);
    expect(bluePixels).toBeGreaterThan(500);
  });
});

describe('suggest_outfits weather high_f/low_f fallback', () => {
  test('resolveSuggestTempF derives temperature from forecast highs and lows', () => {
    expect(resolveSuggestTempF({ high_f: 42, low_f: 29 })).toBe(36);
    expect(resolveSuggestTempF({ high_f: 42 })).toBe(42);
    expect(resolveSuggestTempF({ low_f: 29 })).toBe(29);
    expect(resolveSuggestTempF({ temp_min_f: 30, temp_max_f: 40 })).toBe(35);
    expect(resolveSuggestTempF({ temp_f: 55, high_f: 42, low_f: 29 })).toBe(55);
    expect(resolveSuggestTempF({ conditions: ['cold'] })).toBe(68);
    expect(resolveSuggestTempF(undefined)).toBe(68);
  });

  test('suggestOutfits uses the derived cold temperature instead of defaulting to 68°F', async () => {
    const store = new LocalPlatformStore({ seedFromCatalogs: true });
    const service = new DaywearPlatformService({ store, appOrigin: 'https://daywear.example' });
    const result = await service.suggestOutfits('owner-weather-test', {
      weather: { high_f: 42, low_f: 29, conditions: ['cold', 'wind'] },
      count: 2,
    });
    expect(result.suggestions.length).toBeGreaterThan(0);
    for (const draft of result.suggestions) {
      expect(draft.context.weather?.temp_f).toBe(36);
      expect(draft.context.weather?.temp_min_f).toBe(29);
      expect(draft.context.weather?.temp_max_f).toBe(42);
      expect(draft.rationale).toContain('36°F');
      expect(draft.rationale).not.toContain('68°F');
    }

    const highOnly = await service.suggestOutfits('owner-weather-test', {
      weather: { high_f: 42 },
      count: 1,
    });
    expect(highOnly.suggestions[0]?.context.weather?.temp_f).toBe(42);
  });
});
