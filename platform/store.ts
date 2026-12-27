import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { CloudStore } from '../cloud/handler.js';
import {
  enrichCatalogItem,
  migrateCatalogs,
  seedStyleProfile,
  seedTripOutfits,
  type RawCatalogItem,
} from './enrichment.js';
import {
  type GarmentRecord,
  type OutfitRecord,
  type PlatformState,
  enforceStyleProfileSafety,
  sanitizeCommercePrice,
} from './schema.js';
import { getBundledOwnedCatalog, getBundledWishlistCatalog } from './seed-catalogs.js';

export interface PlatformStore {
  load(accountId: string): Promise<PlatformState>;
  save(accountId: string, state: PlatformState): Promise<PlatformState>;
}

export interface LocalStoreOptions {
  filePath?: string | null;
  repoRoot?: string;
  seedFromCatalogs?: boolean;
  seedTripOutfits?: boolean;
  now?: () => string;
}

const defaultNow = () => new Date().toISOString();

export async function loadSeedCatalogs(_repoRoot = process.cwd()): Promise<{
  owned: RawCatalogItem[];
  wishlist: RawCatalogItem[];
}> {
  return {
    owned: getBundledOwnedCatalog(),
    wishlist: getBundledWishlistCatalog(),
  };
}

export async function createSeededPlatformState(
  accountId: string,
  options: { repoRoot?: string; seedFromCatalogs?: boolean; seedTripOutfits?: boolean; nowIso?: string } = {},
): Promise<PlatformState> {
  const nowIso = options.nowIso ?? defaultNow();
  if (options.seedFromCatalogs === false) {
    return {
      account_id: accountId,
      revision: 1,
      updated_at: nowIso,
      garments: [],
      style_profile: seedStyleProfile([], nowIso),
      outfits: [],
      proposals: [],
      events: [],
      pack_lists: [],
    };
  }
  const { owned, wishlist } = await loadSeedCatalogs(options.repoRoot);
  const migrated = migrateCatalogs(owned, wishlist, nowIso);
  const outfits = options.seedTripOutfits ? seedTripOutfits(migrated.garments, nowIso) : [];
  if (outfits.length > 0) {
    const byId = new Map(migrated.garments.map(g => [g.id, g]));
    for (const outfit of outfits) {
      for (const pieceId of outfit.itemIds) {
        const piece = byId.get(pieceId);
        if (piece && !piece.outfit_ids.includes(outfit.id)) {
          piece.outfit_ids.push(outfit.id);
        }
      }
    }
  }
  return {
    account_id: accountId,
    revision: 1,
    updated_at: nowIso,
    garments: migrated.garments,
    style_profile: migrated.style_profile,
    outfits,
    proposals: [],
    events: [],
    pack_lists: [],
  };
}

/**
 * Local JSON file or pure in-memory store fallback.
 * Works out of the box with zero external credentials.
 */
export class LocalPlatformStore implements PlatformStore {
  private readonly accounts = new Map<string, PlatformState>();
  private readonly filePath: string | null;
  private readonly repoRoot: string;
  private readonly seedFromCatalogs: boolean;
  private readonly shouldSeedTripOutfits: boolean;
  private readonly now: () => string;
  private hydratedFromDisk = false;

  constructor(options: LocalStoreOptions = {}) {
    this.filePath = options.filePath ?? null;
    this.repoRoot = options.repoRoot ?? process.cwd();
    this.seedFromCatalogs = options.seedFromCatalogs ?? true;
    this.shouldSeedTripOutfits = options.seedTripOutfits ?? false;
    this.now = options.now ?? defaultNow;
  }

