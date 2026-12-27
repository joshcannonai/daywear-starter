import {
  type Formality,
  type GarmentCategory,
  type GarmentCondition,
  type GarmentEvidence,
  type GarmentFit,
  type GarmentLength,
  type GarmentPattern,
  type GarmentRecord,
  type LayerRole,
  type MaterialStatus,
  type OutfitContext,
  type OutfitLayout,
  type OutfitRecord,
  type OwnerPreference,
  type StyleProfile,
  type UiCategory,
  type WarmthLevel,
  type WeatherTag,
  enforceStyleProfileSafety,
  mapCategoryToUi,
  sanitizeCommercePrice,
} from './schema.js';
import { computeSlotWarnings, inferSlotsFromGarments, suggestOutfits } from './stylist.js';

export interface RawCatalogItem {
  id: string;
  name: string;
  category: UiCategory | string;
  subtype: string;
  color: string;
  material?: string;
  brand?: string;
  size?: string;
  source?: 'sample' | 'video' | 'link' | 'photo';
  wardrobeStatus?: 'owned' | 'wishlist';
  catalogDescription?: string;
  catalogFitNote?: string;
  sourceUrl?: string;
  sourceImageUrl?: string;
  retrievedAt?: string;
  price?: string | number;
  currency?: string;
  image?: string;
  backImage?: string;
  preparedImage?: string;
  preparedBackImage?: string;
  sourceView?: string;
  estimatedAngles?: boolean;
  estimatedRotation16?: boolean;
  angleImages?: Record<string, string>;
  inferredAngleImages?: Record<string, string>;
  rotation16Images?: Record<string, string>;
  inferredRotation16Images?: Record<string, string>;
  retailerImages?: { view: string; image: string; sourceImageUrl?: string; sha256?: string }[];
  videoEvidence?: {
    recording: string;
    frontSeconds: number;
    backSeconds?: number;
    notes?: string;
    preparedViews?: ('front' | 'back')[];
    originalImages?: { front: string; back?: string };
  };
}

function normalizeColorName(raw: string): { primary: string; secondary: string[] } {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return { primary: 'unknown', secondary: [] };
  if (cleaned.includes(' and ')) {
    const parts = cleaned.split(/\s+and\s+/i).map(p => p.trim()).filter(Boolean);
    return { primary: normalizeSingleColor(parts[0]), secondary: parts.slice(1).map(normalizeSingleColor) };
  }
  if (cleaned.includes('/')) {
    const parts = cleaned.split('/').map(p => p.trim()).filter(Boolean);
    return { primary: normalizeSingleColor(parts[0]), secondary: parts.slice(1).map(normalizeSingleColor) };
  }
  const primary = normalizeSingleColor(cleaned);
  const secondary: string[] = [];
  if (/stripe/i.test(cleaned) && !secondary.includes('white')) secondary.push('white');
  return { primary, secondary };
}

function normalizeSingleColor(value: string): string {
  const v = value.toLowerCase().trim();
  if (v.includes('charcoal brown')) return 'charcoal';
  if (v.includes('dark charcoal') || v.includes('charcoal')) return 'charcoal';
  if (v.includes('black')) return 'black';
  if (v.includes('espresso') || v.includes('walnut')) return 'brown';
  if (v.includes('olive brown') || v.includes('mushroom')) return 'olive';
  if (v.includes('brown')) return 'brown';
  if (v.includes('dark indigo') || v.includes('indigo')) return 'indigo';
  if (v.includes('dark navy') || v.includes('navy')) return 'navy';
  if (v.includes('baby blue') || v.includes('light blue') || v.includes('blue stripe') || v.includes('sky')) return 'light_blue';
  if (v.includes('blue')) return 'blue';
  if (v.includes('heather gray') || v.includes('light gray') || v.includes('grey') || v.includes('gray beige')) return 'gray';
  if (v.includes('dark gray')) return 'charcoal';
  if (v.includes('gray')) return 'gray';
  if (v.includes('white')) return 'white';
  if (v.includes('cream') || v.includes('oat') || v.includes('natural')) return 'cream';
  if (v.includes('khaki')) return 'khaki';
  if (v.includes('sand') || v.includes('beige')) return 'beige';
  if (v.includes('sage') || v.includes('olive')) return 'olive';
  if (v.includes('maroon') || v.includes('burgundy')) return 'burgundy';
  if (v.includes('mauve')) return 'mauve';
  if (v.includes('red')) return 'red';
  if (v.includes('clear')) return 'clear';
  return v.replace(/\s+/g, '_');
}

