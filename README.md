# DayWear

**Agent-native personal wardrobe, outfit stylist, MCP server, and REST API.**

DayWear combines a visual wardrobe workspace (**Atelier**) with a structured styling engine, server-side flat-lay renderer, and an authenticated **Model Context Protocol (MCP)** + **REST** platform so both you and your AI assistants can browse your closet, plan weather-appropriate outfits, build trip pack lists, spot wardrobe gaps, and evaluate candidate purchases—without ever letting an agent delete pieces or buy anything automatically.

## What's inside

- **Atelier Web App** (`src/`): React + TypeScript + Vite grid wardrobe, fitting room, saved outfits, style profile, and wishlist review queue.
- **Stylist & Platform Engine** (`platform/`): Structured garment enrichment, weather/formality outfit composition, packing optimization, closet gap analysis, product scoring, and flat-lay SVG/PNG rendering with HTTPS photo embedding.
- **MCP Server** (`/api/agent/mcp`): JSON-RPC 2.0 MCP endpoint exposing 22 wardrobe/stylist tools (plus `open_daywear`) for Claude Desktop, Cursor, Grok Bot, and any MCP-compatible agent.
- **REST API** (`/api/v1/*`): Account-scoped HTTP endpoints mirroring every platform capability, including direct PNG flat-lay renders (`/api/v1/outfits/:id/render`).
- **Supabase Persistence** (`supabase/migrations/`): Postgres schema with Row Level Security (RLS) plus HTTPS Supabase Storage photo rendering.
- **Clean Demo Starter** (`platform/seed-catalogs.ts`): Ships with 18 generic owned staples, 10 wishlist candidates, and dynamically composed starter outfits—zero personal data required to get started.

---

## Cross-Agent Outfit Preview + Interactive Swap

DayWear works across any MCP-capable agent (Grok Bot, Codex, Claude, ChatGPT) without relying on a host-specific widget runtime:

- **Stacked PNG Preview (default)**: `render_outfit` defaults to the `stacked` layout — a top row of piece thumbnails over a single layered silhouette stacked top-to-bottom as worn (using `sharp` and bundled Inter vector outlines via `opentype.js`). `classic`, `editorial`, and `grid` layouts remain available.
- **Deep-Linked Interactive Swap Page (`/o/<token>`)**: `suggest_outfits` and `render_outfit` return an `open_url` deep link signed with an expiring HMAC-SHA256 token (configured via `DAYWEAR_SHARE_SIGNING_SECRET` or `DAYWEAR_AGENT_API_KEY`, failing closed when unset). Opening the link loads a mobile-first page where you can tap any garment slot to swap weather-ranked alternatives from your closet and save the final outfit.
- **Strict Scoped Auth**: Unauthenticated requests and invalid/expired tokens are rejected (`401`), and outfit-swap tokens are strictly scoped to `/api/v1/outfit-session` and `/api/v1/outfit-session/save` (never granting access to other `/api/v1/*` endpoints).

---

## 5-Minute Quickstart

