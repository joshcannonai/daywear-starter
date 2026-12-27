import { fetchPublic, parseProduct } from '../server/product-import.js';
import { enrichCatalogItem } from './enrichment.js';
import {
  type FlatlayRenderResult,
  candidateToRenderItem,
  garmentToRenderItem,
  renderFlatlayPng,
} from './renderer.js';
import {
  type ClosetGap,
  type Formality,
  type GapCandidate,
  type GarmentCategory,
  type GarmentRecord,
  type OutfitLayout,
  type ProductCandidate,
  type ProductScoreBreakdown,
  type StyleProfile,
  sanitizeCommercePrice,
} from './schema.js';
import { colorHarmonyScore } from './stylist.js';

export function analyzeClosetGaps(
  garments: GarmentRecord[],
  styleProfile: StyleProfile,
): ClosetGap[] {
  const owned = garments.filter(
    g => g.wardrobe_status === 'owned' && g.condition !== 'stained' && g.condition !== 'damaged',
  );
  const gaps: ClosetGap[] = [];

  const footwear = owned.filter(g => g.category === 'footwear');
  if (footwear.length < 3) {
    gaps.push({
      id: 'gap-footwear-core',
      category: 'footwear',
      subtype_suggestion: 'Minimalist leather sneakers & smart-casual loafers',
      priority: footwear.length === 0 ? 'high' : 'medium',
      score: footwear.length === 0 ? 96 : 74,
      owned_count: footwear.length,
      recommended_min: 3,
      reason:
        footwear.length === 0
          ? 'Zero owned footwear recorded — every composed outfit currently lacks shoes (everyday sneakers, dinner loafers, weather boots).'
          : `Only ${footwear.length} pair(s) of shoes recorded across everyday, smart-casual dinner, and travel contexts.`,
      contexts: ['everyday', 'smart_casual_dinner', 'travel'],
      suggested_queries: ['white leather sneaker', 'black calf penny loafer', 'suede loafer', 'espadrille'],
    });
  }

  const warmAccessories = owned.filter(g => g.category === 'accessory' && g.warmth >= 3);
  const hasColdClimate =
    /winter|cold|nyc|new york|utah|snow|mountain/i.test(
      `${styleProfile.home_climate} ${styleProfile.travel_patterns.join(' ')}`,
    );
  if (hasColdClimate && warmAccessories.length < 2) {
    gaps.push({
      id: 'gap-cold-accessories',
      category: 'accessory',
      subtype_suggestion: 'Insulated winter gloves & wool scarf',
      priority: 'high',
      score: 84,
      owned_count: warmAccessories.length,
      recommended_min: 2,
      reason:
        'Cold-weather climate and winter travel call for insulated accessories beyond a single beanie.',
      contexts: ['cold_travel', 'winter'],
      suggested_queries: ['black leather wool lined gloves', 'merino scarf charcoal'],
    });
  }

  const sunglasses = owned.filter(
    g => g.category === 'accessory' && /sunglass|eyewear/i.test(`${g.subtype} ${g.name}`),
  );
  const hasSunnyActivities =
    /beach|tropical|hawaii|cabo|golf|sun/i.test(
      `${styleProfile.travel_patterns.join(' ')} ${styleProfile.activities.join(' ')}`,
    );
  if (hasSunnyActivities && sunglasses.length === 0) {
    gaps.push({
      id: 'gap-sunglasses',
      category: 'accessory',
      subtype_suggestion: 'Everyday matte black or tortoise sunglasses',
      priority: 'high',
      score: 82,
      owned_count: 0,
      recommended_min: 1,
      reason: 'Zero sunglasses owned despite sunny outdoor activities and warm-weather travel.',
      contexts: ['beach', 'golf', 'travel'],
      suggested_queries: ['matte black sunglasses', 'tortoise polarized sunglasses', 'wayfarer black'],
    });
  }

  const swim = owned.filter(g => g.category === 'swim');
  if (hasSunnyActivities && swim.length < 2) {
    gaps.push({
      id: 'gap-second-swimsuit',
      category: 'swim',
      subtype_suggestion: 'Second quick-dry swim trunks (navy or olive)',
      priority: swim.length === 0 ? 'high' : 'medium',
      score: swim.length === 0 ? 88 : 68,
      owned_count: swim.length,
      recommended_min: 2,
      reason:
        swim.length === 0
          ? 'No swimwear in closet for tropical/beach trips.'
          : 'Only 1 swimsuit owned — a second pair prevents wearing damp trunks on multi-day beach trips.',
      contexts: ['beach', 'travel'],
      suggested_queries: ['navy tailored swim trunks', 'quick dry swim shorts'],
    });
  }

  const warmSmartTops = owned.filter(
    g =>
      g.category === 'top' &&
      g.warmth <= 2 &&
      g.formality === 'smart_casual' &&
      /linen|knit polo|short-sleeve button/i.test(`${g.subtype} ${g.material} ${g.name}`),
  );
  if (warmSmartTops.length < 3) {
    gaps.push({
      id: 'gap-resort-smart-tops',
      category: 'top',
      subtype_suggestion: 'Breathable linen shirt or knit polo for warm dinners',
      priority: 'medium',
      score: 72,
      owned_count: warmSmartTops.length,
      recommended_min: 3,
      reason:
        'Thin selection of warm-weather smart-casual tops for resort dinners and summer evenings.',
      contexts: ['smart_casual_dinner', 'beach', 'travel'],
      suggested_queries: ['white linen shirt', 'merino knit polo', 'hemp polo'],
    });
  }

  const rainOuter = owned.filter(
    g => g.category === 'outerwear' && g.weather_ok.includes('rain') && g.formality !== 'athletic',
  );
  if (rainOuter.length === 0) {
    gaps.push({
      id: 'gap-elevated-rain-layer',
      category: 'outerwear',
      subtype_suggestion: 'Minimalist water-resistant shell or trench (non-logo)',
      priority: 'medium',
      score: 66,
      owned_count: 0,
      recommended_min: 1,
      reason:
        'Current rain jacket is athletic-leaning — an unbranded dark water-resistant layer covers rainy dinners and city commutes.',
      contexts: ['everyday', 'smart_casual_dinner', 'travel'],
      suggested_queries: ['black minimalist rain jacket', 'water resistant mac coat'],
    });
  }

  const smartBottoms = owned.filter(
    g =>
      g.category === 'bottom' &&
      g.formality === 'smart_casual' &&
      g.preference !== 'disliked' &&
      g.condition !== 'worn',
  );
  if (smartBottoms.length < 3) {
    gaps.push({
      id: 'gap-smart-casual-trousers',
      category: 'bottom',
      subtype_suggestion: 'Relaxed wool or cotton-twill trousers',
      priority: 'medium',
      score: 64,
      owned_count: smartBottoms.length,
      recommended_min: 3,
      reason:
        'Adding versatile dark or neutral relaxed trousers expands smart-casual dinner and winter rotation.',
      contexts: ['smart_casual_dinner', 'everyday'],
      suggested_queries: ['charcoal herringbone wool trousers', 'olive cotton trousers'],
    });
  }

  return gaps.sort((a, b) => b.score - a.score);
}

