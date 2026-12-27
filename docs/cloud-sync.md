# Private Google Cloud sync pilot

Owner-selected Google Cloud sync option using your configured Google Cloud project
(`<your-gcp-project>`). The backend infrastructure can be deployed independently;
Supabase is also supported for Postgres + Storage persistence.

## Runtime and privacy

The React website stays on Vercel. Firebase Authentication identifies the user;
the Cloud Run API verifies that identity and an active Daywear product permission.
Firestore stores account-owned wardrobe/outfit metadata. A private Cloud Storage
bucket stores immutable full images and small derived thumbnails. The service
uses a dedicated runtime identity and Secret Manager signing secret, never a
service-account JSON key in a browser. Direct Firestore/client bucket access is
denied. Cloud Run's HTTP entrypoint requires application authentication for every
private operation; image access uses scoped, short-lived capability URLs.

The first phone surface is the responsive website. A native iPhone application
is not delivered by this change. The native app can later use the same account
and backend contract.

Signing in opens a separate account library. It does not claim the local
wardrobe. Settings offers a confirmed import into the displayed account. The
local source stays intact. Migration strips original recording-frame references
and uploads prepared garment images, inferred views, retailer references and
saved-fit assets. Source recordings and footage frames remain on the laptop.
No image generation, mail/calendar access or other-product migration is included.

## Sync behavior

October 31 live verification: the owner account contains 102 pieces and its original saved fit. All 1,059 optimized full images were downloaded from private storage and SHA256 verified; 1,059 thumbnails and the complete metadata were independently checked. Full images use 138,226,644 bytes and thumbnails use 19,760,004 bytes, about 158 MB total. Local originals and the backup are retained, with original recording frames excluded. Two independently signed-in preview origins received the collection, propagated a newly saved fit and a reverse-direction note edit, and removed the temporary test fit. A saved-fit edit reached synced status in about 2.3 seconds after the metadata-write optimization. Physical-phone and actual production-plugin verification remain pending.

Each account has a separate browser cache and pending local state. Changes sync
after editing and on reconnect/focus, with a thirty-second foreground poll.
Account switches abort old requests and remount wardrobe and reference libraries.
Cloud mode never automatically merges the local recording/retailer catalogs.
Full media identifiers are stable content hashes, not expiring URLs. The grid
loads 512px thumbnails; full images are loaded when used. Signed links refresh
without changing canonical image identity. The phone does not fetch the full
image archive at startup.

Revision checks prevent stale writes. Three-way merging combines independent
changes and propagates deletions. Same-field conflicts preserve pending edits and
ask which conflicting values to keep; unrelated additions remain. Local conflict
recovery records are saved before the selected resolution. Network/auth/quota
failures remain visible and do not mark the library as synced. Local offline edits
are retained; a complete offline image download is not part of this pilot.

Ordinary metadata edits reuse verification of immutable assets already committed to that account. Newly referenced images are still checked against account-owned private storage. Stale revisions reject before media checks, and the transaction still checks the revision at commit. Background polling pauses while the document is hidden.

The metadata request cap is 800 KiB, below Firestore's 1 MiB document limit. The current
wardrobe is about 256 KiB after migration. Move to per-entity storage before a larger
wardrobe exceeds this cap; increasing the request cap is not sufficient.

## Concrete activation scope

Use your Google Cloud project (`<your-gcp-project>`), region `us-central1`, and owner Google account
(`you@example.com`):

1. Add Firebase to the existing project. Configure Google sign-in and exact local
   and deployed frontend domains. Obtain public web configuration. The owner may
   need to complete Google/Firebase consent or provider setup in the console.
2. Enable Firebase/Auth and Firestore APIs. Create the default Firestore Native
   database in the selected region, with managed daily metadata backups and a seven-day retention policy. Apply deny-all direct-client rules plus
   `cloud/firestore.indexes.json` so wardrobe payload fields are not indexed.
3. Create a uniform-access bucket `<your-gcp-project>-daywear-private` in that
   region with public access prevention enforced. Do not make individual objects
   public. Keep the bucket distinct from other products.
