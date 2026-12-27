import { describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createCloudHandler, type CloudDocument, type CloudMedia, type CloudStore, type Snapshot } from '../cloud/handler';
import { createPrivateMcp } from '../cloud/mcp';
import { enrichCatalogItem, getUncertainFields, migrateCatalogs } from '../platform/enrichment';
import { platformMcpTools } from '../platform/mcp-tools';
import { createPlatformRestHandler } from '../platform/rest';
import { DaywearPlatformService } from '../platform/service';
import { LocalPlatformStore, loadSeedCatalogs } from '../platform/store';
import { createDaywearMcpHandler } from '../server/daywear-mcp';
import { fixture as oauthFixture } from './mcp-oauth.test';

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function assertValidPng(bytes: Uint8Array) {
  expect(bytes.byteLength).toBeGreaterThan(200);
  expect([...bytes.subarray(0, 8)]).toEqual(PNG_MAGIC);
}

async function createTestPlatform() {
  const store = new LocalPlatformStore({
    filePath: null,
    repoRoot: process.cwd(),
    seedFromCatalogs: true,
    now: () => '2026-12-19T12:00:00.000Z',
  });
  const service = new DaywearPlatformService({
    store,
    appOrigin: 'http://127.0.0.1:5176',
    apiOrigin: 'http://127.0.0.1:5176',
    repoRoot: process.cwd(),
    now: () => '2026-12-19T12:00:00.000Z',
  });
  return { store, service };
}

