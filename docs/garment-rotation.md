# Garment rotation contract

Garment details support either eight display positions or sixteen. Outfit/provider generation remains eight views and is independent of this garment display schema.

- Existing `angleImages` keeps keys `0..7`, at 45-degree increments. Recorded front/back remain `image` and `backImage`.
- Optional `rotation16Images` uses keys `0..15`, at 22.5-degree increments clockwise from the front: `0` front, `4` right, `8` back, `12` left, `15` 337.5 degrees.
- A nonempty, valid sixteen-view map opts that garment into the sixteen-position slider. Empty or absent maps keep the legacy eight-view slider.
- Explicit sixteen-view images win. Real existing eight-view anchors can fill matching even positions. No image is mirrored or synthesized by the viewer; missing intermediate positions show unavailable.
- The scrubber follows numeric angle order and adds a closing 360-degree stop that reuses the front image. This closes the turn without counting a ninth or seventeenth unique view. Front, right, back and left landmarks support direct selection; arrow keys advance one view. Images for the selected garment preload, with explicit loading or unavailable states instead of displaying the preceding angle.
- Transparent views use locally measured visible alpha bounds to keep the garment centered at a shared height across the sequence. The widest view sets the available scale so nothing is cropped; resizing recomputes the fit. Original opaque photographs and images whose pixels cannot be read keep their original framing. Files and color values remain unchanged. Framing normalization cannot correct an inaccurate pose or changed garment identity.
- Coverage counts reflect supplied image positions, not a claim that missing assets were generated or that unseen details are accurate.
- `estimatedRotation16: true` labels inferred images. Sixteen-map images default to estimates unless explicitly marked false for actual captured photographs. Existing eight-view `estimatedAngles` provenance remains unchanged.

## Private catalog

Use `inferredRotation16Images` with relative local PNG/JPEG/WebP paths under the private closet root. The dev adapter returns route-only `rotation16Images` and `estimatedRotation16: true`. Paths, index ranges, extensions, and symlink containment are validated. Routes are `/api/my-closet/image/<id>/rotation16-<index>`. Original recorded front/back and evidence remain separately retrievable.

For example, a catalog can add odd positions while reusing its existing eight anchors:

```json
{
  "inferredRotation16Images": {
    "1": "generated/angles/item/0225.webp",
    "3": "generated/angles/item/0675.webp"
  }
}
```

Wishlist catalogs use `rotation16Images` with normal public `/dream/...` paths and `estimatedRotation16: true` for inferred images.

## Persistence and limits

Both current garments and saved-fit snapshots retain the maps and provenance through device storage and wardrobe backups. Catalog refresh adds new views while retaining restored local blob/data image bytes. The existing 256 MiB backup size cap remains; a large collection of sixteen full-resolution images per item can exceed it. Do not describe a successful small fixture backup as proof that the entire expanded wardrobe fits that cap.

Tests cover legacy eight-view behavior, partial sixteen-view coverage, no interpolation/fallback for absent odd angles, public catalog validation, private path and symlink boundaries, backup round trips, and preservation of restored bytes during refresh.

## Card hover review (November 2, 2026)

Card hover decodes and measures the available sequence before advancing. Transparent image padding is excluded when centering and scaling each frame. Upright clothing uses consistent visible height; shoes and accessories use consistent longest visible extent so changing front/side silhouettes do not inflate. The widest/tallest normalized view constrains the shared fit, preventing clipping. The first sequence measurement settles the front into its shared scale before turning; subsequent turns retain that fit.

Full sequences loop in numeric order. Large missing arcs return through the supplied angles instead of snapping across the absent side. Front-only items remain static. Failed/stalled frames settle within five seconds and do not block usable views indefinitely. Reduced motion keeps the card still; hidden tabs pause and visible tabs resume. Original photos, angle maps, ownership and saved fits are unchanged by display framing.

The local review covered all 102 catalog items and 916 available frames: 56 complete eight-view sets, 28 complete sixteen-view sets, one three-view partial set, and 17 front-only pieces. File/decode audit found no missing references. Contact-sheet review found no obvious reversed or wrong-item complete sequences; inferred pose and unseen details are not physically calibrated. Private evidence: `/private/tmp/daywear-rotation-audit/`.

## Outfit widget (January 2, 2027)

The interactive outfit (`/o/<token>`, `/outfit/<id>`, `/outfit-demo` and the `ui://daywear/outfit-widget-v1` MCP App) reads the platform `views` map:

- `angle_0` (or the primary cutout) is the front; `angle_4` is the back for 45-degree sets, `angle_8` when any `angle_<n>` index above 7 exists, and `back_cutout_url` wins when present.
- `views.angles8` may hold a JSON array of the eight 45-degree URLs (`angle_0` through `angle_7`) and fills any missing `angle_<n>` keys.
- A complete `angle_0..angle_7`, `angle_0..angle_15` or `rotation16_0..rotation16_15` set switches that garment to the 8-angle (or 16-angle) turntable. Dragging or scrubbing steps every garment in the outfit together, with a ~110ms crossfade between adjacent frames and 45-degree inertia detents. The torso stays painted over the waistband. Partial sets fall back to the front/back face swap.
- A garment without a recorded back shows its mirrored, slightly darkened front while the back faces the viewer, and the stage shows a "Back estimated" label. The mirrored image is never stored or described as a back photo.
- `/outfit-demo` uses sample garments with front images only, so the front/back fallback is expected there.

Garment images are trimmed to their visible alpha bounds and, when fully opaque with a near-uniform border, the border-connected backdrop is flood-filled away (`platform/garment-image.ts`) in both the server renderer (sharp) and the widget (canvas). Cutouts that already have alpha skip knockout. Edges are defringed and resampled with premultiplied alpha so a light stage does not show a halo. All pieces are sized by one body-proportion unit (`platform/outfit-geometry.ts`). The widget prepares the current look's front faces first, then backs, frames, and tray alternatives, and keeps prepared bitmaps in memory plus IndexedDB so spinning, flipping, swapping, and repeat opens do not blank a face while a new source loads. Shared motion tokens live in `src/motion.css`.
