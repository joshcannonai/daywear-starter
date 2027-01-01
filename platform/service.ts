import { randomUUID } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fetchPublic, parseProduct } from '../server/product-import.js';
import { enrichCatalogItem, getUncertainFields, type RawCatalogItem } from './enrichment.js';
import {
  type OutfitTokenPayload,
  type OutfitTokenWeather,
  buildOutfitDeepLink,
} from './outfit-token.js';
import {
  type FlatlayRenderResult,
  candidateToRenderItem,
  garmentToRenderItem,
  renderFlatlayPng,
} from './renderer.js';
import {
  type Formality,
  type GapCandidate,
  type GarmentCategory,
  type GarmentCondition,
  type GarmentLocation,
  type GarmentRecord,
  type ItemProposal,
  type LaundryStatus,
  type LayerRole,
  type OutfitContext,
  type OutfitLayout,
  type OutfitRecord,
  type OutfitSlots,
  type OutfitStatus,
  type OwnerPreference,
  type PackListRecord,
  type PlatformWardrobeStatus,
  type ProductCandidate,
  type StyleProfile,
  type WearEventType,
  type WearOrPackingEvent,
  type WeatherTag,
  applyGarmentPatch,
  enforceStyleProfileSafety,
  mapCategoryToUi,
  sanitizeCommercePrice,
} from './schema.js';
import {
  type FindProductsInput,
  analyzeClosetGaps,
  findProducts,
  garmentToProductCandidate,
  previewProductWithCloset,
  scoreProduct,
} from './shopping.js';
import type { PlatformStore } from './store.js';
import { type OutfitWidgetPayload, type WidgetLook, buildOutfitWidgetPayload } from './outfit-widget-data.js';
import {
  type SuggestOutfitsInput,
  buildPackListData,
  computeSlotWarnings,
  evaluateGarmentWeatherFit,
  inferSlotsFromGarments,
  resolveSuggestTempF,
  scoreItemForContext,
  suggestOutfits,
  targetFormalityForOccasion,
} from './stylist.js';

export const DEFAULT_APP_ORIGIN = 'https://daywear.vercel.app';

export const SWAP_SLOTS = ['top', 'layer', 'bottom', 'footwear', 'accessory', 'headwear'] as const;
export type SwapSlotKey = (typeof SWAP_SLOTS)[number];

export interface OutfitSessionGarment extends GarmentRecord {
  resolved_photo_url: string | null;
  slot: SwapSlotKey;
}

export interface OutfitSessionCandidate extends OutfitSessionGarment {
  score: number;
  weather_fit: boolean;
  weather_fit_label: string | null;
}

export interface OutfitSessionResponse {
  session: {
    title: string;
    occasion?: string;
    place?: string;
    weather?: OutfitTokenWeather;
    initial_item_ids: string[];
    expires_at: string | null;
    outfit_id?: string;
  };
  current_items: OutfitSessionGarment[];
  slots: Record<SwapSlotKey, OutfitSessionCandidate[]>;
}

const HEADWEAR_PATTERN = /\b(beanie|hat|cap|visor|bucket|fedora|beret|balaclava|trucker|snapback|toque)\b/i;

export function classifySwapSlot(garment: GarmentRecord): SwapSlotKey {
  const text = `${garment.name} ${garment.subtype}`;
  if (
    (garment.category === 'accessory' || garment.layer_role === 'accessory') &&
    HEADWEAR_PATTERN.test(text)
  ) {
    return 'headwear';
  }
  if (garment.category === 'footwear' || garment.layer_role === 'footwear') {
    return 'footwear';
  }
  if (garment.category === 'bottom' || garment.category === 'swim' || garment.layer_role === 'bottom') {
    return 'bottom';
  }
  if (garment.category === 'outerwear' || garment.layer_role === 'outer' || garment.layer_role === 'mid') {
    return 'layer';
  }
  if (garment.category === 'accessory' || garment.category === 'sock' || garment.layer_role === 'accessory') {
    return 'accessory';
  }
  return 'top';
}

function resolveDisplayPhotoUrl(garment: GarmentRecord): string | null {
  const candidates = [
    garment.cutout_url,
    garment.photo_url,
    garment.views?.front,
    garment.retailerImages?.find(img => img.sourceImageUrl && /^https?:\/\//i.test(img.sourceImageUrl))
      ?.sourceImageUrl,
  ];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('asset:')) continue;
    if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('/')) {
      return trimmed;
    }
  }
  return null;
}

function normalizeConditionStringsToTags(conditions?: string[]): WeatherTag[] {
  if (!conditions?.length) return [];
  const tags = new Set<WeatherTag>();
  for (const raw of conditions) {
    const lower = raw.toLowerCase();
    if (/\bfreez/.test(lower)) tags.add('freezing');
    if (/\bsnow/.test(lower)) tags.add('snow');
    if (/\brain|shower|drizzle|storm/.test(lower)) tags.add('rain');
    if (/\bwind|breez|gust/.test(lower)) tags.add('wind');
    if (/\bhumid|muggy/.test(lower)) tags.add('humid');
    if (/\bhot|heat|warm/.test(lower)) tags.add('hot');
    if (/\bcold|chill|cool/.test(lower)) tags.add('cold');
    if (/\bsun|clear/.test(lower)) tags.add('sun');
    if (/\bmild|cloud|overcast|partly/.test(lower)) tags.add('mild');
  }
  return [...tags];
}

function formatWeatherSubtitleParts(
  weather?: {
    temp_f?: number;
    temp_min_f?: number;
    temp_max_f?: number;
    low_f?: number;
    high_f?: number;
    conditions?: string[];
  },
): string[] {
  if (!weather) return [];
  const parts: string[] = [];
  const low = weather.low_f ?? weather.temp_min_f;
  const high = weather.high_f ?? weather.temp_max_f;
  if (typeof low === 'number' && typeof high === 'number') {
    parts.push(`${Math.round(low)}–${Math.round(high)}°F`);
  } else if (typeof weather.temp_f === 'number') {
    parts.push(`${Math.round(weather.temp_f)}°F`);
  } else if (typeof high === 'number') {
    parts.push(`${Math.round(high)}°F`);
  } else if (typeof low === 'number') {
    parts.push(`${Math.round(low)}°F`);
  }
  if (weather.conditions?.length) {
    parts.push(weather.conditions.slice(0, 2).join(', '));
  }
  return parts;
}

function toTokenWeather(
  weather?: {
    temp_f?: number;
    temp_min_f?: number;
    temp_max_f?: number;
    low_f?: number;
    high_f?: number;
    conditions?: string[];
  },
): OutfitTokenWeather | undefined {
  if (!weather) return undefined;
  const out: OutfitTokenWeather = {};
  if (typeof weather.temp_f === 'number' && Number.isFinite(weather.temp_f)) out.temp_f = weather.temp_f;
  const low = weather.low_f ?? weather.temp_min_f;
  const high = weather.high_f ?? weather.temp_max_f;
  if (typeof low === 'number' && Number.isFinite(low)) out.low_f = low;
  if (typeof high === 'number' && Number.isFinite(high)) out.high_f = high;
  if (weather.conditions?.length) out.conditions = [...weather.conditions];
  return Object.keys(out).length > 0 ? out : undefined;
}

export interface PlatformServiceOptions {
  store: PlatformStore;
  appOrigin?: string;
  apiOrigin?: string;
  repoRoot?: string;
  env?: Record<string, string | undefined>;
  now?: () => string;
  fetchPublic?: typeof fetchPublic;
}

