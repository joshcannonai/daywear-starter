import {
  type OutfitTokenPayload,
  extractOutfitTokenFromRequest,
  verifyOutfitToken,
} from './outfit-token.js';
import type { DaywearPlatformService } from './service.js';
import {
  type AuthorizeRequestOptions,
  type VercelAuthResult,
  authorizeVercelRequest,
} from './vercel-auth.js';

export type ApiV1AuthResult =
  | (Extract<VercelAuthResult, { ok: true }> & { outfitTokenPayload?: undefined })
  | {
      ok: true;
      mode: 'outfit-token';
      accountId: string;
      actor: string;
      outfitTokenPayload: OutfitTokenPayload;
    }
  | Extract<VercelAuthResult, { ok: false }>;

export function isOutfitSessionRoute(rel: string | null, method: string): boolean {
  const upper = method.toUpperCase();
  return (
    (rel === '/outfit-session' && upper === 'GET') ||
    (rel === '/outfit-session/save' && upper === 'POST')
  );
}

/**
 * Authorizes requests to /api/v1/* endpoints.
 * - Outfit-swap tokens (X-Daywear-Outfit-Token / Authorization: OutfitToken <token>)
 *   are ONLY permitted on GET /api/v1/outfit-session and POST /api/v1/outfit-session/save.
 * - ALL OTHER /api/v1/* routes strictly require owner auth (authorizeVercelRequest)
 *   and reject outfit-swap tokens with 401.
 */
export async function authorizeApiV1Request(
  request: Request,
  options: AuthorizeRequestOptions = {},
): Promise<ApiV1AuthResult> {
  const url = new URL(request.url);
  const rel = resolveApiV1RelativePath(url);
  const outfitToken = extractOutfitTokenFromRequest(request);
  const sessionRoute = isOutfitSessionRoute(rel, request.method);

  if (!sessionRoute) {
    if (outfitToken) {
      return {
        ok: false,
        status: 401,
        error: 'Outfit token is not permitted on this endpoint.',
      };
    }
    return authorizeVercelRequest(request, options);
  }

  if (outfitToken) {
    const verified = verifyOutfitToken(outfitToken, { env: options.env });
    if (!verified.ok) {
      return {
        ok: false,
        status: 401,
        error: verified.error,
      };
    }
    return {
      ok: true,
      mode: 'outfit-token',
      accountId: verified.payload.accountId,
      actor: 'outfit-token',
      outfitTokenPayload: verified.payload,
    };
  }

  return authorizeVercelRequest(request, options);
}

const json = (value: unknown, status = 200) =>
  Response.json(value, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (!text.trim()) return {};
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Request body must be a JSON object.');
  }
  return parsed as Record<string, unknown>;
}

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function resolveApiV1RelativePath(url: URL): string | null {
  if (url.pathname === '/api/v1' || url.pathname === '/api/v1/') {
    const rewritten = url.searchParams.get('__path');
    if (rewritten !== null) {
      const clean = rewritten.replace(/^\/+/, '');
      return clean ? `/${clean}` : '/';
    }
    return url.pathname === '/api/v1/' ? '/' : null;
  }
  if (url.pathname.startsWith('/api/v1/')) {
    return url.pathname.slice('/api/v1'.length);
  }
  return null;
}

