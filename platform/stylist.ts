import {
  type Formality,
  type GarmentRecord,
  type OutfitContext,
  type OutfitRecord,
  type OutfitSlots,
  type PackListItemEntry,
  type PackListRecord,
  type StyleProfile,
  type WeatherTag,
} from './schema.js';

const NEUTRAL_COLORS = new Set([
  'black',
  'charcoal',
  'gray',
  'white',
  'cream',
  'beige',
  'khaki',
  'navy',
  'indigo',
  'brown',
  'olive',
]);

const FORMALITY_RANK: Record<Formality, number> = {
  athletic: 0,
  lounge: 1,
  casual: 2,
  smart_casual: 3,
  business: 4,
  formal: 5,
};

export function colorHarmonyScore(colors: string[]): number {
  const unique = [...new Set(colors.map(c => c.toLowerCase()).filter(Boolean))];
  if (unique.length <= 1) return 18;
  const nonNeutrals = unique.filter(c => !NEUTRAL_COLORS.has(c));
  if (nonNeutrals.length === 0) return 22;
  if (nonNeutrals.length === 1) return 20;
  // Two non-neutral accent colors are harder to harmonize
  return 6;
}

export function inferSlotsFromGarments(garments: GarmentRecord[]): OutfitSlots {
  const slots: OutfitSlots = {};
  const accessories: NonNullable<OutfitSlots['accessories']> = [];

  for (const g of garments) {
    const entry = { item_id: g.id, source: 'owned' as const, label: g.name };
    if (g.layer_role === 'footwear' || g.category === 'footwear') {
      if (!slots.footwear) slots.footwear = entry;
    } else if (g.layer_role === 'bottom' || g.category === 'bottom' || g.category === 'swim') {
      if (!slots.bottom) slots.bottom = entry;
    } else if (g.layer_role === 'outer') {
      if (!slots.outer) slots.outer = entry;
    } else if (g.layer_role === 'mid') {
      if (!slots.mid) slots.mid = entry;
      else if (!slots.outer) slots.outer = entry;
    } else if (g.layer_role === 'accessory' || g.category === 'accessory' || g.category === 'sock') {
      accessories.push(entry);
    } else {
      if (!slots.base) slots.base = entry;
      else if (!slots.mid) slots.mid = entry;
    }
  }

  if (accessories.length > 0) slots.accessories = accessories;
  return slots;
}

export function computeSlotWarnings(
  slots: OutfitSlots,
  context?: OutfitContext,
  garmentsById?: Map<string, GarmentRecord>,
): string[] {
  const warnings: string[] = [];
  if (!slots.footwear) {
    warnings.push('Missing footwear slot — add shoes or browse footwear candidates.');
  }
  if (!slots.base && !slots.mid) {
    warnings.push('Missing top/base layer.');
  }
  if (!slots.bottom) {
    warnings.push('Missing bottom slot.');
  }

  const tempF = context?.weather?.temp_f ?? context?.weather?.temp_min_f;
  const conditions = context?.weather?.conditions ?? [];
  if (tempF !== undefined && tempF <= 45 && !slots.outer) {
    warnings.push(`Cold weather (${tempF}°F) without an outer layer.`);
  }
  if (conditions.includes('rain') && slots.outer && garmentsById) {
    const outer = garmentsById.get(slots.outer.item_id);
    if (outer && !outer.weather_ok.includes('rain')) {
      warnings.push('Outer layer is not rated for rain.');
    }
  }
  if (conditions.includes('snow') || conditions.includes('freezing')) {
    const hasWarmAcc = (slots.accessories ?? []).some(a => {
      const item = garmentsById?.get(a.item_id);
      return item && item.warmth >= 3;
    });
    if (!hasWarmAcc) {
      warnings.push('Cold/snow conditions — consider adding a beanie or warm accessories.');
    }
  }
  return warnings;
}

