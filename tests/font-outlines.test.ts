import { describe, expect, test } from 'bun:test';
import { renderFlatlayPng } from '../platform/renderer';
import { fitText, measureText, outlineText, getOutlineFont } from '../platform/text-outline';

function dataTexts(svg: string): string[] {
  return [...svg.matchAll(/data-text="([^"]*)"/g)].map(m =>
    m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'),
  );
}

describe('bundled-font text outlines for serverless PNG flat-lays', () => {
  test('bundled Inter weights parse and cover the punctuation used in labels', () => {
    for (const weight of ['regular', 'semibold', 'bold'] as const) {
      const font = getOutlineFont(weight);
      for (const ch of ['A', 'z', '0', '…', '—', '·', '°', '&']) {
        expect(font.hasChar(ch)).toBe(true);
      }
    }
  });

  test('flat-lay SVG draws text as glyph outlines, never <text> that needs system fonts', async () => {
    const rendered = await renderFlatlayPng({
      title: 'Draper Today — 38°F',
      layout: 'classic',
      items: [
        { id: 'a', name: 'Brown Buck Mason vintage thermal', category: 'top', color_primary: 'brown', slot: 'base' },
        { id: 'b', name: 'Black Soft A&F Essentials hoodie', category: 'top', color_primary: 'black', slot: 'mid' },
        { id: 'c', name: 'Black hooded puffer', category: 'outerwear', color_primary: 'black', slot: 'outer' },
        { id: 'd', name: 'Light wash distressed jeans', category: 'bottom', color_primary: 'blue', slot: 'bottom' },
        { id: 'e', name: 'Black Oakley beanie', category: 'accessory', color_primary: 'black', slot: 'accessory' },
      ],
    });
    expect(rendered.svg).not.toContain('<text');
    expect(rendered.svg).not.toContain('font-family');
    const texts = dataTexts(rendered.svg);
    expect(texts).toContain('Draper Today — 38°F');
    expect(texts).toContain('DAYWEAR · YOUR FIT');
    expect(texts).toContain('Black Soft A&F Essentials hoodie');
    expect(texts).toContain('ACCESSORY');
    expect(outlineText('Hello', { x: 0, y: 0, fontSize: 12, fill: '#000' })).toMatch(/^<path d="M/);
  });

  test('long garment names are truncated with an ellipsis to fit inside the card', async () => {
    const longName = 'Black hooded puffer jacket with an extremely long descriptive product name that cannot fit';
    const rendered = await renderFlatlayPng({
      title: 'Long names',
      layout: 'classic',
      items: Array.from({ length: 5 }, (_, i) => ({
        id: 'long-' + i,
        name: longName,
        category: 'top',
        color_primary: 'black',
        brand: 'A very long brand name that also should not overflow the card boundary',
        slot: 'outer',
      })),
    });
    // 5 items in classic layout => 3 columns on a 1080px canvas.
    const cardWidth = Math.floor((1080 - 96 - 44) / 3);
    const labelMaxWidth = cardWidth - 32;
    const labels = dataTexts(rendered.svg).filter(t => t.startsWith('Black hooded') || t.startsWith('A very long'));
    expect(labels.length).toBe(10);
    for (const label of labels) {
      expect(label.endsWith('…')).toBe(true);
      const size = label.startsWith('Black') ? 15 : 12;
      const weight = label.startsWith('Black') ? 'semibold' : 'regular';
      expect(measureText(label, size, { weight })).toBeLessThanOrEqual(labelMaxWidth);
    }
  });

  test('fitText leaves short text alone and shortens long text within maxWidth', () => {
    expect(fitText('Black Oakley beanie', 15, 400, { weight: 'semibold' })).toMatchObject({
      text: 'Black Oakley beanie',
      truncated: false,
    });
    const fitted = fitText('Black Oakley beanie', 15, 60, { weight: 'semibold' });
    expect(fitted.truncated).toBe(true);
    expect(fitted.text.endsWith('…')).toBe(true);
    expect(fitted.width).toBeLessThanOrEqual(60);
  });
});
