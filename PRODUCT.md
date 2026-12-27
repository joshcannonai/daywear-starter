# Daywear

Your wardrobe, in view. Build outfits from clothes you own and pieces you might buy, understand why they work together, and preview the combination on yourself before dressing or shopping.

## Current phase · October 27, 2026

Prepare trustworthy individual clothing references for the owned My Closet and the suggested Wishlist. Keep unowned recommendations in Wishlist and make both collections accessible in the personal workspace. Preserve original evidence, user corrections and saved fits. Continue the vision discussion while image preparation runs in parallel. Do not generate on-person previews in this phase. Full-product decisions and unresolved physical-fit validation are recorded in [SPEC.md](SPEC.md).

## Previous iteration direction · October 21, 2026

Historical section: the later V1 decision is to deliver the website, native iPhone
app and authenticated agent integration together for the owner and invited
testers, with shared accounts and private data. The older web-first delivery
sequence and $10 allowance below are not current execution authorization. See
[SPEC.md](SPEC.md) for the current candidate and benchmark constraints.

The website comes first; a native app follows a verified web workflow. Atelier's grid is the primary wardrobe. The rejected rack and 3D character experiments remain out of the product. Keep the existing compact layout, whole-outfit explanations, swaps, comparisons and saved fits. No wear tracking or occasion-based styling is required.

### Wardrobe and shopping

- Own and wishlist are editable item states, independent of how an item was imported.
- Paste a retailer link, inspect the retrieved product photographs, select the correct front/back and review metadata before adding it. Prefer clothing-only product photographs over models. Explain unavailable or blocked sources honestly.
- Preserve brand, original product URL and source image provenance. Retailer prices and availability require a fresh check; never imply search links are verified listings.
- Curated starting collection: 10 shirts, 10 pants, 10 shorts, 10 shoes and 10 sunglasses. Relaxed, understated elevated NYC style: muted palettes, trousers, loafers, low branding. Include Oakley and Ray-Ban Meta eyewear. All begin as wishlist pieces, without overwriting the private owned wardrobe.
- Retailer photos and generated estimates remain distinguishable. An inferred material is not a verified material. More generated views do not add evidence of hidden construction.

### Styling and preview

Select pieces into Your Fit; evaluate the whole combination, explain color, texture and style relationships, and suggest specific replacements while preserving other selections. Save the composition without paying for generation. Generated previews persist with saved fits and are reusable.

Eight stops are front, front right, right, back right, back, back left, left, front left. Missing views stay missing until generated. Generated angles are visual estimates, not accurate measurements or a guarantee of fit. Retain original product photos separately from estimated angle frames. Use angle-appropriate references within provider limits rather than sending every image of every item blindly.

A user's prepared reference frames are submitted only after an explicit Generate action. A controlled turn video is the intended higher-quality capture. Personal-scene outfit replacement is future scope, not part of this release. Do not claim a reconstructed 3D body or perfectly consistent rotation from eight independent images.

### Budget and hosting

This iteration has a maximum authorized generation spend of $10 from existing Replicate credit. Verify pricing, reserve budget before each prediction, cache successful outputs, and record prediction IDs and estimated spend. Test one item's angle set and inspect it before scaling. Stop at the cap; no automatic top-ups. Keep capacity for an end-to-end try-on test.

Provider credentials stay server-side. The hosted catalog contains generic demonstration assets only, never private user photos, original wardrobe video or personal catalogs. Browser-local wardrobe and saved-fit persistence is available out of the box alongside optional Supabase persistence. A deployment is not proof of successful paid inference.

## Acceptance for this iteration

1. Fifty real retailer-linked product-only items render, with ten in each requested group and editable wishlist status.
2. Sunglasses can be filtered, selected, saved and passed into the fitting request.
3. Every available angle has an ordered, inspectable frame; generated views are marked as estimates and source photos remain available.
4. The hosted website supports link import, selecting pieces and saving fits in an isolated new browser session.
5. Paid generation is verified only after an actual successful prediction and inspected output; report actual completion and budget limitations separately.