export function garmentToProductCandidate(g: GarmentRecord): ProductCandidate {
  const commerce = sanitizeCommercePrice({
    price: g.price,
    currency: g.currency,
    price_checked_at: g.price_checked_at,
  });
  return {
    id: g.id,
    name: g.name,
    brand: g.brand,
    category: g.category,
    subtype: g.subtype,
    layer_role: g.layer_role,
    color_primary: g.color_primary,
    color_secondary: g.color_secondary,
    pattern: g.pattern,
    material: g.material,
    formality: g.formality,
    warmth: g.warmth,
    temp_min_f: g.temp_min_f,
    temp_max_f: g.temp_max_f,
    weather_ok: g.weather_ok,
    fit: g.fit,
    size_options: g.size ? [g.size] : undefined,
    product_url: g.product_url,
    image_url: g.cutout_url ?? g.photo_url,
    photo_url: g.photo_url,
    price: commerce.price,
    currency: commerce.currency,
    price_checked_at: commerce.price_checked_at,
    source: 'wishlist_catalog',
  };
}

export interface FindProductsInput {
  query?: string;
  category?: GarmentCategory;
  gap_id?: string;
  color?: string;
  formality?: Formality;
  max_price?: number;
  min_price?: number;
  limit?: number;
  urls?: string[];
  nowIso?: string;
}

