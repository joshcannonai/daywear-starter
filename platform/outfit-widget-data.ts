// Compact, model-hidden payload for the interactive outfit widget. Built from an
// outfit session (web deep link) or from tool results (ChatGPT / MCP Apps).
import type { OutfitSessionGarment, OutfitSessionResponse } from './service.js';

export const OUTFIT_WIDGET_PAYLOAD_VERSION = 1;

export const WIDGET_SLOTS = ['headwear', 'top', 'layer', 'bottom', 'footwear', 'accessory'] as const;
export type WidgetSlot = (typeof WIDGET_SLOTS)[number];

export interface WidgetPiece {
  id: string;
  name: string;
  slot: WidgetSlot;
  category: string;
  subtype: string;
  color_primary: string;
  brand?: string;
  /** Front cutout (views.angle_0 or the primary cutout). */
  front: string | null;
  /** Recorded back cutout; null means the widget mirrors the front and labels it. */
  back: string | null;
  /** Ordered rotation frames (8 at 45° or 16 at 22.5°), clockwise from the front. */
  frames: string[] | null;
  weather_fit?: boolean;
  weather_fit_label?: string | null;
}

export interface WidgetLook {
  title: string;
  item_ids: string[];
  open_url?: string;
  rationale?: string;
}

export interface OutfitWidgetPayload {
  version: typeof OUTFIT_WIDGET_PAYLOAD_VERSION;
  title: string;
  occasion?: string;
  place?: string;
  weather_label?: string;
  weather?: OutfitSessionResponse['session']['weather'];
  expires_at?: string | null;
  looks: WidgetLook[];
  pieces: Record<string, WidgetPiece>;
  /** Weather-ranked alternatives per slot (ids into `pieces`). */
  alternatives: Record<WidgetSlot, string[]>;
}

export function formatWidgetWeather(weather?: OutfitSessionResponse['session']['weather']): string | undefined {
  if (!weather) return undefined;
  const parts: string[] = [];
  if (typeof weather.low_f === 'number' && typeof weather.high_f === 'number') {
    parts.push(`${Math.round(weather.low_f)}–${Math.round(weather.high_f)}°F`);
  } else if (typeof weather.temp_f === 'number') {
    parts.push(`${Math.round(weather.temp_f)}°F`);
  } else if (typeof weather.high_f === 'number') {
    parts.push(`${Math.round(weather.high_f)}°F`);
  } else if (typeof weather.low_f === 'number') {
    parts.push(`${Math.round(weather.low_f)}°F`);
  }
  if (weather.conditions?.length) parts.push(weather.conditions.slice(0, 2).join(', '));
  return parts.length ? parts.join(' · ') : undefined;
}

/** Keeps https URLs and root-relative paths; root-relative paths become absolute when an origin is given. */
export function normalizeWidgetImageUrl(raw: unknown, origin?: string): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || value.startsWith('asset:')) return null;
  if (/^https:\/\//i.test(value)) return value;
  if (value.startsWith('/') && !value.startsWith('//')) {
    return origin ? `${origin.replace(/\/+$/, '')}${value}` : value;
  }
  return null;
}

export interface GarmentViewSet {
  front: string | null;
  back: string | null;
  frames: string[] | null;
}

/** Parses `views.angles8` as a JSON array of eight HTTPS/root-relative URLs. */
export function parseAngles8(raw: unknown, origin?: string): string[] | null {
  let values: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      values = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(values) || values.length !== 8) return null;
  const urls = values.map(value => normalizeWidgetImageUrl(value, origin));
  return urls.every((url): url is string => Boolean(url)) ? urls : null;
}

/**
 * Reads front/back/rotation frames from a garment's `views` map.
 * `angle_<n>` keys use 45° steps (angle_0 front, angle_4 back) unless an index
 * above 7 is present, in which case they use 22.5° steps (angle_8 back).
 * `rotation16_<n>` keys always use 22.5° steps.
 * `views.angles8` is a JSON array of the same eight 45° URLs and fills any
 * missing `angle_0..angle_7` keys.
 */
