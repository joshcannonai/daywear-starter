# Daywear design handoff

Review file: [Brand, Components, Web & iPhone](https://www.figma.com/design/pRGWV5RSitzTYJ5oWWxVeJ).

Prepared October 28, 2026. This is an editable design candidate aligned with the implemented web system. iPhone frames are design proposals, not a shipped native application. The library is local to this file; it has not been published as an organization library or connected through published Code Connect.

## Review surfaces

| Page | Review nodes | Contents |
| --- | --- | --- |
| Brand & foundations | 5:2 | Original D/rail mark, app icon, palette, typography and usage |
| Components | 3:161, 11:184 | 43 component definitions including three variant sets |
| Web | 6:2, 12:68 | Light and dark desktop wardrobe compositions |
| iPhone | 8:2, 8:54, 8:110, 8:135, 8:162, 8:191 | Closet, Wishlist, detail, import, saved fits and account |
| States & handoff | 10:2 | 15 reusable state patterns and implementation limitations |

The file has 42 variables across primitives, semantic color and dimensions, five text styles, and 58 component definitions in total. Semantic colors bind to Light/Dark modes. Frames, text, vectors, variables and component instances remain editable. Public retailer references illustrate the designs; private recording imagery was not uploaded to Figma.

The app uses native system fonts. Figma's advertised SF Pro font rendered as missing in this session, so the review file uses Inter with no missing fonts. This substitution is intentional and is not an exact native-font rendering claim.

## Source mapping

| Design family | Implementation |
| --- | --- |
| Brand and app icon | `src/components/DaywearBrand.tsx`, `public/brand/` |
| Color, typography, spacing, focus and motion | `src/daywear-system.css`, `docs/design-system.md` |
| Wardrobe, collection navigation and circular selection | `src/prototypes/Atelier.tsx` |
| Details and eight/sixteen-view controls | `src/components/ProductDetails.tsx`, `src/lib/garment-rotation.ts` |
| Fit composition, starter fits and matching | `src/components/FittingRoom.tsx`, `src/lib/outfit-matches.ts`, `src/components/stylist.css` |
| Link, photo and screenshot imports | `ProductLinkImport.tsx`, `GarmentUpload.tsx`, `InspirationImport.tsx` under `src/components/` |
| Account button and settings | `src/components/account-session.tsx`, `src/components/account.css` |
| Saved fits, comparison, onboarding and settings | `src/prototypes/shared.tsx` |

Component illustrations capture the current interaction vocabulary. State cards document empty, loading, error, missing-angle, provider-disabled and related states; they are not proof that every runtime state has a pixel-identical native implementation.

## Verified and pending

Visual review covered desktop dark, mobile closet and import, the brand board, and component layouts during construction. Structural audit found zero missing fonts on the components, web, iPhone and states pages. Local web checks covered desktop and mobile sizing, selection persistence and import dialogs. Dark Reader transforms colors in the in-app browser, so authored light palette review is represented in Figma rather than claimed from that browser rendering.

Google auth requires a dedicated provider configuration. Shared cloud data, native iPhone implementation and authenticated agent access remain pending. Clothing image generation continues separately: four of 102 items have all eight reviewed views at this checkpoint; 660 eight-view slots remain, then the additional eight views per item follow. The viewer supports both map formats without inventing missing views. Existing backup export is capped at 256 MiB, so a fully generated large wardrobe will need a larger-asset export strategy.