export class DaywearPlatformService {
  private readonly store: PlatformStore;
  private readonly appOrigin: string;
  private readonly apiOrigin: string;
  private readonly repoRoot: string;
  private readonly env?: Record<string, string | undefined>;
  private readonly now: () => string;
  private readonly urlFetcher: typeof fetchPublic;

  constructor(options: PlatformServiceOptions) {
    this.store = options.store;
    this.env = options.env;
    const configuredOrigin =
      options.appOrigin ??
      options.env?.DAYWEAR_APP_ORIGIN?.trim() ??
      process.env.DAYWEAR_APP_ORIGIN?.trim() ??
      DEFAULT_APP_ORIGIN;
    this.appOrigin = configuredOrigin.replace(/\/$/, '');
    this.apiOrigin = (options.apiOrigin ?? '').replace(/\/$/, '');
    this.repoRoot = options.repoRoot ?? process.cwd();
    this.now = options.now ?? (() => new Date().toISOString());
    this.urlFetcher = options.fetchPublic ?? fetchPublic;
  }

  private getSigningEnv(): Record<string, string | undefined> {
    return this.env ?? process.env;
  }

  private buildOpenUrl(input: {
    accountId: string;
    itemIds: string[];
    title?: string;
    occasion?: string;
    place?: string;
    weather?: OutfitTokenWeather;
  }): string | null {
    if (!input.itemIds.length) return null;
    return buildOutfitDeepLink(this.appOrigin, input, {
      env: this.getSigningEnv(),
      nowMs: Date.parse(this.now()) || Date.now(),
    });
  }

  private flatlayUrl(outfitId: string): string {
    return `${this.apiOrigin}/api/v1/outfits/${encodeURIComponent(outfitId)}/flatlay.png`;
  }

  private appUrl(outfitId: string): string {
    return `${this.appOrigin}/?outfit=${encodeURIComponent(outfitId)}`;
  }

  // 1. get_wardrobe_index
  async getWardrobeIndex(
    accountId: string,
    options: { wardrobe_status?: PlatformWardrobeStatus | 'all' } = {},
  ): Promise<{
    index_text: string;
    bytes: number;
    owned_count: number;
    wishlist_count: number;
    shoes_count: number;
    top_colors: { color: string; count: number }[];
    updated_at: string;
  }> {
    const state = await this.store.load(accountId);
    const filterStatus = options.wardrobe_status ?? 'owned';
    const owned = state.garments.filter(g => g.wardrobe_status === 'owned');
    const wishlist = state.garments.filter(g => g.wardrobe_status === 'wishlist');
    const shoesCount = owned.filter(g => g.category === 'footwear').length;

    const colorFreq = new Map<string, number>();
    for (const g of owned) {
      colorFreq.set(g.color_primary, (colorFreq.get(g.color_primary) ?? 0) + 1);
    }
    const topColors = [...colorFreq.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([color, count]) => ({ color, count }));

    const listed =
      filterStatus === 'all'
        ? state.garments
        : state.garments.filter(g => g.wardrobe_status === filterStatus);

    const updatedDate = (state.updated_at || this.now()).slice(0, 10);
    const colorSummary = topColors.map(c => `${c.color}:${c.count}`).join(', ') || 'none';
    const header = `# DayWear Wardrobe Index | owned:${owned.length} | wishlist:${wishlist.length} | shoes:${shoesCount} | top_colors:${colorSummary} | updated:${updatedDate}`;
    const legend = `id | name | cat/role | warmth | temp °F | formality | color | fit | pref | cond | status`;
    const rows = listed.map(g =>
      [
        g.id,
        g.name,
        `${g.category}/${g.layer_role}`,
        `W${g.warmth}`,
        `${g.temp_min_f}-${g.temp_max_f}°F`,
        g.formality,
        g.color_primary,
        g.fit,
        g.preference,
        g.condition,
        `${g.wardrobe_status}/${g.laundry_status}${g.packed_in ? `@${g.packed_in}` : ''}`,
      ].join(' | '),
    );

    const indexText = [header, legend, ...rows].join('\n');
    return {
      index_text: indexText,
      bytes: Buffer.byteLength(indexText, 'utf8'),
      owned_count: owned.length,
      wishlist_count: wishlist.length,
      shoes_count: shoesCount,
      top_colors: topColors,
      updated_at: state.updated_at,
    };
  }

  // 2. search_items
  async searchItems(
    accountId: string,
    filters: {
      wardrobe_status?: PlatformWardrobeStatus;
      category?: GarmentCategory;
      layer_role?: LayerRole;
      warmth_min?: number;
      warmth_max?: number;
      temp_f?: number;
      weather?: WeatherTag;
      formality?: Formality;
      color?: string;
      preference?: OwnerPreference;
      condition?: GarmentCondition;
      laundry_status?: LaundryStatus;
      location?: GarmentLocation;
      packed_in?: string;
      query?: string;
      limit?: number;
      offset?: number;
    } = {},
  ): Promise<{ items: GarmentRecord[]; total: number; revision: number }> {
    const state = await this.store.load(accountId);
    const terms = (filters.query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);

    const matched = state.garments.filter(g => {
      if (filters.wardrobe_status && g.wardrobe_status !== filters.wardrobe_status) return false;
      if (filters.category && g.category !== filters.category) return false;
      if (filters.layer_role && g.layer_role !== filters.layer_role) return false;
      if (filters.warmth_min !== undefined && g.warmth < filters.warmth_min) return false;
      if (filters.warmth_max !== undefined && g.warmth > filters.warmth_max) return false;
      if (filters.temp_f !== undefined && (filters.temp_f < g.temp_min_f || filters.temp_f > g.temp_max_f)) {
        return false;
      }
      if (filters.weather && !g.weather_ok.includes(filters.weather)) return false;
      if (filters.formality && g.formality !== filters.formality) return false;
      if (filters.color) {
        const target = filters.color.toLowerCase();
        const colors = [g.color_primary, ...g.color_secondary].map(c => c.toLowerCase());
        if (!colors.some(c => c.includes(target))) return false;
      }
      if (filters.preference && g.preference !== filters.preference) return false;
      if (filters.condition && g.condition !== filters.condition) return false;
      if (filters.laundry_status && g.laundry_status !== filters.laundry_status) return false;
      if (filters.location && g.location !== filters.location) return false;
      if (filters.packed_in && g.packed_in !== filters.packed_in) return false;
      if (terms.length > 0) {
        const hay = [
          g.id,
          g.name,
          g.brand,
          g.category,
          g.subtype,
          g.color_primary,
          ...g.color_secondary,
          g.material,
          g.size,
          g.condition_notes,
          g.catalogDescription ?? '',
          g.catalogFitNote ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!terms.every(t => hay.includes(t))) return false;
      }
      return true;
    });

    const offset = Math.max(0, filters.offset ?? 0);
    const limit = Math.max(1, Math.min(200, filters.limit ?? 100));
    return {
      items: matched.slice(offset, offset + limit).map(item => sanitizeCommercePrice(item)),
      total: matched.length,
      revision: state.revision,
    };
  }

  // 3. get_item
  async getItem(accountId: string, itemId: string): Promise<{
    item: GarmentRecord;
    uncertain_fields: { field: string; value: unknown; confidence: number }[];
    revision: number;
  }> {
    const state = await this.store.load(accountId);
    const item = state.garments.find(g => g.id === itemId);
    if (!item) throw new Error(`Garment not found: ${itemId}`);
    return {
      item: sanitizeCommercePrice(item),
      uncertain_fields: getUncertainFields(item),
      revision: state.revision,
    };
  }

