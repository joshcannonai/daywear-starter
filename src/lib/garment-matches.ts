import type { Garment } from './demo-types';
import { colorOf } from './outfit-matches';

const neutralColors = new Set(['black', 'white', 'cream', 'ivory', 'gray', 'grey', 'charcoal', 'stone', 'beige', 'tan', 'navy', 'brown']);
const categoryOrder: Record<Garment['category'], Garment['category'][]> = {
  Accessories: ['Tops', 'Bottoms', 'Shoes', 'Layers'],
  Tops: ['Bottoms', 'Shoes', 'Layers'],
  Layers: ['Tops', 'Bottoms', 'Shoes'],
  Bottoms: ['Tops', 'Shoes', 'Layers'],
  Shoes: ['Tops', 'Bottoms', 'Layers'],
};
const compareIds = (a: Garment, b: Garment) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

type Style = 'tailored' | 'athletic' | 'relaxed';
function styleOf(piece: Garment): Style | undefined {
  const words = `${piece.subtype} ${piece.name}`.toLowerCase();
  if (/\b(running|training|athletic|active|gym|workout|joggers?|sweatpants|performance|track)\b/.test(words)) return 'athletic';
  if (/\b(collared|dress|oxford|blazer|tailored|trousers?|loafers?|suit|button[- ]?(up|down))\b/.test(words)) return 'tailored';
  if (/\b(tee|t[- ]?shirt|hoodie|sweater|knit|denim|jeans|sneakers?)\b/.test(words)) return 'relaxed';
  return undefined;
}
function materialOf(piece: Garment): string | undefined {
  return piece.material.toLowerCase().match(/\b(linen|denim|leather|suede|wool|cotton|silk|corduroy|velvet|fleece|knit)\b/)?.[1];
}
function signals(piece: Garment, candidate: Garment) {
  const baseColor = piece.color.trim().toLowerCase();
  const color = candidate.color.trim().toLowerCase();
  const baseFamily = colorOf(piece), family = colorOf(candidate);
  const baseStyle = styleOf(piece), style = styleOf(candidate);
  const material = materialOf(piece);
  const sameMaterial = Boolean(material && material === materialOf(candidate));
  const sameStyle = Boolean(baseStyle && baseStyle === style);
  const contrastStyle = (baseStyle === 'tailored' && style === 'athletic') || (baseStyle === 'athletic' && style === 'tailored');
  const colorScore = family && baseFamily ? neutralColors.has(family) ? 3 : family === baseFamily ? 2 : neutralColors.has(baseFamily) ? 2 : 1 : 0;
  return {score:colorScore+(sameMaterial?2:0)+(sameStyle?2:0)-(contrastStyle?2:0),sameMaterial,sameStyle,color,baseColor,material,style,family,baseFamily};
}

/** Reasons describe metadata rules, not a stylist or AI judgment. */
export function matchReason(piece: Garment, candidate: Garment): string {
  const match = signals(piece, candidate);
  const knownColor = (color: string) => color && !/^(unknown|unspecified|not specified|n\/a|none)$/.test(color);
  const reasons: string[] = [];
  if (knownColor(match.baseColor) && knownColor(match.color) && match.family && match.baseFamily) {
    if (match.color === match.baseColor) {
      reasons.push(`Both are ${match.color}, keeping the palette tonal.`);
    } else if (match.family === match.baseFamily) {
      reasons.push(`${piece.color.trim()} and ${candidate.color.trim()} share a color family for a tonal palette.`);
    } else if (neutralColors.has(match.family) || neutralColors.has(match.baseFamily)) {
      const neutral = neutralColors.has(match.family) ? match.color : match.baseColor;
      const other = neutral === match.color ? match.baseColor : match.color;
      reasons.push(`${neutral[0].toUpperCase()}${neutral.slice(1)} gives ${other} a neutral base.`);
    }
  }
  if (match.sameMaterial) {
    reasons.push(`Both list ${match.material}, giving the fit a shared fabric cue.`);
  } else if (match.sameStyle) {
    reasons.push(`Their item types suggest a ${match.style === 'athletic' ? 'sporty' : match.style} pairing.`);
  }
  return reasons.join(' ') || 'A combination to try. The saved details do not show a clear color, fabric, or style match yet.';
}

/** Metadata rules weigh color, material, and recognizable style words, not AI styling.
 * Round-robin categories keep the panel useful for composing an entire fit. */
export function getMatchingGarments(piece: Garment, wardrobe: readonly Garment[], limit = 6): Garment[] {
  if (!Number.isFinite(limit) || limit <= 0) return [];
  const count = Math.floor(limit);
  const score = (candidate: Garment) => signals(piece,candidate).score;
  const seen = new Set<string>();
  const candidates = wardrobe.filter(candidate => {
    if (candidate.id === piece.id || candidate.category === piece.category || seen.has(candidate.id)) return false;
    seen.add(candidate.id);
    return true;
  });
  const groups = categoryOrder[piece.category].map(category => candidates
    .filter(candidate => candidate.category === category)
    .sort((a, b) => score(b) - score(a) || compareIds(a, b)));
  const matches: Garment[] = [];
  for (let row = 0; matches.length < count; row++) {
    let found = false;
    for (const group of groups) {
      const candidate = group[row];
      if (candidate && matches.length < count) {
        matches.push(candidate);
        found = true;
      }
    }
    if (!found) break;
  }
  return matches;
}
