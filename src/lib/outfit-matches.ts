import type { Garment } from './demo-types';

type Style = 'tailored' | 'athletic' | 'relaxed';
type Evidence = { score: number; strengths: string[]; contrasts: string[]; styleKnown: boolean };
const coreCategories: Garment['category'][] = ['Tops', 'Bottoms', 'Shoes'];
const neutral = new Set(['black', 'white', 'gray', 'cream', 'beige', 'brown', 'navy']);
const compareIds = (a: Garment, b: Garment) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const unique = (pieces: readonly Garment[]) => [...new Map(pieces.map(piece => [piece.id, piece])).values()].sort(compareIds);

export function colorOf(piece: Garment): string | undefined {
  const color = piece.color.toLowerCase().trim();
  if (/\b(unknown|unspecified|unconfirmed|not confirmed|not specified|multicolou?r|various|none)\b/.test(color)) return undefined;
  const tokens = color.match(/\b(navy|blue|indigo|black|white|cream|ivory|gray|grey|charcoal|stone|beige|tan|khaki|oat|sand|brown|espresso|olive|sage|green|red|burgundy|maroon|pink|purple|mauve|yellow|orange)\b/g) ?? [];
  const aliases: Record<string, string> = { ivory: 'cream', grey: 'gray', charcoal: 'gray', stone: 'beige', tan: 'beige', burgundy: 'red', maroon: 'red', olive: 'green', sage: 'green', indigo: 'blue', khaki: 'beige', oat: 'beige', sand: 'beige', espresso: 'brown', mauve: 'purple' };
  const families = [...new Set(tokens.map(token => aliases[token] ?? token))];
  if (families.includes('navy') && families.includes('blue')) families.splice(families.indexOf('blue'), 1);
  return families.length === 1 ? families[0] : undefined;
}

function styleOf(piece: Garment): Style | undefined {
  const words = `${piece.subtype} ${piece.name}`.toLowerCase();
  if (/\b(running|training|athletic|active|gym|workout|joggers?|sweatpants|performance|track)\b/.test(words)) return 'athletic';
  if (/\b(collared|dress|oxford|blazer|tailored|trousers?|loafers?|suit|button[- ]?(up|down))\b/.test(words)) return 'tailored';
  if (/\b(tee|t[- ]?shirt|hoodie|sweater|knit|denim|jeans|sneakers?)\b/.test(words)) return 'relaxed';
  return undefined;
}

function evidence(a: Garment, b: Garment): Evidence {
  const strengths: string[] = [], contrasts: string[] = [];
  let score = 0;
  const ca = colorOf(a), cb = colorOf(b), sa = styleOf(a), sb = styleOf(b);
  if (ca && cb) {
    if (ca === cb || new Set([ca, cb]).size === 2 && [ca, cb].every(color => ['navy', 'blue'].includes(color))) {
      score += 3;
      strengths.push(`${a.name} (${a.color}) and ${b.name} (${b.color}) repeat a color family for a tonal palette.`);
    } else if (neutral.has(ca) || neutral.has(cb)) {
      score += 2;
      strengths.push(`${a.name} (${a.color}) and ${b.name} (${b.color}) combine with a neutral color base.`);
    }
  }
  const materials = (piece: Garment): string[] => piece.material.toLowerCase().match(/\b(linen|denim|leather|suede|wool|cotton|silk|corduroy|velvet|fleece|knit)\b/g) ?? [];
  const shared = materials(a).find(material => materials(b).includes(material));
  if (shared) {
    score += 1;
    strengths.push(`${a.name} and ${b.name} both list ${shared}, repeating a fabric cue.`);
  }
  if (sa && sb) {
    if (sa === sb) {
      score += 2;
      strengths.push(`${a.name} and ${b.name} suggest a shared ${sa === 'athletic' ? 'sporty' : sa} direction from their item types.`);
    } else if ([sa, sb].includes('tailored') && [sa, sb].includes('athletic')) {
      score -= 3;
      contrasts.push(`${a.name} and ${b.name} mix tailored and athletic cues. Keep that contrast if it is intentional.`);
    }
  }
  return { score, strengths, contrasts, styleKnown: Boolean(sa && sb) };
}