  private async hydrate(): Promise<void> {
    if (this.hydratedFromDisk || !this.filePath) return;
    this.hydratedFromDisk = true;
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, PlatformState>;
      if (parsed && typeof parsed === 'object') {
        for (const [accountId, state] of Object.entries(parsed)) {
          this.accounts.set(accountId, state);
        }
      }
    } catch {
      // Fresh store; will seed on first load.
    }
  }

  private async persist(): Promise<void> {
    if (!this.filePath) return;
    await mkdir(path.dirname(this.filePath), { recursive: true });
    const serialized = JSON.stringify(Object.fromEntries(this.accounts.entries()), null, 2);
    await writeFile(this.filePath, serialized, 'utf8');
  }

  async load(accountId: string): Promise<PlatformState> {
    await this.hydrate();
    let existing = this.accounts.get(accountId);
    if (!existing) {
      existing = await createSeededPlatformState(accountId, {
        repoRoot: this.repoRoot,
        seedFromCatalogs: this.seedFromCatalogs,
        seedTripOutfits: this.shouldSeedTripOutfits,
        nowIso: this.now(),
      });
      this.accounts.set(accountId, existing);
      await this.persist();
    }
    return structuredClone(existing);
  }

  async save(accountId: string, state: PlatformState): Promise<PlatformState> {
    await this.hydrate();
    const next: PlatformState = {
      ...structuredClone(state),
      account_id: accountId,
      revision: (state.revision ?? 0) + 1,
      updated_at: this.now(),
      style_profile: enforceStyleProfileSafety(state.style_profile),
    };
    this.accounts.set(accountId, next);
    await this.persist();
    return structuredClone(next);
  }
}

/**
 * Supabase Postgres adapter using @supabase/supabase-js when SUPABASE_URL + key are configured.
 */
export class SupabasePlatformStore implements PlatformStore {
  private readonly client: SupabaseClient;
  private readonly now: () => string;