export async function findProducts(
  garments: GarmentRecord[],
  styleProfile: StyleProfile,
  input: FindProductsInput,
): Promise<{
  candidates: ProductCandidate[];
  sources_searched: string[];
  total: number;
}> {
  const limit = Math.max(1, Math.min(50, input.limit ?? 12));
  const sourcesSearched = ['wishlist_catalog'];
  const wishlistPool = garments
    .filter(g => g.wardrobe_status === 'wishlist')
    .map(garmentToProductCandidate);

  // Optional live retailer URL discovery / import when caller passes explicit URLs
  const fetched: ProductCandidate[] = [];
  if (input.urls && input.urls.length > 0) {
    sourcesSearched.push('retailer_url');
    const nowIso = input.nowIso ?? new Date().toISOString();
    for (const url of input.urls.slice(0, 5)) {
      try {
        const page = await fetchPublic(url);
        if (!page.type.includes('text/html')) continue;
        const parsed = parseProduct(page.body.toString('utf8'), page.url);
        const enriched = enrichCatalogItem(
          {
            id: `candidate-${Buffer.from(page.url).toString('base64url').slice(0, 18)}`,
            name: parsed.name,
            category: input.category === 'footwear' ? 'Shoes' : input.category === 'accessory' ? 'Accessories' : input.category === 'bottom' ? 'Bottoms' : input.category === 'outerwear' ? 'Layers' : 'Tops',
            subtype: parsed.name,
            color: parsed.color || input.color || 'Black',
            material: parsed.material || 'Not confirmed',
            brand: parsed.brand,
            source: 'link',
            wardrobeStatus: 'wishlist',
            sourceUrl: parsed.sourceUrl,
            sourceImageUrl: parsed.imageUrls[0],
            image: parsed.imageUrls[0],
            price: parsed.price,
            currency: parsed.currency ?? 'USD',
            retrievedAt: nowIso,
          },
          { nowIso },
        );
        fetched.push({
          ...garmentToProductCandidate(enriched),
          source: 'retailer_url',
        });
      } catch {
        // Ignore unreachable or blocked URLs cleanly
      }
    }
  }

  let targetCategory = input.category;
  let queryTerms = (input.query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);

  if (input.gap_id) {
    const gaps = analyzeClosetGaps(garments, styleProfile);
    const matchedGap = gaps.find(g => g.id === input.gap_id);
    if (matchedGap) {
      targetCategory = targetCategory ?? matchedGap.category;
      if (queryTerms.length === 0 && matchedGap.category === 'accessory' && /sunglass/i.test(matchedGap.id)) {
        queryTerms = ['sunglasses'];
      }
    }
  }

  const combined = [...fetched, ...wishlistPool];
  const filtered = combined.filter(c => {
    if (targetCategory && c.category !== targetCategory) return false;
    if (input.color && !c.color_primary.includes(input.color.toLowerCase())) return false;
    if (input.formality && c.formality !== input.formality) return false;
    if (input.max_price !== undefined && c.price !== null && c.price > input.max_price) return false;
    if (input.min_price !== undefined && c.price !== null && c.price < input.min_price) return false;
    if (queryTerms.length > 0) {
      const hay = `${c.name} ${c.brand} ${c.category} ${c.subtype} ${c.color_primary} ${c.material} ${c.formality}`.toLowerCase();
      if (!queryTerms.every(term => hay.includes(term))) return false;
    }
    return true;
  });

  // Rank candidates by compatibility score descending
  const ranked = filtered
    .map(candidate => ({
      candidate: sanitizeCommercePrice(candidate),
      score: scoreProduct(candidate, garments, styleProfile).overall_score,
    }))
    .sort((a, b) => b.score - a.score);

  return {
    candidates: ranked.slice(0, limit).map(r => r.candidate),
    sources_searched: sourcesSearched,
    total: ranked.length,
  };
}

