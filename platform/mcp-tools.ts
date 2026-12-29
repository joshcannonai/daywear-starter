import {
  CONDITIONS,
  FORMALITIES,
  GARMENT_CATEGORIES,
  LAUNDRY_STATUSES,
  LAYER_ROLES,
  LOCATIONS,
  OUTFIT_LAYOUTS,
  OUTFIT_STATUSES,
  PREFERENCES,
  WARDROBE_STATUSES,
  WEAR_EVENT_TYPES,
  WEATHER_TAGS,
} from './schema.js';
import type { DaywearPlatformService } from './service.js';

export interface McpToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required: string[];
    additionalProperties: boolean;
  };
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
  securitySchemes: { type: 'oauth2'; scopes: string[] }[];
  _meta: { securitySchemes: { type: 'oauth2'; scopes: string[] }[] };
}

function makeTool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[] = [],
  options: { write?: boolean; idempotent?: boolean; openWorld?: boolean } = {},
): McpToolDefinition {
  const write = Boolean(options.write);
  const securitySchemes = [
    { type: 'oauth2' as const, scopes: [write ? 'daywear.fits.write' : 'daywear.read'] },
  ];
  return {
    name,
    title: name.split('_').join(' '),
    description,
    inputSchema: {
      type: 'object',
      properties,
      required,
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: !write,
      destructiveHint: false,
      idempotentHint: options.idempotent ?? !write,
      openWorldHint: Boolean(options.openWorld),
    },
    securitySchemes,
    _meta: { securitySchemes },
  };
}