export function resolveGarmentViews(
  garment: { views?: Record<string, string> | null; back_cutout_url?: string | null },
  primaryFront: string | null,
  origin?: string,
): GarmentViewSet {
  const views = garment.views ?? {};
  const collect = (prefix: string) => {
    const out = new Map<number, string>();
    for (const [key, value] of Object.entries(views)) {
      const match = new RegExp(`^${prefix}_(\\d{1,2})$`).exec(key);
      if (!match) continue;
      const url = normalizeWidgetImageUrl(value, origin);
      if (url) out.set(Number(match[1]), url);
    }
    return out;
  };
  const complete = (map: Map<number, string>, n: number) =>
    Array.from({ length: n }, (_, i) => map.get(i)).every(Boolean) ? Array.from({ length: n }, (_, i) => map.get(i)!) : null;

  const angle = collect('angle');
  const angles8 = parseAngles8(views.angles8, origin);
  if (angles8) {
    for (let i = 0; i < 8; i++) {
      if (!angle.has(i)) angle.set(i, angles8[i]);
    }
  }
  const rotation16 = collect('rotation16');
  const angleSteps = [...angle.keys()].some(i => i > 7) ? 16 : 8;

  const frames = complete(rotation16, 16) ?? (angleSteps === 16 ? complete(angle, 16) : complete(angle, 8));
  const front = normalizeWidgetImageUrl(primaryFront, origin) ?? angle.get(0) ?? rotation16.get(0) ?? normalizeWidgetImageUrl(views.front, origin);
  const back =
    normalizeWidgetImageUrl(garment.back_cutout_url, origin) ??
    angle.get(angleSteps / 2) ??
    rotation16.get(8) ??
    normalizeWidgetImageUrl(views.back, origin) ??
    null;
  return { front: front ?? null, back, frames };
}

function toWidgetPiece(
  garment: OutfitSessionGarment & { weather_fit?: boolean; weather_fit_label?: string | null },
  origin?: string,
): WidgetPiece {
  const views = resolveGarmentViews(garment, garment.resolved_photo_url, origin);
  return {
    id: garment.id,
    name: garment.name,
    slot: garment.slot,
    category: garment.category,
    subtype: garment.subtype ?? '',
    color_primary: garment.color_primary,
    ...(garment.brand ? { brand: garment.brand } : {}),
    front: views.front,
    back: views.back,
    frames: views.frames,
    ...(typeof garment.weather_fit === 'boolean' ? { weather_fit: garment.weather_fit } : {}),
    ...(garment.weather_fit_label !== undefined ? { weather_fit_label: garment.weather_fit_label } : {}),
  };
}

export function buildOutfitWidgetPayload(
  session: OutfitSessionResponse,
  options: { origin?: string; maxAlternatives?: number; looks?: WidgetLook[] } = {},
): OutfitWidgetPayload {
  const max = options.maxAlternatives ?? 12;
  const pieces: Record<string, WidgetPiece> = {};
  for (const item of session.current_items) pieces[item.id] = toWidgetPiece(item, options.origin);

  const alternatives = Object.fromEntries(WIDGET_SLOTS.map(slot => [slot, [] as string[]])) as Record<WidgetSlot, string[]>;
  for (const slot of WIDGET_SLOTS) {
    const ranked = session.slots[slot] ?? [];
    for (const candidate of ranked.slice(0, max)) {
      pieces[candidate.id] = toWidgetPiece(candidate, options.origin);
      alternatives[slot].push(candidate.id);
    }
    for (const current of session.current_items) {
      if (current.slot === slot && !alternatives[slot].includes(current.id)) alternatives[slot].unshift(current.id);
    }
  }

  const looks = options.looks?.length
    ? options.looks.map(look => ({ ...look, item_ids: look.item_ids.filter(id => pieces[id]) }))
    : [{ title: session.session.title, item_ids: session.current_items.map(item => item.id) }];

  const weatherLabel = formatWidgetWeather(session.session.weather);
  return {
    version: OUTFIT_WIDGET_PAYLOAD_VERSION,
    title: session.session.title,
    ...(session.session.occasion ? { occasion: session.session.occasion } : {}),
    ...(session.session.place ? { place: session.session.place } : {}),
    ...(weatherLabel ? { weather_label: weatherLabel } : {}),
    ...(session.session.weather ? { weather: session.session.weather } : {}),
    expires_at: session.session.expires_at,
    looks,
    pieces,
    alternatives,
  };
}

