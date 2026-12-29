import type {
  ClosetGap,
  GarmentRecord,
  ItemProposal,
  OutfitRecord,
  ProductCandidate,
  ProductScoreBreakdown,
  StyleProfile,
  WearEventType,
} from '../../platform/schema';
import type { OutfitSessionResponse } from '../../platform/service';

export type PlatformTokenProvider = () => Promise<string | null>;

export class PlatformApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'PlatformApiError';
    this.status = status;
  }
}

let tokenProvider: PlatformTokenProvider | null = null;

export function setPlatformAuthTokenProvider(provider: PlatformTokenProvider | null): void {
  tokenProvider = provider;
}

export function getPlatformAuthTokenProvider(): PlatformTokenProvider | null {
  return tokenProvider;
}

async function getAuthHeaders(existing?: HeadersInit, hasBody = false): Promise<Headers> {
  const headers = new Headers(existing);
  if (hasBody && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('Authorization') && tokenProvider) {
    try {
      const token = await tokenProvider();
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
    } catch {
      // Proceed without an Authorization header; protected endpoints will return 401.
    }
  }
  return headers;
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = await getAuthHeaders(init?.headers, Boolean(init?.body));
  const response = await fetch(url, {
    ...init,
    headers,
  });
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const body = (await response.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // ignore non-json error body
    }
    throw new PlatformApiError(response.status, message);
  }
  return (await response.json()) as T;
}

export async function fetchPlatformImageBlobUrl(
  url: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const headers = await getAuthHeaders(undefined, false);
  const response = await fetch(url, { headers, signal });
  if (!response.ok) return null;
  const blob = await response.blob();
  return URL.createObjectURL(blob);
}

export const platformApi = {
  listItems: (params?: { wardrobe_status?: string; category?: string }) => {
    const query = new URLSearchParams();
    if (params?.wardrobe_status) query.set('wardrobe_status', params.wardrobe_status);
    if (params?.category) query.set('category', params.category);
    const qs = query.toString();
    return apiJson<{ items: GarmentRecord[]; total: number; revision: number }>(
      `/api/v1/items${qs ? `?${qs}` : ''}`,
    );
  },

  getItem: (id: string) =>
    apiJson<{
      item: GarmentRecord;
      uncertain_fields: { field: string; value: unknown; confidence: number }[];
      revision: number;
    }>(`/api/v1/items/${encodeURIComponent(id)}`),

  patchItem: (id: string, patch: Record<string, unknown>, updatedBy = 'owner') =>
    apiJson<{
      item: GarmentRecord;
      applied_fields: string[];
      protected_fields: string[];
      revision: number;
    }>(`/api/v1/items/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ patch, updated_by: updatedBy }),
    }),

  listProposals: (status?: 'pending' | 'approved' | 'rejected') =>
    apiJson<{ proposals: ItemProposal[] }>(
      `/api/v1/proposals${status ? `?status=${encodeURIComponent(status)}` : ''}`,
    ),

  reviewProposal: (id: string, decision: 'approve' | 'reject') =>
    apiJson<{ proposal: ItemProposal; added_item?: GarmentRecord; revision: number }>(
      `/api/v1/proposals/${encodeURIComponent(id)}/${decision}`,
      { method: 'POST', body: JSON.stringify({}) },
    ),

  getStyleProfile: () =>
    apiJson<{ style_profile: StyleProfile; revision: number }>('/api/v1/style-profile'),

  updateStyleProfile: (patch: Partial<StyleProfile>) =>
    apiJson<{ style_profile: StyleProfile; revision: number }>('/api/v1/style-profile', {
      method: 'PATCH',
      body: JSON.stringify({ patch, updated_by: 'owner' }),
    }),

  listOutfits: () =>
    apiJson<{ outfits: OutfitRecord[]; total: number; revision: number }>('/api/v1/outfits'),

  logEvent: (payload: {
    event_type: WearEventType;
    item_ids?: string[];
    outfit_id?: string;
    bag_name?: string;
    reason?: string;
  }) =>
    apiJson<{ event: unknown; updated_items: string[]; updated_outfit?: OutfitRecord }>(
      '/api/v1/events',
      {
        method: 'POST',
        body: JSON.stringify({ ...payload, actor: 'owner' }),
      },
    ),

  analyzeGaps: () =>
    apiJson<{ gaps: ClosetGap[]; owned_count: number; revision: number }>('/api/v1/gaps'),

  findProducts: (params: { gap_id?: string; category?: string; query?: string; limit?: number }) =>
    apiJson<{ candidates: ProductCandidate[]; sources_searched: string[]; total: number }>(
      '/api/v1/products/find',
      {
        method: 'POST',
        body: JSON.stringify(params),
      },
    ),

  scoreProduct: (productId: string) =>
    apiJson<{ product: ProductCandidate; score: ProductScoreBreakdown }>(
      '/api/v1/products/score',
      {
        method: 'POST',
        body: JSON.stringify({ product_id: productId }),
      },
    ),

  previewProduct: (productId: string, withItemIds?: string[]) =>
    apiJson<{
      product: ProductCandidate;
      score: ProductScoreBreakdown;
      paired_items: { id: string; name: string; category: string; color_primary: string }[];
      png_base64: string;
      mime_type: string;
    }>('/api/v1/products/preview', {
      method: 'POST',
      body: JSON.stringify({ product_id: productId, with_item_ids: withItemIds }),
    }),

  addWishlistItem: (product: ProductCandidate) =>
    apiJson<{ item: GarmentRecord; already_exists: boolean }>('/api/v1/wishlist', {
      method: 'POST',
      body: JSON.stringify({
        id: product.id,
        name: product.name,
        brand: product.brand,
        category: product.category,
        subtype: product.subtype,
        color_primary: product.color_primary,
        material: product.material,
        product_url: product.product_url,
        image_url: product.image_url,
        price: product.price,
        currency: product.currency,
        price_checked_at: product.price_checked_at,
        added_by: 'owner',
      }),
    }),

  markPurchased: (id: string, size?: string) =>
    apiJson<{ item: GarmentRecord; promoted: boolean }>(
      `/api/v1/wishlist/${encodeURIComponent(id)}/purchase`,
      {
        method: 'POST',
        body: JSON.stringify({ size, actor: 'owner' }),
      },
    ),

  getOutfitSession: (params: { outfitToken?: string; outfitId?: string }) => {
    const query = new URLSearchParams();
    if (params.outfitId) query.set('outfit_id', params.outfitId);
    const qs = query.toString();
    const headers: Record<string, string> = {};
    if (params.outfitToken) {
      headers['X-Daywear-Outfit-Token'] = params.outfitToken;
    }
    return apiJson<OutfitSessionResponse>(`/api/v1/outfit-session${qs ? `?${qs}` : ''}`, {
      headers,
    });
  },

  saveOutfitSession: (
    payload: {
      item_ids: string[];
      name?: string;
      occasion?: string;
      place?: string;
      weather?: {
        temp_f?: number;
        low_f?: number;
        high_f?: number;
        conditions?: string[];
      };
      notes?: string;
    },
    options?: { outfitToken?: string },
  ) => {
    const headers: Record<string, string> = {};
    if (options?.outfitToken) {
      headers['X-Daywear-Outfit-Token'] = options.outfitToken;
    }
    return apiJson<{
      id: string;
      app_url: string;
      flatlay_url: string;
      open_url?: string;
      outfit: OutfitRecord;
      revision: number;
    }>('/api/v1/outfit-session/save', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  },
};