  constructor(options: {
    url?: string;
    key?: string;
    client?: SupabaseClient;
    repoRoot?: string;
    now?: () => string;
  }) {
    if (options.client) {
      this.client = options.client;
    } else {
      if (!options.url || !options.key) {
        throw new Error('SupabasePlatformStore requires url and key (or an explicit client).');
      }
      this.client = createClient(options.url, options.key, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
    }
    this.now = options.now ?? defaultNow;
  }

  /**
   * Loads account state directly from Supabase.
   * Never seeds or overwrites an existing (or empty) Supabase account with demo data.
   */
  async load(accountId: string): Promise<PlatformState> {
    const [garmentsRes, profileRes, outfitsRes, proposalsRes, eventsRes, packListsRes] =
      await Promise.all([
        this.client.from('daywear_garments').select('*').eq('account_id', accountId),
        this.client.from('daywear_style_profiles').select('*').eq('account_id', accountId).maybeSingle(),
        this.client.from('daywear_outfits').select('*').eq('account_id', accountId),
        this.client.from('daywear_item_proposals').select('*').eq('account_id', accountId),
        this.client.from('daywear_wear_events').select('*').eq('account_id', accountId),
        this.client.from('daywear_pack_lists').select('*').eq('account_id', accountId),
      ]);

    const firstError =
      garmentsRes.error ||
      profileRes.error ||
      outfitsRes.error ||
      proposalsRes.error ||
      eventsRes.error ||
      packListsRes.error;
    if (firstError) throw new Error(`Supabase load failed: ${firstError.message}`);

    const garments: GarmentRecord[] = (garmentsRes.data ?? []).map((row: Record<string, unknown>) => {
      const legacy = (row.legacy_metadata as Record<string, unknown> | undefined) ?? {};
      const { account_id: _a, legacy_metadata: _l, ...rest } = row;
      return sanitizeCommercePrice({
        ...legacy,
        ...rest,
        warmth: Number(rest.warmth ?? 2),
        temp_min_f: Number(rest.temp_min_f ?? 50),
        temp_max_f: Number(rest.temp_max_f ?? 80),
        quantity: Number(rest.quantity ?? 1),
        wear_count: Number(rest.wear_count ?? 0),
        price: rest.price !== null && rest.price !== undefined ? Number(rest.price) : null,
      } as GarmentRecord);
    });

    const styleProfile = profileRes.data?.profile
      ? enforceStyleProfileSafety(profileRes.data.profile)
      : seedStyleProfile(garments, this.now());

    const outfits: OutfitRecord[] = (outfitsRes.data ?? []).map((row: Record<string, unknown>) => ({
      id: String(row.id),
      name: String(row.name),
      note: String(row.note ?? ''),
      itemIds: (row.item_ids as string[]) ?? [],
      created_by: String(row.created_by ?? 'owner'),
      created_at: String(row.created_at ?? this.now()),
      updated_at: String(row.updated_at ?? this.now()),
      slots: (row.slots as OutfitRecord['slots']) ?? {},
      context: (row.context as OutfitRecord['context']) ?? {},
      rationale: String(row.rationale ?? ''),
      warnings: (row.warnings as string[]) ?? [],
      gap_candidates: (row.gap_candidates as OutfitRecord['gap_candidates']) ?? [],
      flatlay_url: String(row.flatlay_url ?? ''),
      layout: (row.layout as OutfitRecord['layout']) ?? 'classic',
      status: (row.status as OutfitRecord['status']) ?? 'saved',
      favorite: Boolean(row.favorite),
      rating: row.rating !== null && row.rating !== undefined ? Number(row.rating) : null,
      feedback: (row.feedback as OutfitRecord['feedback']) ?? [],
      app_url: String(row.app_url ?? ''),
    }));

    return {
      account_id: accountId,
      revision: 1,
      updated_at: this.now(),
      garments,
      style_profile: styleProfile,
      outfits,
      proposals: (proposalsRes.data ?? []).map(({ account_id: _a, ...rest }) => rest) as PlatformState['proposals'],
      events: (eventsRes.data ?? []).map(({ account_id: _a, ...rest }) => rest) as PlatformState['events'],
      pack_lists: (packListsRes.data ?? []).map(({ account_id: _a, ...rest }: Record<string, unknown>) => ({
        ...rest,
        total_unique_items: Number(rest.total_unique_items ?? 0),
        total_outfit_slots: Number(rest.total_outfit_slots ?? 0),
        reuse_ratio: Number(rest.reuse_ratio ?? 1),
      })) as PlatformState['pack_lists'],
    };
  }

  async save(accountId: string, state: PlatformState): Promise<PlatformState> {
    const nowIso = this.now();
    const safeProfile = enforceStyleProfileSafety(state.style_profile);

    if (state.garments.length > 0) {
      const garmentRows = state.garments.map(raw => {
        const g = sanitizeCommercePrice(raw);
        return {
          account_id: accountId,
          id: g.id,
          name: g.name,
          wardrobe_status: g.wardrobe_status,
          category: g.category,
          ui_category: g.ui_category,
          subtype: g.subtype,
          layer_role: g.layer_role,
          warmth: g.warmth,
          temp_min_f: g.temp_min_f,
          temp_max_f: g.temp_max_f,
          weather_ok: g.weather_ok,
          formality: g.formality,
          fit: g.fit,
          length: g.length,
          color_primary: g.color_primary,
          color_secondary: g.color_secondary,
          pattern: g.pattern,
          material: g.material,
          material_status: g.material_status,
          brand: g.brand,
          size: g.size,
          size_system: g.size_system,
          preference: g.preference,
          condition: g.condition,
          condition_notes: g.condition_notes,
          quantity: g.quantity,
          laundry_status: g.laundry_status,
          location: g.location,
          packed_in: g.packed_in,
          photo_url: g.photo_url,
          cutout_url: g.cutout_url,
          back_cutout_url: g.back_cutout_url,
          views: g.views,
          product_url: g.product_url,
          price: g.price,
          currency: g.currency,
          price_checked_at: g.price_checked_at,
          field_confidence: g.field_confidence,
          owner_confirmed_fields: g.owner_confirmed_fields,
          evidence: g.evidence,
          wear_count: g.wear_count,
          last_worn_at: g.last_worn_at,
          outfit_ids: g.outfit_ids,
          legacy_metadata: {
            catalogDescription: g.catalogDescription,
            catalogFitNote: g.catalogFitNote,
            source: g.source,
            sourceView: g.sourceView,
            estimatedAngles: g.estimatedAngles,
            estimatedRotation16: g.estimatedRotation16,
            retailerImages: g.retailerImages,
            videoEvidence: g.videoEvidence,
          },
          updated_by: g.updated_by,
          updated_at: g.updated_at || nowIso,
        };
      });
      const { error } = await this.client
        .from('daywear_garments')
        .upsert(garmentRows, { onConflict: 'account_id,id' });
      if (error) throw new Error(`Supabase garment save failed: ${error.message}`);
    }

    const { error: profileError } = await this.client
      .from('daywear_style_profiles')
      .upsert(
        {
          account_id: accountId,
          profile: safeProfile,
          updated_by: safeProfile.updated_by,
          updated_at: nowIso,
        },
        { onConflict: 'account_id' },
      );
    if (profileError) throw new Error(`Supabase profile save failed: ${profileError.message}`);

    if (state.outfits.length > 0) {
      const outfitRows = state.outfits.map(o => ({
        account_id: accountId,
        id: o.id,
        name: o.name,
        note: o.note,
        item_ids: o.itemIds,
        created_by: o.created_by,
        created_at: o.created_at,
        updated_at: o.updated_at || nowIso,
        slots: o.slots,
        context: o.context,
        rationale: o.rationale,
        warnings: o.warnings,
        gap_candidates: o.gap_candidates,
        flatlay_url: o.flatlay_url,
        layout: o.layout,
        status: o.status,
        favorite: o.favorite,
        rating: o.rating,
        feedback: o.feedback,
        app_url: o.app_url,
      }));
      const { error } = await this.client
        .from('daywear_outfits')
        .upsert(outfitRows, { onConflict: 'account_id,id' });
      if (error) throw new Error(`Supabase outfit save failed: ${error.message}`);
    }

    if (state.proposals.length > 0) {
      const { error } = await this.client.from('daywear_item_proposals').upsert(
        state.proposals.map(p => ({
          account_id: accountId,
          id: p.id,
          status: p.status,
          source_kind: p.source_kind,
          source_url: p.source_url ?? null,
          proposed_by: p.proposed_by,
          proposed_at: p.proposed_at,
          reviewed_at: p.reviewed_at ?? null,
          rationale: p.rationale ?? null,
          item: p.item,
        })),
        { onConflict: 'account_id,id' },
      );
      if (error) throw new Error(`Supabase proposals save failed: ${error.message}`);
    }

    if (state.events.length > 0) {
      const { error } = await this.client.from('daywear_wear_events').upsert(
        state.events.map(e => ({
          account_id: accountId,
          id: e.id,
          event_type: e.event_type,
          item_ids: e.item_ids,
          outfit_id: e.outfit_id ?? null,
          bag_name: e.bag_name ?? null,
          reason: e.reason ?? null,
          actor: e.actor,
          at: e.at,
        })),
        { onConflict: 'account_id,id' },
      );
      if (error) throw new Error(`Supabase events save failed: ${error.message}`);
    }

    if (state.pack_lists.length > 0) {
      const { error } = await this.client.from('daywear_pack_lists').upsert(
        state.pack_lists.map(pl => ({
          account_id: accountId,
          id: pl.id,
          name: pl.name,
          bag_name: pl.bag_name ?? null,
          outfit_ids: pl.outfit_ids,
          items: pl.items,
          missing_essentials: pl.missing_essentials,
          total_unique_items: pl.total_unique_items,
          total_outfit_slots: pl.total_outfit_slots,
          reuse_ratio: pl.reuse_ratio,
          created_by: pl.created_by,
          created_at: pl.created_at,
        })),
        { onConflict: 'account_id,id' },
      );
      if (error) throw new Error(`Supabase pack lists save failed: ${error.message}`);
    }

    return {
      ...structuredClone(state),
      account_id: accountId,
      revision: (state.revision ?? 0) + 1,
      updated_at: nowIso,
      style_profile: safeProfile,
    };
  }
}

/**
 * Bridges an existing CloudStore (Firestore/in-memory snapshot document) to PlatformStore
 * while keeping sidecar platform state in memory per account so existing CloudDocument
 * validation rules remain 100% intact.
 */
export class CloudStorePlatformAdapter implements PlatformStore {
  private readonly sidecars = new Map<string, PlatformState>();
  private readonly cloudStore: CloudStore;
  private readonly now: () => string;