export const platformMcpTools: McpToolDefinition[] = [
  // Phase 1
  makeTool(
    'get_wardrobe_index',
    'Return a compact pipe-delimited text index of the owner wardrobe (~8-12 KB) with summary counts, top colors, legend, and one structured line per garment.',
    {
      wardrobe_status: { type: 'string', enum: [...WARDROBE_STATUSES, 'all'] },
    },
  ),
  makeTool(
    'search_items',
    'Filter wardrobe garments by status, category, layer role, warmth, temperature, weather, formality, color, preference, condition, laundry status, location, bag, or keyword query.',
    {
      wardrobe_status: { type: 'string', enum: [...WARDROBE_STATUSES] },
      category: { type: 'string', enum: [...GARMENT_CATEGORIES] },
      layer_role: { type: 'string', enum: [...LAYER_ROLES] },
      warmth_min: { type: 'integer', minimum: 1, maximum: 5 },
      warmth_max: { type: 'integer', minimum: 1, maximum: 5 },
      temp_f: { type: 'number', minimum: -60, maximum: 130 },
      weather: { type: 'string', enum: [...WEATHER_TAGS] },
      formality: { type: 'string', enum: [...FORMALITIES] },
      color: { type: 'string', maxLength: 80 },
      preference: { type: 'string', enum: [...PREFERENCES] },
      condition: { type: 'string', enum: [...CONDITIONS] },
      laundry_status: { type: 'string', enum: [...LAUNDRY_STATUSES] },
      location: { type: 'string', enum: [...LOCATIONS] },
      packed_in: { type: 'string', maxLength: 100 },
      query: { type: 'string', maxLength: 200 },
      limit: { type: 'integer', minimum: 1, maximum: 200 },
      offset: { type: 'integer', minimum: 0 },
    },
  ),
  makeTool(
    'get_item',
    'Get the full structured garment record including field_confidence, uncertain fields, evidence, and usage counts.',
    { id: { type: 'string', minLength: 1, maxLength: 200 } },
    ['id'],
  ),
  makeTool(
    'get_item_image',
    'Get cutout or original photo URL and metadata for a garment (keeping original source images separate from AI cutouts), with optional base64 payload for visual inspection. When garment image files are unavailable on the host (e.g. private assets/ excluded on Vercel), degrades honestly by returning metadata, URLs, image_available: false, and a warning instead of failing.',
    {
      id: { type: 'string', minLength: 1, maxLength: 200 },
      kind: { type: 'string', enum: ['cutout', 'back_cutout', 'original'] },
      view: { type: 'string', maxLength: 80 },
      include_base64: { type: 'boolean' },
    },
    ['id'],
  ),
  makeTool(
    'update_item',
    'Patch structured fields on a garment. Owner-confirmed fields are protected and never overwritten by agent calls. Agents never delete items.',
    {
      id: { type: 'string', minLength: 1, maxLength: 200 },
      patch: { type: 'object' },
      updated_by: { type: 'string', maxLength: 120 },
      field_confidence: { type: 'object' },
    },
    ['id', 'patch'],
    { write: true, idempotent: true },
  ),
  makeTool(
    'propose_items',
    'Propose new garment pieces from photo, video, receipt, or product URL into the pending owner review queue. Never silently replaces owned pieces.',
    {
      proposals: {
        type: 'array',
        minItems: 1,
        maxItems: 20,
        items: { type: 'object' },
      },
      proposed_by: { type: 'string', maxLength: 120 },
      fetch_url: { type: 'boolean' },
    },
    ['proposals'],
    { write: true, idempotent: false },
  ),
  makeTool(
    'get_style_profile',
    'Read the owner style and fit profile including sizes, fit preferences, color palette, archetypes, brands, budget bands, climate, occasions, and shopping rules.',
    {},
  ),
  makeTool(
    'update_style_profile',
    'Refine the owner style and fit profile. Shopping rules always keep auto_purchase false and require_owner_approval true.',
    {
      patch: { type: 'object' },
      updated_by: { type: 'string', maxLength: 120 },
    },
    ['patch'],
    { write: true, idempotent: true },
  ),

  // Phase 2
  makeTool(
    'list_outfits',
    'List saved and agent-proposed outfits with optional filters for status, creator, occasion, or place.',
    {
      status: { type: 'string', enum: [...OUTFIT_STATUSES] },
      created_by: { type: 'string', maxLength: 120 },
      occasion: { type: 'string', maxLength: 120 },
      place: { type: 'string', maxLength: 120 },
    },
  ),
  makeTool(
    'get_outfit',
    'Fetch one saved or proposed outfit with its slots, context, rationale, warnings, gap candidates, and resolved items.',
    { id: { type: 'string', minLength: 1, maxLength: 200 } },
    ['id'],
  ),
  makeTool(
    'create_outfit',
    'Create and save a composed outfit with slots, weather/occasion context, rationale, warnings, gap candidates, and layout; returns id, app_url, and flatlay_url.',
    {
      id: { type: 'string', minLength: 1, maxLength: 120 },
      name: { type: 'string', minLength: 1, maxLength: 140 },
      note: { type: 'string', maxLength: 2000 },
      itemIds: { type: 'array', items: { type: 'string' } },
      slots: { type: 'object' },
      context: { type: 'object' },
      rationale: { type: 'string', maxLength: 2000 },
      warnings: { type: 'array', items: { type: 'string' } },
      gap_candidates: { type: 'array', items: { type: 'object' } },
      layout: { type: 'string', enum: [...OUTFIT_LAYOUTS] },
      status: { type: 'string', enum: [...OUTFIT_STATUSES] },
      favorite: { type: 'boolean' },
      rating: { type: 'integer', minimum: 1, maximum: 5 },
      created_by: { type: 'string', maxLength: 120 },
    },
    ['name'],
    { write: true, idempotent: false },
  ),
  makeTool(
    'update_outfit',
    'Update an existing outfit name, note, slots, context, rationale, warnings, layout, status, favorite, or rating.',
    {
      id: { type: 'string', minLength: 1, maxLength: 200 },
      patch: { type: 'object' },
    },
    ['id', 'patch'],
    { write: true, idempotent: true },
  ),
  makeTool(
    'render_outfit',
    'Render a server-side Your Fit preview PNG (defaulting to the "stacked" worn-order layout, with classic/editorial/grid also available) plus an expiring interactive swap link (open_url) for an outfit_id or item_ids[] and optional dashed gap_candidates. Always send BOTH the rendered stacked preview PNG and the open_url link to the user so they can preview the fit and interactively swap pieces. When garment image files are unavailable on the host, renders honest placeholder silhouettes with rendered_with_images: false, placeholder_cards: true, and a warning.',
    {
      outfit_id: { type: 'string', maxLength: 200 },
      item_ids: { type: 'array', items: { type: 'string' } },
      gap_candidates: { type: 'array', items: { type: 'object' } },
      layout: { type: 'string', enum: [...OUTFIT_LAYOUTS] },
      title: { type: 'string', maxLength: 140 },
      occasion: { type: 'string', maxLength: 120 },
      place: { type: 'string', maxLength: 120 },
      weather: {
        type: 'object',
        properties: {
          temp_f: { type: 'number', minimum: -60, maximum: 130 },
          temp_min_f: { type: 'number', minimum: -60, maximum: 130 },
          temp_max_f: { type: 'number', minimum: -60, maximum: 130 },
          low_f: { type: 'number', minimum: -60, maximum: 130 },
          high_f: { type: 'number', minimum: -60, maximum: 130 },
          conditions: { type: 'array', items: { type: 'string' } },
        },
      },
      include_svg: { type: 'boolean' },
    },
  ),
  makeTool(
    'suggest_outfits',
    'Compose weather-, formality-, and preference-aware outfit suggestions from owned pieces, avoiding stained/disliked items, reporting missing slot warnings, and attaching an expiring interactive swap link (open_url) to each suggestion. After picking a fit, call render_outfit (which defaults to the stacked worn-order PNG) and send BOTH the stacked preview PNG and the open_url link to the user. weather accepts temp_f, or a daily low/high pair (temp_min_f/temp_max_f, or low_f/high_f); the midpoint is used when only a low and high are given.',
    {
      weather: {
        type: 'object',
        properties: {
          temp_f: { type: 'number', minimum: -60, maximum: 130 },
          temp_min_f: { type: 'number', minimum: -60, maximum: 130 },
          temp_max_f: { type: 'number', minimum: -60, maximum: 130 },
          low_f: { type: 'number', minimum: -60, maximum: 130, description: 'Daily forecast low (alias for temp_min_f).' },
          high_f: { type: 'number', minimum: -60, maximum: 130, description: 'Daily forecast high (alias for temp_max_f).' },
          conditions: { type: 'array', items: { type: 'string' } },
        },
      },
      occasion: { type: 'string', maxLength: 120 },
      place: { type: 'string', maxLength: 120 },
      dates: { type: 'array', items: { type: 'string' } },
      count: { type: 'integer', minimum: 1, maximum: 12 },
      reuse_items: { type: 'boolean' },
      preferred_item_ids: { type: 'array', items: { type: 'string' } },
      exclude_item_ids: { type: 'array', items: { type: 'string' } },
    },
  ),
  makeTool(
    'build_pack_list',
    'Build a union pack list across planned outfits with reuse breakdown and missing essential categories, optionally marking pieces packed_in a named bag.',
    {
      name: { type: 'string', maxLength: 140 },
      outfit_ids: { type: 'array', items: { type: 'string' } },
      bag_name: { type: 'string', maxLength: 100 },
      mark_packed: { type: 'boolean' },
      trip_days: { type: 'integer', minimum: 1, maximum: 90 },
      created_by: { type: 'string', maxLength: 120 },
    },
    [],
    { write: true, idempotent: false },
  ),

  // Phase 3
  makeTool(
    'analyze_closet_gaps',
    'Compare owned closet against owner style profile (climate, travel, occasions, activities) and rank missing or thin categories.',
    {},
  ),
  makeTool(
    'find_products',
    'Find candidate products matching a closet gap, category, color, formality, or budget across the curated Wishlist pool and optional live retailer URLs; always attaches price_checked_at when a price is shown.',
    {
      query: { type: 'string', maxLength: 200 },
      category: { type: 'string', enum: [...GARMENT_CATEGORIES] },
      gap_id: { type: 'string', maxLength: 120 },
      color: { type: 'string', maxLength: 80 },
      formality: { type: 'string', enum: [...FORMALITIES] },
      min_price: { type: 'number', minimum: 0 },
      max_price: { type: 'number', minimum: 0 },
      limit: { type: 'integer', minimum: 1, maximum: 50 },
      urls: { type: 'array', items: { type: 'string' }, maxItems: 5 },
    },
    [],
    { openWorld: true },
  ),
  makeTool(
    'score_product',
    'Score a candidate product (0-100) against the owned closet and style profile with pairs_with[], size_match, budget_fit, style_match, and rationale.',
    {
      product_id: { type: 'string', maxLength: 200 },
      product: { type: 'object' },
    },
  ),
  makeTool(
    'preview_product_with_closet',
    'Render a Try-with-Closet flat-lay PNG combining a candidate product (dashed border + candidate badge) alongside matching owned pieces.',
    {
      product_id: { type: 'string', maxLength: 200 },
      product: { type: 'object' },
      with_item_ids: { type: 'array', items: { type: 'string' } },
      layout: { type: 'string', enum: [...OUTFIT_LAYOUTS] },
    },
  ),
  makeTool(
    'add_wishlist_item',
    'Save a candidate product to the owner Wishlist with product_url, price, currency, and price_checked_at. Never auto-purchases.',
    {
      id: { type: 'string', maxLength: 120 },
      name: { type: 'string', minLength: 1, maxLength: 160 },
      brand: { type: 'string', maxLength: 100 },
      category: { type: 'string', enum: [...GARMENT_CATEGORIES] },
      subtype: { type: 'string', maxLength: 80 },
      color_primary: { type: 'string', maxLength: 60 },
      material: { type: 'string', maxLength: 160 },
      size: { type: 'string', maxLength: 60 },
      product_url: { type: 'string', maxLength: 2048 },
      image_url: { type: 'string', maxLength: 2048 },
      price: { type: 'number', minimum: 0 },
      currency: { type: 'string', maxLength: 10 },
      price_checked_at: { type: 'string', maxLength: 64 },
      added_by: { type: 'string', maxLength: 120 },
    },
    ['name'],
    { write: true, idempotent: true },
  ),
  makeTool(
    'mark_purchased',
    'Promote an existing Wishlist piece to the Owned Closet after owner purchase confirmation. Never triggers an automated purchase.',
    {
      id: { type: 'string', minLength: 1, maxLength: 200 },
      size: { type: 'string', maxLength: 60 },
      purchased_at: { type: 'string', maxLength: 64 },
      actor: { type: 'string', maxLength: 120 },
    },
    ['id'],
    { write: true, idempotent: true },
  ),
  makeTool(
    'log_wear_or_packing',
    'Log worn, packed, liked, rejected, or swapped events on items or outfits, updating wear_count, last_worn_at, laundry_status, packed_in, and outfit feedback.',
    {
      event_type: { type: 'string', enum: [...WEAR_EVENT_TYPES] },
      item_ids: { type: 'array', items: { type: 'string' } },
      outfit_id: { type: 'string', maxLength: 200 },
      bag_name: { type: 'string', maxLength: 100 },
      reason: { type: 'string', maxLength: 500 },
      actor: { type: 'string', maxLength: 120 },
    },
    ['event_type'],
    { write: true, idempotent: false },
  ),
];

