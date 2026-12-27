# Atelier iteration verification — September 30, 2026

Status: locally verified on `prototype/product-directions`; this change has not been deployed.

Later user review rejected the schematic Instant view. It has now been removed in favor of the photographic reference/generated-sample workflow. Follow-up build and served-browser checks passed for silhouette removal, sample generation, selection invalidation, enlargement and angle rotation. The Instant checks below record the earlier iteration and no longer describe the shipped local UI.

## Automated checks

- Explicit demo build (`VITE_APP_MODE=demo bun run build`): pass.
- State engine: 19 tests / 74 assertions pass.
- Whitespace/diff check: pass.
- Agent review identified media validation and duplicate-detection issues; fixed with decode/metadata checks and content digests. Camera stop callbacks own their captured stream, so a late callback cannot stop a newer stream.

## Served Chrome checks

- Desktop 1488×769 and mobile 390×844; mobile B/C smoke checks also completed.
- Reference photos: two fictional fixture assets decode; primary selection/removal works; identical content is rejected as a duplicate; corrupt PNG is rejected without enabling Continue.
- Video: a locally generated silent MP4 decodes, remains paused/muted, and survives navigation into Settings. A corrupt replacement is rejected while preserving the valid video.
- Reset clears photos/video and disables Continue again. No personal reference files were used.
- Onboarding advances through reference, sample suitcase progress, review and closet.
- Shopping header and item-specific pending globe appear after import; completed search destinations remain after reopening the item. No live listings or prices are claimed. Fixed a mobile header overflow while progress is visible.
- Item size/material changes survive reopening; a purchase date entered through the native field's keyboard controls also survives reopening. Native date locator fill was ineffective in this automation surface; keyboard entry was verified instead.
- Tops expands to Short sleeve and Collared; Collared shows exactly the two expected items on desktop and mobile.
- Wardrobe collapse/reopen works. Fitting width responds to keyboard controls through its minimum/maximum without horizontal overflow. Pointer handlers are implemented; pointer dragging was not separately exercised by automation.
- Changing the top preserves selected pants and shoes. Canceling the sample generation returns to Instant. Changing selection after a generated sample invalidates that sample and returns to Instant.
- Enlarged preview works. Slider visits exactly eight distinct atlas crops in the stated order without switching design variants.
- Desktop labels are hidden until hover/focus; touch/mobile labels remain available. Dark item dialog fits the viewport.

## Remaining validation and integrations

Physical camera permission, capture and retake still need a human device test; the agent did not activate the user's camera. These capture controls store local references only. Automatic reference ranking, reconstruction, personalized try-on, actual garment side/back generation, durable user storage and shopping search providers are not connected. Instant clothing geometry is schematic; generated imagery is an explicitly fixed fictional sample.

Research and proposed provider/cache design: [try-on and shopping research](try-on-and-shopping-research.md).
