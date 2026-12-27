import { describe, expect, test } from 'bun:test';
import { analyzeOutfit, getOutfitSuggestions } from '../src/lib/outfit-matches';
import type { Garment } from '../src/lib/demo-types';
const garment = (id: string, category: Garment['category'], color = '', subtype = '', material = ''): Garment => ({ id, name: id, category, color, subtype, material, image: '', source: 'photo' });

describe('whole outfit suggestions', () => {
  test('retained bottoms and shoes change ranking beyond the top alone', () => {
    const top = garment('top', 'Tops', 'White');
    const athletic = garment('a-layer', 'Layers', 'Black', 'Training');
    const tailored = garment('z-layer', 'Layers', 'Black', 'Blazer');
    const pants = garment('pants', 'Bottoms', 'Black', 'Trousers');
    const shoes = garment('shoes', 'Shoes', 'Black', 'Loafers');
    expect(getOutfitSuggestions([top], [athletic, tailored])[0].piece.id).toBe('a-layer');
    expect(getOutfitSuggestions([top, pants, shoes], [athletic, tailored])[0].piece.id).toBe('z-layer');
  });
  test('compares a replacement only with retained pieces and explains the resolved contrast', () => {
    const top = garment('linen shirt', 'Tops', 'White', 'Collared', 'Linen');
    const pants = garment('gym pants', 'Bottoms', 'Black', 'Training');
    const shoes = garment('loafers', 'Shoes', 'Brown', 'Loafers');
    const replacement = garment('linen trousers', 'Bottoms', 'Black', 'Trousers', 'Linen');
    const match = getOutfitSuggestions([top, pants, shoes], [replacement])[0];
    expect(match.replaced).toBe(pants);
    expect(match.improvement).toBe(true);
    expect(match.reason).toContain('linen shirt');
    expect(match.reason).toContain('loafers');
    expect(match.reason).not.toContain('linen trousers and gym pants');
  });
  test('unknown replacement style never earns improvement by hiding a known contrast', () => {
    const top = garment('top', 'Tops', 'White', 'Collared');
    const pants = garment('pants', 'Bottoms', 'Black', 'Training');
    const unknown = garment('unknown', 'Bottoms', 'Black');
    expect(getOutfitSuggestions([top, pants], [unknown])[0].improvement).toBe(false);
    expect(getOutfitSuggestions([top, pants], [unknown])[0].reason).toContain('rather than a clear improvement');
  });
  test('matching color alone is an alternative, not an objective improvement', () => {
    const top = garment('top', 'Tops', 'Navy blue');
    const pants = garment('pants', 'Bottoms', 'Red');
    const blue = garment('blue pants', 'Bottoms', 'Dark washed blue');
    expect(getOutfitSuggestions([top, pants], [blue])[0].improvement).toBe(false);
    expect(getOutfitSuggestions([top, pants], [blue])[0].reason).toContain('tonal palette');
  });
  test('missing core categories outrank optional layers and exclude selected, wishlist and duplicates', () => {
    const top = garment('top', 'Tops', 'White');
    const pants = garment('pants', 'Bottoms');
    const layer = garment('layer', 'Layers', 'White');
    const wish = { ...garment('wish', 'Shoes'), wardrobeStatus: 'wishlist' as const };
    expect(getOutfitSuggestions([top], [top, layer, pants, pants, wish]).map(row => row.piece.id)).toEqual(['pants', 'layer']);
  });
  test('offers every available missing core category before repeating one', () => {
    const top = garment('top', 'Tops', 'White', 'Collared', 'Linen');
    const pants = ['a', 'b', 'c', 'd'].map(id => garment(id, 'Bottoms', 'White', 'Trousers', 'Linen'));
    const shoe = garment('shoe', 'Shoes');
    const wardrobe = [...pants, shoe];
    const matches = getOutfitSuggestions([top], wardrobe);
    expect(matches.map(row => row.piece.id)).toEqual(['a', 'shoe', 'b']);
    expect(getOutfitSuggestions([top], [...wardrobe].reverse())).toEqual(matches);
    expect(getOutfitSuggestions([top], wardrobe, 2).map(row => row.piece.category)).toEqual(['Bottoms', 'Shoes']);
  });
  test('a complete core fit offers replacements instead of only optional layers', () => {
    const fit = [garment('tee', 'Tops', 'Blue', 'Tee'), garment('jeans', 'Bottoms', 'Blue', 'Jeans'), garment('sneakers', 'Shoes', 'Black', 'Sneakers')];
    const layers = ['layer-a', 'layer-b', 'layer-c'].map(id => garment(id, 'Layers', 'Blue', 'Hoodie'));
    const replacements = [garment('other-top', 'Tops', 'White', 'Tee'), garment('other-pants', 'Bottoms', 'Black', 'Jeans')];
    const matches = getOutfitSuggestions(fit, [...layers, ...replacements]);
    expect(matches.some(row => Boolean(row.replaced))).toBe(true);
    expect(new Set(matches.map(row => row.piece.category)).size).toBe(3);
    expect(matches.filter(row => row.piece.category === 'Layers')).toHaveLength(1);
    expect(getOutfitSuggestions(fit, [...layers, ...replacements], 1)[0].replaced).toBeDefined();
  });
  test('stable order, no mutation and bounded limits', () => {
    const selected = [garment('top', 'Tops', 'White'), garment('pants', 'Bottoms', 'Black')];
    const wardrobe = [garment('z', 'Shoes'), garment('a', 'Shoes')];
    const original = JSON.stringify({ selected, wardrobe });
    expect(getOutfitSuggestions(selected, wardrobe)).toEqual(getOutfitSuggestions([...selected].reverse(), [...wardrobe].reverse()));
    expect(JSON.stringify({ selected, wardrobe })).toBe(original);
    expect(getOutfitSuggestions([], wardrobe)).toEqual([]);
    expect(getOutfitSuggestions(selected, wardrobe, 0)).toEqual([]);
    expect(getOutfitSuggestions(selected, wardrobe, Infinity)).toEqual([]);
    expect(getOutfitSuggestions(selected, wardrobe, 1)).toHaveLength(1);
  });
});

describe('whole outfit analysis', () => {
  test('evaluates all relationships regardless of input ordering', () => {
    const fit = [garment('shirt', 'Tops', 'White'), garment('pants', 'Bottoms', 'Navy blue'), garment('shoes', 'Shoes', 'Dark washed blue')];
    const result = analyzeOutfit(fit);
    expect(result.strengths).toHaveLength(3);
    expect(result.strengths.some(reason => reason.includes('pants') && reason.includes('shoes') && reason.includes('tonal'))).toBe(true);
    expect(result).toEqual(analyzeOutfit([...fit].reverse()));
  });
  test('unknown colors and fabrics never become shared evidence', () => {
    const result = analyzeOutfit([garment('one', 'Tops', 'Unknown', '', 'Unknown'), garment('two', 'Bottoms', 'Unknown', '', 'Unknown')]);
    expect(result.strengths).toEqual([]);
    expect(result.considerations.join(' ')).toContain('uncertain');
    expect(analyzeOutfit([])).toEqual({ strengths: [], considerations: [] });
  });
  test('does not require a layer and describes style contrast without condemning it', () => {
    const result = analyzeOutfit([garment('shirt', 'Tops', 'White', 'Collared'), garment('pants', 'Bottoms', 'Black', 'Training'), garment('shoes', 'Shoes', 'White', 'Running')]);
    expect(result.considerations.join(' ')).toContain('if it is intentional');
    expect(result.considerations.join(' ')).not.toContain('adding');
  });
});