export interface SuggestOutfitsInput {
  weather?: {
    temp_f?: number;
    temp_min_f?: number;
    temp_max_f?: number;
    /** Alias for temp_max_f (daily forecast high). */
    high_f?: number;
    /** Alias for temp_min_f (daily forecast low). */
    low_f?: number;
    conditions?: WeatherTag[];
  };
  occasion?: string;
  place?: string;
  dates?: string[];
  count?: number;
  reuse_items?: boolean;
  preferred_item_ids?: string[];
  exclude_item_ids?: string[];
}

export interface SuggestedOutfitDraft {
  name: string;
  itemIds: string[];
  slots: OutfitSlots;
  context: OutfitContext;
  rationale: string;
  warnings: string[];
  score: number;
}

export function targetFormalityForOccasion(occasion: string): Formality {
  const lower = occasion.toLowerCase();
  if (/wedding|formal|black tie|gala/i.test(lower)) return 'formal';
  if (/business|office|meeting|interview/i.test(lower)) return 'business';
  if (/dinner|date|night out|smart|resort|cocktail|nice/i.test(lower)) return 'smart_casual';
  if (/golf|run|running|gym|workout|hike|beach|swim|pool|sport|athletic/i.test(lower)) return 'athletic';
  if (/lounge|flight|plane|travel day|home/i.test(lower)) return 'casual';
  return 'casual';
}

