# DayWear sidebar app

DayWear uses the global MCP App entrypoint to open its hosted workspace fullscreen
from the ChatGPT sidebar. The launcher is read-only and returns no wardrobe,
reference images or saved-fit data to the conversation. The hosted workspace owns
Google sign-in, private cloud sync and all wardrobe actions.

MCP endpoint: `https://daywear.vercel.app/api/mcp`.

The sidebar is the same Atelier workspace as the website. Sign in to the same
DayWear Google account on each device. Opening the app does not generate images.
Free daily tasks include browsing owned and wishlist pieces, composing a fit,
using color/material pairing suggestions, saving combinations, and editing saved
fit names and notes. Image previews remain optional and require a separately
configured provider and an explicit user action.

At narrow widths, Wardrobe, Your fit and Saved fits stay visible in the workspace
navigation. Your fit opens immediately instead of appearing beneath the entire
wardrobe. Search and selection remain in place when switching those views.
Desktop retains the wardrobe alongside the fitting room. The sync status reports
pending, offline, error and conflict states; a local save is not itself proof that
another device received it.

## Private installation

Production uses Vercel Standard Protection so the static app shell and public MCP
launcher can load without a Vercel login. Preview deployments remain protected.
Private wardrobe records and media require DayWear's verified account and product
permission. Vercel All Deployments protection blocks MCP clients before the app
can authenticate its user. Run `bun scripts/check-sidebar-launch.mjs` without
cookies or bypass credentials after a release; signed-in Vercel preview tests
alone do not catch this failure.

ChatGPT Plugins > Add > Create MCP App. Name DayWear, use the endpoint above, and
choose No authentication for this public UI launcher. Private wardrobe access is
controlled by DayWear sign-in inside the workspace, not by the public launcher.
Review discovered tools, open the app and pin it in the sidebar. Public directory
publication is separate from private developer installation.

The outer MCP App completes the host handshake and embeds the declared DayWear
origin. Embedded sign-in must be tested in the actual host. Popup restrictions,
third-party storage partitioning and mobile webviews can affect authentication;
a successful top-level browser sign-in does not establish embedded sign-in.
Official Firebase guidance: <https://firebase.google.com/docs/auth/web/redirect-best-practices>.

## Browser sign-in release, November 1, 2026

The browser-handoff implementation opens Google in the system's default browser
instead of an isolated sidebar popup. It can reuse the Google accounts signed in
to that browser profile; it cannot select a Chrome profile or import its cookies.
The initiating sidebar keeps a random verifier locally and shares only its PKCE
challenge in a short-lived browser link. The outer MCP resource validates the
inner frame's source and origin before using `ui/open-link` or ChatGPT's
`openExternal` host API. Credentials never cross the parent-frame message bridge.

The browser displays a code matching the sidebar, performs Google sign-in, and
requires explicit confirmation of the selected account before connecting it.
The owner-only cloud broker verifies both Firebase and Google identities, stores
the Google credential encrypted for at most two minutes of redemption validity,
and consumes it atomically. The sidebar proves its verifier and establishes its
own Firebase session. It stops polling on completion, cancellation or timeout.
The frontend and cloud API were released together with owner approval.
Production frontend: `dpl_4hxudZznRnELjggaE3vUjuiMFyRC` at
`https://daywear.vercel.app`; Cloud Run revision: `daywear-sync-00005-qhq`.
The 244-test suite, frontend build and backend typecheck pass. Local end-to-end
verification exercised explicit account confirmation, sidebar credential sign-in,
private synthetic wardrobe loading, cancellation and one-use redemption.
Live checks passed the public launcher and authenticated broker boundary
(unknown claim 202, malformed claim 400, unauthenticated completion 401).
The installed launcher call succeeded. Actual saved Google account reuse and
signed-in wardrobe appearance in the installed sidebar remain unconfirmed;
local/emulator verification does not establish live host/browser cookie reuse.

## Simplified sign-in candidate, November 1, 2026

The owner requested Sign in, Google account selection, then automatic wardrobe
loading. The revised candidate removes the matching code, the browser's second
sign-in button, and the manual Connect confirmation. The sidebar opens
`https://<your-firebase-project>.firebaseapp.com/daywear-sign-in/?browser-sign-in=1`
with its public challenge. The existing Firebase Hosting site currently has no
live release. The small helper contains no wardrobe data and uses the existing
Firebase auth domain so redirect storage is same-origin. A fresh Google redirect
result automatically completes the existing encrypted, owner-only handoff;
a cached Firebase session alone never completes it. Cancellation, request expiry,
proof verification and one-use redemption remain enforced.

Build the helper with `bun run build:signin` using the same public Firebase/API
configuration as the website. The narrowly scoped Hosting configuration is
`firebase.signin.json`; it deploys only `dist-signin`, not the website or garment
snapshot. Release requires the frontend bridge destination/CSP update, helper
Hosting deployment, and adding only the exact Firebase helper origin to the
existing Cloud Run CORS list. The API implementation, private storage, IAM and
Google OAuth client configuration do not change. This candidate is not live until
separate production-release approval and deployment.

## Installation history and verification boundary

2026-10-01: deployed production `dpl_BfCQhztYvcBJr3SrxdxWhbQ7Adh3`, registered and
connected private ChatGPT plugin `plugin_asdk_app_6abdf18a546881918ee086fac07a6b60`.
Verified the then-current fullscreen welcome UI inside ChatGPT and pinned DayWear
below Higgsfield. This historical check does not verify the current cloud release.

2026-10-31: local sidebar-focused UI checks exercised a saved combination through
save, reload and reopening, then switched Wardrobe / Your fit at 390px width.
The local Chrome check used actual browser storage. Cloud/provider activation,
real embedded sign-in, cross-device private wardrobe verification and physical
phone use require separate live evidence.

