import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createConfiguredPlatformStore, loadSeedCatalogs } from '../platform/store.js';
import {
  migrateCatalogs,
  seedTripOutfits,
  type RawCatalogItem,
} from '../platform/enrichment.js';

export interface MigrateWardrobeOptions {
  repoRoot?: string;
  accountId?: string;
  localFilePath?: string;
  catalogPath?: string;
  wishlistPath?: string;
  force?: boolean;
  nowIso?: string;
  env?: Record<string, string | undefined>;
}

async function loadCustomCatalog(
  catalogPath: string,
  wishlistPath?: string,
): Promise<{ owned: RawCatalogItem[]; wishlist: RawCatalogItem[] }> {
  const raw = JSON.parse(await readFile(catalogPath, 'utf8')) as unknown;
  let owned: RawCatalogItem[] = [];
  let wishlist: RawCatalogItem[] = [];

  if (Array.isArray(raw)) {
    for (const entry of raw as RawCatalogItem[]) {
      if (entry.wardrobeStatus === 'wishlist') wishlist.push(entry);
      else owned.push(entry);
    }
  } else if (raw && typeof raw === 'object') {
    const obj = raw as { owned?: unknown; wishlist?: unknown };
    if (!Array.isArray(obj.owned)) {
      throw new Error('Catalog JSON object must contain an "owned" array.');
    }
    owned = obj.owned as RawCatalogItem[];
    if (Array.isArray(obj.wishlist)) {
      wishlist = obj.wishlist as RawCatalogItem[];
    }
  } else {
    throw new Error('Catalog JSON must be an array of garments or an { owned, wishlist } object.');
  }

  if (wishlistPath) {
    const rawWishlist = JSON.parse(await readFile(wishlistPath, 'utf8')) as unknown;
    if (!Array.isArray(rawWishlist)) {
      throw new Error('Wishlist JSON must be an array of garments.');
    }
    wishlist = [...wishlist, ...(rawWishlist as RawCatalogItem[])];
  }

  return { owned, wishlist };
}

export async function migrateWardrobe(options: MigrateWardrobeOptions = {}) {
  const repoRoot = options.repoRoot ?? process.cwd();
  const env = options.env ?? process.env;
  const accountId = options.accountId ?? env.DAYWEAR_ACCOUNT_ID ?? 'owner-local';
  const nowIso = options.nowIso ?? new Date().toISOString();
  const localFilePath =
    options.localFilePath ?? path.join(repoRoot, '.local', 'daywear-platform-store.json');
  const usingSupabase = Boolean(
    env.SUPABASE_URL?.trim() && (env.SUPABASE_SERVICE_ROLE_KEY?.trim() || env.SUPABASE_ANON_KEY?.trim()),
  );

  const { owned, wishlist } = options.catalogPath
    ? await loadCustomCatalog(path.resolve(repoRoot, options.catalogPath), options.wishlistPath ? path.resolve(repoRoot, options.wishlistPath) : undefined)
    : await loadSeedCatalogs(repoRoot);

  const migrated = migrateCatalogs(owned, wishlist, nowIso);
  const seededOutfits = seedTripOutfits(migrated.garments, nowIso);

  const byId = new Map(migrated.garments.map(g => [g.id, g]));
  for (const outfit of seededOutfits) {
    for (const pieceId of outfit.itemIds) {
      const piece = byId.get(pieceId);
      if (piece && !piece.outfit_ids.includes(outfit.id)) {
        piece.outfit_ids.push(outfit.id);
      }
    }
  }

  const store = createConfiguredPlatformStore({
    env,
    repoRoot,
    localFilePath,
    seedTripOutfits: true,
  });
  const current = await store.load(accountId);

  // Guard: never overwrite an existing account's real garments with demo seed data unless --force is passed.
  const isDemoSeed = !options.catalogPath;
  const hasExistingNonDemoGarments = current.garments.some(g => !g.id.startsWith('demo-'));
  if (isDemoSeed && hasExistingNonDemoGarments && !options.force) {
    throw new Error(
      `Account "${accountId}" already has ${current.garments.length} garment(s). Refusing to overwrite with demo seed data. Pass --catalog <path> to import your catalog or --force to override.`,
    );
  }

  // Merge garments by id so custom imports preserve existing untouched garments when desired
  const mergedGarmentMap = new Map(current.garments.map(g => [g.id, g]));
  if (isDemoSeed && options.force) {
    mergedGarmentMap.clear();
  }
  for (const garment of migrated.garments) {
    mergedGarmentMap.set(garment.id, garment);
  }
  const finalGarments = [...mergedGarmentMap.values()];

  const seededIds = new Set(seededOutfits.map(o => o.id));
  const preservedOutfits = current.outfits.filter(o => !seededIds.has(o.id));
  const outfits = [...seededOutfits, ...preservedOutfits];

  const saved = await store.save(accountId, {
    ...current,
    garments: finalGarments,
    style_profile: migrated.style_profile,
    outfits,
  });

  return {
    accountId,
    target: usingSupabase ? 'supabase' : 'local',
    storePath: usingSupabase ? env.SUPABASE_URL! : localFilePath,
    source: options.catalogPath ? path.resolve(repoRoot, options.catalogPath) : 'demo-seed',
    ...migrated.summary,
    seeded_outfits_count: seededOutfits.length,
    total_outfits_count: saved.outfits.length,
    paletteLikes: migrated.style_profile.palette_likes,
    brandsCount: migrated.style_profile.brands_favorite.length,
    outfits: seededOutfits,
  };
}

function parseCliArgs(argv: string[]): MigrateWardrobeOptions {
  const options: MigrateWardrobeOptions = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--catalog' && argv[i + 1]) {
      options.catalogPath = argv[++i];
    } else if (arg === '--wishlist' && argv[i + 1]) {
      options.wishlistPath = argv[++i];
    } else if (arg === '--account' && argv[i + 1]) {
      options.accountId = argv[++i];
    } else if (arg === '--store' && argv[i + 1]) {
      options.localFilePath = argv[++i];
    } else if (arg === '--force') {
      options.force = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: bun scripts/migrate-wardrobe.ts [options]',
          '',
          'Seeds the DayWear demo catalog or imports your own wardrobe JSON into',
          'Supabase (when SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set) or local JSON storage.',
          '',
          'Options:',
          '  --catalog <path>   Path to your wardrobe JSON (array of items or { owned, wishlist })',
          '  --wishlist <path>  Optional separate wishlist JSON array',
          '  --account <id>     Target account_id (defaults to DAYWEAR_ACCOUNT_ID or "owner-local")',
          '  --store <path>     Local JSON store path (ignored when Supabase env vars are set)',
          '  --force            Allow overwriting existing non-demo garments with the demo seed',
          '  -h, --help         Show this help message',
        ].join('\n'),
      );
      process.exit(0);
    }
  }
  return options;
}

async function main() {
  const options = parseCliArgs(process.argv.slice(2));
  const result = await migrateWardrobe(options);
  console.log(
    JSON.stringify(
      {
        accountId: result.accountId,
        target: result.target,
        storePath: result.storePath,
        source: result.source,
        owned_count: result.owned_count,
        wishlist_count: result.wishlist_count,
        total_count: result.total_count,
        items_with_uncertain_fields: result.items_with_uncertain_fields,
        stained_items: result.stained_items,
        seeded_outfits_count: result.seeded_outfits_count,
        total_outfits_count: result.total_outfits_count,
        paletteLikes: result.paletteLikes,
        brandsCount: result.brandsCount,
      },
      null,
      2,
    ),
  );
}

if (import.meta.main) {
  void main();
}