export function scoreItemForContext(
  item: GarmentRecord,
  tempF: number,
  conditions: WeatherTag[],
  occasion: string,
  targetFormality: Formality,
  preferredIds: Set<string>,
  styleProfile: StyleProfile,
): number {
  let score = 50;

  // Owner preference & condition
  if (item.preference === 'favorite') score += 20;
  else if (item.preference === 'liked') score += 12;
  else if (item.preference === 'rarely_worn') score -= 22;
  else if (item.preference === 'disliked') score -= 50;

  if (item.condition === 'stained' || item.condition === 'damaged') score -= 80;
  else if (item.condition === 'worn') score -= 6;
  else if (item.condition === 'new') score += 6;

  if (preferredIds.has(item.id)) score += 30;

  // Temperature fit
  if (tempF >= item.temp_min_f && tempF <= item.temp_max_f) {
    score += 22;
  } else {
    const dist = tempF < item.temp_min_f ? item.temp_min_f - tempF : tempF - item.temp_max_f;
    score -= Math.min(45, dist * 1.4);
  }

  // Weather conditions match
  for (const cond of conditions) {
    if (item.weather_ok.includes(cond)) score += 10;
    else if (cond === 'rain' && item.layer_role === 'outer') score -= 18;
    else if (cond === 'freezing' && item.layer_role === 'outer' && item.warmth < 4) score -= 25;
  }

  // Formality proximity
  const formDiff = Math.abs(FORMALITY_RANK[item.formality] - FORMALITY_RANK[targetFormality]);
  if (formDiff === 0) score += 22;
  else if (formDiff === 1) score += 8;
  else score -= formDiff * 14;

  // Specific activity boosts
  const occ = occasion.toLowerCase();
  const desc = `${item.name} ${item.subtype} ${item.catalogDescription ?? ''}`.toLowerCase();
  if (/golf/.test(occ)) {
    if (/golf|polo/.test(desc)) score += 35;
    if (/active trouser|golf short/.test(desc)) score += 35;
  }
  if (/run|workout|gym/.test(occ)) {
    if (/running|training|performance|athletic/.test(desc)) score += 35;
  }
  if (/beach|swim|pool/.test(occ)) {
    if (item.category === 'swim') score += 50;
    if (item.layer_role === 'base' && item.warmth === 1) score += 15;
  }
  if (/dinner|smart|resort/.test(occ)) {
    if (/button|polo|sweater|trouser|linen/.test(desc)) score += 20;
    if (/graphic|utah|oklahoma|tennessee/.test(desc)) score -= 25;
  }
  if (/snow|ski|cold/.test(occ) || tempF <= 40) {
    if (/puffer|lined jacket|beanie|thermal|hoodie/.test(desc)) score += 25;
  }

  // Style palette match
  if (styleProfile.palette_likes.includes(item.color_primary)) score += 6;
  if (styleProfile.palette_avoids.includes(item.color_primary)) score -= 20;

  return score;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Resolve the temperature used for outfit suggestions.
 * Prefers temp_f, then the midpoint of a low/high pair (temp_min_f/temp_max_f or the
 * low_f/high_f forecast aliases), then whichever single bound is given.
 * Falls back to 68°F only when no temperature information is provided.
 */
export function evaluateGarmentWeatherFit(
  item: GarmentRecord,
  weather?: SuggestOutfitsInput['weather'],
): { weather_fit: boolean; weather_fit_label: string | null } {
  const hasTemp =
    weather !== undefined &&
    (finiteNumber(weather.temp_f) !== undefined ||
      finiteNumber(weather.temp_min_f) !== undefined ||
      finiteNumber(weather.temp_max_f) !== undefined ||
      finiteNumber(weather.low_f) !== undefined ||
      finiteNumber(weather.high_f) !== undefined);
  const conditions = weather?.conditions ?? [];
  const hasWeather = hasTemp || conditions.length > 0;
  if (!hasWeather) {
    return { weather_fit: false, weather_fit_label: null };
  }

  const tempF = resolveSuggestTempF(weather);
  const lowF = finiteNumber(weather?.temp_min_f) ?? finiteNumber(weather?.low_f) ?? tempF;
  const highF = finiteNumber(weather?.temp_max_f) ?? finiteNumber(weather?.high_f) ?? tempF;

  // Allow a slight comfort margin (5°F) and range overlap for daily low/high forecasts
  const withinTemp =
    (tempF >= item.temp_min_f - 5 && tempF <= item.temp_max_f + 5) ||
    (item.temp_min_f <= highF + 4 && item.temp_max_f >= lowF - 4);

  if (!withinTemp) {
    return { weather_fit: false, weather_fit_label: null };
  }

  if (conditions.includes('rain') && item.layer_role === 'outer' && !item.weather_ok.includes('rain')) {
    return { weather_fit: false, weather_fit_label: null };
  }
  if (conditions.includes('freezing') && item.layer_role === 'outer' && item.warmth < 4) {
    return { weather_fit: false, weather_fit_label: null };
  }

  return { weather_fit: true, weather_fit_label: 'Weather fit' };
}

export function resolveSuggestTempF(weather: SuggestOutfitsInput['weather']): number {
  if (!weather) return 68;
  const direct = finiteNumber(weather.temp_f);
  if (direct !== undefined) return direct;
  const low = finiteNumber(weather.temp_min_f) ?? finiteNumber(weather.low_f);
  const high = finiteNumber(weather.temp_max_f) ?? finiteNumber(weather.high_f);
  if (low !== undefined && high !== undefined) return Math.round((low + high) / 2);
  if (high !== undefined) return high;
  if (low !== undefined) return low;
  return 68;
}

export function suggestOutfits(
  garments: GarmentRecord[],
  styleProfile: StyleProfile,
  input: SuggestOutfitsInput,
): SuggestedOutfitDraft[] {
  const count = Math.max(1, Math.min(12, input.count ?? 3));
  const reuseItems = input.reuse_items ?? true;
  const occasion = input.occasion?.trim() || 'everyday';
  const tempF = resolveSuggestTempF(input.weather);
  const tempMinF = finiteNumber(input.weather?.temp_min_f) ?? finiteNumber(input.weather?.low_f);
  const tempMaxF = finiteNumber(input.weather?.temp_max_f) ?? finiteNumber(input.weather?.high_f);
  const conditions: WeatherTag[] = input.weather?.conditions?.length
    ? input.weather.conditions
    : tempF >= 78
      ? ['hot', 'sun']
      : tempF <= 42
        ? ['cold', 'wind']
        : ['mild'];

  const targetFormality = targetFormalityForOccasion(occasion);
  const preferredIds = new Set(input.preferred_item_ids ?? []);
  const excludeIds = new Set(input.exclude_item_ids ?? []);

  // Eligible owned garments: never suggest stained, damaged, disliked, or laundry items
  const eligible = garments.filter(
    g =>
      g.wardrobe_status === 'owned' &&
      !excludeIds.has(g.id) &&
      g.condition !== 'stained' &&
      g.condition !== 'damaged' &&
      g.preference !== 'disliked' &&
      g.laundry_status !== 'laundry',
  );

  const byId = new Map(eligible.map(g => [g.id, g]));

  const isBeach = /beach|swim|pool/i.test(occasion);
  const needMid = tempF <= 62;
  const needOuter = tempF <= 52 || conditions.includes('rain') || conditions.includes('snow') || conditions.includes('freezing');
  const needColdAccessory = tempF <= 40 || conditions.includes('snow') || conditions.includes('freezing');

  const rankPool = (pool: GarmentRecord[]) =>
    [...pool]
      .map(item => ({
        item,
        score: scoreItemForContext(item, tempF, conditions, occasion, targetFormality, preferredIds, styleProfile),
      }))
      .sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id));

  const bases = rankPool(eligible.filter(g => g.layer_role === 'base'));
  const mids = rankPool(eligible.filter(g => g.layer_role === 'mid'));
  const outers = rankPool(eligible.filter(g => g.layer_role === 'outer'));
  const bottoms = rankPool(
    eligible.filter(g => (isBeach ? g.category === 'swim' || g.layer_role === 'bottom' : g.category === 'bottom')),
  );
  const footwear = rankPool(eligible.filter(g => g.layer_role === 'footwear' || g.category === 'footwear'));
  const accessories = rankPool(eligible.filter(g => g.layer_role === 'accessory' || g.category === 'accessory'));

  const usedCounts = new Map<string, number>();
  const pickFrom = (
    pool: { item: GarmentRecord; score: number }[],
    usedInCurrent: Set<string>,
    allowReuse: boolean,
  ): GarmentRecord | undefined => {
    if (!pool.length) return undefined;
    const candidates = pool
      .filter(entry => !usedInCurrent.has(entry.item.id))
      .filter(entry => allowReuse || (usedCounts.get(entry.item.id) ?? 0) === 0)
      .map(entry => ({
        item: entry.item,
        adjusted: entry.score - (usedCounts.get(entry.item.id) ?? 0) * (allowReuse ? 14 : 100),
      }))
      .sort((a, b) => b.adjusted - a.adjusted);
    return candidates[0]?.item ?? pool.find(e => !usedInCurrent.has(e.item.id))?.item;
  };

  const drafts: SuggestedOutfitDraft[] = [];
  const seenSignatures = new Set<string>();

  for (let i = 0; i < count; i++) {
    const chosen: GarmentRecord[] = [];
    const currentIds = new Set<string>();

    const base = pickFrom(bases, currentIds, reuseItems);
    if (base) {
      chosen.push(base);
      currentIds.add(base.id);
    }

    if (needMid && mids.length > 0) {
      const mid = pickFrom(mids, currentIds, reuseItems);
      if (mid) {
        chosen.push(mid);
        currentIds.add(mid.id);
      }
    }

    if (needOuter && outers.length > 0) {
      const outer = pickFrom(outers, currentIds, reuseItems);
      if (outer) {
        chosen.push(outer);
        currentIds.add(outer.id);
      }
    }

    const bottom = pickFrom(bottoms, currentIds, reuseItems);
    if (bottom) {
      chosen.push(bottom);
      currentIds.add(bottom.id);
    }

    const shoe = pickFrom(footwear, currentIds, true);
    if (shoe) {
      chosen.push(shoe);
      currentIds.add(shoe.id);
    }

    if (needColdAccessory && accessories.length > 0) {
      const acc = pickFrom(
        accessories.filter(a => a.item.warmth >= 3),
        currentIds,
        true,
      );
      if (acc) {
        chosen.push(acc);
        currentIds.add(acc.id);
      }
    }

    if (!chosen.length) break;

    const sig = [...currentIds].sort().join('|');
    if (seenSignatures.has(sig) && i > 0) {
      // Try swapping base to produce a distinct variation
      const altBase = bases.find(b => !currentIds.has(b.item.id))?.item;
      if (altBase && base) {
        chosen[0] = altBase;
        currentIds.delete(base.id);
        currentIds.add(altBase.id);
      }
    }
    seenSignatures.add([...currentIds].sort().join('|'));

    for (const g of chosen) {
      usedCounts.set(g.id, (usedCounts.get(g.id) ?? 0) + 1);
    }

    const slots = inferSlotsFromGarments(chosen);
    const context: OutfitContext = {
      occasion: [occasion],
      weather: {
        temp_f: tempF,
        temp_min_f: tempMinF,
        temp_max_f: tempMaxF,
        conditions,
      },
      place: input.place,
      dates: input.dates,
    };
    const warnings = computeSlotWarnings(slots, context, byId);
    const harmony = colorHarmonyScore(chosen.map(c => c.color_primary));
    const avgItemScore =
      chosen.reduce(
        (sum, c) => sum + scoreItemForContext(c, tempF, conditions, occasion, targetFormality, preferredIds, styleProfile),
        0,
      ) / chosen.length;
    const totalScore = Math.max(0, Math.min(100, Math.round(avgItemScore * 0.75 + harmony)));

    const placeLabel = input.place ? ` in ${input.place}` : '';
    const titleOccasion = occasion.replace(/_/g, ' ');
    const name = `${titleOccasion[0].toUpperCase()}${titleOccasion.slice(1)}${placeLabel} #${i + 1}`;
    const rationale = [
      `Composed for ${titleOccasion}${placeLabel} at ${tempF}°F (${conditions.join(', ')}).`,
      `Pairs ${chosen.map(c => c.name).join(' + ')} with balanced ${targetFormality.replace(/_/g, ' ')} formality and cohesive ${[...new Set(chosen.map(c => c.color_primary))].join('/')} tones.`,
      warnings.length ? `Flagged gaps: ${warnings.join(' ')}` : 'All required slots covered.',
    ].join(' ');

    drafts.push({
      name,
      itemIds: chosen.map(c => c.id),
      slots,
      context,
      rationale,
      warnings,
      score: totalScore,
    });
  }

  return drafts;
}