Requires [Bun](https://bun.sh/) (`>= 1.2`).

```bash
git clone https://github.com/joshcannonai/daywear-starter.git daywear
cd daywear
bun install
cp .env.example .env.local
bun run dev
```

Open **http://127.0.0.1:5176** to explore Atelier with the built-in demo wardrobe.

- Run tests: `bun test`
- Typecheck & production build: `bun run build`

Without Supabase credentials, the platform API automatically stores state in `.local/daywear-platform-store.json` seeded with the 18-piece demo catalog and 10 wishlist items.

---

## Adding Your Own Clothes & Uploading Photos to Supabase Storage

### 1. Import a JSON catalog

Create a JSON file (either an array of garments or `{ "owned": [...], "wishlist": [...] }`):

```json
[
  {
    "id": "closet-01-navy-overshirt",
    "name": "Navy Cotton Twill Overshirt",
    "category": "Layers",
    "subtype": "Jacket",
    "color": "Navy",
    "material": "100% cotton twill",
    "brand": "Uniqlo",
    "size": "M",
    "wardrobeStatus": "owned",
    "image": "https://<your-project-ref>.supabase.co/storage/v1/object/public/closet-photos/navy-overshirt.png"
  }
]
```

Run the migration script to enrich attributes and import into local storage or Supabase (when `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set in `.env.local`):

```bash
# Seed the built-in demo catalog
bun scripts/migrate-wardrobe.ts

# Import your own catalog JSON (never overwrites existing real closets with demo data)
bun scripts/migrate-wardrobe.ts --catalog ./my-wardrobe.json --account owner-local
```

You can also add pieces directly in the Atelier web UI via photo upload or retailer link import, or propose new items from any connected agent with `propose_items`.

### 2. Host garment photos in Supabase Storage

1. In your Supabase project, open **Storage** and create a bucket named `closet-photos` (public read if you want direct HTTPS URLs for flat-lay rendering).
2. Upload your garment photos or cutouts (PNG, JPEG, or WebP, up to 8 MB each).
3. Save the public HTTPS URL in each garment's `cutout_url` or `photo_url` field:
   ```text
   https://<your-project-ref>.supabase.co/storage/v1/object/public/closet-photos/<filename>.png
   ```
4. When you call `render_outfit` or `GET /api/v1/outfits/:id/render`, DayWear fetches those HTTPS photos (with SSRF protection, 5-second timeout, 8 MB size cap, and raster content-type/magic-byte verification) and embeds them directly into the flat-lay SVG/PNG.

### 3. Add 8-angle worn-look photos for the outfit turntable

The interactive outfit (`/o/<token>`, `/outfit/<id>`, `/outfit-demo`, and the ChatGPT widget) can spin each garment through eight worn-look photos at 0°, 45°, 90°, 135°, 180°, 225°, 270°, and 315°.

1. Upload WebP frames to Supabase Storage at:
   ```text
   closet-photos/<account>/<garment_id>/angles/angle_<deg>.webp
   ```
   Use degrees `0`, `45`, `90`, `135`, `180`, `225`, `270`, and `315`.
2. Point the garment `views` map at those public HTTPS URLs:
   ```json
   {
     "views": {
       "angle_0": "https://<your-project-ref>.supabase.co/storage/v1/object/public/closet-photos/<account>/<garment_id>/angles/angle_0.webp",
       "angle_1": "https://<your-project-ref>.supabase.co/storage/v1/object/public/closet-photos/<account>/<garment_id>/angles/angle_45.webp",
       "angle_2": "https://<your-project-ref>.supabase.co/storage/v1/object/public/closet-photos/<account>/<garment_id>/angles/angle_90.webp",
       "angle_3": "https://<your-project-ref>.supabase.co/storage/v1/object/public/closet-photos/<account>/<garment_id>/angles/angle_135.webp",
       "angle_4": "https://<your-project-ref>.supabase.co/storage/v1/object/public/closet-photos/<account>/<garment_id>/angles/angle_180.webp",
       "angle_5": "https://<your-project-ref>.supabase.co/storage/v1/object/public/closet-photos/<account>/<garment_id>/angles/angle_225.webp",
       "angle_6": "https://<your-project-ref>.supabase.co/storage/v1/object/public/closet-photos/<account>/<garment_id>/angles/angle_270.webp",
       "angle_7": "https://<your-project-ref>.supabase.co/storage/v1/object/public/closet-photos/<account>/<garment_id>/angles/angle_315.webp",
       "angles8": "[\"https://<your-project-ref>.supabase.co/storage/v1/object/public/closet-photos/<account>/<garment_id>/angles/angle_0.webp\", \"...seven more URLs...\"]"
     }
   }
   ```
   `angle_0` is the front and `angle_4` is the back. `views.angles8` is optional when every `angle_0`..`angle_7` key is already set; it is a JSON array of the same eight URLs and fills any missing keys.
3. A garment with a complete eight-frame set turns with the rest of the outfit. A garment without an angle set keeps the front/back swap. If no back photo is recorded, the widget mirrors the front and shows a **Back estimated** badge. `/outfit-demo` ships front-only sample garments, so that fallback is expected there.

---

## Connecting Any MCP Agent (`/api/agent/mcp`)

Generate a strong server-side API key and set it as `DAYWEAR_AGENT_API_KEY`:

```bash
openssl rand -hex 32
```

Authenticated requests to `/api/agent/mcp` and `/api/v1/*` accept the key via **either** header:

- `Authorization: Bearer <DAYWEAR_AGENT_API_KEY>`
- `X-Daywear-Api-Key: <DAYWEAR_AGENT_API_KEY>`

### Claude Desktop / Cursor / MCP client config

```json
{
  "mcpServers": {
    "daywear": {
      "url": "https://<your-daywear-domain>/api/agent/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_DAYWEAR_AGENT_API_KEY"
      }
    }
  }
}
```

### Grok Bot or custom HTTP agent example

```bash
# List available tools
curl -X POST "https://<your-daywear-domain>/api/agent/mcp" \
  -H "Content-Type: application/json" \
  -H "X-Daywear-Api-Key: $DAYWEAR_AGENT_API_KEY" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'

# Read compact wardrobe index via REST
curl "https://<your-daywear-domain>/api/v1/wardrobe/index" \
  -H "Authorization: Bearer $DAYWEAR_AGENT_API_KEY"

# Render an outfit flat-lay PNG
curl "https://<your-daywear-domain>/api/v1/outfits/starter-city-casual/render" \
  -H "X-Daywear-Api-Key: $DAYWEAR_AGENT_API_KEY" \
  --output fit.png
```

### Core MCP tools

- **Wardrobe**: `get_wardrobe_index`, `search_items`, `get_item`, `get_item_image`, `update_item`, `propose_items`
- **Profile**: `get_style_profile`, `update_style_profile`
- **Outfits & Travel**: `list_outfits`, `get_outfit`, `create_outfit`, `update_outfit`, `render_outfit`, `suggest_outfits`, `build_pack_list`
- **Gaps & Shopping**: `analyze_closet_gaps`, `find_products`, `score_product`, `preview_product_with_closet`, `add_wishlist_item`, `mark_purchased`, `log_wear_or_packing`

Owner-confirmed garment fields cannot be overwritten by agents, no delete tool is exposed, and `shopping_rules.auto_purchase` is permanently locked to `false`.

---

## Deploying to Vercel + Supabase

### 1. Run the Supabase migration

In the Supabase SQL Editor (or via the Supabase CLI), apply [`supabase/migrations/20261219000000_daywear_platform.sql`](supabase/migrations/20261219000000_daywear_platform.sql):

```bash
supabase db push
```

This creates the six account-scoped tables (`daywear_garments`, `daywear_style_profiles`, `daywear_outfits`, `daywear_item_proposals`, `daywear_wear_events`, `daywear_pack_lists`) with Row Level Security policies.

### 2. Configure Vercel environment variables

Deploy the repo to Vercel and set these **server-only** environment variables in your Vercel Project Settings:

| Variable | Required | Description |
| --- | --- | --- |
| `SUPABASE_URL` | Recommended | Your Supabase project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Recommended | Server-only Supabase service-role key for Postgres persistence |
| `DAYWEAR_AGENT_API_KEY` | Recommended | High-entropy secret for MCP (`/api/agent/mcp`) and REST (`/api/v1/*`) agents |
| `DAYWEAR_ACCOUNT_ID` | Optional | Account ID for your wardrobe (defaults to `owner-local`) |
| `DAYWEAR_APP_ORIGIN` | Optional | Public origin of your deployment (e.g., `https://daywear.example.com`) |
| `DAYWEAR_OWNER_EMAIL` | Optional | Comma-separated verified owner email(s) if using Firebase owner sign-in |
| `DAYWEAR_FIREBASE_PROJECT_ID` | Optional | Firebase project ID for verifying browser ID tokens (falls back to `VITE_FIREBASE_PROJECT_ID`) |

On Vercel, `/api/v1/*` and `/api/agent/mcp` **fail closed (`401`)** unless a valid `DAYWEAR_AGENT_API_KEY` or verified owner Firebase ID token is supplied. Never prefix server secrets with `VITE_`.

### 3. Seed or import your wardrobe into Supabase

With `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` set in `.env.local`:

```bash
bun scripts/migrate-wardrobe.ts --catalog ./my-wardrobe.json
```

---

## Architecture & Docs

- [Platform deployment & auth details](docs/deployment.md)
- [Product specification](PRODUCT.md)
- [V1 candidate specification](SPEC.md)
- [Local daily use](docs/local-daily-use.md)
