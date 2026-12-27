# DayWear development

This is the standalone product repository. Josh selected Atelier as the single product layout and local development directly on `main`. Do not restore the B/C routes, design picker, or design-switching shortcuts. Old variant query parameters must still open Atelier. Local changes and verification do not authorize deployment, and a demo deployment is not proof that a live provider works.

## Runtime

- React + TypeScript + Vite; Bun package manager and lockfile.
- `bun run dev` serves port 5176. The older private closet runs elsewhere and is not this product.
- `bun test` checks the state engine. `VITE_APP_MODE=demo bun run build` checks the deployed demo.
- Local development opens directly in the sample wardrobe; `/?onboarding=1` opens the normal welcome flow. Production builds begin with welcome. Never trigger generation automatically.
- Verify desktop and mobile through the served UI. Inspect the first-run path, selection changes, cancel/reset, angle order, uploads, and Outfits gallery.

## Data and provider boundary

- Public demonstration assets live in `public/demo`; their provenance is in `docs/`.
- Never copy a personal face, source recording, photo-library metadata, private calendar, credentials, or original private catalog into this repository.
- Simulated actions must remain visibly simulated. Reference-file selection and silent camera capture stay local until the user chooses Generate in Atelier; that action sends prepared reference frames/photos and clothing images to Seedream 4 through the server-only Replicate connection. Revoke local URLs and stop camera tracks on discard/reset/unmount. No network fetch occurs for product links. Never represent the fixed sample atlas as a newly generated result of a different selection.
- The current local connection intentionally defers accounts, ownership checks, and persistent storage per product direction. Do not introduce these as UX gates. No token is bundled; deployment is separate from local implementation.
- Bundled samples have front images only. Real garment-photo import accepts a front and optional back; never mirror a front image and call it a back. Uploaded photos are session-owned blob URLs and remain local until Generate.
- All demo state is in memory. Live user storage, when added, must not reset on deployment.
- ChatGPT sign-in is gated by partner access. Never derive a hosted entitlement from a local OAuth flow, promise ChatGPT memory access, or claim plan-funded image generation. Read `docs/chatgpt-integration-research.md` and recheck official docs before implementation.
- Keep provider credentials on a server. `VITE_*` values are public bundle configuration.

Preserve unrelated edits and coordinate file ownership when working in parallel. The product owner chooses design direction and authorizes release actions. Do not create a pull request or change billing without an explicit request.

## Current owner-directed work (October 28, 2026)

The active branch is `feat/my-closet`, per the later owner request. Browser-local wardrobe and saved-fit persistence, network-backed retailer extraction with address validation, and optional Google auth UI now exist. Earlier in-memory-only/no-link-fetch statements describe the original prototype. Account setup must not block the local workspace; shared cloud ownership and persistence are still unimplemented. API image generation defaults off unless `DAYWEAR_ENABLE_IMAGE_API=true` is explicitly configured server-side. Current preparation uses the built-in image tool only. Keep private clothing assets outside Git and label inferred views. The owner authorized a new PR for this branch in the overnight build request; merging and deployment remain separate.

## Owner-authorized garment snapshot (October 30, 2026)

Josh explicitly requested committing and pushing his personal clothes and generated
images to this private repository. `your local closet directory` is that garment-only export,
with a runnable catalog, hash manifest, provenance and candidate archive. This
specific authorization supersedes the earlier no-personal-catalog/no-clothing-in-Git
rule for this snapshot. Original recordings, people in source frames, audio,
credentials and unrelated private data remain excluded. Run `bun run dev:closet`
to inspect the snapshot. Keep it out of public builds. Candidates and superseded
images must never be promoted merely because they are committed. Image generation
is stopped; do not resume it from the historical goal or ledger scope instructions.