export const platformToolMap = new Map(platformMcpTools.map(tool => [tool.name, tool]));

export function isPlatformTool(name: string): boolean {
  return platformToolMap.has(name);
}

export function validatePlatformToolArgs(name: string, args: unknown): Record<string, unknown> {
  const def = platformToolMap.get(name);
  if (!def) throw new Error(`Unknown tool: ${name}`);
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new Error('Tool arguments must be a JSON object.');
  }
  const value = args as Record<string, unknown>;
  const allowed = def.inputSchema.properties;
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(allowed, key)) {
      throw new Error(`Unknown argument "${key}" for tool "${name}".`);
    }
  }
  for (const req of def.inputSchema.required) {
    if (value[req] === undefined || value[req] === null || value[req] === '') {
      throw new Error(`Missing required argument "${req}" for tool "${name}".`);
    }
  }
  return value;
}

export async function executePlatformTool(
  service: DaywearPlatformService,
  accountId: string,
  name: string,
  rawArgs: unknown,
  defaultActor = 'agent:mcp',
): Promise<unknown> {
  const args = validatePlatformToolArgs(name, rawArgs ?? {});

  switch (name) {
    case 'get_wardrobe_index':
      return service.getWardrobeIndex(accountId, {
        wardrobe_status: args.wardrobe_status as never,
      });
    case 'search_items':
      return service.searchItems(accountId, args as never);
    case 'get_item':
      return service.getItem(accountId, String(args.id));
    case 'get_item_image':
      return service.getItemImage(accountId, String(args.id), {
        kind: args.kind as never,
        view: args.view as string | undefined,
        include_base64: Boolean(args.include_base64),
      });
    case 'update_item':
      return service.updateItem(accountId, String(args.id), args.patch as Record<string, unknown>, {
        updated_by: (args.updated_by as string | undefined) ?? defaultActor,
        field_confidence: args.field_confidence as Record<string, number> | undefined,
      });
    case 'propose_items':
      return service.proposeItems(
        accountId,
        args.proposals as never,
        (args.proposed_by as string | undefined) ?? defaultActor,
        typeof args.fetch_url === 'boolean' ? { fetch_url: args.fetch_url } : undefined,
      );
    case 'get_style_profile':
      return service.getStyleProfile(accountId);
    case 'update_style_profile':
      return service.updateStyleProfile(
        accountId,
        args.patch as never,
        (args.updated_by as string | undefined) ?? defaultActor,
      );
    case 'list_outfits':
      return service.listOutfits(accountId, args as never);
    case 'get_outfit':
      return service.getOutfit(accountId, String(args.id));
    case 'create_outfit':
      return service.createOutfit(accountId, {
        ...args,
        created_by: (args.created_by as string | undefined) ?? defaultActor,
      } as Parameters<DaywearPlatformService['createOutfit']>[1]);
    case 'update_outfit':
      return service.updateOutfit(accountId, String(args.id), args.patch as never);
    case 'render_outfit': {
      const rendered = await service.renderOutfit(accountId, args as never);
      return {
        outfit_id: rendered.outfit_id,
        flatlay_url: rendered.flatlay_url,
        ...(rendered.open_url ? { open_url: rendered.open_url } : {}),
        layout: rendered.layout,
        width: rendered.width,
        height: rendered.height,
        mime_type: rendered.mimeType,
        png_bytes: rendered.png.byteLength,
        png_base64: rendered.png_base64,
        rendered_with_images: rendered.renderedWithImages,
        placeholder_cards: rendered.placeholderCards,
        missing_image_item_ids: rendered.missingImageItemIds,
        ...(rendered.warning ? { warning: rendered.warning } : {}),
        ...(args.include_svg ? { svg: rendered.svg } : {}),
      };
    }
    case 'suggest_outfits':
      return service.suggestOutfits(accountId, args as never);
    case 'build_pack_list':
      return service.buildPackList(accountId, {
        ...args,
        created_by: (args.created_by as string | undefined) ?? defaultActor,
      } as Parameters<DaywearPlatformService['buildPackList']>[1]);
    case 'analyze_closet_gaps':
      return service.analyzeClosetGaps(accountId);
    case 'find_products':
      return service.findProducts(accountId, args as never);
    case 'score_product':
      return service.scoreProduct(accountId, args as never);
    case 'preview_product_with_closet': {
      const preview = await service.previewProductWithCloset(accountId, args as never);
      return {
        product: preview.product,
        score: preview.score,
        paired_item_ids: preview.paired_item_ids,
        paired_items: preview.paired_items,
        candidate: preview.candidate,
        mime_type: preview.mime_type,
        width: preview.width,
        height: preview.height,
        png_bytes: preview.png.byteLength,
        png_base64: preview.png_base64,
        rendered_with_images: preview.rendered_with_images,
        placeholder_cards: preview.placeholder_cards,
        missing_image_item_ids: preview.missing_image_item_ids,
        ...(preview.warning ? { warning: preview.warning } : {}),
      };
    }
    case 'add_wishlist_item':
      return service.addWishlistItem(accountId, {
        ...args,
        added_by: (args.added_by as string | undefined) ?? defaultActor,
      } as Parameters<DaywearPlatformService['addWishlistItem']>[1]);
    case 'mark_purchased':
      return service.markPurchased(accountId, String(args.id), {
        size: args.size as string | undefined,
        purchased_at: args.purchased_at as string | undefined,
        actor: (args.actor as string | undefined) ?? defaultActor,
      });
    case 'log_wear_or_packing':
      return service.logWearOrPacking(accountId, {
        ...args,
        actor: (args.actor as string | undefined) ?? defaultActor,
      } as Parameters<DaywearPlatformService['logWearOrPacking']>[1]);
    default:
      throw new Error(`Unhandled platform tool: ${name}`);
  }
}