export function scoreProduct(
  product: ProductCandidate,
  garments: GarmentRecord[],
  styleProfile: StyleProfile,
): ProductScoreBreakdown {
  const owned = garments.filter(
    g => g.wardrobe_status === 'owned' && g.condition !== 'stained' && g.condition !== 'damaged' && g.preference !== 'disliked',
  );

  // 1. Pairing compatibility with owned closet
  const pairsWith: string[] = [];
  for (const piece of owned) {
    // Complementary roles: don't pair a bottom with a bottom or shoe with shoe
    if (piece.layer_role === product.layer_role && product.layer_role !== 'accessory') continue;
    const tempOverlap = Math.min(piece.temp_max_f, product.temp_max_f) >= Math.max(piece.temp_min_f, product.temp_min_f) - 10;
    const harmony = colorHarmonyScore([piece.color_primary, product.color_primary]);
    const formalityCompatible =
      piece.formality === product.formality ||
      (piece.formality === 'casual' && product.formality === 'smart_casual') ||
      (piece.formality === 'smart_casual' && product.formality === 'casual') ||
      (piece.formality === 'casual' && product.formality === 'athletic') ||
      (piece.formality === 'smart_casual' && product.formality === 'formal');

    if (tempOverlap && harmony >= 18 && formalityCompatible) {
      pairsWith.push(piece.id);
    }
  }
  const pairScore = Math.min(100, Math.round((pairsWith.length / Math.max(8, owned.length * 0.3)) * 100));

  // 2. Size match against style profile
  const matchingSizes = styleProfile.sizes.filter(
    s =>
      s.category === product.category ||
      (product.brand && s.brand && s.brand.toLowerCase() === product.brand.toLowerCase()),
  );
  const brandSizeMatch = matchingSizes.find(
    s => product.brand && s.brand && s.brand.toLowerCase() === product.brand.toLowerCase(),
  );
  const sizeMatch = brandSizeMatch
    ? {
        score: 95,
        recommended_size: brandSizeMatch.size,
        note: `Known brand size recorded (${brandSizeMatch.brand} ${brandSizeMatch.size})${brandSizeMatch.fit_note ? `: ${brandSizeMatch.fit_note}` : ''}`,
      }
    : matchingSizes.length > 0
      ? {
          score: 80,
          recommended_size: matchingSizes[0].size,
          note: `Category reference size ${matchingSizes[0].size} available in style profile.`,
        }
      : {
          score: 65,
          note: `No ${product.category} size recorded yet in style profile — verify retailer size chart.`,
        };

  // 3. Budget fit
  const band = styleProfile.budget_bands[product.category];
  let budgetFit: ProductScoreBreakdown['budget_fit'];
  if (product.price === null || !product.price_checked_at) {
    budgetFit = {
      score: 70,
      band,
      note: 'Price not yet verified with timestamp — verify live retailer price before purchase.',
    };
  } else if (!band) {
    budgetFit = { score: 75, note: `Verified price $${product.price.toFixed(2)} (no category budget band set).` };
  } else if (product.price >= band.min && product.price <= band.max) {
    budgetFit = {
      score: 96,
      band,
      note: `Verified price $${product.price.toFixed(2)} sits comfortably inside $${band.min}–$${band.max} ${product.category} budget.`,
    };
  } else if (product.price < band.min) {
    budgetFit = {
      score: 90,
      band,
      note: `Verified price $${product.price.toFixed(2)} is below target band ($${band.min}–$${band.max}).`,
    };
  } else {
    const overPct = (product.price - band.max) / Math.max(1, band.max);
    const bScore = Math.max(25, Math.round(80 - overPct * 75));
    budgetFit = {
      score: bScore,
      band,
      note: `Verified price $${product.price.toFixed(2)} is above $${band.max} budget ceiling for ${product.category}.`,
    };
  }

  // 4. Style match (palette, brands, fit preferences)
  let stylePoints = 62;
  const styleNotes: string[] = [];
  if (styleProfile.palette_likes.includes(product.color_primary)) {
    stylePoints += 18;
    styleNotes.push(`matches liked palette (${product.color_primary})`);
  }
  if (styleProfile.palette_avoids.includes(product.color_primary)) {
    stylePoints -= 35;
    styleNotes.push(`conflicts with avoided color (${product.color_primary})`);
  }
  if (
    product.brand &&
    styleProfile.brands_favorite.some(b => b.toLowerCase() === product.brand.toLowerCase())
  ) {
    stylePoints += 12;
    styleNotes.push(`favorite brand (${product.brand})`);
  }
  if (
    product.brand &&
    styleProfile.brands_avoid.some(b => b.toLowerCase() === product.brand.toLowerCase())
  ) {
    stylePoints -= 40;
    styleNotes.push(`brand on avoid list (${product.brand})`);
  }
  if (product.fit === 'relaxed' || product.fit === 'regular') {
    stylePoints += 8;
    styleNotes.push(`${product.fit} silhouette fits owner preference`);
  } else if (product.fit === 'slim' && styleProfile.fit_preferences.dislikes_tight_trousers && product.category === 'bottom') {
    stylePoints -= 20;
    styleNotes.push('slim bottom conflicts with relaxed preference');
  }
  const styleMatch = {
    score: Math.max(0, Math.min(100, stylePoints)),
    note: styleNotes.length ? styleNotes.join('; ') : 'Neutral style alignment with owner profile.',
  };

  // 5. Gap fill bonus
  const gaps = analyzeClosetGaps(garments, styleProfile);
  const matchingGap = gaps.find(g => g.category === product.category);
  const gapFill = matchingGap
    ? {
        score: matchingGap.priority === 'high' ? 98 : 80,
        fills_gap: matchingGap.id,
        note: `Directly addresses ${matchingGap.priority}-priority gap: ${matchingGap.subtype_suggestion}.`,
      }
    : {
        score: 55,
        note: 'Adds variety to an already-covered category.',
      };

  const overall = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        pairScore * 0.34 +
          styleMatch.score * 0.24 +
          gapFill.score * 0.18 +
          budgetFit.score * 0.14 +
          sizeMatch.score * 0.1,
      ),
    ),
  );

  const rationale = `${product.name} scores ${overall}/100: pairs with ${pairsWith.length} owned piece(s); ${styleMatch.note}; ${gapFill.note}`;

  return {
    product_id: product.id,
    overall_score: overall,
    pairs_with: pairsWith,
    pairs_with_count: pairsWith.length,
    size_match: sizeMatch,
    budget_fit: budgetFit,
    style_match: styleMatch,
    gap_fill: gapFill,
    rationale,
  };
}

