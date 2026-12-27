# Daywear design system

Updated 2026-10-28. This is the implemented web visual system and the reference for the iPhone design library. Native app screens in Figma are design deliverables, not evidence of a shipped native app.

## Direction

The clothes carry the color. Daywear uses a neutral workspace with quiet chrome, legible labels, stable controls, and clear ownership and image provenance. Apple informs hierarchy, target sizes and platform conventions. Codex informs the restrained workspace and separation of navigation, primary work and contextual tools. These are Daywear's original tokens, not sampled or claimed official Codex values.

The collection remains a grid. The right context area is Your Fit; mobile puts that area below the collection. Filters appear on demand. My Closet and Wishlist are separate collections, and the heading follows the selected collection. Existing search, capture, links, inspiration, fit saving, comparison, reference capture and account actions remain available.

## Color tokens

| Token | Light | Dark | Purpose |
|---|---|---|---|
| Page | `#F7F7F8` | `#1B1C1F` | Workspace |
| Surface | `#EEEEF0` | `#24262A` | Secondary controls |
| Raised | `#FFFFFF` | `#2C2E33` | Images, selected segments, overlays |
| Ink | `#202124` | `#F2F3F5` | Primary text |
| Muted | `#64666D` | `#B2B5BD` | Supporting text |
| Line | `#DADCE1` | `#42454D` | Separators |
| Accent | `#24262A` | `#F2F3F5` | Primary action and selected piece |
| Accent soft | `#E5E7EB` | `#363940` | Hover and selection support |
| On accent | `#FFFFFF` | `#1B1C1F` | Primary control label |
| Focus | `#386DE8` | `#9DBBFF` | Keyboard outline, range input |

Use text or shape in addition to color for every status. A selected garment uses a checkmark and `aria-pressed`; filters keep visible labels. Increased contrast preference darkens supporting text and strengthens outlines. Never tint garment imagery to match the UI.

## Typography and dimensions

Use the system sans serif stack on web: `-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif`. The Figma reference may use SF Pro. Native iPhone should use semantic text styles and Dynamic Type, not fixed points copied from web.

| Role | Web size / weight | Application |
|---|---|---|
| Page title | 32 / 600, mobile 28 / 600 | Collection |
| Dialog title | 22 / 600, mobile 20 / 600 | Focused task |
| Body | 14 / 400 | General content |
| Label | 13 / 500 | Controls and garment name |
| Caption | 12 / 400 | Brand, size, supporting facts |
| Provenance | 11 / 400 | Short image provenance |

Spacing scale: 4, 8, 12, 16, 24, 32 pixels. Controls use 8px corners, search and segmented control 10px, image/context panels 12px, dialogs 18px. Circular garment add controls stay circular in all states. Desktop selection is 36px; mobile is 44px. Standard desktop buttons are 40px high; mobile actions and icon buttons are 44px.

## Brand

The mark is an original outlined D with a rail-like cross inside it. The simple silhouette works at 24px and as an app icon. Pair it with lowercase `daywear` in a medium-to-semibold system sans. Do not use Apple or OpenAI marks in Daywear.

Assets: `public/brand/daywear-mark.svg`, `public/brand/daywear-app-icon.svg`, and `src/components/DaywearBrand.tsx`. The app icon source has square edges so the platform applies its own mask. Leave clear space of at least half the mark height. Use one color; choose Ink on a light surface or the inverse on dark.

## Component inventory for Figma

Create reusable components with relevant states and light/dark variable modes. Implementation names identify current working components; they are not a claim that every state has been visually tested.

| Family | Components / variants |
|---|---|
| Identity | Mark, wordmark lockup, app icon |
| Actions | Primary, secondary, text, icon button; default, hover, focus, disabled |
| Navigation | Workspace item, collection segment, category row, subtype row, active filter chip |
| Input | Search with clear, text field, select, checkbox, range, file drop area |
| Wardrobe | Garment card owned/wishlist, circular add/check, unavailable image, provenance label |
| Outfit | Your Fit header, empty slot, selected piece, arrangement selector, piece-size slider, pairing suggestion, starter fit |
| Media | Garment detail viewer, front/back controls, rotation slider, retailer-reference thumbnail, inferred-view badge |
| Import | Link input, listing review, screenshot upload, collection destination, source URL, progress/error |
| Account | Account button, Google sign-in, signed-in session, unavailable provider, sign-out |
| Feedback | Loading, empty collection, no search matches, unavailable catalog, status message, generation progress/cancel |
| Overlays | Dialog header/body/actions, item details, settings, saved fits, fit comparison, onboarding |

## Web and iPhone layouts

Desktop: 72px header, 28px page gutters, optional 210px filter column, flexible image grid, adjustable fitting area (existing behavior retained). Avoid extra elevation around the whole application. Use a separator for contextual tools.

Mobile web: 16px gutters, two-column collection, two-column action grid, full-width search and collection segments, 44px controls. Fit composition follows the collection in normal document order. No horizontal page overflow should be needed.

Native iPhone design: use the same semantic palette and garment cards; organize a native tab bar around Closet, Wishlist and Fits, with Add available from the relevant collection. Garment detail is a pushed view, capture/import a sheet, account in a settings sheet. These native routes are a design proposal until implemented. Respect safe areas and Dynamic Type, and keep shared backend IDs and provenance identical to web.

## Sources

- [Apple design principles](https://developer.apple.com/design/human-interface-guidelines/design-principles): recognizable controls, clear hierarchy and iteration.
- [Apple color](https://developer.apple.com/design/human-interface-guidelines/color): consistent semantic use, light/dark support and alternative cues for state.
- [Apple accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility): contrast and accessible interaction.
- [Codex app introduction](https://openai.com/index/introducing-the-codex-app/): a focused workspace for parallel tasks and review. It does not publish a definitive color-token specification.