4. Create runtime service account `daywear-sync`. Grant `roles/datastore.user`
   in this project, object access on only this bucket, and access to only the
   media signing secret. Do not grant project owner/editor or key-signing roles.
5. Create a random signing secret in Secret Manager. Never print it or commit it.
6. Build/deploy only `cloud/` as `daywear-sync`, minimum 0/maximum 1 instances,
   concurrency 2 and 1 GiB memory. Set exact allowed frontend origins, bucket/project,
   verified owner email and HTTPS public API origin. The frontend container/build
   must never include private garment snapshots, recordings or `.runtime` data.
7. Configure the public Firebase and cloud API variables from `.env.example` in
   the selected frontend environment and prepare a private Vercel preview.
8. Verify real Google login, account/product isolation, guessed asset denial,
   expired media links and revocation with synthetic fixtures before migration.
9. On the laptop, import the existing collection into the verified owner account.
   Verify counts and byte hashes, then independently sign in on the phone and
   exercise save/edit/reopen in both directions.

Provisioning, configuration of paid cloud resources, publication and private-media
transfer require their applicable action-time authorization. These instructions
are a reviewable plan, not a claim that any action has happened.

## Cost shape

There is no always-running Cloud SQL instance or minimum Cloud Run instance.
Firestore, Cloud Run and storage/egress are usage-priced. Image bytes for the
current garment-only migration are approximately 1.34 GB before thumbnails. At the
published us-central1 Standard storage rate, storage alone is only a few cents
per month; operations, compute, network traffic, logs and retained object versions
are additional. This is not an all-in quote or a spending cap. A billing budget
alert is not a hard spending stop. Set an owner-approved budget before activation.

Official references: [Firestore pricing](https://firebase.google.com/docs/firestore/pricing),
[Cloud Storage pricing](https://cloud.google.com/storage/pricing),
[Cloud Run pricing](https://cloud.google.com/run/pricing),
[Google login](https://firebase.google.com/docs/auth/web/google-signin).

## Checks

Run `bun install --frozen-lockfile`, `bun install --cwd cloud --frozen-lockfile`,
`bun test tests`, `bun run build`, `VITE_APP_MODE=demo bun run build`, and
`bun run --cwd cloud typecheck`. Local injected/emulator tests are distinct from
live Google policy, storage and device verification. Runtime evidence and actual
migration dry-run receipts remain private outside this repository.

## Activated infrastructure, October 31, 2026

- Cloud Run: `daywear-sync`, `us-central1`, revision `daywear-sync-00001-vsx`.
  Stable API: `https://daywear-sync-197199768594.us-central1.run.app`.
  Request-based CPU billing, minimum zero, maximum one, concurrency two,
  one vCPU and 1 GiB RAM. HTTP ingress is reachable, while all private wardrobe
  operations enforce Firebase identity and the Daywear membership.
- The default Firestore Standard Native database is regional, free-tier eligible
  and protected against accidental deletion. Direct client rules deny every
  read/write; the `wardrobes.document` field has indexing disabled. Daily managed
  metadata backups retain seven days.
- `<your-gcp-project>-daywear-private` has uniform bucket access, enforced
  public-access prevention and seven-day soft deletion.
- `daywear-sync` has database access, object access only on that bucket, access
  only to its signing secret, and a custom `daywearTokenVerifier` role containing
  only `firebaseauth.users.get` for disabled/revoked account verification. No
  user-managed service-account key was created.
- A separate `daywear-build` identity can write the Daywear artifact repository,
  read the regional build-source bucket, and write build logs. The source upload
  contained eleven backend files totaling 69.3 KiB, with no wardrobe assets.
- Configure a recurring budget alert filtered to your Google Cloud project, including
  credits, alerting on actual spend at 50%, 90% and 100%. This alert
  covers the shared project, not just Daywear, and does not cap spending.

Infrastructure deployment alone does not establish that the full wardrobe has
been migrated or that a physical phone has synced. Runtime verification receipts
are private outside the repository.
