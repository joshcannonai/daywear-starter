import type { Garment } from './demo-types';
import { getOutfitSuggestions, type OutfitSuggestion } from './outfit-matches';

export function targetedSwapOptions(selected: readonly Garment[], wardrobe: readonly Garment[], targetId: string, includeWishlist = false): OutfitSuggestion[] {
  const target = selected.find(piece => piece.id === targetId);
  if (!target || !wardrobe.some(piece => piece.id === target.id)) return [];
  const selectedIds = new Set(selected.map(piece => piece.id));
  const personal = wardrobe.some(piece => piece.source !== 'sample');
  const candidates = wardrobe.filter(piece => piece.category === target.category && !selectedIds.has(piece.id)
    && (includeWishlist || piece.wardrobeStatus !== 'wishlist') && (!personal || piece.source !== 'sample'));
  const scoringContext = selected.filter(piece => piece.category !== target.category || piece.id === target.id);
  return getOutfitSuggestions(scoringContext, candidates, 3, includeWishlist);
}

export function replaceFitPiece(selectedIds: readonly string[], wardrobe: readonly Garment[], targetId: string, replacementId: string, includeWishlist = false): string[] {
  const target = wardrobe.find(piece => piece.id === targetId);
  const replacement = wardrobe.find(piece => piece.id === replacementId);
  const personal = wardrobe.some(piece => piece.source !== 'sample');
  if (!target || !replacement || !selectedIds.includes(targetId) || selectedIds.includes(replacementId)
    || target.category !== replacement.category || (!includeWishlist && replacement.wardrobeStatus === 'wishlist')
    || (personal && replacement.source === 'sample')) return [...selectedIds];
  return selectedIds.map(id => id === targetId ? replacementId : id);
}