  // 4. get_item_image
  async getItemImage(
    accountId: string,
    itemId: string,
    options: { kind?: 'cutout' | 'back_cutout' | 'original'; view?: string; include_base64?: boolean } = {},
  ): Promise<{
    item_id: string;
    name: string;
    category: GarmentCategory;
    color_primary: string;
    brand: string;
    wardrobe_status: PlatformWardrobeStatus;
    kind: string;
    url: string | null;
    resolved_url: string | null;
    product_url: string | null;
    external_image_url: string | null;
    is_ai_cutout: boolean;
    available_views: string[];
    image_available: boolean;
    file_available: boolean;
    degraded: boolean;
    warning?: string;
    mime_type?: string;
    base64?: string;
    data_uri?: string;
  }> {
    const state = await this.store.load(accountId);
    const item = state.garments.find(g => g.id === itemId);
    if (!item) throw new Error(`Garment not found: ${itemId}`);

    const kind = options.kind ?? 'cutout';
    let url: string | null = null;
    let isAiCutout = true;

    if (options.view && item.views[options.view]) {
      url = item.views[options.view];
      isAiCutout = true;
    } else if (kind === 'original') {
      url = item.photo_url;
      isAiCutout = false;
    } else if (kind === 'back_cutout') {
      url = item.back_cutout_url;
      isAiCutout = true;
    } else {
      url = item.cutout_url ?? item.photo_url;
      isAiCutout = Boolean(item.cutout_url);
    }

    const isHttpUrl = Boolean(url && (url.startsWith('http://') || url.startsWith('https://')));
    const isPublicStaticUrl = Boolean(url && url.startsWith('/'));
    const retailerSourceUrl =
      item.retailerImages?.find(img => img.sourceImageUrl && /^https?:\/\//.test(img.sourceImageUrl))
        ?.sourceImageUrl ?? null;
    const externalImageUrl = isHttpUrl ? url : retailerSourceUrl;

    let fileAvailable = false;
    let base64: string | undefined;
    let mimeType: string | undefined;

    if (url && !isHttpUrl && !url.startsWith('asset:')) {
      const candidates = [
        path.join(this.repoRoot, 'public', url.replace(/^\//, '')),
        path.join(this.repoRoot, url),
      ];
      const rootResolved = path.resolve(this.repoRoot);
      for (const candidate of candidates) {
        const resolved = path.resolve(candidate);
        if (!resolved.startsWith(rootResolved + path.sep)) continue;
        try {
          if (options.include_base64) {
            const bytes = await readFile(resolved);
            const ext = path.extname(resolved).toLowerCase();
            mimeType =
              ext === '.webp'
                ? 'image/webp'
                : ext === '.jpg' || ext === '.jpeg'
                  ? 'image/jpeg'
                  : 'image/png';
            base64 = bytes.toString('base64');
            fileAvailable = true;
            break;
          } else {
            await access(resolved);
            fileAvailable = true;
            break;
          }
        } catch {
          // Try next path
        }
      }
    }

    const resolvedUrl = !url
      ? null
      : isHttpUrl
        ? url
        : isPublicStaticUrl
          ? `${this.appOrigin}${url}`
          : null;

    let imageAvailable = false;
    let degraded = false;
    let warning: string | undefined;

    if (!url) {
      imageAvailable = false;
      degraded = true;
      warning =
        kind === 'original'
          ? 'No original source photo URL is stored in the catalog for this item; returning garment metadata only.'
          : 'Requested image view is not recorded for this item; returning garment metadata only.';
    } else if (isHttpUrl) {
      imageAvailable = true;
      if (options.include_base64) {
        degraded = true;
        warning = 'Base64 payload is only available for local files; fetch resolved_url directly.';
      }
    } else if (isPublicStaticUrl) {
      imageAvailable = true;
      if (options.include_base64 && !fileAvailable) {
        degraded = true;
        warning =
          'Local image file is unavailable in this serverless runtime; omitted base64 payload and returned metadata plus public resolved_url.';
      }
    } else if (fileAvailable) {
      imageAvailable = true;
    } else {
      imageAvailable = false;
      degraded = true;
      warning =
        'Garment image file is unavailable in this deployment; returning garment metadata and catalog image path only.';
    }

    return {
      item_id: item.id,
      name: item.name,
      category: item.category,
      color_primary: item.color_primary,
      brand: item.brand,
      wardrobe_status: item.wardrobe_status,
      kind: options.view ?? kind,
      url,
      resolved_url: resolvedUrl,
      product_url: item.product_url,
      external_image_url: externalImageUrl,
      is_ai_cutout: isAiCutout,
      available_views: Object.keys(item.views),
      image_available: imageAvailable,
      file_available: fileAvailable,
      degraded,
      ...(warning ? { warning } : {}),
      ...(base64 && mimeType
        ? { mime_type: mimeType, base64, data_uri: `data:${mimeType};base64,${base64}` }
        : {}),
    };
  }

  // 5. update_item (enforces Safety Invariant #1: owner-confirmed field protection; NEVER deletes)
  async updateItem(
    accountId: string,
    itemId: string,
    patch: Record<string, unknown>,
    options: { updated_by?: string; field_confidence?: Record<string, number> } = {},
  ): Promise<{
    item: GarmentRecord;
    applied_fields: string[];
    protected_fields: string[];
    revision: number;
  }> {
    const actor = options.updated_by?.trim() || 'agent:unknown';
    const state = await this.store.load(accountId);
    const index = state.garments.findIndex(g => g.id === itemId);
    if (index < 0) throw new Error(`Garment not found: ${itemId}`);

    const { updated, applied_fields, protected_fields } = applyGarmentPatch(
      state.garments[index],
      patch,
      actor,
      this.now(),
      options.field_confidence,
    );

    if (applied_fields.length > 0) {
      state.garments[index] = updated;
      const saved = await this.store.save(accountId, state);
      return {
        item: sanitizeCommercePrice(updated),
        applied_fields,
        protected_fields,
        revision: saved.revision,
      };
    }

    return {
      item: sanitizeCommercePrice(state.garments[index]),
      applied_fields,
      protected_fields,
      revision: state.revision,
    };
  }

  // 6. propose_items (pending owner review queue; never silently replaces owned items)
  async proposeItems(
    accountId: string,
    proposalsInput: {
      source_kind: 'photo' | 'video' | 'receipt' | 'url';
      source_url?: string | null;
      fetch_url?: boolean;
      rationale?: string;
      item?: Partial<GarmentRecord> & { name?: string };
    }[],
    proposedBy = 'agent:assistant',
    options: { fetch_url?: boolean } = {},
  ): Promise<{ proposals: ItemProposal[]; pending_count: number; revision: number }> {
    if (!Array.isArray(proposalsInput) || proposalsInput.length === 0) {
      throw new Error('Provide at least one item proposal.');
    }
    const state = await this.store.load(accountId);
    const nowIso = this.now();
    const created: ItemProposal[] = [];

    for (const entry of proposalsInput.slice(0, 20)) {
      const mergedItem: Partial<GarmentRecord> & { name?: string } = {
        ...(entry.item ?? {}),
      };
      const sourceUrl = typeof entry.source_url === 'string' ? entry.source_url.trim() : '';
      const shouldFetch =
        entry.source_kind === 'url' &&
        sourceUrl.length > 0 &&
        entry.fetch_url !== false &&
        options.fetch_url !== false;

      if (shouldFetch) {
        try {
          const page = await this.urlFetcher(sourceUrl);
          if (page.type.toLowerCase().includes('text/html')) {
            const parsed = parseProduct(page.body.toString('utf8'), page.url);
            if (!mergedItem.name?.trim() && parsed.name?.trim()) {
              mergedItem.name = parsed.name.trim();
            }
            if (!mergedItem.brand?.trim() && parsed.brand?.trim()) {
              mergedItem.brand = parsed.brand.trim();
            }
            if (!mergedItem.photo_url && parsed.imageUrls[0]) {
              mergedItem.photo_url = parsed.imageUrls[0];
            }
            if (!mergedItem.product_url) {
              mergedItem.product_url = parsed.sourceUrl || sourceUrl;
            }
            if (!mergedItem.color_primary?.trim() && parsed.color?.trim()) {
              mergedItem.color_primary = parsed.color.trim();
            }
            if (!mergedItem.material?.trim() && parsed.material?.trim()) {
              mergedItem.material = parsed.material.trim();
            }
            if (
              (mergedItem.price === undefined || mergedItem.price === null) &&
              parsed.price !== undefined
            ) {
              const numericPrice = Number.parseFloat(String(parsed.price).replace(/[^0-9.]/g, ''));
              if (Number.isFinite(numericPrice) && numericPrice >= 0) {
                mergedItem.price = numericPrice;
                mergedItem.currency = mergedItem.currency || parsed.currency || 'USD';
                mergedItem.price_checked_at = nowIso;
              }
            }
          }
        } catch {
          // Graceful fallback so offline/test runs or blocked retailers never fail proposal creation.
        }
      }

      if (!mergedItem.product_url && entry.source_kind === 'url' && sourceUrl) {
        mergedItem.product_url = sourceUrl;
      }

      if (!mergedItem.name?.trim()) {
        throw new Error('Proposed item must include a name.');
      }

      const sanitizedItem = sanitizeCommercePrice({
        ...mergedItem,
        name: mergedItem.name.trim(),
      });

      created.push({
        id: `prop-${randomUUID().slice(0, 12)}`,
        status: 'pending',
        source_kind: entry.source_kind,
        source_url: sourceUrl || null,
        proposed_by: proposedBy,
        proposed_at: nowIso,
        reviewed_at: null,
        rationale: entry.rationale,
        item: sanitizedItem,
      });
    }

    state.proposals.push(...created);
    const saved = await this.store.save(accountId, state);
    return {
      proposals: created,
      pending_count: saved.proposals.filter(p => p.status === 'pending').length,
      revision: saved.revision,
    };
  }

  async listProposals(accountId: string, status?: 'pending' | 'approved' | 'rejected'): Promise<ItemProposal[]> {
    const state = await this.store.load(accountId);
    return status ? state.proposals.filter(p => p.status === status) : state.proposals;
  }

  async reviewProposal(
    accountId: string,
    proposalId: string,
    decision: 'approve' | 'reject',
  ): Promise<{ proposal: ItemProposal; added_item?: GarmentRecord; revision: number }> {
    const state = await this.store.load(accountId);
    const proposal = state.proposals.find(p => p.id === proposalId);
    if (!proposal) throw new Error(`Proposal not found: ${proposalId}`);
    const nowIso = this.now();
    proposal.status = decision === 'approve' ? 'approved' : 'rejected';
    proposal.reviewed_at = nowIso;

    let addedItem: GarmentRecord | undefined;
    if (decision === 'approve') {
      const base = enrichCatalogItem(
        {
          id: proposal.item.id || `owner-${randomUUID().slice(0, 10)}`,
          name: proposal.item.name,
          category: mapCategoryToUi(proposal.item.category ?? 'top', proposal.item.layer_role),
          subtype: proposal.item.subtype || proposal.item.name,
          color: proposal.item.color_primary || 'Black',
          material: proposal.item.material || 'Not confirmed',
          brand: proposal.item.brand,
          size: proposal.item.size,
          wardrobeStatus: proposal.item.wardrobe_status === 'wishlist' ? 'wishlist' : 'owned',
          source: proposal.source_kind === 'url' ? 'link' : proposal.source_kind === 'video' ? 'video' : 'photo',
          sourceUrl: proposal.source_url ?? proposal.item.product_url ?? undefined,
          image: proposal.item.cutout_url ?? proposal.item.photo_url ?? undefined,
          price: proposal.item.price ?? undefined,
          currency: proposal.item.currency ?? undefined,
          retrievedAt: proposal.item.price_checked_at ?? undefined,
        },
        { nowIso, updatedBy: 'owner' },
      );
      addedItem = {
        ...base,
        ...proposal.item,
        id: base.id,
        updated_by: 'owner',
        updated_at: nowIso,
      };
      addedItem = sanitizeCommercePrice(addedItem);
      state.garments.push(addedItem);
    }

    const saved = await this.store.save(accountId, state);
    return { proposal, added_item: addedItem, revision: saved.revision };
  }

  // 7. get_style_profile / update_style_profile
  async getStyleProfile(accountId: string): Promise<{ style_profile: StyleProfile; revision: number }> {
    const state = await this.store.load(accountId);
    return {
      style_profile: enforceStyleProfileSafety(state.style_profile),
      revision: state.revision,
    };
  }

  async updateStyleProfile(
    accountId: string,
    patch: Partial<StyleProfile>,
    updatedBy = 'owner',
  ): Promise<{ style_profile: StyleProfile; revision: number }> {
    const state = await this.store.load(accountId);
    const merged: StyleProfile = enforceStyleProfileSafety({
      ...state.style_profile,
      ...patch,
      fit_preferences: {
        ...state.style_profile.fit_preferences,
        ...(patch.fit_preferences ?? {}),
      },
      budget_bands: {
        ...state.style_profile.budget_bands,
        ...(patch.budget_bands ?? {}),
      },
      shopping_rules: {
        ...state.style_profile.shopping_rules,
        ...(patch.shopping_rules ?? {}),
        auto_purchase: false,
        require_owner_approval: true,
      },
      updated_by: updatedBy,
      updated_at: this.now(),
    });
    state.style_profile = merged;
    const saved = await this.store.save(accountId, state);
    return { style_profile: saved.style_profile, revision: saved.revision };
  }

  // 8. list_outfits / get_outfit
  async listOutfits(
    accountId: string,
    filters: {
      status?: OutfitStatus;
      created_by?: string;
      occasion?: string;
      place?: string;
    } = {},
  ): Promise<{ outfits: OutfitRecord[]; total: number; revision: number }> {
    const state = await this.store.load(accountId);
    const filtered = state.outfits.filter(o => {
      if (filters.status && o.status !== filters.status) return false;
      if (filters.created_by && o.created_by !== filters.created_by) return false;
      if (
        filters.occasion &&
        !(o.context?.occasion ?? []).some(occ => occ.toLowerCase().includes(filters.occasion!.toLowerCase()))
      ) {
        return false;
      }
      if (
        filters.place &&
        !(o.context?.place ?? '').toLowerCase().includes(filters.place.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
    return { outfits: filtered, total: filtered.length, revision: state.revision };
  }

  async getOutfit(accountId: string, outfitId: string): Promise<{
    outfit: OutfitRecord;
    items: GarmentRecord[];
    revision: number;
  }> {
    const state = await this.store.load(accountId);
    const outfit = state.outfits.find(o => o.id === outfitId);
    if (!outfit) throw new Error(`Outfit not found: ${outfitId}`);
    const byId = new Map(state.garments.map(g => [g.id, g]));
    const items = outfit.itemIds
      .map(id => byId.get(id))
      .filter((g): g is GarmentRecord => Boolean(g));
    return { outfit, items, revision: state.revision };
  }

  // 9. create_outfit / update_outfit
  async createOutfit(
    accountId: string,
    input: {
      id?: string;
      name: string;
      note?: string;
      itemIds?: string[];
      slots?: OutfitSlots;
      context?: OutfitContext;
      rationale?: string;
      warnings?: string[];
      gap_candidates?: GapCandidate[];
      layout?: OutfitLayout;
      status?: OutfitStatus;
      favorite?: boolean;
      rating?: number | null;
      created_by?: string;
    },
  ): Promise<{ id: string; app_url: string; flatlay_url: string; outfit: OutfitRecord; revision: number }> {
    if (!input.name?.trim()) throw new Error('Outfit name is required.');
    const state = await this.store.load(accountId);
    const byId = new Map(state.garments.map(g => [g.id, g]));

    const idSet = new Set<string>(input.itemIds ?? []);
    if (input.slots) {
      for (const k of ['base', 'mid', 'outer', 'bottom', 'footwear'] as const) {
        const slot = input.slots[k];
        if (slot && slot.source === 'owned') idSet.add(slot.item_id);
      }
      for (const acc of input.slots.accessories ?? []) {
        if (acc.source === 'owned') idSet.add(acc.item_id);
      }
    }
    const itemIds = [...idSet];
    const resolvedGarments = itemIds.map(pid => {
      const found = byId.get(pid);
      if (!found) throw new Error(`Unknown piece ID in outfit: ${pid}`);
      return found;
    });

    const slots = input.slots && Object.keys(input.slots).length > 0
      ? input.slots
      : inferSlotsFromGarments(resolvedGarments);
    const context = input.context ?? {};
    const autoWarnings = computeSlotWarnings(slots, context, byId);
    const warnings = [...new Set([...(input.warnings ?? []), ...autoWarnings])];

    const id = input.id?.trim() || `outfit-${randomUUID().slice(0, 12)}`;
    const nowIso = this.now();
    const createdBy = input.created_by?.trim() || 'agent:stylist';
    const outfit: OutfitRecord = {
      id,
      name: input.name.trim(),
      note: input.note?.trim() ?? '',
      itemIds,
      created_by: createdBy,
      created_at: nowIso,
      updated_at: nowIso,
      slots,
      context,
      rationale: input.rationale?.trim() ?? '',
      warnings,
      gap_candidates: (input.gap_candidates ?? []).map(gc => ({
        ...gc,
        product: sanitizeCommercePrice(gc.product),
      })),
      flatlay_url: this.flatlayUrl(id),
      layout: input.layout ?? 'stacked',
      status: input.status ?? (createdBy === 'owner' ? 'saved' : 'proposed'),
      favorite: Boolean(input.favorite),
      rating: input.rating ?? null,
      feedback: [],
      app_url: this.appUrl(id),
    };

    state.outfits.push(outfit);
    for (const piece of resolvedGarments) {
      if (!piece.outfit_ids.includes(id)) piece.outfit_ids.push(id);
    }

    const saved = await this.store.save(accountId, state);
    return {
      id: outfit.id,
      app_url: outfit.app_url,
      flatlay_url: outfit.flatlay_url,
      outfit,
      revision: saved.revision,
    };
  }

  async updateOutfit(
    accountId: string,
    outfitId: string,
    patch: Partial<
      Pick<
        OutfitRecord,
        | 'name'
        | 'note'
        | 'itemIds'
        | 'slots'
        | 'context'
        | 'rationale'
        | 'warnings'
        | 'gap_candidates'
        | 'layout'
        | 'status'
        | 'favorite'
        | 'rating'
      >
    >,
  ): Promise<{ id: string; app_url: string; flatlay_url: string; outfit: OutfitRecord; revision: number }> {
    const state = await this.store.load(accountId);
    const index = state.outfits.findIndex(o => o.id === outfitId);
    if (index < 0) throw new Error(`Outfit not found: ${outfitId}`);

    const existing = state.outfits[index];
    const byId = new Map(state.garments.map(g => [g.id, g]));
    const nextItemIds = patch.itemIds ?? existing.itemIds;
    const resolved = nextItemIds.map(pid => {
      const found = byId.get(pid);
      if (!found) throw new Error(`Unknown piece ID in outfit: ${pid}`);
      return found;
    });

    const nextSlots = patch.slots ?? (patch.itemIds ? inferSlotsFromGarments(resolved) : existing.slots);
    const nextContext = patch.context ?? existing.context;
    const nextOutfit: OutfitRecord = {
      ...existing,
      ...patch,
      itemIds: nextItemIds,
      slots: nextSlots,
      context: nextContext,
      warnings: patch.warnings ?? computeSlotWarnings(nextSlots, nextContext, byId),
      updated_at: this.now(),
    };

    state.outfits[index] = nextOutfit;
    const saved = await this.store.save(accountId, state);
    return {
      id: nextOutfit.id,
      app_url: nextOutfit.app_url,
      flatlay_url: nextOutfit.flatlay_url,
      outfit: nextOutfit,
      revision: saved.revision,
    };
  }

  // 10. render_outfit
  async renderOutfit(
    accountId: string,
    input: {
      outfit_id?: string;
      item_ids?: string[];
      gap_candidates?: GapCandidate[];
      layout?: OutfitLayout;
      title?: string;
      occasion?: string;
      place?: string;
      weather?: {
        temp_f?: number;
        low_f?: number;
        high_f?: number;
        temp_min_f?: number;
        temp_max_f?: number;
        conditions?: string[];
      };
      include_svg?: boolean;
    },
  ): Promise<
    FlatlayRenderResult & {
      outfit_id?: string;
      flatlay_url?: string;
      open_url?: string;
      png_base64: string;
    }
  > {
    const state = await this.store.load(accountId);
    const byId = new Map(state.garments.map(g => [g.id, g]));

    let title = input.title ?? 'DayWear Fit';
    let layout: OutfitLayout = input.layout ?? 'stacked';
    let itemIds = input.item_ids ?? [];
    let gapCandidates = input.gap_candidates ?? [];
    let warnings: string[] = [];
    let outfitId: string | undefined;
    let occasion = input.occasion?.trim() || undefined;
    let place = input.place?.trim() || undefined;
    let weather = toTokenWeather(input.weather);

    if (input.outfit_id) {
      const outfit = state.outfits.find(o => o.id === input.outfit_id);
      if (!outfit) throw new Error(`Outfit not found: ${input.outfit_id}`);
      outfitId = outfit.id;
      title = input.title ?? outfit.name;
      layout = input.layout ?? outfit.layout ?? 'stacked';
      itemIds = outfit.itemIds;
      gapCandidates = [...outfit.gap_candidates, ...gapCandidates];
      warnings = outfit.warnings;
      if (!occasion && outfit.context?.occasion?.length) {
        occasion = outfit.context.occasion.join(', ');
      }
      if (!place && outfit.context?.place) {
        place = outfit.context.place;
      }
      if (!weather && outfit.context?.weather) {
        weather = toTokenWeather(outfit.context.weather);
      }
    }

    const ownedItems = itemIds
      .map(id => byId.get(id))
      .filter((g): g is GarmentRecord => Boolean(g));
    const renderItems = [
      ...ownedItems.map(g => garmentToRenderItem(g)),
      ...gapCandidates.map(gc => candidateToRenderItem(gc)),
    ];

    if (renderItems.length === 0) {
      throw new Error('Provide a valid outfit_id or at least one item_id / gap_candidate to render.');
    }

    const subtitleParts = [
      ...formatWeatherSubtitleParts(weather),
      place,
      occasion,
      `${renderItems.length} ${renderItems.length === 1 ? 'piece' : 'pieces'}`,
    ].filter(Boolean);
    const subtitle = subtitleParts.join(' · ');

    const rendered = await renderFlatlayPng({
      title,
      subtitle,
      layout,
      items: renderItems,
      warnings,
      repoRoot: this.repoRoot,
    });

    const openUrl = this.buildOpenUrl({
      accountId,
      itemIds: ownedItems.map(g => g.id),
      title,
      occasion,
      place,
      weather,
    });

    return {
      ...rendered,
      ...(outfitId ? { outfit_id: outfitId, flatlay_url: this.flatlayUrl(outfitId) } : {}),
      ...(openUrl ? { open_url: openUrl } : {}),
      png_base64: Buffer.from(rendered.png).toString('base64'),
    };
  }

  // 11. suggest_outfits
  async suggestOutfits(accountId: string, input: SuggestOutfitsInput) {
    const state = await this.store.load(accountId);
    const rawSuggestions = suggestOutfits(state.garments, state.style_profile, input);
    const suggestions = rawSuggestions.map(draft => {
      const openUrl = this.buildOpenUrl({
        accountId,
        itemIds: draft.itemIds,
        title: draft.name,
        occasion: input.occasion?.trim() || draft.context.occasion?.[0],
        place: input.place?.trim() || draft.context.place,
        weather: toTokenWeather(input.weather ?? draft.context.weather),
      });
      return {
        ...draft,
        ...(openUrl ? { open_url: openUrl } : {}),
      };
    });
    return {
      suggestions,
      count: suggestions.length,
      revision: state.revision,
    };
  }

  // Interactive outfit swap session (for /o/<token> and /outfit/<id>)
  async getOutfitSession(
    accountId: string,
    input: {
      tokenPayload?: OutfitTokenPayload;
      outfitId?: string;
      itemIds?: string[];
      title?: string;
      occasion?: string;
      place?: string;
      weather?: OutfitTokenWeather;
    } = {},
  ): Promise<OutfitSessionResponse> {
    const state = await this.store.load(accountId);
    const byId = new Map(state.garments.map(g => [g.id, g]));

    let title = input.title?.trim() || 'DayWear Fit';
    let occasion = input.occasion?.trim() || undefined;
    let place = input.place?.trim() || undefined;
    let weather = input.weather;
    let initialItemIds: string[] = [];
    let expiresAt: string | null = null;
    let outfitId: string | undefined;

    if (input.tokenPayload) {
      const p = input.tokenPayload;
      initialItemIds = [...p.itemIds];
      title = p.title?.trim() || 'DayWear Fit';
      occasion = p.occasion?.trim() || undefined;
      place = p.place?.trim() || undefined;
      weather = p.weather;
      expiresAt = new Date(p.exp * 1000).toISOString();
    } else if (input.outfitId) {
      const outfit = state.outfits.find(o => o.id === input.outfitId);
      if (!outfit) throw new Error(`Outfit not found: ${input.outfitId}`);
      outfitId = outfit.id;
      title = outfit.name;
      initialItemIds = [...outfit.itemIds];
      occasion = outfit.context?.occasion?.[0];
      place = outfit.context?.place;
      weather = toTokenWeather(outfit.context?.weather);
    } else if (input.itemIds?.length) {
      initialItemIds = [...input.itemIds];
    } else {
      throw new Error('Provide an outfit token or outfit_id.');
    }

    const toSessionGarment = (garment: GarmentRecord): OutfitSessionGarment => {
      const sanitized = sanitizeCommercePrice(garment);
      return {
        ...sanitized,
        resolved_photo_url: resolveDisplayPhotoUrl(sanitized),
        slot: classifySwapSlot(sanitized),
      };
    };

    const currentItems: OutfitSessionGarment[] = initialItemIds
      .map(id => byId.get(id))
      .filter((g): g is GarmentRecord => Boolean(g))
      .map(toSessionGarment);

    const weatherTags = normalizeConditionStringsToTags(weather?.conditions);
    const stylistWeather: SuggestOutfitsInput['weather'] = weather
      ? {
          temp_f: weather.temp_f,
          low_f: weather.low_f,
          high_f: weather.high_f,
          conditions: weatherTags.length ? weatherTags : undefined,
        }
      : undefined;
    const tempF = resolveSuggestTempF(stylistWeather);
    const effectiveConditions: WeatherTag[] = weatherTags.length
      ? weatherTags
      : tempF >= 78
        ? ['hot', 'sun']
        : tempF <= 42
          ? ['cold', 'wind']
          : ['mild'];
    const targetFormality = targetFormalityForOccasion(occasion || 'everyday');
    const preferredIds = new Set(initialItemIds);

    const slots: Record<SwapSlotKey, OutfitSessionCandidate[]> = {
      top: [],
      layer: [],
      bottom: [],
      footwear: [],
      accessory: [],
      headwear: [],
    };

    const ownedEligible = state.garments.filter(
      g =>
        g.wardrobe_status === 'owned' &&
        g.condition !== 'stained' &&
        g.condition !== 'damaged' &&
        g.preference !== 'disliked' &&
        g.laundry_status !== 'laundry',
    );

    for (const garment of ownedEligible) {
      const slot = classifySwapSlot(garment);
      const score = scoreItemForContext(
        garment,
        tempF,
        effectiveConditions,
        occasion || 'everyday',
        targetFormality,
        preferredIds,
        state.style_profile,
      );
      const { weather_fit, weather_fit_label } = evaluateGarmentWeatherFit(garment, stylistWeather);
      slots[slot].push({
        ...toSessionGarment(garment),
        score,
        weather_fit,
        weather_fit_label,
      });
    }

    for (const slotKey of SWAP_SLOTS) {
      slots[slotKey].sort(
        (a, b) =>
          Number(b.weather_fit) - Number(a.weather_fit) ||
          b.score - a.score ||
          a.id.localeCompare(b.id),
      );
    }

    return {
      session: {
        title,
        ...(occasion ? { occasion } : {}),
        ...(place ? { place } : {}),
        ...(weather ? { weather } : {}),
        initial_item_ids: currentItems.map(g => g.id),
        expires_at: expiresAt,
        ...(outfitId ? { outfit_id: outfitId } : {}),
      },
      current_items: currentItems,
      slots,
    };
  }

  /**
   * Model-hidden payload for the interactive outfit widget (MCP App resource):
   * the suggested looks plus weather-ranked owned alternatives per slot.
   */
  async buildOutfitWidget(
    accountId: string,
    input: {
      looks: WidgetLook[];
      occasion?: string;
      place?: string;
      weather?: {
        temp_f?: number;
        low_f?: number;
        high_f?: number;
        temp_min_f?: number;
        temp_max_f?: number;
        conditions?: string[];
      };
    },
  ): Promise<OutfitWidgetPayload | null> {
    const looks = input.looks.filter(look => look.item_ids.length > 0);
    if (!looks.length) return null;
    const itemIds = [...new Set(looks.flatMap(look => look.item_ids))];
    const session = await this.getOutfitSession(accountId, {
      itemIds,
      title: looks[0].title,
      occasion: input.occasion,
      place: input.place,
      weather: toTokenWeather(input.weather),
    });
    const payload = buildOutfitWidgetPayload(session, { origin: this.appOrigin, looks });
    return payload.looks.some(look => look.item_ids.length) ? payload : null;
  }

  async saveOutfitSession(
    accountId: string,
    input: {
      item_ids: string[];
      name?: string;
      occasion?: string;
      place?: string;
      weather?: {
        temp_f?: number;
        low_f?: number;
        high_f?: number;
        temp_min_f?: number;
        temp_max_f?: number;
        conditions?: string[];
      };
      notes?: string;
    },
    actor = 'owner',
  ) {
    if (!Array.isArray(input.item_ids) || input.item_ids.length === 0 || input.item_ids.length > 12) {
      throw new Error('item_ids must contain between 1 and 12 garment IDs.');
    }
    const cleanedIds = input.item_ids.map(id => (typeof id === 'string' ? id.trim() : '')).filter(Boolean);
    if (cleanedIds.length !== input.item_ids.length) {
      throw new Error('Every item_id must be a non-empty string.');
    }
    const weatherTags = normalizeConditionStringsToTags(input.weather?.conditions);
    const context: OutfitContext = {
      ...(input.occasion?.trim() ? { occasion: [input.occasion.trim()] } : {}),
      ...(input.place?.trim() ? { place: input.place.trim() } : {}),
      ...(input.weather
        ? {
            weather: {
              temp_f: input.weather.temp_f,
              temp_min_f: input.weather.temp_min_f ?? input.weather.low_f,
              temp_max_f: input.weather.temp_max_f ?? input.weather.high_f,
              ...(weatherTags.length ? { conditions: weatherTags } : {}),
            },
          }
        : {}),
    };
    const defaultName = input.place?.trim()
      ? `${input.occasion?.trim() || 'Saved Fit'} · ${input.place.trim()}`
      : input.occasion?.trim()
        ? `${input.occasion.trim()} Fit`
        : 'Saved DayWear Fit';

    const created = await this.createOutfit(accountId, {
      name: input.name?.trim() || defaultName,
      note: input.notes?.trim() || '',
      itemIds: cleanedIds,
      context,
      layout: 'stacked',
      status: 'saved',
      created_by: actor,
    });
    const openUrl = this.buildOpenUrl({
      accountId,
      itemIds: created.outfit.itemIds,
      title: created.outfit.name,
      occasion: input.occasion?.trim(),
      place: input.place?.trim(),
      weather: toTokenWeather(input.weather),
    });
    return {
      ...created,
      ...(openUrl ? { open_url: openUrl } : {}),
    };
  }

  // 12. build_pack_list
  async buildPackList(
    accountId: string,
    input: {
      name?: string;
      outfit_ids?: string[];
      bag_name?: string;
      mark_packed?: boolean;
      trip_days?: number;
      created_by?: string;
    },
  ): Promise<{ pack_list: PackListRecord; marked_packed_ids: string[]; revision: number }> {
    const state = await this.store.load(accountId);
    const selectedOutfits = input.outfit_ids?.length
      ? input.outfit_ids.map(oid => {
          const found = state.outfits.find(o => o.id === oid);
          if (!found) throw new Error(`Outfit not found for pack list: ${oid}`);
          return found;
        })
      : state.outfits;

    if (selectedOutfits.length === 0) {
      throw new Error('No outfits available to build a pack list.');
    }

    const nowIso = this.now();
    const actor = input.created_by?.trim() || 'agent:packer';
    const bagName = input.bag_name?.trim() || null;
    const packList = buildPackListData(selectedOutfits, state.garments, {
      id: `pack-${randomUUID().slice(0, 12)}`,
      name: input.name?.trim() || (bagName ? `Pack list for ${bagName}` : 'Trip Pack List'),
      bag_name: bagName,
      created_by: actor,
      nowIso,
      trip_days: input.trip_days,
    });

    const markedPackedIds: string[] = [];
    if (input.mark_packed && bagName) {
      const packedIds = new Set(packList.items.map(i => i.item_id));
      for (const garment of state.garments) {
        if (packedIds.has(garment.id)) {
          garment.location = 'bag';
          garment.packed_in = bagName;
          garment.updated_by = actor;
          garment.updated_at = nowIso;
          markedPackedIds.push(garment.id);
        }
      }
      for (const outfit of selectedOutfits) {
        if (outfit.status === 'saved' || outfit.status === 'proposed') {
          outfit.status = 'packed';
          outfit.updated_at = nowIso;
        }
      }
    }

    state.pack_lists.push(packList);
    const saved = await this.store.save(accountId, state);
    return {
      pack_list: packList,
      marked_packed_ids: markedPackedIds,
      revision: saved.revision,
    };
  }

  // 13. analyze_closet_gaps
  async analyzeClosetGaps(accountId: string) {
    const state = await this.store.load(accountId);
    const gaps = analyzeClosetGaps(state.garments, state.style_profile);
    return {
      gaps,
      owned_count: state.garments.filter(g => g.wardrobe_status === 'owned').length,
      revision: state.revision,
    };
  }

  // 14. find_products
  async findProducts(accountId: string, input: FindProductsInput = {}) {
    const state = await this.store.load(accountId);
    return findProducts(state.garments, state.style_profile, {
      ...input,
      nowIso: this.now(),
    });
  }

  // 15. score_product
  async scoreProduct(
    accountId: string,
    input: { product_id?: string; product?: Partial<ProductCandidate> & { name: string } },
  ) {
    const state = await this.store.load(accountId);
    const candidate = this.resolveProductCandidate(state.garments, input);
    const breakdown = scoreProduct(candidate, state.garments, state.style_profile);
    return {
      product: candidate,
      score: breakdown,
      revision: state.revision,
    };
  }

  // 16. preview_product_with_closet
  async previewProductWithCloset(
    accountId: string,
    input: {
      product_id?: string;
      product?: Partial<ProductCandidate> & { name: string };
      with_item_ids?: string[];
      layout?: OutfitLayout;
    },
  ) {
    const state = await this.store.load(accountId);
    const candidate = this.resolveProductCandidate(state.garments, input);
    const preview = await previewProductWithCloset(candidate, state.garments, state.style_profile, {
      with_item_ids: input.with_item_ids,
      layout: input.layout,
      repoRoot: this.repoRoot,
    });
    return {
      product: candidate,
      score: preview.score,
      paired_item_ids: preview.paired_items.map(p => p.id),
      paired_items: preview.paired_items.map(p => ({ id: p.id, name: p.name, category: p.category, color_primary: p.color_primary })),
      candidate: preview.candidate,
      mime_type: preview.render.mimeType,
      width: preview.render.width,
      height: preview.render.height,
      png: preview.render.png,
      png_base64: Buffer.from(preview.render.png).toString('base64'),
      svg: preview.render.svg,
      rendered_with_images: preview.render.renderedWithImages,
      placeholder_cards: preview.render.placeholderCards,
      missing_image_item_ids: preview.render.missingImageItemIds,
      ...(preview.render.warning ? { warning: preview.render.warning } : {}),
    };
  }

  private resolveProductCandidate(
    garments: GarmentRecord[],
    input: { product_id?: string; product?: Partial<ProductCandidate> & { name: string } },
  ): ProductCandidate {
    if (input.product_id) {
      const existing = garments.find(g => g.id === input.product_id);
      if (!existing) throw new Error(`Product not found in wardrobe/wishlist: ${input.product_id}`);
      return garmentToProductCandidate(existing);
    }
    if (!input.product?.name) {
      throw new Error('Provide either product_id or a product object with at least a name.');
    }
    const p = input.product;
    const enriched = enrichCatalogItem({
      id: p.id || `cand-${randomUUID().slice(0, 10)}`,
      name: p.name,
      category: mapCategoryToUi(p.category ?? 'top', p.layer_role),
      subtype: p.subtype || p.name,
      color: p.color_primary || 'black',
      material: p.material || 'Not confirmed',
      brand: p.brand,
      wardrobeStatus: 'wishlist',
      source: 'link',
      sourceUrl: p.product_url ?? undefined,
      image: p.image_url ?? undefined,
      price: p.price ?? undefined,
      currency: p.currency ?? undefined,
      retrievedAt: p.price_checked_at ?? undefined,
    });
    return sanitizeCommercePrice({
      ...garmentToProductCandidate(enriched),
      ...p,
      id: p.id || enriched.id,
      price: p.price_checked_at ? (p.price ?? null) : null,
      currency: p.price_checked_at ? (p.currency ?? 'USD') : null,
      price_checked_at: p.price_checked_at ?? null,
    });
  }

  // 17a. add_wishlist_item (NEVER auto-purchases)
  async addWishlistItem(
    accountId: string,
    input: {
      id?: string;
      name: string;
      brand?: string;
      category?: GarmentCategory;
      subtype?: string;
      color_primary?: string;
      material?: string;
      size?: string;
      product_url?: string | null;
      image_url?: string | null;
      price?: number | null;
      currency?: string | null;
      price_checked_at?: string | null;
      added_by?: string;
    },
  ): Promise<{ item: GarmentRecord; already_exists: boolean; revision: number }> {
    if (!input.name?.trim()) throw new Error('Wishlist item name is required.');
    const state = await this.store.load(accountId);
    const nowIso = this.now();
    const actor = input.added_by?.trim() || 'agent:shopper';

    if (input.id) {
      const existing = state.garments.find(g => g.id === input.id);
      if (existing) {
        return { item: sanitizeCommercePrice(existing), already_exists: true, revision: state.revision };
      }
    }

    const raw: RawCatalogItem = {
      id: input.id?.trim() || `wish-${randomUUID().slice(0, 10)}`,
      name: input.name.trim(),
      brand: input.brand?.trim() || '',
      category: mapCategoryToUi(input.category ?? 'top'),
      subtype: input.subtype?.trim() || input.name.trim(),
      color: input.color_primary?.trim() || 'Black',
      material: input.material?.trim() || 'Not confirmed',
      size: input.size?.trim() || '',
      source: 'link',
      wardrobeStatus: 'wishlist',
      sourceUrl: input.product_url ?? undefined,
      image: input.image_url ?? undefined,
      price: input.price ?? undefined,
      currency: input.currency ?? undefined,
      retrievedAt: input.price_checked_at ?? undefined,
    };

    const enriched = sanitizeCommercePrice({
      ...enrichCatalogItem(raw, { nowIso, updatedBy: actor }),
      ...(input.category ? { category: input.category, ui_category: mapCategoryToUi(input.category) } : {}),
      wardrobe_status: 'wishlist' as const,
      product_url: input.product_url ?? null,
    });

    state.garments.push(enriched);
    const saved = await this.store.save(accountId, state);
    return { item: enriched, already_exists: false, revision: saved.revision };
  }

  // 17b. mark_purchased (promotes Wishlist piece to Owned Closet; NEVER auto-purchases)
  async markPurchased(
    accountId: string,
    itemId: string,
    options: { size?: string; purchased_at?: string; actor?: string } = {},
  ): Promise<{ item: GarmentRecord; promoted: boolean; revision: number }> {
    const state = await this.store.load(accountId);
    const index = state.garments.findIndex(g => g.id === itemId);
    if (index < 0) throw new Error(`Wishlist item not found: ${itemId}`);

    const nowIso = this.now();
    const actor = options.actor?.trim() || 'owner';
    const item = state.garments[index];
    const promoted = item.wardrobe_status !== 'owned';
    item.wardrobe_status = 'owned';
    item.condition = 'new';
    item.laundry_status = 'clean';
    item.location = 'closet';
    if (options.size?.trim()) {
      item.size = options.size.trim();
      item.field_confidence.size = 1;
      if (!item.owner_confirmed_fields.includes('size')) item.owner_confirmed_fields.push('size');
    }
    item.evidence.push({
      kind: 'owner',
      source: 'mark_purchased',
      note: 'Promoted from wishlist to owned closet after owner purchase.',
      observed_at: options.purchased_at ?? nowIso,
    });
    item.updated_by = actor;
    item.updated_at = nowIso;

    const saved = await this.store.save(accountId, state);
    return { item: sanitizeCommercePrice(item), promoted, revision: saved.revision };
  }

  // 18. log_wear_or_packing
  async logWearOrPacking(
    accountId: string,
    input: {
      event_type: WearEventType;
      item_ids?: string[];
      outfit_id?: string | null;
      bag_name?: string | null;
      reason?: string;
      actor?: string;
    },
  ): Promise<{ event: WearOrPackingEvent; updated_items: string[]; updated_outfit?: OutfitRecord; revision: number }> {
    const state = await this.store.load(accountId);
    const nowIso = this.now();
    const actor = input.actor?.trim() || 'owner';
    const byId = new Map(state.garments.map(g => [g.id, g]));

    let outfit: OutfitRecord | undefined;
    const itemIdSet = new Set<string>(input.item_ids ?? []);
    if (input.outfit_id) {
      outfit = state.outfits.find(o => o.id === input.outfit_id);
      if (!outfit) throw new Error(`Outfit not found: ${input.outfit_id}`);
      if (itemIdSet.size === 0) {
        for (const id of outfit.itemIds) itemIdSet.add(id);
      }
    }

    const updatedItems: string[] = [];
    for (const id of itemIdSet) {
      const piece = byId.get(id);
      if (!piece) throw new Error(`Garment not found: ${id}`);
      if (input.event_type === 'worn') {
        piece.wear_count = (piece.wear_count ?? 0) + 1;
        piece.last_worn_at = nowIso;
        piece.laundry_status = 'worn';
      } else if (input.event_type === 'packed') {
        piece.location = 'bag';
        piece.packed_in = input.bag_name?.trim() || 'carry-on';
      } else if (input.event_type === 'liked') {
        if (piece.preference === 'neutral') piece.preference = 'liked';
      }
      piece.updated_at = nowIso;
      updatedItems.push(id);
    }

    if (outfit) {
      if (input.event_type === 'worn') {
        outfit.status = 'worn';
      } else if (input.event_type === 'packed') {
        outfit.status = 'packed';
      } else if (
        input.event_type === 'liked' ||
        input.event_type === 'rejected' ||
        input.event_type === 'swapped'
      ) {
        outfit.feedback.push({
          verdict: input.event_type,
          reason: input.reason,
          at: nowIso,
        });
        if (input.event_type === 'liked' && outfit.status === 'proposed') {
          outfit.status = 'saved';
          outfit.favorite = true;
        }
      }
      outfit.updated_at = nowIso;
    }

    const event: WearOrPackingEvent = {
      id: `evt-${randomUUID().slice(0, 12)}`,
      event_type: input.event_type,
      item_ids: [...itemIdSet],
      outfit_id: outfit?.id ?? null,
      bag_name: input.bag_name ?? null,
      reason: input.reason,
      actor,
      at: nowIso,
    };
    state.events.push(event);
    const saved = await this.store.save(accountId, state);
    return {
      event,
      updated_items: updatedItems,
      updated_outfit: outfit,
      revision: saved.revision,
    };
  }
}