/** Local metadata heuristics describe options, not physical fit or styling certainty. */
export function analyzeOutfit(pieces: readonly Garment[]): { strengths: string[]; considerations: string[] } {
  const selected = unique(pieces);
  if (!selected.length) return { strengths: [], considerations: [] };
  const strengths: string[] = [], considerations: string[] = [];
  for (let i = 0; i < selected.length; i++) {
    for (let j = i + 1; j < selected.length; j++) {
      const pair = evidence(selected[i], selected[j]);
      // One concrete relationship per pair keeps each part of the fit represented.
      if (pair.strengths.length) strengths.push(pair.strengths[0]);
      considerations.push(...pair.contrasts);
    }
  }
  const missing = coreCategories.filter(category => !selected.some(piece => piece.category === category));
  if (missing.length) considerations.push(`To round out this fit, try adding ${missing.map(category => ({ Tops: 'a top', Bottoms: 'bottoms', Shoes: 'shoes', Layers: 'a layer', Accessories: 'accessories' })[category]).join(' and ')}.`);
  const incomplete = selected.filter(piece => !colorOf(piece) || !styleOf(piece) || !piece.material.trim() || /^(unknown|unspecified|not confirmed|not specified|n\/a)$/i.test(piece.material.trim()));
  if (incomplete.length) considerations.push(`Some color, material, or style details are missing for ${incomplete.map(piece => piece.name).join(', ')}; those parts of the pairing are uncertain.`);
  if (selected.length > 1 && !strengths.length) considerations.push('The saved details do not show a clear shared palette, fabric, or style cue yet. This can still be a combination to try.');
  return { strengths: strengths.slice(0, 3), considerations: considerations.slice(0, 3) };
}

export type OutfitSuggestion = { piece: Garment; replaced?: Garment; reason: string; improvement: boolean };

export type StarterOutfit = { pieces: Garment[]; name: string; reasons: string[] };

/** A local starting point using owned pieces and the same evidence rules as fit suggestions. */
export function getStarterOutfits(wardrobe: readonly Garment[], limit = 3): StarterOutfit[] {
  if (!Number.isFinite(limit) || limit <= 0) return [];
  const personal = wardrobe.some(piece => piece.source !== 'sample');
  const owned = unique(wardrobe).filter(piece => piece.wardrobeStatus !== 'wishlist' && (!personal || piece.source !== 'sample'));
  const tops = owned.filter(piece => piece.category === 'Tops');
  const results = tops.map(top => {
    const pieces = [top];
    for (const category of ['Bottoms', 'Shoes'] as const) {
      const ranked = owned.filter(piece => piece.category === category).map(piece => ({ piece, score: pieces.reduce((sum, existing) => sum + evidence(piece, existing).score, 0) }));
      ranked.sort((a, b) => b.score - a.score || compareIds(a.piece, b.piece));
      if (ranked[0]) pieces.push(ranked[0].piece);
    }
    const score = pieces.reduce((sum, piece, i) => sum + pieces.slice(i + 1).reduce((subtotal, other) => subtotal + evidence(piece, other).score, 0), 0);
    const analysis = analyzeOutfit(pieces);
    return { pieces, score, name: `${top.color} ${styleOf(top) === 'tailored' ? 'smart casual' : styleOf(top) === 'athletic' ? 'active' : 'everyday'}`, reasons: [...analysis.strengths.slice(0, 2), ...analysis.considerations.slice(0, 1)] };
  }).filter(outfit => outfit.pieces.length >= 2);
  results.sort((a, b) => b.pieces.length - a.pieces.length || b.score - a.score || compareIds(a.pieces[0], b.pieces[0]));
  const selected: typeof results = [];
  const directions = new Set<string>();
  for (const result of results) {
    const direction = `${colorOf(result.pieces[0]) ?? result.pieces[0].color}:${styleOf(result.pieces[0])}`;
    if (!directions.has(direction)) { selected.push(result); directions.add(direction); }
    if (selected.length >= Math.floor(limit)) break;
  }
  return selected.map(({ pieces, name, reasons }) => ({ pieces, name, reasons }));
}

