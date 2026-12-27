# Daywear private cloud API

The Cloud Run backend and private data services run in your configured Google Cloud project; see `../docs/cloud-sync.md`. Migration, sign-in and physical-device sync require their own live verification evidence. These source files alone are not that evidence.

The service runs on Cloud Run, verifies Firebase Authentication ID tokens for the configured project with revocation checks, stores per-user wardrobe snapshots in Firestore and stores clothing media in a private Cloud Storage bucket. A valid account also requires an active Daywear product membership. One configured, verified owner email can create its initial membership. Other products never inherit Daywear access.

## Environment

- `GOOGLE_CLOUD_PROJECT`: selected first-party project.
- `DAYWEAR_PUBLIC_ORIGIN`: exact public HTTPS API origin, required on Cloud Run so media URLs remain HTTPS behind its TLS proxy.
- `DAYWEAR_MEDIA_BUCKET`: private, uniform-access bucket with public access prevention enforced.
- `DAYWEAR_ALLOWED_ORIGINS`: comma-separated exact HTTPS web origins. Local HTTP is limited to localhost or 127.0.0.1.
- `DAYWEAR_MEDIA_SIGNING_SECRET`: at least 32 random bytes from Secret Manager, server only.
- `DAYWEAR_OWNER_EMAIL`: optional initial verified owner Google email.
- `DAYWEAR_GOOGLE_CLIENT_ID`: exact Google web OAuth client ID for verifying browser-to-sidebar credentials. This public identifier is not a client secret. Browser handoff is restricted to `DAYWEAR_OWNER_EMAIL` during the owner-only pilot.
- `PORT`: Cloud Run supplies this, defaults 8080 locally.

Use the Cloud Run service identity and Application Default Credentials. Do not generate or ship service-account JSON keys. The runtime requires `roles/datastore.user` in the project, read/write object permission on only the Daywear bucket, and access to only the media signing secret. It also requires the custom `daywearTokenVerifier` role containing only `firebaseauth.users.get`, because revocation checks read the Firebase user record. It does not need owner/editor or service-account token-creator roles.

Deploy `firestore.rules` together with `firestore.indexes.json` when activating the database. The rules deny every direct client read/write. The Admin SDK bypasses those client rules, so the API must continue checking verified identity, product entitlement and owner-specific paths on every operation. Direct bucket access remains denied by IAM. The public HTTP entrypoint uses application-level Firebase authentication; only HMAC-signed, 15-minute, user/asset/variant-specific media URLs can retrieve images without a bearer ID token. Signed URLs are temporary capabilities, never persisted wardrobe identifiers. Expiry is quantized into ten-minute intervals, with five to fifteen minutes remaining, so frequent snapshot polling does not continually replace image URLs.

## Contract

`GET /v1/wardrobe` and `PUT /v1/wardrobe` require `Authorization: Bearer <Firebase ID token>`. PUT accepts `{expectedRevision,document:{garments,looks}}`. A stale revision returns 409 without overwriting. GET and successful PUT return `{revision,document,media}`. Media is keyed by raw SHA256 and contains full/thumbnail URLs.

`PUT /v1/assets/<sha256>` accepts 32MiB maximum PNG/JPEG/WebP/AVIF bytes. The server verifies hash and image format and stores an immutable original plus a 512px WebP thumbnail. Repeating an upload is safe. Records commit only after every referenced image exists in that account, checked with at most eight concurrent asset checks. Existing complete uploads are reused before thumbnail processing. Image fields must use `asset:<sha256>` and original recording frames are rejected. Migration leaves local originals intact.

Snapshots have an 800KiB request limit, beneath Firestore's 1MiB document limit. A larger product must move to per-entity records before increasing this cap. Snapshot CAS is a correctness guard, not a silent last-write-wins policy. The client preserves pending changes and performs a three-way merge on 409.

## Local verification

The browser sign-in candidate adds authenticated `POST /v1/auth/handoff` and
proof-bound `POST /v1/auth/claim`. No anonymous request creates a handoff record.
Credentials are encrypted, expire after two minutes of redemption validity and
are removed atomically on consumption. The frontend must also require a matching
code and explicit account confirmation. Run `bun test tests/auth-handoff.test.ts
tests/browser-signin.test.ts` from the repository root. Live release of these
routes remains separate from local verification.

From the repository root, run `bun test tests/cloud-server.test.ts`. From this directory, run `bun install` and `bun run typecheck`. Handler tests use injected nonpersonal fixtures, not live Google resources. Production authorization, Google sign-in, account isolation and migration still require an explicitly authorized live proof.

Cloud resource and deployment prerequisites: Firebase enabled with Google provider and exact authorized frontend domains; Firestore Native database; the deny-all direct-client rules from `firestore.rules` and the `document` index exemption from `firestore.indexes.json`; private GCS bucket; narrowly scoped runtime service account; Secret Manager signing secret; Cloud Run minimum 0 and bounded maximum instances; selected frontend origin; approved region and billing scope. Deploy this directory as the build context. Never include personal runtime folders or garment snapshots in the container.
