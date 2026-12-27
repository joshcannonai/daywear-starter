-- Daywear Dual-Surface Platform Schema (Phases 1-3)
-- Shared Postgres persistence for Owner App + Agent MCP / REST API

create table if not exists public.daywear_garments (
  account_id text not null,
  id text not null,
  name text not null,
  wardrobe_status text not null check (wardrobe_status in ('owned', 'wishlist', 'archived', 'donated')),
  category text not null check (category in ('top', 'bottom', 'outerwear', 'footwear', 'accessory', 'underwear', 'sock', 'swim')),
  ui_category text not null check (ui_category in ('Tops', 'Layers', 'Bottoms', 'Shoes', 'Accessories')),
  subtype text not null,
  layer_role text not null check (layer_role in ('base', 'mid', 'outer', 'bottom', 'footwear', 'accessory')),
  warmth smallint not null check (warmth between 1 and 5),
  temp_min_f integer not null,
  temp_max_f integer not null,
  weather_ok text[] not null default '{}',
  formality text not null check (formality in ('athletic', 'lounge', 'casual', 'smart_casual', 'business', 'formal')),
  fit text not null check (fit in ('slim', 'regular', 'relaxed', 'oversized', 'baggy')),
  length text not null check (length in ('cropped', 'regular', 'long')),
  color_primary text not null,
  color_secondary text[] not null default '{}',
  pattern text not null check (pattern in ('solid', 'stripe', 'graphic', 'plaid', 'print')),
  material text not null default '',
  material_status text not null check (material_status in ('confirmed', 'inferred', 'unknown')),
  brand text not null default '',
  size text not null default '',
  size_system text not null default 'US',
  preference text not null check (preference in ('favorite', 'liked', 'neutral', 'rarely_worn', 'disliked')),
  condition text not null check (condition in ('new', 'good', 'worn', 'stained', 'damaged')),
  condition_notes text not null default '',
  quantity integer not null default 1 check (quantity >= 1),
  laundry_status text not null default 'clean' check (laundry_status in ('clean', 'worn', 'laundry')),
  location text not null default 'closet' check (location in ('closet', 'bag', 'storage', 'travel')),
  packed_in text,
  photo_url text,
  cutout_url text,
  back_cutout_url text,
  views jsonb not null default '{}'::jsonb,
  product_url text,
  price numeric(10, 2),
  currency text,
  price_checked_at timestamptz,
  field_confidence jsonb not null default '{}'::jsonb,
  owner_confirmed_fields text[] not null default '{}',
  evidence jsonb not null default '[]'::jsonb,
  wear_count integer not null default 0,
  last_worn_at timestamptz,
  outfit_ids text[] not null default '{}',
  legacy_metadata jsonb not null default '{}'::jsonb,
  updated_by text not null,
  updated_at timestamptz not null default now(),
  primary key (account_id, id),
  constraint price_requires_checked_at check (price is null or price_checked_at is not null)
);

create index if not exists idx_daywear_garments_status on public.daywear_garments (account_id, wardrobe_status);
create index if not exists idx_daywear_garments_category on public.daywear_garments (account_id, category, layer_role);
create index if not exists idx_daywear_garments_warmth on public.daywear_garments (account_id, warmth, formality);
create index if not exists idx_daywear_garments_packed on public.daywear_garments (account_id, packed_in) where packed_in is not null;

create table if not exists public.daywear_style_profiles (
  account_id text primary key,
  profile jsonb not null,
  updated_by text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.daywear_outfits (
  account_id text not null,
  id text not null,
  name text not null,
  note text not null default '',
  item_ids text[] not null default '{}',
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  slots jsonb not null default '{}'::jsonb,
  context jsonb not null default '{}'::jsonb,
  rationale text not null default '',
  warnings text[] not null default '{}',
  gap_candidates jsonb not null default '[]'::jsonb,
  flatlay_url text not null default '',
  layout text not null default 'classic' check (layout in ('classic', 'editorial', 'grid')),
  status text not null default 'saved' check (status in ('proposed', 'saved', 'packed', 'worn')),
  favorite boolean not null default false,
  rating smallint check (rating is null or rating between 1 and 5),
  feedback jsonb not null default '[]'::jsonb,
  app_url text not null default '',
  primary key (account_id, id)
);

create index if not exists idx_daywear_outfits_status on public.daywear_outfits (account_id, status, created_by);

create table if not exists public.daywear_item_proposals (
  account_id text not null,
  id text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  source_kind text not null check (source_kind in ('photo', 'video', 'receipt', 'url')),
  source_url text,
  proposed_by text not null,
  proposed_at timestamptz not null default now(),
  reviewed_at timestamptz,
  rationale text,
  item jsonb not null,
  primary key (account_id, id)
);

create table if not exists public.daywear_wear_events (
  account_id text not null,
  id text not null,
  event_type text not null check (event_type in ('worn', 'packed', 'liked', 'rejected', 'swapped')),
  item_ids text[] not null default '{}',
  outfit_id text,
  bag_name text,
  reason text,
  actor text not null,
  at timestamptz not null default now(),
  primary key (account_id, id)
);

create index if not exists idx_daywear_wear_events_at on public.daywear_wear_events (account_id, at desc);

create table if not exists public.daywear_pack_lists (
  account_id text not null,
  id text not null,
  name text not null,
  bag_name text,
  outfit_ids text[] not null default '{}',
  items jsonb not null default '[]'::jsonb,
  missing_essentials jsonb not null default '[]'::jsonb,
  total_unique_items integer not null default 0,
  total_outfit_slots integer not null default 0,
  reuse_ratio numeric(6, 3) not null default 1,
  created_by text not null,
  created_at timestamptz not null default now(),
  primary key (account_id, id)
);

-- Enable Row Level Security (account-scoped)
alter table public.daywear_garments enable row level security;
alter table public.daywear_style_profiles enable row level security;
alter table public.daywear_outfits enable row level security;
alter table public.daywear_item_proposals enable row level security;
alter table public.daywear_wear_events enable row level security;
alter table public.daywear_pack_lists enable row level security;

drop policy if exists daywear_garments_owner on public.daywear_garments;
create policy daywear_garments_owner on public.daywear_garments
  for all to authenticated using ((select auth.uid())::text = account_id) with check ((select auth.uid())::text = account_id);

drop policy if exists daywear_style_profiles_owner on public.daywear_style_profiles;
create policy daywear_style_profiles_owner on public.daywear_style_profiles
  for all to authenticated using ((select auth.uid())::text = account_id) with check ((select auth.uid())::text = account_id);

drop policy if exists daywear_outfits_owner on public.daywear_outfits;
create policy daywear_outfits_owner on public.daywear_outfits
  for all to authenticated using ((select auth.uid())::text = account_id) with check ((select auth.uid())::text = account_id);

drop policy if exists daywear_item_proposals_owner on public.daywear_item_proposals;
create policy daywear_item_proposals_owner on public.daywear_item_proposals
  for all to authenticated using ((select auth.uid())::text = account_id) with check ((select auth.uid())::text = account_id);

drop policy if exists daywear_wear_events_owner on public.daywear_wear_events;
create policy daywear_wear_events_owner on public.daywear_wear_events
  for all to authenticated using ((select auth.uid())::text = account_id) with check ((select auth.uid())::text = account_id);

drop policy if exists daywear_pack_lists_owner on public.daywear_pack_lists;
create policy daywear_pack_lists_owner on public.daywear_pack_lists
  for all to authenticated using ((select auth.uid())::text = account_id) with check ((select auth.uid())::text = account_id);