export function createPlatformRestHandler(service: DaywearPlatformService) {
  return async (
    request: Request,
    accountId: string,
    actor = 'owner',
    context?: { outfitTokenPayload?: OutfitTokenPayload },
  ): Promise<Response | null> => {
    const url = new URL(request.url);
    const rel = resolveApiV1RelativePath(url);
    if (rel === null) return null;

    const method = request.method.toUpperCase();

    try {
      // Interactive outfit swap session endpoints
      if (rel === '/outfit-session' && method === 'GET') {
        if (context?.outfitTokenPayload) {
          return json(
            await service.getOutfitSession(accountId, {
              tokenPayload: context.outfitTokenPayload,
            }),
          );
        }
        const outfitId = url.searchParams.get('outfit_id')?.trim() || undefined;
        const rawItemIds = url.searchParams.get('item_ids')?.trim() || undefined;
        const itemIds = rawItemIds
          ? rawItemIds
              .split(',')
              .map(s => s.trim())
              .filter(Boolean)
          : undefined;
        return json(
          await service.getOutfitSession(accountId, {
            outfitId,
            itemIds,
            title: url.searchParams.get('title') || undefined,
            occasion: url.searchParams.get('occasion') || undefined,
            place: url.searchParams.get('place') || undefined,
          }),
        );
      }

      if (rel === '/outfit-session/save' && method === 'POST') {
        const body = await readJsonBody(request);
        const tokenCtx = context?.outfitTokenPayload;
        const itemIds = Array.isArray(body.item_ids)
          ? (body.item_ids as string[])
          : Array.isArray(body.itemIds)
            ? (body.itemIds as string[])
            : [];
        return json(
          await service.saveOutfitSession(
            accountId,
            {
              item_ids: itemIds,
              name: typeof body.name === 'string' ? body.name : tokenCtx?.title,
              occasion: typeof body.occasion === 'string' ? body.occasion : tokenCtx?.occasion,
              place: typeof body.place === 'string' ? body.place : tokenCtx?.place,
              weather:
                body.weather && typeof body.weather === 'object' && !Array.isArray(body.weather)
                  ? (body.weather as never)
                  : tokenCtx?.weather,
              notes: typeof body.notes === 'string' ? body.notes : undefined,
            },
            actor,
          ),
          201,
        );
      }
      // 1. GET /api/v1/wardrobe/index
      if (rel === '/wardrobe/index' && method === 'GET') {
        const status = url.searchParams.get('wardrobe_status') ?? undefined;
        return json(await service.getWardrobeIndex(accountId, { wardrobe_status: status as never }));
      }

      // 2. GET /api/v1/items
      if (rel === '/items' && method === 'GET') {
        const sp = url.searchParams;
        const num = (k: string) => {
          const v = sp.get(k);
          if (v === null || v === '') return undefined;
          const parsed = Number(v);
          return Number.isFinite(parsed) ? parsed : undefined;
        };
        return json(
          await service.searchItems(accountId, {
            wardrobe_status: (sp.get('wardrobe_status') || undefined) as never,
            category: (sp.get('category') || undefined) as never,
            layer_role: (sp.get('layer_role') || undefined) as never,
            warmth_min: num('warmth_min'),
            warmth_max: num('warmth_max'),
            temp_f: num('temp_f'),
            weather: (sp.get('weather') || undefined) as never,
            formality: (sp.get('formality') || undefined) as never,
            color: sp.get('color') || undefined,
            preference: (sp.get('preference') || undefined) as never,
            condition: (sp.get('condition') || undefined) as never,
            laundry_status: (sp.get('laundry_status') || undefined) as never,
            location: (sp.get('location') || undefined) as never,
            packed_in: sp.get('packed_in') || undefined,
            query: sp.get('query') || undefined,
            limit: num('limit'),
            offset: num('offset'),
          }),
        );
      }

      // 4. GET /api/v1/items/:id/image
      const itemImageMatch = /^\/items\/([^/]+)\/image$/.exec(rel);
      if (itemImageMatch && method === 'GET') {
        const id = safeDecodeSegment(itemImageMatch[1]);
        return json(
          await service.getItemImage(accountId, id, {
            kind: (url.searchParams.get('kind') || undefined) as never,
            view: url.searchParams.get('view') || undefined,
            include_base64: url.searchParams.get('include_base64') === 'true',
          }),
        );
      }

      // 3 & 5. GET / PATCH /api/v1/items/:id
      const itemMatch = /^\/items\/([^/]+)$/.exec(rel);
      if (itemMatch) {
        const id = safeDecodeSegment(itemMatch[1]);
        if (method === 'GET') return json(await service.getItem(accountId, id));
        if (method === 'PATCH' || method === 'PUT') {
          const body = await readJsonBody(request);
          const patch = (body.patch && typeof body.patch === 'object' ? body.patch : body) as Record<string, unknown>;
          const updatedBy =
            typeof body.updated_by === 'string' && body.updated_by.trim()
              ? body.updated_by.trim()
              : actor;
          const cleanPatch = { ...patch };
          delete cleanPatch.updated_by;
          delete cleanPatch.field_confidence;
          return json(
            await service.updateItem(accountId, id, cleanPatch, {
              updated_by: updatedBy,
              field_confidence: body.field_confidence as Record<string, number> | undefined,
            }),
          );
        }
        return json({ error: 'Method not allowed.' }, 405);
      }

      // 6. Proposals
      if (rel === '/proposals') {
        if (method === 'GET') {
          const status = (url.searchParams.get('status') || undefined) as 'pending' | 'approved' | 'rejected' | undefined;
          return json({ proposals: await service.listProposals(accountId, status) });
        }
        if (method === 'POST') {
          const body = await readJsonBody(request);
          const proposals = Array.isArray(body.proposals) ? body.proposals : [body];
          return json(
            await service.proposeItems(
              accountId,
              proposals as never,
              typeof body.proposed_by === 'string' ? body.proposed_by : actor,
              typeof body.fetch_url === 'boolean' ? { fetch_url: body.fetch_url } : undefined,
            ),
            201,
          );
        }
      }
      const proposalActionMatch = /^\/proposals\/([^/]+)\/(approve|reject)$/.exec(rel);
      if (proposalActionMatch && method === 'POST') {
        const [, rawId, decision] = proposalActionMatch;
        return json(
          await service.reviewProposal(
            accountId,
            safeDecodeSegment(rawId),
            decision as 'approve' | 'reject',
          ),
        );
      }

      // 7. Style Profile
      if (rel === '/style-profile') {
        if (method === 'GET') return json(await service.getStyleProfile(accountId));
        if (method === 'PUT' || method === 'PATCH') {
          const body = await readJsonBody(request);
          const patch = (body.patch && typeof body.patch === 'object' ? body.patch : body) as Record<string, unknown>;
          const updatedBy = typeof body.updated_by === 'string' ? body.updated_by : actor;
          return json(await service.updateStyleProfile(accountId, patch as never, updatedBy));
        }
      }

      // 10a. POST /api/v1/outfits/render
      if (rel === '/outfits/render' && method === 'POST') {
        const body = await readJsonBody(request);
        const rendered = await service.renderOutfit(accountId, body as never);
        if (request.headers.get('accept')?.includes('image/png')) {
          return new Response(Buffer.from(rendered.png), {
            status: 200,
            headers: {
              'Content-Type': 'image/png',
              'Cache-Control': 'no-store',
              'X-Content-Type-Options': 'nosniff',
              'X-Daywear-Rendered-With-Images': rendered.renderedWithImages ? 'true' : 'false',
              'X-Daywear-Placeholder-Cards': rendered.placeholderCards ? 'true' : 'false',
            },
          });
        }
        return json({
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
          ...(body.include_svg ? { svg: rendered.svg } : {}),
        });
      }

      // 11. POST /api/v1/outfits/suggest
      if (rel === '/outfits/suggest' && method === 'POST') {
        const body = await readJsonBody(request);
        return json(await service.suggestOutfits(accountId, body as never));
      }

      // 10b. GET /api/v1/outfits/:id/flatlay.png or /api/v1/outfits/:id/render
      const flatlayMatch = /^\/outfits\/([^/]+)\/(?:flatlay\.png|render)$/.exec(rel);
      if (flatlayMatch && method === 'GET') {
        const outfitId = safeDecodeSegment(flatlayMatch[1]);
        const layout = (url.searchParams.get('layout') || undefined) as never;
        const rendered = await service.renderOutfit(accountId, { outfit_id: outfitId, layout });
        return new Response(Buffer.from(rendered.png), {
          status: 200,
          headers: {
            'Content-Type': 'image/png',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'X-Daywear-Rendered-With-Images': rendered.renderedWithImages ? 'true' : 'false',
            'X-Daywear-Placeholder-Cards': rendered.placeholderCards ? 'true' : 'false',
          },
        });
      }

      // 8 & 9. Outfits CRUD
      if (rel === '/outfits') {
        if (method === 'GET') {
          const sp = url.searchParams;
          return json(
            await service.listOutfits(accountId, {
              status: (sp.get('status') || undefined) as never,
              created_by: sp.get('created_by') || undefined,
              occasion: sp.get('occasion') || undefined,
              place: sp.get('place') || undefined,
            }),
          );
        }
        if (method === 'POST') {
          const body = await readJsonBody(request);
          return json(
            await service.createOutfit(accountId, {
              ...body,
              created_by: typeof body.created_by === 'string' ? body.created_by : actor,
            } as Parameters<DaywearPlatformService['createOutfit']>[1]),
            201,
          );
        }
      }

      const outfitMatch = /^\/outfits\/([^/]+)$/.exec(rel);
      if (outfitMatch) {
        const id = safeDecodeSegment(outfitMatch[1]);
        if (method === 'GET') return json(await service.getOutfit(accountId, id));
        if (method === 'PATCH' || method === 'PUT') {
          const body = await readJsonBody(request);
          const patch = (body.patch && typeof body.patch === 'object' ? body.patch : body) as Record<string, unknown>;
          return json(await service.updateOutfit(accountId, id, patch as never));
        }
      }

      // 12. POST /api/v1/pack-lists
      if (rel === '/pack-lists' && method === 'POST') {
        const body = await readJsonBody(request);
        return json(
          await service.buildPackList(accountId, {
            ...body,
            created_by: typeof body.created_by === 'string' ? body.created_by : actor,
          } as Parameters<DaywearPlatformService['buildPackList']>[1]),
          201,
        );
      }

      // 13. GET /api/v1/gaps
      if (rel === '/gaps' && method === 'GET') {
        return json(await service.analyzeClosetGaps(accountId));
      }

      // 14. GET /api/v1/products/search or POST /api/v1/products/find
      if (rel === '/products/search' && method === 'GET') {
        const sp = url.searchParams;
        return json(
          await service.findProducts(accountId, {
            query: sp.get('query') || undefined,
            category: (sp.get('category') || undefined) as never,
            gap_id: sp.get('gap_id') || undefined,
            color: sp.get('color') || undefined,
            formality: (sp.get('formality') || undefined) as never,
            min_price: sp.get('min_price') ? Number(sp.get('min_price')) : undefined,
            max_price: sp.get('max_price') ? Number(sp.get('max_price')) : undefined,
            limit: sp.get('limit') ? Number(sp.get('limit')) : undefined,
          }),
        );
      }
      if (rel === '/products/find' && method === 'POST') {
        const body = await readJsonBody(request);
        return json(await service.findProducts(accountId, body as never));
      }

      // 15. POST /api/v1/products/score
      if (rel === '/products/score' && method === 'POST') {
        const body = await readJsonBody(request);
        return json(await service.scoreProduct(accountId, body as never));
      }

      // 16. POST /api/v1/products/preview
      if (rel === '/products/preview' && method === 'POST') {
        const body = await readJsonBody(request);
        const preview = await service.previewProductWithCloset(accountId, body as never);
        return json({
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
        });
      }

      // 17a. POST /api/v1/wishlist
      if (rel === '/wishlist' && method === 'POST') {
        const body = await readJsonBody(request);
        return json(
          await service.addWishlistItem(accountId, {
            ...body,
            added_by: typeof body.added_by === 'string' ? body.added_by : actor,
          } as Parameters<DaywearPlatformService['addWishlistItem']>[1]),
          201,
        );
      }

      // 17b. POST /api/v1/wishlist/:id/purchase
      const purchaseMatch = /^\/wishlist\/([^/]+)\/purchase$/.exec(rel);
      if (purchaseMatch && method === 'POST') {
        const id = safeDecodeSegment(purchaseMatch[1]);
        const body = await readJsonBody(request);
        return json(
          await service.markPurchased(accountId, id, {
            size: typeof body.size === 'string' ? body.size : undefined,
            purchased_at: typeof body.purchased_at === 'string' ? body.purchased_at : undefined,
            actor: typeof body.actor === 'string' ? body.actor : actor,
          }),
        );
      }

      // 18. POST /api/v1/events
      if (rel === '/events' && method === 'POST') {
        const body = await readJsonBody(request);
        return json(
          await service.logWearOrPacking(accountId, {
            ...body,
            actor: typeof body.actor === 'string' ? body.actor : actor,
          } as Parameters<DaywearPlatformService['logWearOrPacking']>[1]),
          201,
        );
      }

      return json({ error: 'Platform API endpoint not found.' }, 404);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Platform request failed.';
      const status = /not found/i.test(message) ? 404 : 400;
      return json({ error: message }, status);
    }
  };
}