export function buildPackListData(
  outfits: OutfitRecord[],
  garments: GarmentRecord[],
  options: {
    id: string;
    name: string;
    bag_name?: string | null;
    created_by: string;
    nowIso: string;
    trip_days?: number;
  },
): PackListRecord {
  const byId = new Map(garments.map(g => [g.id, g]));
  const itemUsage = new Map<string, { garment: GarmentRecord; outfits: string[] }>();
  let totalSlots = 0;

  for (const outfit of outfits) {
    const ids = new Set<string>(outfit.itemIds);
    for (const key of ['base', 'mid', 'outer', 'bottom', 'footwear'] as const) {
      const slot = outfit.slots?.[key];
      if (slot && slot.source === 'owned') ids.add(slot.item_id);
    }
    for (const acc of outfit.slots?.accessories ?? []) {
      if (acc.source === 'owned') ids.add(acc.item_id);
    }

    for (const id of ids) {
      const garment = byId.get(id);
      if (!garment) continue;
      totalSlots += 1;
      const existing = itemUsage.get(id);
      if (existing) {
        if (!existing.outfits.includes(outfit.id)) existing.outfits.push(outfit.id);
      } else {
        itemUsage.set(id, { garment, outfits: [outfit.id] });
      }
    }
  }

  const items: PackListItemEntry[] = [...itemUsage.values()]
    .map(({ garment, outfits: usedIn }) => ({
      item_id: garment.id,
      name: garment.name,
      category: garment.category,
      layer_role: garment.layer_role,
      color_primary: garment.color_primary,
      quantity: garment.quantity ?? 1,
      wear_count_in_trip: usedIn.length,
      used_in_outfits: usedIn,
      packed_in: options.bag_name ?? garment.packed_in ?? null,
    }))
    .sort((a, b) => b.wear_count_in_trip - a.wear_count_in_trip || a.category.localeCompare(b.category));

  // Detect missing essentials based on outfits & trip climates
  const missing: PackListRecord['missing_essentials'] = [];
  const packedCategories = new Set(items.map(i => i.category));
  const hasCold = outfits.some(
    o =>
      (o.context?.weather?.temp_f ?? 70) <= 45 ||
      (o.context?.weather?.temp_min_f ?? 70) <= 45 ||
      o.context?.weather?.conditions?.some(c => c === 'cold' || c === 'freezing' || c === 'snow'),
  );
  const hasHotOrSun = outfits.some(
    o =>
      (o.context?.weather?.temp_f ?? 65) >= 75 ||
      o.context?.weather?.conditions?.some(c => c === 'hot' || c === 'sun'),
  );
  const beachOutfits = outfits.filter(o =>
    (o.context?.occasion ?? []).some(occ => /beach|swim|pool|kauai|cabo/i.test(occ)) ||
    /kauai|cabo|beach/i.test(`${o.name} ${o.context?.place ?? ''}`),
  );

  if (!packedCategories.has('footwear')) {
    missing.push({
      category: 'footwear',
      reason: 'No shoes/footwear are included in the planned outfits or owned catalog.',
      priority: 'high',
    });
  }
  if (!packedCategories.has('sock')) {
    missing.push({
      category: 'sock',
      reason: 'Socks are not tracked in the wardrobe yet — pack enough pairs for each trip day.',
      priority: 'high',
    });
  }
  if (!packedCategories.has('underwear')) {
    missing.push({
      category: 'underwear',
      reason: 'Underwear is not tracked in the wardrobe yet — pack daily pairs plus spares.',
      priority: 'high',
    });
  }
  if (hasCold) {
    const hasGloves = items.some(i => /glove/i.test(i.name));
    if (!hasGloves) {
      missing.push({
        category: 'gloves',
        reason: 'Cold/snow leg detected in trip outfits, but no gloves are in the pack list.',
        priority: 'medium',
      });
    }
  }
  if (hasHotOrSun) {
    const hasSunglasses = items.some(i => /sunglass/i.test(i.name));
    if (!hasSunglasses) {
      missing.push({
        category: 'sunglasses',
        reason: 'Sunny/warm destinations detected, but no sunglasses are in the pack list.',
        priority: 'medium',
      });
    }
  }
  if (beachOutfits.length >= 2) {
    const swimCount = items.filter(i => i.category === 'swim').length;
    if (swimCount < 2) {
      missing.push({
        category: 'swim',
        reason: `Multiple beach/swim legs planned (${beachOutfits.length} outfits) with only ${swimCount} swimsuit packed.`,
        priority: 'low',
      });
    }
  }

  return {
    id: options.id,
    name: options.name,
    bag_name: options.bag_name ?? null,
    outfit_ids: outfits.map(o => o.id),
    items,
    total_unique_items: items.length,
    total_outfit_slots: totalSlots,
    reuse_ratio: items.length > 0 ? Number((totalSlots / items.length).toFixed(2)) : 1,
    missing_essentials: missing,
    created_by: options.created_by,
    created_at: options.nowIso,
  };
}