2026-11-01: production release `dpl_FzTYSGANo1j7xy5dXZu6HwRjdb7v` was live but
blocked by Vercel All Deployments protection. Owner approved Standard Protection.
After the setting change, unauthenticated app-shell, MCP initialization, tool-call
and resource-read checks passed. The installed `open_daywear` call also succeeded.
The preview still redirects to Vercel authentication, and the private wardrobe API
still returns 401 without a Firebase token. Actual signed-in sidebar and physical
phone confirmation remain pending.

Plugin: https://chatgpt.com/plugins/plugin_asdk_app_6abdf18a546881918ee086fac07a6b60

Official host references:
- https://developers.openai.com/plugins/build/extensions
- https://developers.openai.com/plugins/deploy/connect-chatgpt
- https://developers.openai.com/plugins/reference

November 1 actual installed-sidebar observation: the production frame in Codex
showed Synced across your devices, 102 pieces (52 owned and 50 wishlist), and
one saved fit. Opening that fit and selecting Use these pieces loaded its two
pieces into Your fit with a visible confirmation. This verifies the existing
signed-in sidebar session; phone, fresh-browser and reload behavior were not
rechecked in this observation. No new release or authentication removal occurred.

## Local usability candidate, November 2, 2026

The sidebar keeps Wardrobe, Your fit and Saved fits visible, with photo/screenshot
upload, retailer-link import and inspiration grouped under Add. The existing
sample-video entry inside Add pieces remains available. Desktop retains its
saved-fit entry. Add supports outside click and Escape; modal close returns focus
to its trigger. Saved-fit titles and paging controls have separate rows at narrow
widths, previews stack above details, and multiple fits offer real thumbnail
choices. Existing search, favorites, editing, inspect, load, share, download,
rotation, inspiration restrictions and deletion are retained.

A compact fit tray appears while browsing at widths up to 900px. It shows selected
piece thumbnails and opens Your fit while preserving the wardrobe scroll position,
including when another saved fit is loaded from the fit view. The main content
reserves space so its final cards can scroll clear of the tray.

Targeted swaps offer up to three same-category owned alternatives; wishlist pieces
require explicit opt-in. Swap, Undo and comparison restoration preserve distinct
pieces from the same category, including multi-layer and accessory saved fits.
The existing one-per-category selection behavior remains the default elsewhere.
Fresh wardrobes start in the owned collection; restored filter preferences remain
intact. These changes use the existing store, persistence and sync paths.

Verification: 253 tests and production-mode build pass. Local Chrome checks used
the actual 102-piece collection at 320, 390, 768 and 1600px, in light/dark modes.
Saved-fit readability, Add routes, keyboard dismissal/focus return, targeted swap,
comparison, Undo, exact scroll restoration and swap persistence after refresh
passed. The original saved fit was restored after testing. Multi-fit shelf and
saved generated-view/inspiration contracts also have rendered component tests.
This candidate has not been deployed; physical-device acceptance remains separate.

## Production UI release, November 2, 2026

Owner explicitly approved deploying the usability improvements while preserving their
wardrobe and saved fits. Released `dpl_8vhvdW8SgQGn7smqVGyjgRwBBnWc` at
`https://daywear.vercel.app` from an isolated source package: the exact prior live
authentication/MCP/cloud-client files plus eleven approved UI/state files. The
unfinished simplified-sign-in candidate was excluded. No Firebase Hosting helper,
Cloud Run update, IAM change, data migration, repository push or PR was part of
this release. The private source/integrity receipts are under
`.runtime/daywear-ui-release-20261102` outside this repository.

The full local suite had 253 passing tests; the isolated release passed 89 focused
UI/persistence/backup tests and its build. The staged production build passed app,
new JavaScript/CSS, MCP initialize/launch/resource and generation-disabled checks,
then that exact build was promoted. Production alias assets match the staged
build, public launcher checks pass without Vercel cookies, private API returns 401
without Firebase credentials, and no error/fatal runtime records were returned in
the post-release window.

Exact before/after Firestore fields and payload hashes match at revision 5: 102
pieces (52 owned, 50 wishlist) and 1 saved fit. All 2118 private storage objects,
157986648 bytes and inventory hash match; Cloud Run revision/image are unchanged.
The installed launcher responds. The previously open panel retained its old page;
the owner closed it. The launcher was called again, but the host had not expanded a
new app panel during inspection. Open DayWear from its card/sidebar to load the
new build; current screen-level acceptance remains with the owner.


### Hover interaction production release, November 2, 2026

Production deployment `dpl_KYVU5Lv5A68QHW2FHMxbe4ufSE72` serves `https://daywear.vercel.app`. The isolated package overlays only card hover rendering, framing/order helpers and its CSS onto the prior live UI release. Existing sign-in, MCP, cloud-client and backend code are retained. Includes ordered hover views, alpha-bound centering, category-appropriate scale, sparse-arc return, paused/background playback, and 56px current-fit fan thumbnails.

Verification: 56 focused isolated tests and build pass; staged and live app/assets/MCP initialize/launch/resource checks pass; live asset hashes match the staged artifact. Full local suite passed257 tests before packaging. Private API remains401 unauthenticated; AI stays disabled. Exact Firestore fields/payload/saved-fit hashes, private bucket inventory and Cloud Run revision match before/after:102 pieces,1 saved fit,2118 photo objects. Source images/catalogs are unchanged. Installed-sidebar screen acceptance still requires reopening its cached panel. Evidence: `.runtime/daywear-hover-release-20261102/` in Cortex.