function classifyType(item: RawCatalogItem, combinedText: string): {
  category: GarmentCategory;
  layer_role: LayerRole;
} {
  const uiCat = String(item.category || '').toLowerCase();
  const sub = String(item.subtype || '').toLowerCase();

  if (sub.includes('swim') || /\bswim(suit|wear| shorts?)\b/i.test(combinedText)) {
    return { category: 'swim', layer_role: 'bottom' };
  }
  if (sub.includes('sock')) {
    return { category: 'sock', layer_role: 'accessory' };
  }
  if (sub.includes('underwear') || sub.includes('boxer') || sub.includes('brief')) {
    return { category: 'underwear', layer_role: 'base' };
  }
  if (uiCat === 'shoes' || uiCat === 'footwear' || /loafer|sneaker|espadrille|boot|shoe/i.test(sub)) {
    return { category: 'footwear', layer_role: 'footwear' };
  }
  if (uiCat === 'accessories' || uiCat === 'accessory' || /beanie|sunglasses|hat|cap|belt|glove|scarf/i.test(sub)) {
    return { category: 'accessory', layer_role: 'accessory' };
  }
  if (uiCat === 'bottoms' || uiCat === 'bottom' || /trouser|pant|jean|\bshorts\b|chino/i.test(sub)) {
    return { category: 'bottom', layer_role: 'bottom' };
  }
  if (uiCat === 'layers' || uiCat === 'outerwear') {
    if (/puffer|rain jacket|lined jacket|zip jacket|jacket|coat|parka|shell/i.test(sub)) {
      return { category: 'outerwear', layer_role: 'outer' };
    }
    if (/hoodie|quarter-zip|fleece|cardigan|pullover/i.test(sub)) {
      return { category: 'outerwear', layer_role: 'mid' };
    }
    return { category: 'outerwear', layer_role: 'outer' };
  }
  // Tops
  if (/sweater|crewneck|v-neck|knit polo/i.test(sub)) {
    return { category: 'top', layer_role: 'mid' };
  }
  return { category: 'top', layer_role: 'base' };
}

