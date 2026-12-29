export const WARDROBE_STATUSES = ['owned', 'wishlist', 'archived', 'donated'] as const;
export type PlatformWardrobeStatus = (typeof WARDROBE_STATUSES)[number];

export const GARMENT_CATEGORIES = [
  'top',
  'bottom',
  'outerwear',
  'footwear',
  'accessory',
  'underwear',
  'sock',
  'swim',
] as const;
export type GarmentCategory = (typeof GARMENT_CATEGORIES)[number];

export const UI_CATEGORIES = ['Tops', 'Layers', 'Bottoms', 'Shoes', 'Accessories'] as const;
export type UiCategory = (typeof UI_CATEGORIES)[number];

export const LAYER_ROLES = ['base', 'mid', 'outer', 'bottom', 'footwear', 'accessory'] as const;
export type LayerRole = (typeof LAYER_ROLES)[number];

export const WEATHER_TAGS = [
  'hot',
  'humid',
  'mild',
  'cold',
  'freezing',
  'rain',
  'snow',
  'wind',
  'sun',
] as const;
export type WeatherTag = (typeof WEATHER_TAGS)[number];

export const FORMALITIES = [
  'athletic',
  'lounge',
  'casual',
  'smart_casual',
  'business',
  'formal',
] as const;
export type Formality = (typeof FORMALITIES)[number];

export const FITS = ['slim', 'regular', 'relaxed', 'oversized', 'baggy'] as const;
export type GarmentFit = (typeof FITS)[number];

export const LENGTHS = ['cropped', 'regular', 'long'] as const;
export type GarmentLength = (typeof LENGTHS)[number];

export const PATTERNS = ['solid', 'stripe', 'graphic', 'plaid', 'print'] as const;
export type GarmentPattern = (typeof PATTERNS)[number];

export const MATERIAL_STATUSES = ['confirmed', 'inferred', 'unknown'] as const;
export type MaterialStatus = (typeof MATERIAL_STATUSES)[number];

export const PREFERENCES = ['favorite', 'liked', 'neutral', 'rarely_worn', 'disliked'] as const;
export type OwnerPreference = (typeof PREFERENCES)[number];

export const CONDITIONS = ['new', 'good', 'worn', 'stained', 'damaged'] as const;
export type GarmentCondition = (typeof CONDITIONS)[number];

export const LAUNDRY_STATUSES = ['clean', 'worn', 'laundry'] as const;
export type LaundryStatus = (typeof LAUNDRY_STATUSES)[number];

export const LOCATIONS = ['closet', 'bag', 'storage', 'travel'] as const;
export type GarmentLocation = (typeof LOCATIONS)[number];

export const OUTFIT_LAYOUTS = ['stacked', 'classic', 'editorial', 'grid'] as const;
export type OutfitLayout = (typeof OUTFIT_LAYOUTS)[number];

export const OUTFIT_STATUSES = ['proposed', 'saved', 'packed', 'worn'] as const;
export type OutfitStatus = (typeof OUTFIT_STATUSES)[number];

export const FEEDBACK_VERDICTS = ['liked', 'rejected', 'swapped'] as const;
export type FeedbackVerdict = (typeof FEEDBACK_VERDICTS)[number];

export const WEAR_EVENT_TYPES = ['worn', 'packed', 'liked', 'rejected', 'swapped'] as const;
export type WearEventType = (typeof WEAR_EVENT_TYPES)[number];

export type WarmthLevel = 1 | 2 | 3 | 4 | 5;

export interface GarmentEvidence {
  kind: 'video' | 'retailer' | 'photo' | 'receipt' | 'owner' | 'inference';
  source: string;
  note?: string;
  observed_at?: string;
  original_image_url?: string;
}

export interface GarmentRecord {
  // Identity
  id: string;
  name: string;
  wardrobe_status: PlatformWardrobeStatus;

  // Type
  category: GarmentCategory;
  ui_category: UiCategory;
  subtype: string;
  layer_role: LayerRole;

