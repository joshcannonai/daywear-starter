# DayWear for iPhone

Native SwiftUI candidate using your DayWear cloud account and API. It does not embed a website or bundle any private wardrobe.

## Build

Install Xcode and XcodeGen. Add this app's Firebase configuration to `DayWear/Resources/GoogleService-Info.plist` (ignored by Git). Register your bundle ID in your Firebase project, enable Google sign-in, and set the callback scheme in `DayWear/Resources/Info.plist` to the configuration's `REVERSED_CLIENT_ID`. This candidate has the registered callback configured, without a client secret.

```sh
xcodegen generate
xcodebuild -project DayWear.xcodeproj -scheme DayWear -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

For a physical device, pass the verified `DAYWEAR_TEAM_ID` and select the approved device in Xcode. Installation, Apple trust prompts, consent and real account sign-in require their own verification. A simulator pass is not physical-device acceptance.

The included `Package.resolved` records the actual package versions. Google sign-in uses the native Google and Firebase SDKs, with no manual sign-in code. Missing configuration opens a useful setup screen instead of crashing.

## Working flows

Closet and Wishlist offer search, category filters, lazy images, details and selection. Your Fit keeps category swaps one tap away and saves the combination without generation. Saved fits preserve original record IDs, item snapshots, images, notes, favorites and unknown metadata. Details support existing eight/sixteen-view maps and label estimated angles; missing views stay absent. Photo import normalizes orientation, bounds the long edge to 1600 pixels, strips source metadata, and uploads only after Add piece. Account settings show cloud revision, counts, pending/sync/error state and sign-out.

The native app currently imports photos/screenshots. Retailer URL extraction, inspiration generation, person capture, shopping search and comparison remain available on the website and are not reimplemented as native workflows. AI generation remains off. No sample animation claims to be a generated outfit.

## Data safety

The app uses Firebase ID tokens with the existing Cloud Run owner checks. No direct Firestore or bucket client access is added. The complete wardrobe document is preserved as lossless JSON; mutations patch known fields, retain unknown fields and send canonical content-hash asset IDs. Expiring image URLs are used only to render images. Thumbnail/full image caches are keyed by account, hash and variant.

Local metadata and pending photos are account-scoped, protected on disk and retained while offline. Revision checks and three-way merge combine independent edits. Same-field sync conflicts require a visible choice, with a recovery snapshot saved before resolution. Editing forms also keep their opening values: only changed fields are submitted, and a field changed remotely while the form was open requires review instead of silently replacing the remote value. Stale-write retries are capped and preserve edits. Account switches cancel the old account's network session.

## Verification

Unit tests cover lossless data, merge/conflicts/deletions, fit snapshots, mutations, account cache isolation, canonical images, API bearer tokens/CAS/hash receipts, and photo bounds/metadata stripping. UI tests use the explicit Debug-only `--daywear-sample` launch argument. Bundled samples are three existing public garment images, without a person image, and the UI says Sample workspace. Sample mode never requests a cloud token or writes a cloud wardrobe. `--daywear-dark` and `--daywear-light` affect that sample mode only.

```sh
xcodegen generate
xcodebuild -project DayWear.xcodeproj -scheme DayWear -destination 'platform=iOS Simulator,name=iPhone 17 Pro' CODE_SIGNING_ALLOWED=NO test
```

Actual owner sign-in, current cloud counts, a reversible fit write and laptop readback, reverse-direction edit, offline restart, image expiry and physical-device behavior remain separate acceptance checks. Do not describe this candidate as production accepted merely because it builds.
