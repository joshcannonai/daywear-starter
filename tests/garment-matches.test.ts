import { describe, expect, test } from 'bun:test';
import type { Garment } from '../src/lib/demo-types';
import { getMatchingGarments, matchReason } from '../src/lib/garment-matches';

const garment = (id: string, category: Garment['category'], color = 'White'): Garment => ({
  id, category, color, name: id, subtype: '', image: '', source: 'photo', material: '',
});
const piece = garment('tee', 'Tops', 'Blue');

describe('getMatchingGarments', () => {
  test('excludes the current piece, duplicates, and replacement tops', () => {
    const pants = garment('pants', 'Bottoms');
    expect(getMatchingGarments(piece, [piece, garment('other-tee', 'Tops'), pants, pants]).map(g => g.id)).toEqual(['pants']);
  });

  test('shows each complementary category before repeating one', () => {
    const wardrobe = [
      ...Array.from({ length: 8 }, (_, i) => garment(`shoe-${i}`, 'Shoes')),
      garment('pants', 'Bottoms'), garment('jacket', 'Layers'),
    ];
    const matches = getMatchingGarments(piece, wardrobe);
    expect(matches).toHaveLength(6);
    expect(matches.slice(0, 3).map(g => g.category)).toEqual(['Bottoms', 'Shoes', 'Layers']);
  });

  test('prioritizes neutrals and tonal colors within each category', () => {
    expect(getMatchingGarments(piece, [garment('red', 'Bottoms', 'Red'), garment('blue', 'Bottoms', 'Blue'), garment('neutral', 'Bottoms', ' Black ')]).map(g => g.id))
      .toEqual(['neutral', 'blue', 'red']);
  });

  test('includes wishlist pieces and handles small or empty wardrobes', () => {
    const wish = { ...garment('wish', 'Shoes'), wardrobeStatus: 'wishlist' as const };
    expect(getMatchingGarments(piece, [wish])).toEqual([wish]);
    expect(getMatchingGarments(piece, [])).toEqual([]);
    expect(getMatchingGarments(piece, [wish], 0)).toEqual([]);
  });

  test('stable tie breaks do not depend on wardrobe ordering or mutate it', () => {
    const wardrobe = [garment('z', 'Bottoms'), garment('a', 'Bottoms'), garment('jacket', 'Layers'), garment('shoe', 'Shoes')];
    const before = [...wardrobe];
    expect(getMatchingGarments(piece, wardrobe)).toEqual(getMatchingGarments(piece, [...wardrobe].reverse()));
    expect(wardrobe).toEqual(before);
    expect(getMatchingGarments(piece, wardrobe, 2)).toHaveLength(2);
  });
});

test('tailored linen prioritizes a compatible trouser over athletic pants without excluding either', () => {
 const shirt={...garment('linen-shirt','Tops','White'),subtype:'Collared',material:'Linen'};
 const trouser={...garment('trouser','Bottoms','Black'),subtype:'Trousers',material:'Linen blend'};
 const jogger={...garment('jogger','Bottoms','Black'),subtype:'Training joggers',material:'Polyester'};
 expect(getMatchingGarments(shirt,[jogger,trouser]).map(g=>g.id)).toEqual(['trouser','jogger']);
});
test('texture can distinguish same-color options while unrelated unknown metadata stays neutral',()=>{
 const knit={...garment('knit','Layers','Cream'),material:'Wool knit',subtype:'Sweater'};
 const wool={...garment('z-wool','Bottoms','Black'),material:'Wool'};
 const cotton={...garment('a-cotton','Bottoms','Black'),material:'Cotton'};
 expect(getMatchingGarments(knit,[cotton,wool]).map(g=>g.id)).toEqual(['z-wool','a-cotton']);
});
test('athletic style matching preserves category balance',()=>{
 const performance={...garment('performance-top','Tops'),subtype:'Training'};
 const jogger={...garment('z-jogger','Bottoms'),subtype:'Joggers'};
 const formal={...garment('a-formal','Bottoms'),subtype:'Dress trousers'};
 const shoe=garment('shoe','Shoes');
 expect(getMatchingGarments(performance,[formal,jogger,shoe]).map(g=>g.id)).toEqual(['z-jogger','shoe','a-formal']);
});


describe('pairing explanations', () => {
  test('explains a shared fabric cue using the supplied material tags', () => {
    const linenShirt = { ...piece, material: 'Linen blend' };
    const linenPants = { ...garment('pants', 'Bottoms'), material: 'Linen' };
    expect(matchReason(linenShirt, linenPants)).toBe('White gives blue a neutral base. Both list linen, giving the fit a shared fabric cue.');
  });

  test('distinguishes a tonal pairing from a neutral pairing', () => {
    expect(matchReason(piece, garment('blue-pants', 'Bottoms', 'Blue'))).toBe('Both are blue, keeping the palette tonal.');
    expect(matchReason(piece, garment('black-pants', 'Bottoms', 'Black'))).toBe('Black gives blue a neutral base.');
  });

  test('does not invent texture or style when tags are missing', () => {
    expect(matchReason(piece, garment('red-pants', 'Bottoms', 'Red'))).toContain('A combination to try.');
  });

  test('explains a neutral on either side and normalizes color labels', () => {
    const neutral = garment('shirt', 'Tops', ' Navy ');
    expect(matchReason(neutral, garment('pants', 'Bottoms', 'OLIVE'))).toBe('Navy gives olive a neutral base.');
  });

  test('describes style as an inference from item types, not a fit guarantee', () => {
    const top = { ...garment('top', 'Tops', ''), subtype: 'Training' };
    const bottom = { ...garment('bottom', 'Bottoms', ''), subtype: 'Joggers' };
    expect(matchReason(top, bottom)).toBe('Their item types suggest a sporty pairing.');
  });

  test('unknown colors cannot create a tonal or neutral claim', () => {
    const unknown = garment('top', 'Tops', 'Unknown');
    expect(matchReason(unknown, garment('pants', 'Bottoms', 'Unknown'))).toContain('A combination to try.');
    expect(matchReason(unknown, garment('pants', 'Bottoms', 'Black'))).toContain('A combination to try.');
    expect(matchReason(garment('top', 'Tops', ''), garment('pants', 'Bottoms', ''))).toContain('A combination to try.');
  });

  test('a shared material tag does not claim identical texture or a known fit', () => {
    const top = { ...garment('top', 'Tops', ''), material: 'Cotton knit' };
    const bottom = { ...garment('bottom', 'Bottoms', ''), material: 'Cotton denim' };
    expect(matchReason(top, bottom)).toBe('Both list cotton, giving the fit a shared fabric cue.');
  });
});