describe('Phase 1: Schema enrichment, migration, persistence & safety invariants', () => {
  test('enriches and migrates all 18 generic demo owned pieces and 10 wishlist pieces cleanly', async () => {
    const { owned, wishlist } = await loadSeedCatalogs(process.cwd());
    expect(owned).toHaveLength(18);
    expect(wishlist).toHaveLength(10);

    const migrated = migrateCatalogs(owned, wishlist, '2026-12-19T00:00:00.000Z');
    expect(migrated.summary.owned_count).toBe(18);
    expect(migrated.summary.wishlist_count).toBe(10);
    expect(migrated.summary.total_count).toBe(28);
    expect(migrated.summary.items_with_uncertain_fields).toBeGreaterThan(0);

    const byId = new Map(migrated.garments.map(g => [g.id, g]));

    // Covers all 5 UI categories
    const uiCats = new Set(migrated.garments.filter(g => g.wardrobe_status === 'owned').map(g => g.ui_category));
    expect(uiCats).toEqual(new Set(['Tops', 'Layers', 'Bottoms', 'Shoes', 'Accessories']));

    // Covers casual, smart_casual, athletic, business, and formal formalities
    const formalities = new Set(migrated.garments.filter(g => g.wardrobe_status === 'owned').map(g => g.formality));
    expect(formalities.has('casual')).toBe(true);
    expect(formalities.has('smart_casual')).toBe(true);
    expect(formalities.has('athletic')).toBe(true);
    expect(formalities.has('business') || formalities.has('formal')).toBe(true);

    // Favorite hoodie & trousers
    expect(byId.get('demo-07-charcoal-pullover-hoodie')!.preference).toBe('favorite');
    expect(byId.get('demo-11-charcoal-relaxed-trousers')!.preference).toBe('favorite');

    // Heavy puffer vs swim shorts vs beanie
    expect(byId.get('demo-10-navy-down-puffer')!.warmth).toBe(5);
    expect(byId.get('demo-14-navy-swim-shorts')!.category).toBe('swim');
    expect(byId.get('demo-17-charcoal-merino-beanie')!.category).toBe('accessory');
    expect(byId.get('demo-17-charcoal-merino-beanie')!.warmth).toBe(4);

    // Verified vs unverified wishlist pricing
    const chelseaBoot = byId.get('demo-wish-01-black-chelsea-boot')!;
    expect(chelseaBoot.wardrobe_status).toBe('wishlist');
    expect(chelseaBoot.price).toBe(199);
    expect(chelseaBoot.price_checked_at).toBe('2026-12-01T00:00:00.000Z');

    const macCoat = byId.get('demo-wish-10-navy-rain-mac')!;
    expect(macCoat.price).toBeNull();
    expect(macCoat.price_checked_at).toBeNull();

    // Unconfirmed material flagged for owner review
    const uncertainPuffer = getUncertainFields(byId.get('demo-10-navy-down-puffer')!);
    expect(uncertainPuffer.some(f => f.field === 'material')).toBe(true);

    // Synthetic enrichment checks for stained / disliked / cropped items
    const stainedFixture = enrichCatalogItem({
      id: 'fixture-stained-shorts',
      name: 'Gray athletic shorts',
      category: 'Bottoms',
      subtype: 'Athletic shorts',
      color: 'Gray',
      catalogFitNote: 'Stains visible on rear; owner no longer wears.',
    });
    expect(stainedFixture.condition).toBe('stained');
    expect(stainedFixture.preference).toBe('rarely_worn');

    const dislikedFixture = enrichCatalogItem({
      id: 'fixture-tight-trousers',
      name: 'Black slim dress trousers',
      category: 'Bottoms',
      subtype: 'Dress trousers',
      color: 'Black',
      catalogFitNote: 'Slim fit; owner dislikes the tight fit.',
    });
    expect(dislikedFixture.preference).toBe('disliked');
    expect(dislikedFixture.fit).toBe('slim');
    expect(dislikedFixture.formality).toBe('formal');

    // Seeded style profile captures neutral palette, sizes, and shopping safety rules
    expect(migrated.style_profile.palette_likes.length).toBeGreaterThan(0);
    expect(migrated.style_profile.sizes.length).toBeGreaterThan(0);
    expect(migrated.style_profile.shopping_rules.auto_purchase).toBe(false);
    expect(migrated.style_profile.shopping_rules.require_owner_approval).toBe(true);
  });

  test('get_wardrobe_index returns compact pipe-delimited index with summary header and legend', async () => {
    const { service } = await createTestPlatform();
    const index = await service.getWardrobeIndex('owner-1');
    expect(index.owned_count).toBe(18);
    expect(index.wishlist_count).toBe(10);
    expect(index.shoes_count).toBe(2);
    expect(index.bytes).toBeGreaterThan(1_000);
    expect(index.bytes).toBeLessThan(12_000);

    const lines = index.index_text.split('\n');
    expect(lines).toHaveLength(20); // header + legend + 18 owned pieces
    expect(lines[0]).toContain('owned:18');
    expect(lines[0]).toContain('shoes:2');
    expect(lines[1]).toBe('id | name | cat/role | warmth | temp °F | formality | color | fit | pref | cond | status');
    expect(lines[2].split(' | ')).toHaveLength(11);
  });

  test('update_item protects owner-confirmed fields against agent overwrites and never deletes', async () => {
    const { service } = await createTestPlatform();
    const itemId = 'demo-11-charcoal-relaxed-trousers';

    // Owner confirms material & preference
    const ownerUpdate = await service.updateItem(
      'owner-1',
      itemId,
      { material: '100% cotton twill', material_status: 'confirmed', preference: 'favorite' },
      { updated_by: 'owner' },
    );
    expect(ownerUpdate.applied_fields).toEqual(['material', 'material_status', 'preference']);
    expect(ownerUpdate.protected_fields).toEqual([]);
    expect(ownerUpdate.item.owner_confirmed_fields).toContain('material');
    expect(ownerUpdate.item.field_confidence.material).toBe(1);

    // Agent tries to overwrite owner-confirmed material + patch unconfirmed laundry_status
    const agentAttempt = await service.updateItem(
      'owner-1',
      itemId,
      { material: 'polyester', preference: 'disliked', laundry_status: 'worn' },
      { updated_by: 'agent:stylist' },
    );
    expect(agentAttempt.protected_fields).toEqual(['material', 'preference']);
    expect(agentAttempt.applied_fields).toEqual(['laundry_status']);
    expect(agentAttempt.item.material).toBe('100% cotton twill');
    expect(agentAttempt.item.preference).toBe('favorite');
    expect(agentAttempt.item.laundry_status).toBe('worn');

    // No delete tool exists anywhere in platformMcpTools
    expect(platformMcpTools.some(t => /delete|remove|drop/i.test(t.name))).toBe(false);
  });

  test('LocalPlatformStore persists mutations to JSON on disk cleanly', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'daywear-platform-'));
    try {
      const storeFile = path.join(tmpDir, 'store.json');
      const store1 = new LocalPlatformStore({ filePath: storeFile, repoRoot: process.cwd() });
      const svc1 = new DaywearPlatformService({ store: store1, repoRoot: process.cwd() });
      await svc1.updateItem('acct', 'demo-10-navy-down-puffer', { material: 'Down fill' }, { updated_by: 'owner' });

      const store2 = new LocalPlatformStore({ filePath: storeFile, repoRoot: process.cwd() });
      const svc2 = new DaywearPlatformService({ store: store2, repoRoot: process.cwd() });
      const reloaded = await svc2.getItem('acct', 'demo-10-navy-down-puffer');
      expect(reloaded.item.material).toBe('Down fill');
      expect(reloaded.item.owner_confirmed_fields).toContain('material');
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Phase 2 Acceptance: Multi-Climate Outfits + Flat-Lay PNGs + Unified Pack List', () => {
  test('composes, saves, renders valid PNG flat lays for multi-climate outfits, and builds a unified pack list', async () => {
    const { store, service } = await createTestPlatform();
    const accountId = 'demo-trip';

    // Inject one stained item and one disliked item to verify stylist excludes them
    const state = await store.load(accountId);
    state.garments.push(
      enrichCatalogItem({
        id: 'fixture-stained',
        name: 'Stained test tee',
        category: 'Tops',
        subtype: 'T-shirt',
        color: 'Black',
        catalogFitNote: 'Stains visible; no longer wears.',
      }),
      enrichCatalogItem({
        id: 'fixture-disliked',
        name: 'Disliked test trousers',
        category: 'Bottoms',
        subtype: 'Trousers',
        color: 'Black',
        catalogFitNote: 'Owner dislikes these.',
      }),
    );
    await store.save(accountId, state);

    const suggestedCold = await service.suggestOutfits(accountId, {
      weather: { temp_f: 28, conditions: ['cold', 'snow', 'wind'] },
      occasion: 'cold_travel',
      place: 'Mountain Town',
      count: 2,
    });
    expect(suggestedCold.suggestions.length).toBe(2);
    for (const draft of suggestedCold.suggestions) {
      expect(draft.itemIds).not.toContain('fixture-stained');
      expect(draft.itemIds).not.toContain('fixture-disliked');
    }

    const tripOutfits: {
      name: string;
      place: string;
      dates: string[];
      temp_f: number;
      conditions: ('hot' | 'humid' | 'mild' | 'cold' | 'freezing' | 'rain' | 'snow' | 'wind' | 'sun')[];
      occasion: string[];
      itemIds: string[];
      layout: 'classic' | 'editorial' | 'grid';
    }[] = [
      {
        name: 'Coast 1 · Flight & Arrival',
        place: 'Coast',
        dates: ['2026-12-17'],
        temp_f: 74,
        conditions: ['mild', 'rain'],
        occasion: ['travel', 'everyday'],
        itemIds: [
          'demo-03-white-essential-tee',
          'demo-11-charcoal-relaxed-trousers',
          'demo-09-black-packable-rain-shell',
          'demo-15-white-leather-sneakers',
        ],
        layout: 'classic',
      },
      {
        name: 'Coast 2 · Beach Afternoon',
        place: 'Coast',
        dates: ['2026-12-18'],
        temp_f: 82,
        conditions: ['hot', 'sun'],
        occasion: ['beach', 'swim'],
        itemIds: ['demo-02-black-crewneck-tee', 'demo-14-navy-swim-shorts', 'demo-15-white-leather-sneakers'],
        layout: 'classic',
      },
      {
        name: 'Coast 3 · Morning Run',
        place: 'Coast',
        dates: ['2026-12-19'],
        temp_f: 76,
        conditions: ['humid', 'rain'],
        occasion: ['running'],
        itemIds: ['demo-06-charcoal-running-tee', 'demo-13-black-training-shorts', 'demo-09-black-packable-rain-shell'],
        layout: 'grid',
      },
      {
        name: 'Coast 4 · Smart-Casual Dinner',
        place: 'Coast',
        dates: ['2026-12-20'],
        temp_f: 72,
        conditions: ['mild'],
        occasion: ['smart_casual_dinner'],
        itemIds: [
          'demo-04-navy-merino-polo',
          'demo-11-charcoal-relaxed-trousers',
          'demo-16-black-penny-loafers',
          'demo-18-black-leather-belt',
        ],
        layout: 'editorial',
      },
      {
        name: 'Mountain 5 · Snowy City Walk',
        place: 'Mountain Town',
        dates: ['2026-12-23'],
        temp_f: 26,
        conditions: ['cold', 'freezing', 'snow', 'wind'],
        occasion: ['cold_travel', 'everyday'],
        itemIds: [
          'demo-02-black-crewneck-tee',
          'demo-07-charcoal-pullover-hoodie',
          'demo-10-navy-down-puffer',
          'demo-12-indigo-straight-jeans',
          'demo-17-charcoal-merino-beanie',
        ],
        layout: 'classic',
      },
      {
        name: 'Mountain 6 · Winter Evening Dinner',
        place: 'Mountain Town',
        dates: ['2026-12-24'],
        temp_f: 31,
        conditions: ['cold', 'snow'],
        occasion: ['smart_casual_dinner'],
        itemIds: [
          'demo-01-white-oxford-shirt',
          'demo-08-oatmeal-merino-cardigan',
          'demo-10-navy-down-puffer',
          'demo-11-charcoal-relaxed-trousers',
          'demo-16-black-penny-loafers',
        ],
        layout: 'editorial',
      },
    ];

    const savedIds: string[] = [];
    for (const def of tripOutfits) {
      const created = await service.createOutfit(accountId, {
        name: def.name,
        itemIds: def.itemIds,
        context: {
          place: def.place,
          dates: def.dates,
          occasion: def.occasion,
          weather: { temp_f: def.temp_f, conditions: def.conditions },
        },
        rationale: `Planned for ${def.place} (${def.temp_f}°F).`,
        layout: def.layout,
        created_by: 'agent:trip-planner',
      });
      expect(created.id).toBeTruthy();
      expect(created.app_url).toContain(`?outfit=${encodeURIComponent(created.id)}`);
      expect(created.flatlay_url).toContain(`/api/v1/outfits/${encodeURIComponent(created.id)}/flatlay.png`);
      savedIds.push(created.id);

      const rendered = await service.renderOutfit(accountId, { outfit_id: created.id });
      assertValidPng(rendered.png);
      expect(rendered.layout).toBe(def.layout);
      expect(rendered.png_base64.length).toBeGreaterThan(200);
    }

    expect(savedIds).toHaveLength(6);
    const listed = await service.listOutfits(accountId, { place: 'Coast' });
    expect(listed.total).toBe(4);

    // Build unified pack list across all 6 outfits & mark pieces packed in carry-on
    const packResult = await service.buildPackList(accountId, {
      name: 'Multi-Climate Carry-On Pack List',
      outfit_ids: savedIds,
      bag_name: 'Carry-On Suitcase',
      mark_packed: true,
      trip_days: 10,
    });

    expect(packResult.pack_list.outfit_ids).toHaveLength(6);
    expect(packResult.pack_list.total_unique_items).toBeLessThan(packResult.pack_list.total_outfit_slots);
    expect(packResult.pack_list.reuse_ratio).toBeGreaterThan(1.1);
    expect(packResult.marked_packed_ids.length).toBe(packResult.pack_list.total_unique_items);

    const trousersEntry = packResult.pack_list.items.find(
      i => i.item_id === 'demo-11-charcoal-relaxed-trousers',
    );
    expect(trousersEntry?.wear_count_in_trip).toBe(3);

    const missingCategories = packResult.pack_list.missing_essentials.map(m => m.category);
    expect(missingCategories).toContain('sock');
    expect(missingCategories).toContain('underwear');
    expect(missingCategories).toContain('gloves');
    expect(missingCategories).toContain('sunglasses');

    const packedSearch = await service.searchItems(accountId, { packed_in: 'Carry-On Suitcase' });
    expect(packedSearch.total).toBe(packResult.pack_list.total_unique_items);
  }, 30_000);
});

