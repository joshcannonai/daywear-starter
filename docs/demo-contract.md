# Daywear interactive demo

This standalone prototype uses deterministic wardrobe and shopping simulations, plus optional browser-local reference capture. It uses a sample catalog with prepared clothing-only cutouts from the existing Daywear closet, plus a fictional sample person. Garment names, colors, materials, and other tags are illustrative. The approved garment cutouts are bundled in `public/demo`; personal reference photos, source videos, transcripts, and the original private catalog are not connected. Wardrobe extraction, product-page fetching, ChatGPT sign-in and personal knowledge remain disconnected. Atelier can generate images through the server-side Seedream 4 connection when a Replicate token is configured; only an explicit Generate action submits prepared references and selected clothing images. Camera access happens only after the visitor explicitly chooses Record now.

## First visit

Every page load begins at **welcome → reference → capture → review → closet**. Picking the sample reference advances to capture. The capture button plays a short, explicitly simulated sequence and presents 15 checked sample pieces. Review lets the visitor deselect items before confirming. **Load sample** skips onboarding and fills in the sample reference and closet, preserving existing item edits and completed shopping records within the session.

Bundled samples supply only front garment images. Add pieces also accepts a real front photo and optional back photo, with browser decoding and a 20 MB limit per image. Missing views remain unavailable; a front image must never be mirrored or relabeled as a back. Uploaded photos are displayed as supplied, without background removal. Real video extraction remains a planned feature.

All app state is in memory; no localStorage, sessionStorage or remote database is used. Original reference files remain local object URLs. Generate submits compressed photos or video frames, plus garment images, through the Daywear server to Replicate. Generated outputs are fetched into page memory and can be downloaded. Reloading, opening a fresh page after deployment, or pressing restart resets the whole experience. Changing design variants within the mounted application keeps the current session state. A new deployment cannot erase a still-open old browser tab until that tab reloads.

## Closet and preview

Selections allow one top, one layer, one bottom, and one pair of shoes. Choosing another piece in the same category replaces the prior piece. Any selection change invalidates a completed or in-progress preview, so an old job cannot appear as the result of a new selection.

The schematic Instant mode was rejected and removed. Atelier shows the fictional reference or the selected personal reference before generation. Generate makes a front view followed by the other seven views through Seedream 4; incomplete angles are placeholders, never relabeled sample outputs. Selection/reference changes invalidate the displayed result and stop pending work. Matching completed views can be reused during the fitting-room session. Saving a generated look stores its selected piece IDs; use Download to retain the actual image. Reset, reload or leaving Atelier clears its generated image memory.

B/C comparison directions still use the supplied fixed atlas at `/demo/person-turntable.png`. Their result disclosure remains visible when the requested pieces differ from the charcoal tee and gray joggers shown. The legacy `generatedItemIds` field describes only the demo request, not proof that the fixture depicts it.

Angles follow front, front right, right, back right, back, back left, left, front left. The directions describe the model's rotation as presented in the sample atlas.

## Product links and preferences

Product-link input accepts only a valid absolute HTTP or HTTPS URL. Validation stays local. It never requests that URL. Every successful demonstration adds the predefined printed vacation shirt, or reports that it is already present. The source remains `sample`, and the notice explicitly says the image is a fixture.

Location, weather, theme, and ChatGPT consent are illustrative session preferences. Location does not retrieve a forecast. Consent does not authorize a real connection or initiate authentication. These integrations require separate implementation; they are independent of Atelier generation.

## Cancellation and isolation

The store owns every scheduled callback. Cancel, restart, reference changes, replacing a foreground job, sample loading, and unmounting clear foreground timers and increment their cancellation token. Each callback checks that token before writing. Preview selection changes also cancel the pending preview. Shopping preparation has a separate queue described below. Tests exercise delayed callbacks after cancellation, repeated imports, slot replacement, and stored look consistency.

The UI must not label fixture imports as real extraction or sample previews as newly generated output. Simulation language belongs at the action and result, rather than only in documentation.

## Shopping and item details

The catalog carries a subtype plus optional brand, size, and purchase date. No brand is inferred from a cutout. Size, material, and purchase date can be edited within this session. Unknown dates remain blank; impossible dates are rejected. Editing the size of a selected item invalidates its pending/completed outfit preview while preserving selected item IDs. Changing category clears the subtype filter. The UI filters the full garment store by category, subtype, and query; it must retain the full store for counts and item edits.

Adding a new piece or loading the sample catalog schedules one bounded, simulated shopping-preparation job per item. This queue is independent of capture and outfit preview. Existing item records are deduplicated; opening or reopening item details does not schedule work. A header indicator remains visible until the current records are ready, and a pending item's details show a labeled globe. This prepares local search URLs; it performs **no live search**. Reset/unmount cancels both queues with separate cancellation tokens, so old shopping callbacks cannot repopulate a fresh session.

Each ready item supplies three search destinations: brand/retailer search, eBay, and Grailed. These are not product matches or verified listings. Prices and check dates remain unavailable. The source type requires a verified listing to include an actual price and checked date before those fields may be displayed; this prototype creates no such records. Opening a search link navigates to that external site in a new tab.

The pending globe adapts the MIT-licensed Beautiful UI globe geometry and follows the bundled Thinking Orbs activity guidance. It remains monochrome, has separate inline and large dimensions, pauses offscreen/in hidden tabs, and shows a static representative frame for reduced motion. Its text explicitly describes sample-link preparation.


## Local reference capture

The reference step accepts up to ten supported photos or one video, retaining optional photos alongside a video. Decode/metadata validation rejects unreadable media before replacing a valid video; content hashes deduplicate identical bytes rather than names. The primary photo can be selected manually. Camera recording requests video only after Record now, never a microphone, and stops at 30 seconds. A late permission response is discarded if the user canceled. Preview, discard, replacement and settings changes remain in the page session. Reset invalidates pending imports and revokes owned object URLs; reload clears everything. Generate sends a bounded selection of re-encoded photos or locally extracted silent frames to Seedream via Replicate. Before that action, no provider receives reference images. The default fictional fitting model is not claimed to depict the user.

The user-initiated turn guide is an eight-frame animation with pause/step controls. Camera hardware and browser permission behavior still require a human device test; automated verification uses only synthetic local media.

## Garment-photo generation evidence

Uploaded front/back photos participate in Atelier generation. A garment front is immediately followed by its optional back in the provider input, and the prompt labels each side. Identity references are reduced as needed to keep all inputs, including front-view continuity, within ten images. Four garments with four backs leave one identity reference. The primary photo stays first; video-only input uses up to three silent frames within the same budget. Back-image changes invalidate cached previews.

## Automatic outfit gallery

Atelier automatically creates an Outfits entry when the first generated view finishes, then appends each remaining angle to that entry. Cancellation or failure leaves completed views available. A resumed generation updates the same entry; a genuinely new generation gets a new entry. Cache hits do not duplicate outfits. Saved images own independent browser object URLs, so changing selections or leaving Atelier cannot revoke gallery images. Reset/reload still clears the session. Hover arrows (always visible on touch and keyboard focus) browse available generated angles in turntable order; missing angles are never replaced with a sample image.