  // Warmth
  warmth: WarmthLevel;
  temp_min_f: number;
  temp_max_f: number;

  // Weather
  weather_ok: WeatherTag[];

  // Dressiness
  formality: Formality;

  // Fit
  fit: GarmentFit;
  length: GarmentLength;

  // Look
  color_primary: string;
  color_secondary: string[];
  pattern: GarmentPattern;
  material: string;
  material_status: MaterialStatus;

  // Brand & Size
  brand: string;
  size: string;
  size_system: string;

  // Owner signal
  preference: OwnerPreference;
  condition: GarmentCondition;
  condition_notes: string;
  quantity: number;

  // Availability
  laundry_status: LaundryStatus;
  location: GarmentLocation;
  packed_in: string | null;

  // Media (originals separated from AI cutouts)
  photo_url: string | null;
  cutout_url: string | null;
  back_cutout_url: string | null;
  views: Record<string, string>;

  // Commerce (prices only shown when price_checked_at is present)
  product_url: string | null;
  price: number | null;
  currency: string | null;
  price_checked_at: string | null;

  // Trust
  field_confidence: Record<string, number>;
  owner_confirmed_fields: string[];
  evidence: GarmentEvidence[];
  updated_by: string;
  updated_at: string;

  // Usage
  wear_count: number;
  last_worn_at: string | null;
  outfit_ids: string[];