export async function previewProductWithCloset(
  product: ProductCandidate,
  garments: GarmentRecord[],
  styleProfile: StyleProfile,
  options: {
    with_item_ids?: string[];
    layout?: OutfitLayout;
    repoRoot?: string;
  } = {},
): Promise<{
  score: ProductScoreBreakdown;
  paired_items: GarmentRecord[];
  candidate: GapCandidate;
  render: FlatlayRenderResult;
}> {
  const score = scoreProduct(product, garments, styleProfile);
  const ownedById = new Map(garments.filter(g => g.wardrobe_status === 'owned').map(g => [g.id, g]));

  let paired: GarmentRecord[] = [];
  if (options.with_item_ids?.length) {
    paired = options.with_item_ids
      .map(id => ownedById.get(id))
      .filter((g): g is GarmentRecord => Boolean(g));
  } else {
    // Pick a cohesive 2-3 piece outfit around the candidate (distinct layer roles)
    const usedRoles = new Set<string>([product.layer_role]);
    for (const id of score.pairs_with) {
      const piece = ownedById.get(id);
      if (!piece || usedRoles.has(piece.layer_role)) continue;
      paired.push(piece);
      usedRoles.add(piece.layer_role);
      if (paired.length >= 3) break;
    }
  }

  const slotKey: GapCandidate['slot'] =
    product.layer_role === 'footwear'
      ? 'footwear'
      : product.layer_role === 'bottom'
        ? 'bottom'
        : product.layer_role === 'outer'
          ? 'outer'
          : product.layer_role === 'mid'
            ? 'mid'
            : product.layer_role === 'accessory'
              ? 'accessories'
              : 'base';

  const gapCandidate: GapCandidate = {
    slot: slotKey,
    product: {
      id: product.id,
      name: product.name,
      brand: product.brand || undefined,
      category: product.category,
      subtype: product.subtype,
      color_primary: product.color_primary,
      product_url: product.product_url,
      image_url: product.image_url,
      price: product.price_checked_at ? product.price : null,
      currency: product.price_checked_at ? product.currency : null,
      price_checked_at: product.price_checked_at,
    },
    pairs_with: paired.map(p => p.id),
    score: score.overall_score,
  };

  const render = await renderFlatlayPng({
    title: `Try with Closet: ${product.name}`,
    subtitle: `Compatibility ${score.overall_score}/100 · Pairs with ${score.pairs_with_count} owned pieces (dashed = candidate)`,
    layout: options.layout ?? 'classic',
    items: [...paired.map(p => garmentToRenderItem(p)), candidateToRenderItem(gapCandidate)],
    repoRoot: options.repoRoot,
  });

  return {
    score,
    paired_items: paired,
    candidate: gapCandidate,
    render,
  };
}