  constructor(cloudStore: CloudStore, now: () => string = defaultNow) {
    this.cloudStore = cloudStore;
    this.now = now;
  }

  async load(accountId: string): Promise<PlatformState> {
    const snapshot = await this.cloudStore.read(accountId);
    const existingSidecar = this.sidecars.get(accountId);
    const nowIso = this.now();

    const cloudGarments = snapshot.document?.garments ?? [];
    const sidecarById = new Map((existingSidecar?.garments ?? []).map(g => [g.id, g]));

    const garments: GarmentRecord[] = cloudGarments.map(raw => {
      const id = String(raw.id);
      const prev = sidecarById.get(id);
      if (prev) return structuredClone(prev);
      return enrichCatalogItem(raw as unknown as RawCatalogItem, { nowIso });
    });

    // Include any sidecar-only garments (e.g. promoted wishlist items not yet synced into CloudDocument)
    for (const extra of existingSidecar?.garments ?? []) {
      if (!garments.some(g => g.id === extra.id)) {
        garments.push(structuredClone(extra));
      }
    }

    const cloudLooks = snapshot.document?.looks ?? [];
    const outfits: OutfitRecord[] = [...(existingSidecar?.outfits ?? [])];
    for (const look of cloudLooks) {
      const id = String(look.id);
      if (!outfits.some(o => o.id === id)) {
        outfits.push({
          id,
          name: String(look.name ?? 'Saved fit'),
          note: String(look.note ?? ''),
          itemIds: Array.isArray(look.itemIds) ? look.itemIds.map(String) : [],
          created_by: 'owner',
          created_at: String(look.createdAt ?? nowIso),
          updated_at: String(look.createdAt ?? nowIso),
          slots: {},
          context: {},
          rationale: String(look.note ?? ''),
          warnings: [],
          gap_candidates: [],
          flatlay_url: `/api/v1/outfits/${encodeURIComponent(id)}/flatlay.png`,
          layout: 'classic',
          status: 'saved',
          favorite: Boolean(look.favorite),
          rating: null,
          feedback: [],
          app_url: `/?outfit=${encodeURIComponent(id)}`,
        });
      }
    }

    const state: PlatformState = {
      account_id: accountId,
      revision: Math.max(snapshot.revision, existingSidecar?.revision ?? 1),
      updated_at: existingSidecar?.updated_at ?? nowIso,
      garments,
      style_profile: existingSidecar?.style_profile ?? seedStyleProfile(garments, nowIso),
      outfits,
      proposals: existingSidecar?.proposals ?? [],
      events: existingSidecar?.events ?? [],
      pack_lists: existingSidecar?.pack_lists ?? [],
    };
    this.sidecars.set(accountId, structuredClone(state));
    return state;
  }