describe('Phase 3: Gap analysis, product discovery, scoring, try-with-closet preview, wishlist & wear logs', () => {
  test('executes complete Phase 3 shopping & wear/packing loop safely', async () => {
    const { service } = await createTestPlatform();
    const accountId = 'owner-p3';

    // 13. analyze_closet_gaps
    const gapsRes = await service.analyzeClosetGaps(accountId);
    expect(gapsRes.gaps.length).toBeGreaterThanOrEqual(4);
    expect(gapsRes.gaps.some(g => g.id === 'gap-footwear-core')).toBe(true);
    expect(gapsRes.gaps.some(g => g.id === 'gap-sunglasses')).toBe(true);
    expect(gapsRes.gaps.some(g => g.id === 'gap-cold-accessories')).toBe(true);
    expect(gapsRes.gaps.some(g => g.id === 'gap-second-swimsuit')).toBe(true);

    // 14. find_products against 10-piece Wishlist pool
    const shoesFound = await service.findProducts(accountId, { gap_id: 'gap-footwear-core', limit: 10 });
    expect(shoesFound.candidates.length).toBe(2);
    expect(shoesFound.candidates.every(c => c.category === 'footwear')).toBe(true);

    const topsFound = await service.findProducts(accountId, { category: 'top', max_price: 150 });
    expect(topsFound.candidates.length).toBeGreaterThan(0);
    for (const c of topsFound.candidates) {
      if (c.price !== null) {
        expect(c.price_checked_at).toBeTruthy();
        expect(c.price).toBeLessThanOrEqual(150);
      }
    }

    // 15. score_product
    const scored = await service.scoreProduct(accountId, {
      product_id: 'demo-wish-01-black-chelsea-boot',
    });
    expect(scored.score.overall_score).toBeGreaterThanOrEqual(65);
    expect(scored.score.pairs_with_count).toBeGreaterThan(3);
    expect(scored.score.gap_fill.fills_gap).toBe('gap-footwear-core');
    expect(scored.score.rationale).toContain('pairs with');

    // 16. preview_product_with_closet renders dashed candidate + owned pieces into valid PNG
    const preview = await service.previewProductWithCloset(accountId, {
      product_id: 'demo-wish-01-black-chelsea-boot',
      layout: 'classic',
    });
    assertValidPng(preview.png);
    expect(preview.paired_item_ids.length).toBeGreaterThanOrEqual(2);
    expect(preview.svg).toContain('CANDIDATE');
    expect(preview.svg).toContain('stroke-dasharray');

    // 17a. add_wishlist_item enforces price_checked_at invariant
    const addedNoTimestamp = await service.addWishlistItem(accountId, {
      name: 'Merino Winter Scarf',
      brand: 'Johnstons',
      category: 'accessory',
      subtype: 'Scarf',
      color_primary: 'charcoal',
      product_url: 'https://example.com/scarf',
      price: 110,
      currency: 'USD',
    });
    expect(addedNoTimestamp.item.wardrobe_status).toBe('wishlist');
    expect(addedNoTimestamp.item.price).toBeNull();
    expect(addedNoTimestamp.item.price_checked_at).toBeNull();

    const addedVerified = await service.addWishlistItem(accountId, {
      name: 'Dark Brown Leather Boots',
      brand: 'Thursday Boot Company',
      category: 'footwear',
      subtype: 'Boots',
      color_primary: 'brown',
      product_url: 'https://example.com/leather-boot',
      price: 199,
      currency: 'USD',
      price_checked_at: '2026-12-19T10:00:00.000Z',
    });
    expect(addedVerified.item.price).toBe(199);
    expect(addedVerified.item.price_checked_at).toBe('2026-12-19T10:00:00.000Z');

    // 17b. mark_purchased promotes Wishlist item to Owned Closet
    const promoted = await service.markPurchased(accountId, addedVerified.item.id, { size: '10 US' });
    expect(promoted.promoted).toBe(true);
    expect(promoted.item.wardrobe_status).toBe('owned');
    expect(promoted.item.size).toBe('10 US');

    // 18. log_wear_or_packing updates wear_count, last_worn_at, laundry_status, and outfit feedback
    const outfit = await service.createOutfit(accountId, {
      name: 'Dinner with New Boots',
      itemIds: ['demo-01-white-oxford-shirt', 'demo-11-charcoal-relaxed-trousers', addedVerified.item.id],
    });
    const wornLog = await service.logWearOrPacking(accountId, {
      event_type: 'worn',
      outfit_id: outfit.id,
    });
    expect(wornLog.updated_items).toHaveLength(3);
    expect(wornLog.updated_outfit?.status).toBe('worn');

    const refreshedTrousers = await service.getItem(accountId, 'demo-11-charcoal-relaxed-trousers');
    expect(refreshedTrousers.item.wear_count).toBe(1);
    expect(refreshedTrousers.item.last_worn_at).toBeTruthy();
    expect(refreshedTrousers.item.laundry_status).toBe('worn');

    const feedbackLog = await service.logWearOrPacking(accountId, {
      event_type: 'liked',
      outfit_id: outfit.id,
      reason: 'Great fit and silhouette',
    });
    expect(feedbackLog.updated_outfit?.feedback).toHaveLength(1);
    expect(feedbackLog.updated_outfit?.feedback[0].verdict).toBe('liked');
  }, 15_000);
});

