# Clothing photo import and live Seedream verification — 2026-09-30

## Implemented

- Add pieces accepts a front photo and optional back; decoded JPEG, PNG, WebP or AVIF, maximum 20 MB each. Name/category/style/color/size/material/brand accompany the item.
- Browser-session ownership releases draft URLs on discard and imported URLs on reset/unmount. No background removal or automatic identification is claimed.
- Both supplied sides appear in product details and participate in generation. Reference selection reserves the ten-image provider limit, including continuity. Primary identity photo stays first; garment backs invalidate the generation cache.
- Provider errors explain billing, token/access, rejected inputs, rate limits and availability without exposing provider bodies or credentials. No automatic create retries.

## Verification

- 62 tests, 311 assertions passed. Production build and API TypeScript check passed.
- Browser: front/back files imported, metadata shown correctly, separate back image visible in product details, source copy and unverified retailer-search links accurate, item selectable for fitting room.
- Browser with synthetic provider: imported front/back garment completed all eight views. Provider adapter saw three images on front (identity/front/back), four thereafter (plus continuity). This verifies the upload-to-generation wire path, not visual output quality.
- Real provider: nine successful Seedream 4 predictions using only public sample assets and a fictional person. First front was initiated through the browser; after development reload lost the in-memory run, it was recovered without regeneration. Seven remaining views were completed through the same local API, followed by one targeted back-right prompt refinement test. Estimated nominal image cost is $0.27; actual account charge not independently reconciled.
- No deployment, push, account gates, ownership checks or personal media transmission.

## Visual quality findings and limits

All eight initial views returned full-body outfit images. Tee/jeans/sneakers are recognizable, but poses and lighting drift; back-right and back-left were too similar. Prompt now specifies screen direction, aligned head/torso/feet, planted stance and uniform background. The additional back-right result still turned the head and did not reliably satisfy the requested direction. Therefore generation connectivity is verified; a consistent, smooth 360-degree turntable is NOT quality-approved. Do not call these outputs a measured-fit model or claim accurate unseen details.

Generated sample review assets are local under Cortex `.runtime/daywear-seedream-review-2026-09-30/`, outside the product repository. Uploads and generation cache remain session-only; a reload loses them. Original garment-video extraction and actual retailer discovery remain unimplemented.
