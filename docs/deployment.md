# First cloud demo

Deployed and verified September 29, 2026 (America/Denver).

- Live URL: https://daywear.vercel.app/
- A — Atelier: https://daywear.vercel.app/?variant=A
- B — Rail: https://daywear.vercel.app/?variant=B
- C — Daybook: https://daywear.vercel.app/?variant=C
- Vercel deployment: `dpl_8KrXnvT9ormygGUU4Lnh2VtcvGR9`
- Deployment source commit: `ec4aed9`, branch `prototype/product-directions`.
- Target: first production-hosted **demo**, not a live customer application.
- Provider status: `READY`; public URL returned HTTP 200.
- No Origin remote yet: account/plan access is awaiting the owner's choice.

The onboarding is shared. Choose **Skip to sample closet** to compare the layout structures, or follow the welcome → reference → suitcase → review sequence. Use the design selector to retain the same session while switching directions.

## Verification

- TypeScript and Vite build passed.
- 11 state tests / 46 assertions passed, including canceled and superseded callbacks, selection consistency, duplicates and reset.
- Local Chrome: complete onboarding; exclude one item and import exactly 14; category and search filtering; compact item dialog; missing-back disclosure; outfit selection; sample generation; ordered eight-angle controls; saved look; sample product link adds the excluded shirt; three layouts preserve shared selections; horizontal Rail controls move clothing; theme and occasion controls; restart; ChatGPT limitations.
- Responsive checks at a 390 × 844 browser override: A, B and C had no page-level horizontal overflow. Rail uses its own horizontal scroller.
- Live Chrome: first-run welcome, sample closet, two-item preview and design selector; no captured JavaScript errors.
- The fixed gray-jogger result and black-jogger reference are clearly identified as samples.

No real video was uploaded or processed, retailer fetched, account linked, memory imported, weather/calendar queried, or per-user outfit image generated. No customer database or paid model API was created.

## Platform API on Vercel: seed catalogs and image availability

The serverless platform routes (`api/v1.ts` with the `/api/v1/(.*)` rewrite in `vercel.json`, and `api/agent/mcp.ts`) use `createConfiguredPlatformStore` in `platform/store.ts`.

### Demo seed catalog and Supabase persistence

- `platform/seed-catalogs.ts` provides a clean generic demo starter catalog (18 owned garments and 10 wishlist items) with zero personal data.
- When `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are configured, `createConfiguredPlatformStore` uses `SupabasePlatformStore`, reading and writing directly to Postgres without overwriting an existing account's garments with demo data.
- When Supabase is not configured, `LocalPlatformStore` seeds the generic demo catalog into `.local/daywear-platform-store.json` (or `/tmp/daywear-platform-store.json` on Vercel).
- Garments with `https://` `cutout_url` or `photo_url` (such as Supabase Storage public URLs) are fetched over HTTPS with SSRF validation (5-second timeout, 8 MB limit, raster content-type/magic-byte check) and embedded directly into flat-lay renders.

### Honest degradation when garment photos are unavailable

When a garment has no accessible local file or remote `https://` photo URL:

- **`get_item_image` (`GET /api/v1/items/:id/image` and MCP `get_item_image`)** degrades honestly instead of failing:
  - Returns full garment metadata (`item_id`, `name`, `category`, `color_primary`, `brand`, `wardrobe_status`), catalog `url`, `available_views`, `product_url`, and `external_image_url` (when present).
  - Returns `image_available: false`, `file_available: false`, `degraded: true`, a descriptive `warning`, and omits `base64`/`data_uri` when no image source exists.
- **`render_outfit` (`POST /api/v1/outfits/render`, `GET /api/v1/outfits/:id/render`, `GET /api/v1/outfits/:id/flatlay.png`, and MCP `render_outfit`)** and **`preview_product_with_closet`** fall back gracefully per missing item:
  - Renders color-swatch placeholder cards for items whose photos are unavailable while embedding any fetched `https://` photos.
  - Reports `rendered_with_images`, `placeholder_cards`, `missing_image_item_ids`, and `warning` in JSON/MCP responses, plus `X-Daywear-Rendered-With-Images` and `X-Daywear-Placeholder-Cards` headers on raw PNG responses.