  // Preserved legacy catalog fields for backwards compatibility
  catalogDescription?: string;
  catalogFitNote?: string;
  source?: 'sample' | 'video' | 'link' | 'photo';
  sourceView?: string;
  estimatedAngles?: boolean;
  estimatedRotation16?: boolean;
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

export interface StyleProfileSize {
  category: string;
  brand?: string;
  size: string;
  fit_note?: string;
}

export interface BudgetBand {
  min: number;
  max: number;
}

export interface StyleProfile {
  sizes: StyleProfileSize[];
  fit_preferences: Record<string, string | boolean | string[]>;
  palette_likes: string[];
  palette_avoids: string[];
  archetypes: string[];
  formality_default: Formality;
  brands_favorite: string[];
  brands_avoid: string[];
  budget_bands: Record<string, BudgetBand>;
  home_climate: string;
  travel_patterns: string[];
  activities: string[];
  occasions: string[];
  avoid_rules: string[];
  shopping_rules: {
    auto_purchase: false;
    require_owner_approval: true;
    currency?: string;
    notes?: string[];
  };
  updated_by: string;
  updated_at: string;
}

export interface SlotItem {
  item_id: string;
  source: 'owned' | 'candidate';
  label?: string;
}

export interface OutfitSlots {
  base?: SlotItem;
  mid?: SlotItem;
  outer?: SlotItem;
  bottom?: SlotItem;
  footwear?: SlotItem;
  accessories?: SlotItem[];
}

export interface OutfitWeatherContext {
  temp_f?: number;
  temp_min_f?: number;
  temp_max_f?: number;
  conditions?: WeatherTag[];
}

export interface OutfitContext {
  occasion?: string[];
  weather?: OutfitWeatherContext;
  place?: string;
  dates?: string[];
}

export interface GapCandidate {
  slot: keyof OutfitSlots;
  product: {
    id: string;
    name: string;
    brand?: string;
    category: GarmentCategory;
    subtype?: string;
    color_primary: string;
    product_url?: string | null;
    image_url?: string | null;
    price?: number | null;
    currency?: string | null;
    price_checked_at?: string | null;
  };
  pairs_with: string[];
  score: number;
}

export interface OutfitFeedbackEntry {
  verdict: FeedbackVerdict;
  reason?: string;
  at: string;
}

export interface OutfitRecord {
  id: string;
  name: string;
  note: string;
  itemIds: string[];
  created_by: string;
  created_at: string;
  updated_at: string;
  slots: OutfitSlots;
  context: OutfitContext;
  rationale: string;
  warnings: string[];
  gap_candidates: GapCandidate[];
  flatlay_url: string;
  layout: OutfitLayout;
  status: OutfitStatus;
  favorite: boolean;
  rating: number | null;
  feedback: OutfitFeedbackEntry[];
  app_url: string;
}

export interface ItemProposal {
  id: string;
  status: 'pending' | 'approved' | 'rejected';
  source_kind: 'photo' | 'video' | 'receipt' | 'url';
  source_url?: string | null;
  proposed_by: string;
  proposed_at: string;
  reviewed_at?: string | null;
  rationale?: string;
  item: Partial<GarmentRecord> & { name: string };
}

export interface WearOrPackingEvent {
  id: string;
  event_type: WearEventType;
  item_ids: string[];
  outfit_id?: string | null;
  bag_name?: string | null;
  reason?: string;
  actor: string;
  at: string;
}

export interface PackListItemEntry {
  item_id: string;
  name: string;
  category: GarmentCategory;
  layer_role: LayerRole;
  color_primary: string;
  quantity: number;
  wear_count_in_trip: number;
  used_in_outfits: string[];
  packed_in: string | null;
}

export interface PackListRecord {
  id: string;
  name: string;
  bag_name: string | null;
  outfit_ids: string[];
  items: PackListItemEntry[];
  total_unique_items: number;
  total_outfit_slots: number;
  reuse_ratio: number;
  missing_essentials: { category: string; reason: string; priority: 'high' | 'medium' | 'low' }[];
  created_by: string;
  created_at: string;
}

export interface ClosetGap {
  id: string;
  category: GarmentCategory;
  subtype_suggestion: string;
  priority: 'high' | 'medium' | 'low';
  score: number;
  owned_count: number;
  recommended_min: number;
  reason: string;
  contexts: string[];
  suggested_queries: string[];
}

export interface ProductCandidate {
  id: string;
  name: string;
  brand: string;
  category: GarmentCategory;
  subtype: string;
  layer_role: LayerRole;
  color_primary: string;
  color_secondary: string[];
  pattern: GarmentPattern;
  material: string;
  formality: Formality;
  warmth: WarmthLevel;
  temp_min_f: number;
  temp_max_f: number;
  weather_ok: WeatherTag[];
  fit: GarmentFit;
  size_options?: string[];
  product_url: string | null;
  image_url: string | null;
  photo_url: string | null;
  price: number | null;
  currency: string | null;
  price_checked_at: string | null;
  source: 'wishlist_catalog' | 'retailer_url' | 'web_search';
}

export interface ProductScoreBreakdown {
  product_id: string;
  overall_score: number;
  pairs_with: string[];
  pairs_with_count: number;
  size_match: { score: number; recommended_size?: string; note: string };
  budget_fit: { score: number; band?: BudgetBand; note: string };
  style_match: { score: number; note: string };
  gap_fill: { score: number; fills_gap?: string; note: string };
  rationale: string;
}

export interface PlatformState {
  account_id: string;
  revision: number;
  updated_at: string;
  garments: GarmentRecord[];
  style_profile: StyleProfile;
  outfits: OutfitRecord[];
  proposals: ItemProposal[];
  events: WearOrPackingEvent[];
  pack_lists: PackListRecord[];
}

export const PATCHABLE_GARMENT_FIELDS = [
  'name',
  'wardrobe_status',
  'category',
  'subtype',
  'layer_role',
  'warmth',
  'temp_min_f',
  'temp_max_f',
  'weather_ok',
  'formality',
  'fit',
  'length',
  'color_primary',
  'color_secondary',
  'pattern',
  'material',
  'material_status',
  'brand',
  'size',
  'size_system',
  'preference',
  'condition',
  'condition_notes',
  'quantity',
  'laundry_status',
  'location',
  'packed_in',
  'product_url',
  'price',
  'currency',
  'price_checked_at',
] as const;

export type PatchableGarmentField = (typeof PATCHABLE_GARMENT_FIELDS)[number];

export function mapCategoryToUi(category: GarmentCategory, layerRole?: LayerRole): UiCategory {
  switch (category) {
    case 'top':
      return 'Tops';
    case 'outerwear':
      return 'Layers';
    case 'bottom':
    case 'swim':
    case 'underwear':
      return 'Bottoms';
    case 'footwear':
      return 'Shoes';
    case 'accessory':
    case 'sock':
      return 'Accessories';
    default:
      return layerRole === 'outer' || layerRole === 'mid' ? 'Layers' : 'Tops';
  }
}

export function isEnumValue<T extends readonly string[]>(
  allowed: T,
  value: unknown,
): value is T[number] {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

/**
 * Safety invariant #5: prices are only shown when `price_checked_at` is a valid non-empty timestamp.
 */
export function sanitizeCommercePrice<
  T extends { price?: number | null; currency?: string | null; price_checked_at?: string | null },
>(record: T): T {
  const checked = typeof record.price_checked_at === 'string' && record.price_checked_at.trim().length > 0
    ? record.price_checked_at.trim()
    : null;
  if (!checked || typeof record.price !== 'number' || !Number.isFinite(record.price) || record.price < 0) {
    return {
      ...record,
      price: null,
      currency: checked && record.currency ? record.currency : null,
      price_checked_at: null,
    };
  }
  return {
    ...record,
    price: Number(record.price.toFixed(2)),
    currency: record.currency?.trim() || 'USD',
    price_checked_at: checked,
  };
}

/**
 * Safety invariant #1: Owner-confirmed fields (`updated_by === "owner"` or confirmed confidence /
 * listed in `owner_confirmed_fields`) are NEVER overwritten by agent `update_item` calls.
 */
export function applyGarmentPatch(
  existing: GarmentRecord,
  patch: Record<string, unknown>,
  actor: string,
  nowIso: string,
  fieldConfidencePatch?: Record<string, number>,
): { updated: GarmentRecord; applied_fields: string[]; protected_fields: string[] } {
  const isOwner = actor === 'owner';
  const next: GarmentRecord = structuredClone(existing);
  const confirmedSet = new Set(next.owner_confirmed_fields ?? []);
  const applied: string[] = [];
  const protectedFields: string[] = [];

  for (const [key, value] of Object.entries(patch)) {
    if (!(PATCHABLE_GARMENT_FIELDS as readonly string[]).includes(key)) {
      throw new Error(`Field "${key}" cannot be updated via update_item.`);
    }
    if (value === undefined) continue;

    // Validate enum & numeric fields strictly
    validateGarmentFieldValue(key as PatchableGarmentField, value);

    const isOwnerProtected =
      confirmedSet.has(key) ||
      (existing.updated_by === 'owner' && (existing.field_confidence[key] ?? 0) >= 0.99);

    if (!isOwner && isOwnerProtected) {
      protectedFields.push(key);
      continue;
    }

    (next as unknown as Record<string, unknown>)[key] = value;
    applied.push(key);

    if (isOwner) {
      confirmedSet.add(key);
      next.field_confidence[key] = 1;
    } else if (fieldConfidencePatch && typeof fieldConfidencePatch[key] === 'number') {
      next.field_confidence[key] = Math.max(0, Math.min(0.95, fieldConfidencePatch[key]));
    } else {
      next.field_confidence[key] = Math.min(0.85, Math.max(0.5, next.field_confidence[key] ?? 0.75));
    }
  }

  if (applied.includes('category') || applied.includes('layer_role')) {
    next.ui_category = mapCategoryToUi(next.category, next.layer_role);
  }

  // Enforce price_checked_at invariant if price touched
  if (applied.includes('price') || applied.includes('price_checked_at') || applied.includes('currency')) {
    const sanitized = sanitizeCommercePrice(next);
    next.price = sanitized.price;
    next.currency = sanitized.currency;
    next.price_checked_at = sanitized.price_checked_at;
  }

  next.owner_confirmed_fields = [...confirmedSet].sort();
  if (applied.length > 0) {
    next.updated_by = actor;
    next.updated_at = nowIso;
  }

  return { updated: next, applied_fields: applied, protected_fields: protectedFields };
}

export function validateGarmentFieldValue(field: PatchableGarmentField, value: unknown): void {
  switch (field) {
    case 'wardrobe_status':
      if (!isEnumValue(WARDROBE_STATUSES, value)) {
        throw new Error(`Invalid wardrobe_status: ${String(value)}`);
      }
      return;
    case 'category':
      if (!isEnumValue(GARMENT_CATEGORIES, value)) {
        throw new Error(`Invalid category: ${String(value)}`);
      }
      return;
    case 'layer_role':
      if (!isEnumValue(LAYER_ROLES, value)) {
        throw new Error(`Invalid layer_role: ${String(value)}`);
      }
      return;
    case 'warmth':
      if (!Number.isInteger(value) || Number(value) < 1 || Number(value) > 5) {
        throw new Error('warmth must be an integer from 1 to 5.');
      }
      return;
    case 'temp_min_f':
    case 'temp_max_f':
      if (typeof value !== 'number' || !Number.isFinite(value) || value < -60 || value > 130) {
        throw new Error(`${field} must be a finite Fahrenheit temperature between -60 and 130.`);
      }
      return;
    case 'weather_ok':
      if (!Array.isArray(value) || !value.every(tag => isEnumValue(WEATHER_TAGS, tag))) {
        throw new Error('weather_ok must be an array of valid weather tags.');
      }
      return;
    case 'formality':
      if (!isEnumValue(FORMALITIES, value)) {
        throw new Error(`Invalid formality: ${String(value)}`);
      }
      return;
    case 'fit':
      if (!isEnumValue(FITS, value)) {
        throw new Error(`Invalid fit: ${String(value)}`);
      }
      return;
    case 'length':
      if (!isEnumValue(LENGTHS, value)) {
        throw new Error(`Invalid length: ${String(value)}`);
      }
      return;
    case 'pattern':
      if (!isEnumValue(PATTERNS, value)) {
        throw new Error(`Invalid pattern: ${String(value)}`);
      }
      return;
    case 'material_status':
      if (!isEnumValue(MATERIAL_STATUSES, value)) {
        throw new Error(`Invalid material_status: ${String(value)}`);
      }
      return;
    case 'preference':
      if (!isEnumValue(PREFERENCES, value)) {
        throw new Error(`Invalid preference: ${String(value)}`);
      }
      return;
    case 'condition':
      if (!isEnumValue(CONDITIONS, value)) {
        throw new Error(`Invalid condition: ${String(value)}`);
      }
      return;
    case 'laundry_status':
      if (!isEnumValue(LAUNDRY_STATUSES, value)) {
        throw new Error(`Invalid laundry_status: ${String(value)}`);
      }
      return;
    case 'location':
      if (!isEnumValue(LOCATIONS, value)) {
        throw new Error(`Invalid location: ${String(value)}`);
      }
      return;
    case 'quantity':
      if (!Number.isInteger(value) || Number(value) < 1 || Number(value) > 50) {
        throw new Error('quantity must be an integer between 1 and 50.');
      }
      return;
    case 'color_secondary':
      if (!Array.isArray(value) || !value.every(item => typeof item === 'string' && item.length <= 60)) {
        throw new Error('color_secondary must be an array of short color strings.');
      }
      return;
    case 'packed_in':
    case 'product_url':
    case 'currency':
    case 'price_checked_at':
      if (value !== null && typeof value !== 'string') {
        throw new Error(`${field} must be a string or null.`);
      }
      return;
    case 'price':
      if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) {
        throw new Error('price must be a non-negative number or null.');
      }
      return;
    default:
      if (typeof value !== 'string' || value.length > 500) {
        throw new Error(`${field} must be a string up to 500 characters.`);
      }
  }
}

export function enforceStyleProfileSafety(profile: StyleProfile): StyleProfile {
  return {
    ...profile,
    shopping_rules: {
      ...profile.shopping_rules,
      auto_purchase: false,
      require_owner_approval: true,
    },
  };
}