describe('MCP Servers (local daywear-mcp + cloud private MCP) & Account-Scoped REST API', () => {
  test('all 18 numbered tools (22 tool names) + open_daywear work via server/daywear-mcp JSON-RPC', async () => {
    const { service } = await createTestPlatform();
    const handler = createDaywearMcpHandler({ platform: service, accountId: 'mcp-local', includeOpenDaywear: true });

    const rpc = async (method: string, params: Record<string, unknown> = {}) => {
      const response = await handler(
        new Request('http://127.0.0.1:5176/api/agent/mcp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        }),
      );
      expect(response.status).toBe(200);
      return response.json();
    };

    const list = await rpc('tools/list');
    const names = list.result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain('open_daywear');
    const expectedTools = [
      'get_wardrobe_index',
      'search_items',
      'get_item',
      'get_item_image',
      'update_item',
      'propose_items',
      'get_style_profile',
      'update_style_profile',
      'list_outfits',
      'get_outfit',
      'create_outfit',
      'update_outfit',
      'render_outfit',
      'suggest_outfits',
      'build_pack_list',
      'analyze_closet_gaps',
      'find_products',
      'score_product',
      'preview_product_with_closet',
      'add_wishlist_item',
      'mark_purchased',
      'log_wear_or_packing',
    ];
    for (const toolName of expectedTools) {
      expect(names).toContain(toolName);
    }

    // Call representative tools across all 3 phases via JSON-RPC
    const idx = await rpc('tools/call', { name: 'get_wardrobe_index', arguments: {} });
    expect(idx.result.structuredContent.owned_count).toBe(18);

    const search = await rpc('tools/call', {
      name: 'search_items',
      arguments: { wardrobe_status: 'owned', warmth_min: 4 },
    });
    expect(search.result.structuredContent.total).toBeGreaterThanOrEqual(2);

    const img = await rpc('tools/call', {
      name: 'get_item_image',
      arguments: { id: 'demo-10-navy-down-puffer', kind: 'cutout', include_base64: true },
    });
    expect(img.result.structuredContent.item_id).toBe('demo-10-navy-down-puffer');
    expect(img.result.structuredContent.degraded).toBe(true);

    const prop = await rpc('tools/call', {
      name: 'propose_items',
      arguments: {
        proposals: [{ source_kind: 'receipt', rationale: 'Purchased rain shell', item: { name: 'Black Waterproof Shell', category: 'outerwear' } }],
      },
    });
    expect(prop.result.structuredContent.pending_count).toBe(1);

    const profile = await rpc('tools/call', { name: 'get_style_profile', arguments: {} });
    expect(profile.result.structuredContent.style_profile.shopping_rules.auto_purchase).toBe(false);

    const updatedProfile = await rpc('tools/call', {
      name: 'update_style_profile',
      arguments: { patch: { brands_avoid: ['FastFashionCo'], shopping_rules: { auto_purchase: true } } },
    });
    // Safety invariant: auto_purchase cannot be enabled even if caller tries!
    expect(updatedProfile.result.structuredContent.style_profile.shopping_rules.auto_purchase).toBe(false);
    expect(updatedProfile.result.structuredContent.style_profile.brands_avoid).toContain('FastFashionCo');

    const created = await rpc('tools/call', {
      name: 'create_outfit',
      arguments: {
        name: 'MCP Test Fit',
        itemIds: ['demo-01-white-oxford-shirt', 'demo-11-charcoal-relaxed-trousers'],
      },
    });
    const outfitId = created.result.structuredContent.id;
    expect(outfitId).toBeTruthy();

    const updatedOutfit = await rpc('tools/call', {
      name: 'update_outfit',
      arguments: { id: outfitId, patch: { favorite: true, status: 'saved' } },
    });
    expect(updatedOutfit.result.structuredContent.outfit.favorite).toBe(true);

    const fetchedOutfit = await rpc('tools/call', { name: 'get_outfit', arguments: { id: outfitId } });
    expect(fetchedOutfit.result.structuredContent.items).toHaveLength(2);

    const rendered = await rpc('tools/call', { name: 'render_outfit', arguments: { outfit_id: outfitId } });
    assertValidPng(new Uint8Array(Buffer.from(rendered.result.structuredContent.png_base64, 'base64')));

    const gaps = await rpc('tools/call', { name: 'analyze_closet_gaps', arguments: {} });
    expect(gaps.result.structuredContent.gaps.length).toBeGreaterThan(0);
  });

  test('cloud/mcp.ts exposes all platform tools with OAuth scope enforcement when enabled', async () => {
    const f = oauthFixture();
    const { service } = await createTestPlatform();
    const readOnlyParams = f.parameters();
    readOnlyParams.set('scope', 'daywear.read');
    const readCallback = await f.approve(await f.begin(readOnlyParams));
    const readToken = (await f.oauth.exchange(f.exchangeParameters(readCallback.searchParams.get('code')!))).access_token;
    const rwToken = (await f.connect()).access_token;

    const dummyStore: CloudStore = {
      async entitled() { return true; },
      async read() { return { revision: 1, document: { garments: [], looks: [] } }; },
      async write(_uid, _rev, doc) { return { revision: 2, document: doc }; },
    };
    const mcp = createPrivateMcp({
      oauth: f.oauth,
      store: dummyStore,
      signingSecret: 's'.repeat(64),
      now: f.now,
      platform: service,
      enablePlatformTools: true,
    });

    const call = async (method: string, params: Record<string, unknown>, token: string) => {
      const res = await mcp(
        new Request('https://api.example.test/mcp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        }),
      );
      return { status: res.status, body: await res.json() };
    };

    const listed = await call('tools/list', {}, rwToken);
    expect(listed.body.result.tools.length).toBe(8 + platformMcpTools.length);

    // Read-only OAuth token can read index but CANNOT call write tool create_outfit
    const idx = await call('tools/call', { name: 'get_wardrobe_index', arguments: {} }, readToken);
    expect(idx.status).toBe(200);
    expect(idx.body.result.structuredContent.owned_count).toBe(18);

    const deniedWrite = await call(
      'tools/call',
      { name: 'create_outfit', arguments: { name: 'Blocked', itemIds: ['demo-01-white-oxford-shirt'] } },
      readToken,
    );
    expect(deniedWrite.status).toBe(403);

    // Read-write OAuth token can create & list outfits
    const allowedWrite = await call(
      'tools/call',
      { name: 'create_outfit', arguments: { name: 'Cloud OAuth Fit', itemIds: ['demo-01-white-oxford-shirt'] } },
      rwToken,
    );
    expect(allowedWrite.status).toBe(200);
    expect(allowedWrite.body.result.structuredContent.id).toBeTruthy();
  });

  test('matching REST endpoints (/api/v1/...) work standalone and behind authenticated cloud/handler.ts', async () => {
    const { service } = await createTestPlatform();
    const rest = createPlatformRestHandler(service);

    // Standalone REST checks
    const idxRes = await rest(new Request('http://localhost/api/v1/wardrobe/index'), 'rest-user');
    expect(idxRes?.status).toBe(200);
    expect((await idxRes!.json()).owned_count).toBe(18);

    const createRes = await rest(
      new Request('http://localhost/api/v1/outfits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'REST Outfit',
          itemIds: ['demo-01-white-oxford-shirt', 'demo-11-charcoal-relaxed-trousers'],
        }),
      }),
      'rest-user',
    );
    expect(createRes?.status).toBe(201);
    const created = await createRes!.json();

    // Direct PNG flat-lay endpoint
    const pngRes = await rest(
      new Request(`http://localhost/api/v1/outfits/${encodeURIComponent(created.id)}/flatlay.png`),
      'rest-user',
    );
    expect(pngRes?.status).toBe(200);
    expect(pngRes?.headers.get('content-type')).toBe('image/png');
    assertValidPng(new Uint8Array(await pngRes!.arrayBuffer()));

    // Cloud handler auth boundary: unauthenticated /api/v1/gaps returns 401; authenticated returns 200
    const cloudStore: CloudStore = {
      async entitled(p) { return p.uid === 'alice'; },
      async read() { return { revision: 0, document: null } as Snapshot; },
      async write(_u, _r, doc: CloudDocument) { return { revision: 1, document: doc }; },
    };
    const media: CloudMedia = {
      async exists() { return false; },
      async put() {},
      async get() { return null; },
    };
    const cloudHandler = createCloudHandler({
      store: cloudStore,
      media,
      origins: ['https://daywear.example'],
      signingSecret: 's'.repeat(40),
      platform: service,
      verifyToken: async token => {
        if (token !== 'alice') throw new Error('invalid');
        return { uid: 'alice', email: 'alice@example.com', emailVerified: true };
      },
    });

    const unauth = await cloudHandler(new Request('https://daywear.example/api/v1/gaps'));
    expect(unauth.status).toBe(401);

    const authGaps = await cloudHandler(
      new Request('https://daywear.example/api/v1/gaps', {
        headers: { Authorization: 'Bearer alice' },
      }),
    );
    expect(authGaps.status).toBe(200);
    expect((await authGaps.json()).gaps.length).toBeGreaterThan(0);
  });
});