## Platform API authentication on Vercel

On Vercel (`VERCEL` or `VERCEL_ENV` set in the environment), `api/v1.ts` (all `/api/v1/*` routes, including rewritten `/api/v1?__path=...` paths and PNG renders) and `api/agent/mcp.ts` (`/api/agent/mcp`) require either a valid `DAYWEAR_AGENT_API_KEY` or a verified owner Firebase ID token before any platform or closet logic runs. The public UI launcher at `api/mcp.ts` (`open_daywear`) does not access closet data and remains unauthenticated.

### Required environment variables (Vercel server-only)

- `DAYWEAR_AGENT_API_KEY` (recommended for MCP & REST agents): shared secret accepted via `Authorization: Bearer <key>` or `X-Daywear-Api-Key: <key>` using constant-time comparison (`crypto.timingSafeEqual`).
- `DAYWEAR_OWNER_EMAIL` (required for Firebase owner sign-in): comma-separated allowlist of verified email addresses allowed to read or mutate the closet (case-insensitive).
- `DAYWEAR_FIREBASE_PROJECT_ID` (optional, falls back to `VITE_FIREBASE_PROJECT_ID`): Firebase project ID expected in the token `aud` and `iss` claims.
- `DAYWEAR_ACCOUNT_ID` (optional, defaults to `owner-local`): stable platform store account ID used once the caller is authenticated.
- If neither a valid `DAYWEAR_AGENT_API_KEY` nor a valid verified-owner Firebase ID token is provided on Vercel, the routes **fail closed** (`401`/`403`).

### Token verification and response semantics

- Verification lives in `platform/vercel-auth.ts` and uses Node's built-in `node:crypto` with no service account or `firebase-admin` dependency.
- Tokens are verified with `RS256` against Google's public X.509 signing certificates at `https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com`, cached according to the response `Cache-Control: max-age` header.
- Claims validated on every request: `alg === 'RS256'`, matching `kid`, `exp` in the future, `iat` in the past (within a 5-second clock skew), `aud === <projectId>`, `iss === https://securetoken.google.com/<projectId>`, non-empty `sub`, `email_verified === true`, and `email` in `DAYWEAR_OWNER_EMAIL`.
- Missing, malformed, invalid, or expired tokens receive `401` (`Cache-Control: no-store`, no closet data). On `/api/agent/mcp`, `401` responses also include `WWW-Authenticate: Bearer`.
- Valid tokens whose email is unverified or not in `DAYWEAR_OWNER_EMAIL` receive `403` (`Cache-Control: no-store`, no closet data).
- `/api/agent/mcp` CORS preflight (`OPTIONS`) from allowed origins permits `Authorization, Content-Type, MCP-Protocol-Version` in `Access-Control-Allow-Headers`.

### How callers authenticate

- **Browser Owner App (`src/lib/platform-client.ts`)**: when Firebase Auth is configured (`VITE_FIREBASE_*`), `FirebaseAccountProvider` registers `auth.currentUser.getIdToken()` with `platform-client.ts`, which automatically attaches `Authorization: Bearer <Firebase ID token>` to `/api/v1/*` calls (including authenticated flat-lay renders). When signed out, Owner App panels (`ReviewQueuePanel`, `StyleProfilePanel`, `GapsAndShoppingPanel`) display a sign-in prompt instead of failing, and `GarmentStructuredMetadata` degrades gracefully to local metadata.
- **Direct API or MCP callers**: obtain a Firebase ID token for an email listed in `DAYWEAR_OWNER_EMAIL` and pass `Authorization: Bearer <Firebase ID token>` on `/api/v1/*` and `/api/agent/mcp` requests. (Cloud Run remote MCP opaque OAuth tokens are stored in Firestore and cannot be verified on Vercel.)
- **Local development**: when neither `VERCEL` nor `VERCEL_ENV` is set (e.g., `bun run dev` or `bun run dev:closet` via Vite middleware), requests bypass Firebase sign-in and run against `DAYWEAR_ACCOUNT_ID || 'owner-local'`. This bypass never applies when `VERCEL` or `VERCEL_ENV` is set.
