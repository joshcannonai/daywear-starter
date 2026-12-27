# Product import and wardrobe suggestions

Verified implementation checkpoint: 2026-10-28.

## Add a retailer link

Open **Add product link**, paste a public HTTPS product URL, and choose **Find piece**. The server reads retailer metadata and up to three usable product images. Review the name, category, color, material, front, and optional actual back photo. New link imports default to Wishlist. The user can explicitly choose Owned instead.

The importer checks DNS results, pins a public address, validates each redirect and image host, caps response sizes, and limits timeouts. It does not run retailer scripts, purchase items, log in to retailer accounts, bypass retailer blocks, or verify current availability. A blocked retailer or missing product image shows an error and a screenshot alternative. Reimporting the same URL, name, and color reuses the existing piece instead of adding a duplicate.

For an existing piece, the success screen shows its saved image, name, and actual collection. Its collection stays unchanged even when the new import requested a different destination; **View My Closet** or **View Wishlist** follows the saved collection. Ownership changes remain an explicit action in piece details.

## Add a screenshot

Choose **Add a screenshot instead** in the link dialog, or use the clothing photo uploader. The fallback defaults to Wishlist and carries a valid entered product URL into the review form. A direct clothing photo upload keeps the existing My Closet default. Both let the user choose the destination explicitly.

Crop a screenshot to one item before upload. Review the supplied image and enter its details. An optional product URL remains attached to the piece; this photo flow does not fetch the listing or infer brand, price, material, size, or hidden details. The importer does not claim automatic background removal or automatic screenshot identification.

Imported screenshots and link photos use the existing device-local persistence. Wishlist pieces can be selected alongside owned items, shown in the flat lay, saved as a fit, restored from a backup, and used later as generation inputs. Tests exercise screenshot bytes through pack/restore, preserved wishlist status/source URL, selection, and saved composition. A saved composition is not a newly generated image.

The user's specific Amazon jacket listing has not been identified or fetched. A fixture exercises a brown jacket workflow without claiming it is the user's exact item. Retailer layout/network compatibility still needs live UI verification against the exact URL.

## Stylist starting points

The empty fitting room offers up to three outfit starting points from owned pieces. It chooses a top, bottoms, and shoes when available, balances distinct color/style directions, excludes wishlist items and fictional samples when a personal wardrobe exists, and explains the evidence. The user chooses **Try this fit**; nothing is selected or saved automatically.

Piece details and the fitting room retain more specific pairing and swap suggestions. Suggestions use saved color families, shared material tags, and recognizable item-type words. Heather gray and dark charcoal now resolve to the gray family; genuinely multicolor or unknown labels remain uncertain. Missing material tags such as “Not confirmed” are disclosed. Wishlist inclusion is explicit. A style contrast is described as an option, not a mistake.

These are deterministic local rules, not an external AI service, human stylist verdict, measurement, physical-fit prediction, or guarantee about appearance. No personal inventory is copied into this document.

## Image generation phase

Paid API generation is off by default even when `REPLICATE_API_TOKEN` exists. The server requires `DAYWEAR_ENABLE_IMAGE_API=true` before it can create, poll, cancel, or download provider jobs. Existing saved and prepared images still render. UI explains that this phase uses prepared assets and allows composition/save without generation.

Built-in image preparation happens in the agent environment, then reviewed files are integrated into the catalog. The website cannot call a ChatGPT subscription as an image API. Production API enablement and billing are separate from this local preparation phase.

## Checks

- Targeted auth/import/stylist/provider regression suite: 71 tests, 304 assertions passed with localhost socket access.
- TypeScript and normal production build passed.
- Live read-only importer check against the existing Taylor Stitch Organic Cotton Shop Tee in White wishlist URL returned HTTP 200, the matching product title/brand, and three usable images. Nothing was saved or purchased by this check.
- Google provider login remains unverified until Supabase and Google are configured; see `google-auth.md`.
- The UI review agent verified the rendered mobile flow at 390 px: link dialog, empty-URL disabled button, screenshot fallback, Wishlist default, My Closet alternative, both photo inputs, metadata/link fields, and submit disabled until an image exists. Three starter outfits rendered. A real garment selection survived reload, then the test selection was removed. The screenshot upload itself was verified through state/persistence tests, not a full browser file-picker round trip.