function classifyWarmthAndWeather(
  item: RawCatalogItem,
  category: GarmentCategory,
  layerRole: LayerRole,
  combinedText: string,
): {
  warmth: WarmthLevel;
  temp_min_f: number;
  temp_max_f: number;
  weather_ok: WeatherTag[];
  confidence: number;
} {
  const sub = String(item.subtype || '').toLowerCase();
  const mat = String(item.material || '').toLowerCase();

  if (category === 'swim') {
    return { warmth: 1, temp_min_f: 72, temp_max_f: 105, weather_ok: ['hot', 'humid', 'sun'], confidence: 0.92 };
  }
  if (category === 'accessory') {
    if (/beanie|glove|scarf/i.test(sub)) {
      return { warmth: 4, temp_min_f: 5, temp_max_f: 50, weather_ok: ['cold', 'freezing', 'snow', 'wind'], confidence: 0.9 };
    }
    if (/sunglasses/i.test(sub)) {
      return { warmth: 1, temp_min_f: 25, temp_max_f: 105, weather_ok: ['hot', 'humid', 'mild', 'sun', 'snow'], confidence: 0.9 };
    }
    return { warmth: 2, temp_min_f: 40, temp_max_f: 85, weather_ok: ['mild', 'sun'], confidence: 0.65 };
  }
  if (category === 'footwear') {
    if (/espadrille/i.test(sub)) {
      return { warmth: 1, temp_min_f: 65, temp_max_f: 100, weather_ok: ['hot', 'humid', 'mild', 'sun'], confidence: 0.88 };
    }
    if (/loafer/i.test(sub)) {
      return { warmth: 2, temp_min_f: 45, temp_max_f: 85, weather_ok: ['mild', 'sun', 'hot'], confidence: 0.85 };
    }
    if (/boot/i.test(sub)) {
      return { warmth: 4, temp_min_f: 10, temp_max_f: 60, weather_ok: ['cold', 'freezing', 'rain', 'snow', 'wind'], confidence: 0.85 };
    }
    return { warmth: 2, temp_min_f: 40, temp_max_f: 88, weather_ok: ['mild', 'hot', 'sun', 'wind'], confidence: 0.8 };
  }
  if (category === 'outerwear') {
    if (/puffer|overcoat|parka/i.test(sub) || /removable lining|lined jacket/i.test(combinedText)) {
      return {
        warmth: 5,
        temp_min_f: -5,
        temp_max_f: 45,
        weather_ok: ['cold', 'freezing', 'snow', 'wind', 'rain'],
        confidence: 0.9,
      };
    }
    if (/rain jacket|mac coat|trench/i.test(combinedText)) {
      return {
        warmth: 3,
        temp_min_f: 40,
        temp_max_f: 72,
        weather_ok: ['mild', 'cold', 'rain', 'wind'],
        confidence: 0.92,
      };
    }
    if (/suede|zip jacket|jacket/i.test(sub)) {
      return {
        warmth: 4,
        temp_min_f: 35,
        temp_max_f: 65,
        weather_ok: ['mild', 'cold', 'wind'],
        confidence: 0.8,
      };
    }
    // Hoodies, quarter-zips
    return {
      warmth: 3,
      temp_min_f: 38,
      temp_max_f: 68,
      weather_ok: ['mild', 'cold', 'wind'],
      confidence: 0.84,
    };
  }
  if (category === 'bottom') {
    if (/short/i.test(sub)) {
      return {
        warmth: 1,
        temp_min_f: 65,
        temp_max_f: 105,
        weather_ok: ['hot', 'humid', 'mild', 'sun'],
        confidence: 0.9,
      };
    }
    if (/wool|corduroy/i.test(mat) || /corduroy/i.test(sub)) {
      return {
        warmth: 4,
        temp_min_f: 25,
        temp_max_f: 62,
        weather_ok: ['mild', 'cold', 'wind', 'freezing'],
        confidence: 0.85,
      };
    }
    if (/jean|denim/i.test(sub) || /denim/i.test(mat)) {
      return {
        warmth: 3,
        temp_min_f: 30,
        temp_max_f: 74,
        weather_ok: ['mild', 'cold', 'wind'],
        confidence: 0.82,
      };
    }
    if (/hemp|linen/i.test(mat)) {
      return {
        warmth: 2,
        temp_min_f: 55,
        temp_max_f: 88,
        weather_ok: ['hot', 'humid', 'mild', 'sun'],
        confidence: 0.82,
      };
    }
    return {
      warmth: 2,
      temp_min_f: 38,
      temp_max_f: 78,
      weather_ok: ['mild', 'cold', 'wind', 'sun'],
      confidence: 0.78,
    };
  }
  // Tops
  if (/thermal|sweater|v-neck|knit polo/i.test(sub) || /merino|alpaca|wool/i.test(mat)) {
    return {
      warmth: 3,
      temp_min_f: 35,
      temp_max_f: 66,
      weather_ok: ['mild', 'cold', 'wind'],
      confidence: 0.84,
    };
  }
  if (/long-sleeve|long sleeve/i.test(sub)) {
    return {
      warmth: 2,
      temp_min_f: 48,
      temp_max_f: 74,
      weather_ok: ['mild', 'cold', 'wind'],
      confidence: 0.82,
    };
  }
  if (/linen|hemp/i.test(mat) || /linen|short-sleeve/i.test(sub)) {
    return {
      warmth: 1,
      temp_min_f: 65,
      temp_max_f: 100,
      weather_ok: ['hot', 'humid', 'mild', 'sun'],
      confidence: 0.86,
    };
  }
  if (/dress shirt|button-down|collared shirt/i.test(sub)) {
    return {
      warmth: 2,
      temp_min_f: 50,
      temp_max_f: 82,
      weather_ok: ['mild', 'sun', 'warm' as never].filter(t => t !== ('warm' as never)) as WeatherTag[],
      confidence: 0.8,
    };
  }
  if (layerRole === 'mid') {
    return { warmth: 3, temp_min_f: 40, temp_max_f: 68, weather_ok: ['mild', 'cold', 'wind'], confidence: 0.75 };
  }
  return {
    warmth: 1,
    temp_min_f: 60,
    temp_max_f: 100,
    weather_ok: ['hot', 'humid', 'mild', 'sun'],
    confidence: 0.85,
  };
}

function classifyFormality(item: RawCatalogItem, category: GarmentCategory, combinedText: string): Formality {
  const sub = String(item.subtype || '').toLowerCase();
  if (category === 'swim') return 'athletic';
  if (/dress shirt|dress trousers|suit pants|wedding/i.test(combinedText)) return 'formal';
  if (/blazer|sport coat|dress belt|overcoat/i.test(combinedText)) return 'business';
  if (/running|training|athletic|performance|golf|hydrolix|rough use|active trousers/i.test(combinedText)) {
    return 'athletic';
  }
  if (/mac coat|trench/i.test(combinedText)) return 'smart_casual';
  if (/rain jacket/i.test(sub)) return 'athletic';
  if (/terry/i.test(String(item.material || '').toLowerCase())) return 'lounge';
  if (/loafer|chelsea boot|button-down|linen shirt|collared shirt|knit polo|sweater|cardigan|v-neck|suede|herringbone wool|corduroy/i.test(combinedText)) {
    return 'smart_casual';
  }
  if (/trouser/i.test(sub) && !/active/i.test(sub)) return 'smart_casual';
  if (/polo/i.test(sub)) return 'smart_casual';
  if (/short-sleeve button-up|short-sleeve shirt/i.test(sub)) return 'smart_casual';
  return 'casual';
}