  async save(accountId: string, state: PlatformState): Promise<PlatformState> {
    const next: PlatformState = {
      ...structuredClone(state),
      account_id: accountId,
      revision: (state.revision ?? 0) + 1,
      updated_at: this.now(),
      style_profile: enforceStyleProfileSafety(state.style_profile),
    };
    this.sidecars.set(accountId, structuredClone(next));
    return next;
  }
}

export function createConfiguredPlatformStore(options: {
  env?: Record<string, string | undefined>;
  localFilePath?: string | null;
  repoRoot?: string;
  seedTripOutfits?: boolean;
} = {}): PlatformStore {
  const env = options.env ?? process.env;
  const supabaseUrl = env.SUPABASE_URL?.trim();
  const supabaseKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() || env.SUPABASE_ANON_KEY?.trim();
  if (supabaseUrl && supabaseKey) {
    return new SupabasePlatformStore({
      url: supabaseUrl,
      key: supabaseKey,
      repoRoot: options.repoRoot,
    });
  }
  const defaultLocalPath = env.VERCEL
    ? '/tmp/daywear-platform-store.json'
    : path.join(options.repoRoot ?? process.cwd(), '.local', 'daywear-platform-store.json');
  return new LocalPlatformStore({
    filePath: options.localFilePath !== undefined ? options.localFilePath : defaultLocalPath,
    repoRoot: options.repoRoot,
    seedFromCatalogs: true,
    seedTripOutfits: options.seedTripOutfits ?? true,
  });
}