/** Validates an untrusted payload (e.g. from a host bridge) before rendering. */
export function parseOutfitWidgetPayload(value: unknown): OutfitWidgetPayload | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Partial<OutfitWidgetPayload>;
  if (v.version !== OUTFIT_WIDGET_PAYLOAD_VERSION || typeof v.title !== 'string') return null;
  if (!v.pieces || typeof v.pieces !== 'object' || !Array.isArray(v.looks)) return null;
  const pieces: Record<string, WidgetPiece> = {};
  for (const [id, raw] of Object.entries(v.pieces)) {
    if (!raw || typeof raw !== 'object') continue;
    const p = raw as Partial<WidgetPiece>;
    if (typeof p.name !== 'string' || !WIDGET_SLOTS.includes(p.slot as WidgetSlot)) continue;
    const url = (u: unknown) => (typeof u === 'string' && /^(https:\/\/|\/(?!\/))/.test(u) ? u : null);
    const frames = Array.isArray(p.frames) && (p.frames.length === 8 || p.frames.length === 16) && p.frames.every(f => url(f))
      ? (p.frames as string[])
      : null;
    pieces[id] = {
      id,
      name: p.name,
      slot: p.slot as WidgetSlot,
      category: String(p.category ?? ''),
      subtype: String(p.subtype ?? ''),
      color_primary: String(p.color_primary ?? ''),
      ...(typeof p.brand === 'string' ? { brand: p.brand } : {}),
      front: url(p.front),
      back: url(p.back),
      frames,
      ...(typeof p.weather_fit === 'boolean' ? { weather_fit: p.weather_fit } : {}),
      ...(typeof p.weather_fit_label === 'string' ? { weather_fit_label: p.weather_fit_label } : {}),
    };
  }
  const alternatives = Object.fromEntries(
    WIDGET_SLOTS.map(slot => {
      const ids = (v.alternatives as Record<string, unknown> | undefined)?.[slot];
      return [slot, Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string' && Boolean(pieces[id])) : []];
    }),
  ) as Record<WidgetSlot, string[]>;
  const looks = v.looks
    .filter(look => look && typeof look.title === 'string' && Array.isArray(look.item_ids))
    .map(look => ({
      title: look.title,
      item_ids: look.item_ids.filter(id => typeof id === 'string' && pieces[id]),
      ...(typeof look.open_url === 'string' && /^https:\/\//.test(look.open_url) ? { open_url: look.open_url } : {}),
      ...(typeof look.rationale === 'string' ? { rationale: look.rationale } : {}),
    }));
  if (!looks.length) return null;
  const str = (s: unknown) => (typeof s === 'string' && s ? s : undefined);
  return {
    version: OUTFIT_WIDGET_PAYLOAD_VERSION,
    title: v.title,
    ...(str(v.occasion) ? { occasion: str(v.occasion) } : {}),
    ...(str(v.place) ? { place: str(v.place) } : {}),
    ...(str(v.weather_label) ? { weather_label: str(v.weather_label) } : {}),
    ...(v.weather && typeof v.weather === 'object' ? { weather: v.weather } : {}),
    expires_at: typeof v.expires_at === 'string' ? v.expires_at : null,
    looks,
    pieces,
    alternatives,
  };
}