function classifyFitAndLength(item: RawCatalogItem, combinedText: string): {
  fit: GarmentFit;
  length: GarmentLength;
  confidence: number;
} {
  let fit: GarmentFit = 'regular';
  let confidence = 0.65;

  if (/baggy|baggier|very broad/i.test(combinedText)) {
    fit = 'baggy';
    confidence = 0.92;
  } else if (/very large|oversized|loose bottom hem|slightly large/i.test(combinedText)) {
    fit = 'oversized';
    confidence = 0.88;
  } else if (/relaxed straight|relaxed fit|relaxed wear|roomy|flowy/i.test(combinedText)) {
    fit = 'relaxed';
    confidence = 0.9;
  } else if (/slim fit|slim-fit|fitted|tight/i.test(combinedText)) {
    fit = 'slim';
    confidence = 0.9;
  } else if (/regular fit|classic fit|classic-fit|straight jean/i.test(combinedText)) {
    fit = 'regular';
    confidence = 0.86;
  }

  let length: GarmentLength = 'regular';
  if (/cropped|feels short|shrank and feels short/i.test(combinedText)) {
    length = 'cropped';
  } else if (/long coat|overcoat|trench/i.test(combinedText)) {
    length = 'long';
  }

  return { fit, length, confidence };
}

function classifyPattern(item: RawCatalogItem, combinedText: string): GarmentPattern {
  const sub = String(item.subtype || '').toLowerCase();
  if (/stripe/i.test(combinedText)) return 'stripe';
  if (/plaid|tartan|check/i.test(combinedText)) return 'plaid';
  if (/pattern|printed|print/i.test(combinedText) && !/printed inside neck/i.test(combinedText)) return 'print';
  if (/graphic|logo|utah|oklahoma|tennessee|florence/i.test(sub + ' ' + item.name)) return 'graphic';
  return 'solid';
}

function classifyMaterialStatus(material: string | undefined): {
  material: string;
  material_status: MaterialStatus;
  confidence: number;
} {
  const raw = (material ?? '').trim();
  if (!raw || /^(not confirmed|not specified|unknown)\.?$/i.test(raw)) {
    return { material: '', material_status: 'unknown', confidence: 0.25 };
  }
  if (/not a confirmed fiber|unconfirmed/i.test(raw)) {
    return { material: raw, material_status: 'inferred', confidence: 0.45 };
  }
  return { material: raw, material_status: 'confirmed', confidence: 0.95 };
}

function classifyOwnerSignal(item: RawCatalogItem, combinedText: string): {
  preference: OwnerPreference;
  condition: GarmentCondition;
  condition_notes: string;
  prefConfidence: number;
  condConfidence: number;
} {
  let preference: OwnerPreference = 'neutral';
  let prefConfidence = 0.6;

  if (/favorite/i.test(combinedText)) {
    preference = 'favorite';
    prefConfidence = 0.96;
  } else if (/does not especially like|dislikes/i.test(combinedText)) {
    preference = 'disliked';
    prefConfidence = 0.95;
  } else if (/no longer wears|cannot remove|not as a preferred|neckline fits unusually|imperfect|feels tight/i.test(combinedText)) {
    preference = 'rarely_worn';
    prefConfidence = 0.9;
  } else if (/likes the fit|likes how|wants to wear it more|owner likes|wants an outfit built around it|only golf shorts/i.test(combinedText)) {
    preference = 'liked';
    prefConfidence = 0.92;
  }

  let condition: GarmentCondition = item.wardrobeStatus === 'wishlist' ? 'new' : 'good';
  let condition_notes = '';
  let condConfidence = item.wardrobeStatus === 'wishlist' ? 0.95 : 0.72;

  if (/stains? visible|stained/i.test(combinedText)) {
    condition = 'stained';
    condition_notes = 'Stains visible on rear; owner cannot remove them and no longer wears.';
    condConfidence = 0.97;
  } else if (/damaged|ripped|torn/i.test(combinedText)) {
    condition = 'damaged';
    condition_notes = 'Recorded damage in owner notes.';
    condConfidence = 0.92;
  } else if (/shrunk|shrank|distressed|rough use|old,/i.test(combinedText)) {
    condition = 'worn';
    condConfidence = 0.88;
    if (/shrunk|shrank/i.test(combinedText)) {
      condition_notes = 'Garment has shrunk from original tagged fit.';
    } else if (/distressed/i.test(combinedText)) {
      condition_notes = 'Old, slightly distressed.';
    } else if (/rough use/i.test(combinedText)) {
      condition_notes = 'Worn for running and rough use.';
    }
  } else if (/newly gifted/i.test(combinedText)) {
    condition = 'new';
    condition_notes = 'Newly gifted.';
    condConfidence = 0.94;
  }

  return { preference, condition, condition_notes, prefConfidence, condConfidence };
}