export function getOutfitSuggestions(selected: readonly Garment[], wardrobe: readonly Garment[], limit = 3, includeWishlist = false): OutfitSuggestion[] {
  const current = unique(selected);
  if (!current.length || !Number.isFinite(limit) || limit <= 0) return [];
  const selectedIds = new Set(current.map(piece => piece.id));
  const missing = coreCategories.filter(category => !current.some(piece => piece.category === category));
  const candidates = unique(wardrobe).filter(piece => !selectedIds.has(piece.id) && (includeWishlist || piece.wardrobeStatus !== 'wishlist'));
  const ranked = candidates.map(piece => {
    const replaced = current.find(existing => existing.category === piece.category);
    const retained = current.filter(existing => existing.category !== piece.category);
    const nextPairs = retained.map(existing => evidence(piece, existing));
    const oldPairs = replaced ? retained.map(existing => evidence(replaced, existing)) : [];
    const sum = (pairs: Evidence[]) => pairs.reduce((total, pair) => total + pair.score, 0);
    const oldContrasts = oldPairs.reduce((total, pair) => total + pair.contrasts.length, 0);
    const newContrasts = nextPairs.reduce((total, pair) => total + pair.contrasts.length, 0);
    // Missing tags must never masquerade as resolving a known style contrast.
    const comparisonKnown = oldPairs.every((pair, index) => !pair.styleKnown || nextPairs[index].styleKnown);
    const improvement = Boolean(replaced && comparisonKnown && oldContrasts > newContrasts && sum(nextPairs) > sum(oldPairs));
    const relationships = nextPairs.flatMap(pair => pair.strengths.slice(0, 1));
    const caveats = nextPairs.flatMap(pair => pair.contrasts);
    const prefix = replaced
      ? improvement ? `Swap ${replaced.name} for ${piece.name} to reduce the tailored/athletic contrast with the rest of your fit.` : `An alternative to ${replaced.name}, rather than a clear improvement.`
      : missing.includes(piece.category) ? `Adds ${piece.category === 'Tops' ? 'a top' : piece.category === 'Bottoms' ? 'bottoms' : 'shoes'} to your fit.` : piece.category === 'Accessories' ? 'An optional accessory to try.' : 'An optional layer to try.';
    const reason = [prefix, ...relationships, ...caveats,
      ...(!relationships.length && !caveats.length ? ['There is not enough shared color, fabric, or style evidence to call this a stronger match.'] : []),
    ].join(' ');
    return { piece, replaced, reason, improvement, priority: missing.includes(piece.category) ? 3 : improvement ? 2 : replaced ? 1 : 0, score: replaced ? sum(nextPairs) - sum(oldPairs) : sum(nextPairs) };
  });
  ranked.sort((a, b) => b.priority - a.priority || b.score - a.score || compareIds(a.piece, b.piece));
  const covered = new Set<Garment['category']>();
  const essentials = ranked.filter(row => {
    if (!missing.includes(row.piece.category) || covered.has(row.piece.category)) return false;
    covered.add(row.piece.category);
    return true;
  });
  const diverse = ranked.filter(row => {
    if (covered.has(row.piece.category)) return false;
    covered.add(row.piece.category);
    return true;
  });
  const firstPass = [...essentials, ...diverse];
  const firstPassIds = new Set(firstPass.map(row => row.piece.id));
  return [...firstPass, ...ranked.filter(row => !firstPassIds.has(row.piece.id))]
    .slice(0, Math.floor(limit)).map(({ piece, replaced, reason, improvement }) => ({ piece, replaced, reason, improvement }));
}
