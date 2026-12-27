# Local daily use

Open http://127.0.0.1:5176/ while the local server runs. If it is unavailable, double-click `start-local.command` from this repository and leave its terminal open. It uses strict port 5176 so a busy port cannot silently move the wardrobe to a different browser-storage origin.

The separate legacy wardrobe supplies previously accepted clothing cutouts. For the current 52-piece owned collection and 50-piece Wishlist, use `http://127.0.0.1:5176/?closet=my`, described below. These are AI-prepared interpretations of wardrobe footage, not measured garment scans. Personal originals stay outside this repository. Atelier's grid is the selected layout; the rejected rack experiment is not the product direction.

Select pieces, read pairing explanations, compare another version, and Save fit without generation charges. Add pieces accepts one front photo and an optional back photo. Uploading an image does not call an image provider. Garment metadata and saved fits stay in this browser's IndexedDB; use the same browser and exact URL each time.

Settings > Download backup includes the wardrobe, saved fits, and local image bytes. Keep the downloaded JSON somewhere safe. Restore backup replaces the wardrobe after confirmation. Reference photos/videos are separate and are NOT included or replaced. Browser storage is not a substitute for backups.

Preview on me still requires the server-side provider connection and a reference. This reliability pass did not spend credits or validate a live generation. Imported item deletion and editing name/category/color/brand are still limited. Cloud sharing and cross-device sync are not configured.

## My Closet recording workspace

Open `http://127.0.0.1:5176/?closet=my` for the private recording collection. The
Wardrobe and My Closet links switch between separate saved wardrobes and fits.
My Closet includes the reviewed owned collection and the curated Wishlist.
Everything, My Closet and Wishlist buttons filter the two collections. Newly
imported curated suggestions default to Wishlist; later ownership edits survive
refresh. Use Refresh pieces after a recording has been reviewed locally; this
control loads both reviewed catalogs,
not an automatic video-analysis service.

The development-only adapter reads `catalog.json` from
`~/.daywear/closet` (override with `DAYWEAR_MY_CLOSET_DIR`). Each
entry uses a stable garment ID, metadata, relative `image` and optional
`backImage` paths, and `videoEvidence` with a recording label, `frontSeconds`,
optional `backSeconds`, and uncertainty notes. Image paths must remain inside
that private directory. Original recordings, frame photographs and the catalog
stay outside this repository and the deployment bundle.

Piece details show real available views and recording timestamps under Source
evidence. Missing angles stay unavailable. Refresh applies corrected source
metadata while preserving edited sizes and materials. Download backup includes
both recorded image views; restoring a backup affects only the open workspace.
These are browser-local records, not cloud-synced storage. The private catalog
requires the local development server. Existing image generation still requires
an explicit Generate action.

Reviewed AI-prepared garment images can be supplied as `preparedImage` and
`preparedBackImage` paths alongside the original `image` and `backImage`.
Prepared images appear in the closet and fitting room with an AI-prepared label.
Source evidence retains the original recorded photos and timestamps. A prepared
back requires a recorded back; an absent angle stays unavailable. Backup export
includes the prepared images and original evidence. These cutouts are visual
estimates, including reconstructed occlusions, not garment measurements.

## October 27 reference phase

The combined workspace contains 52 distinct owned pieces and 50 Wishlist pieces.
Owned pieces have 78 AI-prepared views (52 primary and 26 rear), with recorded
source frames retained. Wishlist has 50 primary retailer photos and 108 additional
product references across 47 pieces. Reference photos appear separately from the
rotation slider because construction details and shoe sole photos are not full
rotation angles. Complete isolated rear views remain unavailable for the 30
Wishlist garments. Three on-model source views remain in the private audit only.

Combined backup verification restored all 314 distinct embedded image routes byte
for byte. The export is about 200 MB; the bounded backup limit is 256 MiB. The
first phase excludes generating photos of the owner. The current eight-angle UI
is not a decision that eight beats sixteen; that quality benchmark remains open.