function inferSizeSystem(size: string, category: GarmentCategory): string {
  if (!size) return 'US';
  if (/^\d{2}\s*[x×]\s*\d{2}$/i.test(size)) return 'US_WAIST_INSEAM';
  if (/^\d{2}\s*\//i.test(size)) return 'US_NECK_SLEEVE';
  if (category === 'footwear') return 'US_SHOE';
  if (/^(XXS|XS|S|M|L|XL|2XL|XXL|3XL|US\s*XL|Large|X-Large)$/i.test(size.trim())) return 'US_ALPHA';
  return 'US';
}

function extractMediaUrls(item: RawCatalogItem, ownedMode: boolean): {
  photo_url: string | null;
  cutout_url: string | null;
  back_cutout_url: string | null;
  views: Record<string, string>;
} {
  // Safety invariant #4: Keep original source images/evidence separate from AI-prepared cutouts.
  const views: Record<string, string> = {};
  const angles = item.angleImages ?? item.inferredAngleImages ?? {};
  for (const [k, v] of Object.entries(angles)) {
    if (typeof v === 'string' && v) views[`angle_${k}`] = v;
  }
  const rot16 = item.rotation16Images ?? item.inferredRotation16Images ?? {};
  for (const [k, v] of Object.entries(rot16)) {
    if (typeof v === 'string' && v) views[`rot16_${k}`] = v;
  }

  let photo_url: string | null = null;
  let cutout_url: string | null = null;
  let back_cutout_url: string | null = null;

  if (ownedMode) {
    // For owned catalog items: item.image is the AI-prepared cutout display front,
    // while videoEvidence.originalImages (when present) holds original recorded photos.
    cutout_url = item.preparedImage ?? item.image ?? null;
    back_cutout_url = item.preparedBackImage ?? item.backImage ?? angles['4'] ?? null;
    photo_url = item.videoEvidence?.originalImages?.front ?? null;
  } else {
    // For wishlist / dream catalog items: retailerImages[0] is the original retailer photo;
    // item.image is the generated cutout.
    photo_url = item.retailerImages?.[0]?.image ?? item.sourceImageUrl ?? null;
    cutout_url = item.image ?? null;
    back_cutout_url = item.backImage ?? angles['4'] ?? null;
  }

  return { photo_url, cutout_url, back_cutout_url, views };
}

function extractCommerce(item: RawCatalogItem): {
  product_url: string | null;
  price: number | null;
  currency: string | null;
  price_checked_at: string | null;
} {
  const product_url = item.sourceUrl ?? null;
  const parsedPrice =
    typeof item.price === 'number'
      ? item.price
      : typeof item.price === 'string' && item.price.trim()
        ? Number.parseFloat(item.price.trim())
        : null;
  const checkedAt =
    typeof item.retrievedAt === 'string' && item.retrievedAt.trim()
      ? item.retrievedAt.includes('T')
        ? item.retrievedAt.trim()
        : `${item.retrievedAt.trim()}T00:00:00.000Z`
      : null;

  const sanitized = sanitizeCommercePrice({
    price: parsedPrice !== null && Number.isFinite(parsedPrice) ? parsedPrice : null,
    currency: item.currency ?? 'USD',
    price_checked_at: checkedAt,
  });

  return {
    product_url,
    price: sanitized.price,
    currency: sanitized.currency,
    price_checked_at: sanitized.price_checked_at,
  };
}

export function enrichCatalogItem(
  raw: RawCatalogItem,
  options: { nowIso?: string; updatedBy?: string } = {},
): GarmentRecord {
  const nowIso = options.nowIso ?? '2026-12-19T00:00:00.000Z';
  const updatedBy = options.updatedBy ?? 'system:enrichment';
  const wardrobe_status = raw.wardrobeStatus === 'wishlist' ? 'wishlist' : 'owned';
  const combinedText = [
    raw.name,
    raw.subtype,
    raw.color,
    raw.material ?? '',
    raw.brand ?? '',
    raw.catalogDescription ?? '',
    raw.catalogFitNote ?? '',
    raw.videoEvidence?.notes ?? '',
  ].join(' ');

  const { category, layer_role } = classifyType(raw, combinedText);
  const { warmth, temp_min_f, temp_max_f, weather_ok, confidence: warmthConf } =
    classifyWarmthAndWeather(raw, category, layer_role, combinedText);
  const formality = classifyFormality(raw, category, combinedText);
  const { fit, length, confidence: fitConf } = classifyFitAndLength(raw, combinedText);
  const { primary: color_primary, secondary: color_secondary } = normalizeColorName(raw.color);
  const pattern = classifyPattern(raw, combinedText);
  const { material, material_status, confidence: matConf } = classifyMaterialStatus(raw.material);
  const { preference, condition, condition_notes, prefConfidence, condConfidence } =
    classifyOwnerSignal(raw, combinedText);

  const brand = (raw.brand ?? '').trim();
  const size = (raw.size ?? '').trim();
  const size_system = inferSizeSystem(size, category);
  const media = extractMediaUrls(raw, wardrobe_status === 'owned');
  const commerce = extractCommerce(raw);

  // Build confidence map: flag uncertain / inferred fields below 0.7 for owner review
  const colorEstimate = /visual estimate/i.test(combinedText);
  const field_confidence: Record<string, number> = {
    name: 0.95,
    category: 0.95,
    subtype: 0.92,
    layer_role: 0.9,
    warmth: warmthConf,
    temp_min_f: Number(Math.max(0.5, warmthConf - 0.1).toFixed(2)),
    temp_max_f: Number(Math.max(0.5, warmthConf - 0.1).toFixed(2)),
    weather_ok: Number(Math.max(0.55, warmthConf - 0.08).toFixed(2)),
    formality: 0.84,
    fit: fitConf,
    length: length === 'cropped' ? 0.9 : 0.78,
    color_primary: colorEstimate ? 0.6 : 0.92,
    pattern: 0.88,
    material: matConf,
    brand: brand ? 0.95 : 0.3,
    size: size ? 0.95 : 0.3,
    preference: prefConfidence,
    condition: condConfidence,
  };

  // Evidence records (separate from AI cutouts)
  const evidence: GarmentEvidence[] = [];
  if (raw.videoEvidence) {
    evidence.push({
      kind: 'video',
      source: raw.videoEvidence.recording,
      note: raw.videoEvidence.notes,
      original_image_url: raw.videoEvidence.originalImages?.front,
    });
  }
  if (raw.sourceUrl) {
    evidence.push({
      kind: 'retailer',
      source: raw.sourceUrl,
      observed_at: raw.retrievedAt,
      original_image_url: raw.retailerImages?.[0]?.image ?? raw.sourceImageUrl,
    });
  }
  if (raw.catalogFitNote) {
    evidence.push({
      kind: 'owner',
      source: 'catalogFitNote',
      note: raw.catalogFitNote,
    });
  }

  return {
    id: raw.id,
    name: raw.name,
    wardrobe_status,
    category,
    ui_category: mapCategoryToUi(category, layer_role),
    subtype: raw.subtype,
    layer_role,
    warmth,
    temp_min_f,
    temp_max_f,
    weather_ok,
    formality,
    fit,
    length,
    color_primary,
    color_secondary,
    pattern,
    material,
    material_status,
    brand,
    size,
    size_system,
    preference,
    condition,
    condition_notes,
    quantity: 1,
    laundry_status: 'clean',
    location: 'closet',
    packed_in: null,
    photo_url: media.photo_url,
    cutout_url: media.cutout_url,
    back_cutout_url: media.back_cutout_url,
    views: media.views,
    product_url: commerce.product_url,
    price: commerce.price,
    currency: commerce.currency,
    price_checked_at: commerce.price_checked_at,
    field_confidence,
    owner_confirmed_fields: [],
    evidence,
    updated_by: updatedBy,
    updated_at: nowIso,
    wear_count: 0,
    last_worn_at: null,
    outfit_ids: [],
    // Preserved legacy fields
    catalogDescription: raw.catalogDescription,
    catalogFitNote: raw.catalogFitNote,
    source: raw.source,
    sourceView: raw.sourceView,
    estimatedAngles: raw.estimatedAngles,
    estimatedRotation16: raw.estimatedRotation16,
    retailerImages: raw.retailerImages,
    videoEvidence: raw.videoEvidence,
  };
}

export function getUncertainFields(
  garment: GarmentRecord,
  threshold = 0.7,
): { field: string; value: unknown; confidence: number }[] {
  const confirmed = new Set(garment.owner_confirmed_fields ?? []);
  const results: { field: string; value: unknown; confidence: number }[] = [];
  for (const [field, conf] of Object.entries(garment.field_confidence ?? {})) {
    if (confirmed.has(field)) continue;
    if (conf < threshold) {
      results.push({
        field,
        value: (garment as unknown as Record<string, unknown>)[field],
        confidence: conf,
      });
    }
  }
  return results.sort((a, b) => a.confidence - b.confidence);
}

export function seedStyleProfile(
  ownedItems: GarmentRecord[],
  nowIso = '2026-12-19T00:00:00.000Z',
): StyleProfile {
  // Count owned primary colors, brands, and sizes dynamically from the wardrobe
  const colorCounts = new Map<string, number>();
  const brandCounts = new Map<string, number>();
  const seenSizeKeys = new Set<string>();
  const inferredSizes: StyleProfile['sizes'] = [];

  for (const item of ownedItems) {
    if (item.wardrobe_status !== 'owned') continue;
    colorCounts.set(item.color_primary, (colorCounts.get(item.color_primary) ?? 0) + 1);
    if (item.brand) {
      brandCounts.set(item.brand, (brandCounts.get(item.brand) ?? 0) + 1);
    }
    if (item.size) {
      const sizeKey = `${item.category}|${item.brand.toLowerCase()}|${item.size.toLowerCase()}`;
      if (!seenSizeKeys.has(sizeKey) && inferredSizes.length < 10) {
        seenSizeKeys.add(sizeKey);
        inferredSizes.push({
          category: item.category,
          ...(item.brand ? { brand: item.brand } : {}),
          size: item.size,
        });
      }
    }
  }

  const topColors = [...colorCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([color]) => color);
  const topBrands = [...brandCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([brand]) => brand);

  return enforceStyleProfileSafety({
    sizes: inferredSizes.length
      ? inferredSizes
      : [
          { category: 'top', size: 'M', fit_note: 'Regular or relaxed fit.' },
          { category: 'bottom', size: '32 x 32', fit_note: 'Straight or relaxed fit.' },
          { category: 'outerwear', size: 'M', fit_note: 'Room to layer over a knit or hoodie.' },
          { category: 'footwear', size: '10 US' },
        ],
    fit_preferences: {
      general: 'Relaxed or regular fit over tight cuts',
      dislikes_tight_trousers: true,
      dislikes_cropped_jackets: false,
    },
    palette_likes: topColors.length
      ? topColors
      : ['black', 'charcoal', 'navy', 'white', 'cream', 'indigo'],
    palette_avoids: ['neon', 'hot_pink'],
    archetypes: ['minimal_versatile', 'smart_casual', 'everyday_athleisure'],
    formality_default: 'casual',
    brands_favorite: topBrands,
    brands_avoid: [],
    budget_bands: {
      top: { min: 40, max: 160 },
      bottom: { min: 70, max: 200 },
      outerwear: { min: 100, max: 350 },
      footwear: { min: 120, max: 320 },
      accessory: { min: 30, max: 220 },
      swim: { min: 45, max: 120 },
    },
    home_climate: 'Four-season temperate city (warm summers 75-90°F, cold winters 25-45°F)',
    travel_patterns: [
      'Warm coastal weekend (75-84°F, sunny, smart-casual evenings)',
      'Cold winter city trip (25-40°F, snow/wind)',
    ],
    activities: ['everyday', 'running', 'beach', 'travel', 'dinners', 'office'],
    occasions: ['everyday', 'smart_casual_dinner', 'running', 'beach', 'cold_travel', 'business', 'formal'],
    avoid_rules: [
      'Avoid tight dress trousers or restrictive waistbands',
      'Avoid stained or damaged pieces in outfit suggestions',
    ],
    shopping_rules: {
      auto_purchase: false,
      require_owner_approval: true,
      currency: 'USD',
      notes: [
        'Always verify price with price_checked_at before displaying prices',
        'Prioritize versatile pieces that pair with existing neutral staples',
      ],
    },
    updated_by: 'system:seed',
    updated_at: nowIso,
  });
}

export function migrateCatalogs(
  ownedRaw: RawCatalogItem[],
  wishlistRaw: RawCatalogItem[],
  nowIso = '2026-12-19T00:00:00.000Z',
): {
  garments: GarmentRecord[];
  style_profile: StyleProfile;
  summary: {
    owned_count: number;
    wishlist_count: number;
    total_count: number;
    items_with_uncertain_fields: number;
    stained_items: string[];
  };
} {
  const owned = ownedRaw.map(item =>
    enrichCatalogItem({ ...item, wardrobeStatus: 'owned' }, { nowIso }),
  );
  const wishlist = wishlistRaw.map(item =>
    enrichCatalogItem({ ...item, wardrobeStatus: 'wishlist' }, { nowIso }),
  );
  const garments = [...owned, ...wishlist];
  const style_profile = seedStyleProfile(owned, nowIso);

  return {
    garments,
    style_profile,
    summary: {
      owned_count: owned.length,
      wishlist_count: wishlist.length,
      total_count: garments.length,
      items_with_uncertain_fields: garments.filter(g => getUncertainFields(g).length > 0).length,
      stained_items: garments.filter(g => g.condition === 'stained').map(g => g.id),
    },
  };
}

interface StarterOutfitScenario {
  id: string;
  name: string;
  note: string;
  place: string;
  temp_f: number;
  conditions: WeatherTag[];
  occasion: string;
  layout: OutfitLayout;
}

const STARTER_OUTFIT_SCENARIOS: readonly StarterOutfitScenario[] = [
  {
    id: 'starter-city-casual',
    name: 'Everyday City Casual',
    note: 'Versatile mild-weather casual outfit for errands and coffee.',
    place: 'City',
    temp_f: 66,
    conditions: ['mild', 'sun'],
    occasion: 'everyday',
    layout: 'classic',
  },
  {
    id: 'starter-evening-dinner',
    name: 'Smart-Casual Evening Dinner',
    note: 'Polished evening look balancing comfort and structure.',
    place: 'Downtown',
    temp_f: 64,
    conditions: ['mild'],
    occasion: 'smart_casual_dinner',
    layout: 'editorial',
  },
  {
    id: 'starter-cold-weather',
    name: 'Cold-Weather Layer Stack',
    note: 'Warm multi-layer setup for freezing snow and wind.',
    place: 'Mountain Town',
    temp_f: 28,
    conditions: ['cold', 'freezing', 'snow', 'wind'],
    occasion: 'cold_travel',
    layout: 'classic',
  },
  {
    id: 'starter-rainy-commute',
    name: 'Rainy Day Commute',
    note: 'Weather-ready layering with a packable waterproof outer shell.',
    place: 'City',
    temp_f: 54,
    conditions: ['mild', 'rain', 'wind'],
    occasion: 'travel',
    layout: 'grid',
  },
  {
    id: 'starter-active-training',
    name: 'Morning Run & Training',
    note: 'Breathable athletic kit for workouts or warm-weather trails.',
    place: 'Park',
    temp_f: 74,
    conditions: ['hot', 'humid'],
    occasion: 'running',
    layout: 'classic',
  },
  {
    id: 'starter-warm-beach',
    name: 'Warm Coastal & Beach Day',
    note: 'Easy sun-ready swimwear and lightweight top.',
    place: 'Coast',
    temp_f: 82,
    conditions: ['hot', 'sun'],
    occasion: 'beach',
    layout: 'classic',
  },
];

/**
 * Dynamically composes starter outfits from any user's owned garments without
 * hardcoding catalog-specific garment IDs.
 */
export function seedTripOutfits(
  garments: GarmentRecord[],
  nowIso = '2026-12-19T00:00:00.000Z',
): OutfitRecord[] {
  const owned = garments.filter(
    g =>
      g.wardrobe_status === 'owned' &&
      g.condition !== 'stained' &&
      g.condition !== 'damaged' &&
      g.preference !== 'disliked',
  );
  if (owned.length < 2) return [];

  const styleProfile = seedStyleProfile(owned, nowIso);
  const byId = new Map(owned.map(g => [g.id, g]));
  const outfits: OutfitRecord[] = [];
  const seenSignatures = new Set<string>();

  for (const scenario of STARTER_OUTFIT_SCENARIOS) {
    const drafts = suggestOutfits(owned, styleProfile, {
      weather: { temp_f: scenario.temp_f, conditions: scenario.conditions },
      occasion: scenario.occasion,
      place: scenario.place,
      count: 2,
      reuse_items: true,
    });
    const chosen =
      drafts.find(d => d.itemIds.length >= 2 && !seenSignatures.has([...d.itemIds].sort().join('|'))) ??
      drafts.find(d => d.itemIds.length >= 2);
    if (!chosen) continue;

    seenSignatures.add([...chosen.itemIds].sort().join('|'));
    const resolved = chosen.itemIds
      .map(id => byId.get(id))
      .filter((g): g is GarmentRecord => Boolean(g));
    if (resolved.length < 2) continue;

    const slots = inferSlotsFromGarments(resolved);
    const context: OutfitContext = {
      place: scenario.place,
      occasion: [scenario.occasion],
      weather: {
        temp_f: scenario.temp_f,
        conditions: scenario.conditions,
      },
    };
    const warnings = computeSlotWarnings(slots, context, byId);

    outfits.push({
      id: scenario.id,
      name: scenario.name,
      note: scenario.note,
      itemIds: resolved.map(g => g.id),
      created_by: 'agent:daywear',
      created_at: nowIso,
      updated_at: nowIso,
      slots,
      context,
      rationale: chosen.rationale,
      warnings,
      gap_candidates: [],
      flatlay_url: `/api/v1/outfits/${encodeURIComponent(scenario.id)}/render`,
      layout: scenario.layout,
      status: 'proposed',
      favorite: false,
      rating: null,
      feedback: [],
      app_url: `/?outfit=${encodeURIComponent(scenario.id)}`,
    });
  }

  return outfits;
}
