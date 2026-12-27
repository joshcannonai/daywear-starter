# Private remote MCP candidate

The public `https://daywear.vercel.app/api/mcp` remains a UI launcher. This candidate adds an independently authenticated `/mcp` to the existing DayWear Cloud Run service. It is disabled unless explicitly configured. The owner-approved backend and web/sidebar build were released on November 3, 2026. The private ChatGPT/Codex connection completed owner consent and all seven remote tools passed live checks. All seven browser tools passed on both the production website and installed Codex sidebar.

## Configuration and connection

Server-only configuration names, no credentials:

- `DAYWEAR_ENABLE_REMOTE_MCP=true`
- `DAYWEAR_PUBLIC_ORIGIN`: existing exact HTTPS Cloud Run origin and OAuth issuer.
- `DAYWEAR_MCP_CONSENT_ORIGIN`: exact trusted frontend origin, included in the existing allowed-origin list.
- `DAYWEAR_OWNER_EMAIL`: existing verified owner identity restriction.
- `DAYWEAR_MCP_CLIENTS_JSON`: array of `{id,name,redirectUris}` predefined public OAuth clients. Copy exact callback from the target agent platform. Do not invent it or use wildcards.

The resource is `${DAYWEAR_PUBLIC_ORIGIN}/mcp`. Public protected-resource and authorization-server discovery describe authorization-code flow, PKCE S256 and predefined clients with `token_endpoint_auth_method=none`. Authorization-server metadata declares issuer identification support, and both success and denial callbacks include the exact `iss` value. No dynamic registration or client metadata fetching is implemented. The host must support predefined OAuth client configuration. Existing no-auth sidebar installation does not acquire private access automatically.

Render `AgentConnection` at `/agent-connect` with the existing Firebase account session. `/oauth/authorize` redirects there with an opaque request token. The page displays registered client, owner account and requested scopes. The user signs in with Google when needed, then explicitly chooses Connect or Cancel. A cached session never auto-authorizes an agent. No Google or Firebase credential is returned to the agent. The frontend submits its Firebase token only to the trusted backend.

`/oauth/approve` requires exact consent Origin, Firebase identity, active owner membership and one-use request. Codes bind client, redirect, resource and PKCE. Requests last ten minutes; codes one minute; access tokens fifteen minutes; rotating refresh tokens thirty days; grants have an absolute ninety-day lifetime. Refresh replay revokes the whole family, including newly rotated access. `/oauth/revoke` revokes a grant using its token and registered client ID.

Credentials are random 256-bit values. Firestore stores SHA256 hashes, never raw credentials. The existing runtime identity stores `daywearOAuth` records. Transactions buffer writes until reads finish. Expired records fail closed. Expired records are cleaned opportunistically on consent-request or access-token creation, at most once per minute per instance and ten records per batch. Each deletion rereads expiry transactionally, preserving active grants, valid refresh replay markers and concurrently renewed quotas. This is bounded housekeeping, not a scheduled retention guarantee; idle services retain expired records until later activity. No TTL service or infrastructure change is required.

Dynamic remote routes have a per-instance token bucket of 120 burst requests with two requests per second refill. Registered clients also receive 30 burst authorization/token/revoke requests with 0.5 requests per second refill. Keys are the fixed configured client set, never spoofable IP headers or arbitrary identities. Exceeding either returns429 with Retry-After. These in-memory limits reset on cold start and are not a distributed DDoS service. Transactional persistent client quotas separately cap consent-request allocation at20 per ten minutes and token-pair issuance at120 per hour, surviving restarts and scaling. Rejected quota requests allocate no credential records; refresh retries remain usable and replay still revokes the family.

Every private MCP HTTP request requires an audience-bound access token, including initialization and discovery. Missing, expired and wrong-resource tokens return401 with `WWW-Authenticate` protected-resource discovery. Insufficient tool scope returns403. Responses also include tool-level OpenAI auth metadata. The public launcher remains anonymous. Disabled/revoked identity, inactive membership or owner mismatch denies access.

## Tools and preservation

`daywear.read`: list/search pieces, get one piece, list/get saved fits and compose a proposed fit. Bounded summaries and requested short-lived media only; no source recordings or arbitrary private metadata. Angle maps preserve estimated flags. Composition does not alter the browser selection.

`daywear.fits.write`: save a named fit and edit only name, note and favorite. Account-scoped CAS writes preserve all garments and unrelated fields. Caller cannot supply UID, storage path, image URL or full replacement document. New saved fits retain deep-cloned piece snapshots in composition order, matching web/native behavior. Reads prefer those snapshots and explicitly mark legacy current-wardrobe fallbacks, with separate warnings for pieces missing from the current wardrobe. Later wardrobe edits or removal do not silently replace saved-fit images. Client-scoped stable request ID makes save retries idempotent. Stale revisions require reading current state. No delete, generation, upload, bulk import or external-network tool exists.

## Verification and release

`bun test tests/mcp-oauth.test.ts tests/remote-mcp.test.ts` and `bun run --cwd cloud typecheck` check seeded consent, PKCE, expiry/replay, refresh revocation, resource/scope/client/redirect isolation, private HTTP challenges, exact preservation, stale writes, fake-clock rate/quota denial without allocation, and bounded cleanup preservation. These do not prove real Google login, Firestore deployment, actual agent-host interoperability, phone use or production readiness.

Before release: obtain actual cloud-agent callback/client, review consent origin, check full integration and real Firestore transaction behavior, and obtain release approval. Then prove real owner consent, agent read and a reversible temporary-fit save/update. Preserve wardrobe and original-fit baselines, removing only the temporary fit. Frontend deployment does not adopt replacement cloud images.

No new cloud service, IAM grant, service-account key or paid identity provider is introduced.

Primary references: [MCP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization), [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports), [OpenAI authentication](https://developers.openai.com/plugins/build/auth).

## Browser and installed-sidebar page tools

Remote OAuth MCP and browser WebMCP are separate capabilities. The website registers seven existing wardrobe journeys through the official SDK. The installed MCP App registers the same names, stable keys, descriptions and schemas as session-scoped SDK proxies in its outer document. Proxies call only those seven existing page tools through an exact-origin bridge; they do not receive Firebase credentials, cloud tokens or the raw wardrobe store.

Pinned parent origins are the observed Codex MCP App origin in `src/lib/webmcp-host-bridge.ts`, exact `https://chatgpt.com`, and the page’s own exact HTTPS origin (or localhost development origin). Arbitrary `web-sandbox.oaiusercontent.com` siblings are not trusted. Native registration does not receive the custom Codex scheme in `exposedTo`; native child tools are self-only and outer proxies avoid duplicate exposure. Hosts not explicitly pinned fail closed. A different installation origin needs an observed, reviewed pin before it can connect.

The child initiates a paired random-nonce handshake. Both directions validate source window, exact origin, current nonce pair and bounded request IDs. Account change, unmount and teardown unregister the parent tools, reject pending calls and discard old asynchronous results. Native SDK registration also wraps each captured callback with mounted/account-scope checks before invocation and after asynchronous completion, so an old handler cannot read the newly active account even during a render transition. Calls have an eight-second timeout, four-request cap, 8KiB input limit, 128KiB result limit and replay protection. Input schemas and execution validation remain in the existing page tools. Results go only to the paired requester. No wildcard target is used by this bridge.

The second inline script uses official polyfill6.0.3 and SDK0.4.0. Telemetry is disabled before SDK initialization and at registration. The polyfill’s secure-context and native-API guards remain intact. The original first MCP App handshake script is preserved.

Regenerate after changing page-tool metadata, pinned origins, bridge logic or either reviewed dependency:

```sh
bun scripts/build-webmcp-host.ts --write
bun test tests/webmcp-host-build.test.ts tests/webmcp-host-bridge.test.ts tests/page-tool-scope.test.ts tests/wardrobe-page-tools.test.ts tests/daywear-mcp.test.ts
bun scripts/build-webmcp-host.ts --check
```

The generator’s `--write` mode writes its temporary entry outside the product tree, bundles only the official packages, bridge and copied tool metadata, removes the temporary directory, and records source/dependency hashes plus the runtime SHA256. It imports no controller, personal catalog or credentials into the host artifact. The production-build gate, `--check`, verifies those input hashes, metadata and saved artifact integrity without rebundling. This keeps verification independent of checkout paths and compiler output differences. Changed inputs require an explicit regeneration and the focused tests before release. The VM test exercises the actual generated IIFE, official SDK registration, schema parity, forwarded execution, revocation and zero telemetry network calls. Local tests do not establish installed-host capability discovery until the reviewed release is loaded there.

## Owner release evidence, November 3, 2026

- Website/sidebar: production deployment `dpl_t9gDvxRH1JVubzpF2LzWXNxER1ma`, promoted to `https://daywear.vercel.app` after protected staged checks. Public and staged asset hashes match. Consent route, public MCP initialization/launch/resource and the reviewed host bridge pass. AI remains off.
- Private backend: existing `daywear-sync`, revision `daywear-sync-00008-vew`, image `sha256:4825dc156eaf81d26b813d14b771fdc66adeaff10482713a3f8a54ebb2e01445`, 100 percent traffic. Health/discovery pass. Unauthenticated wardrobe/MCP access returns401. No new services or IAM permissions. The final compatibility patch accepts bounded optional `ui_locales` language hints from ChatGPT without using them for authorization; malformed, duplicate and unknown parameters remain denied.
- Private ChatGPT/Codex plugin: DayWear Agent, owner account connected using predefined client, PKCE S256, `daywear.read` and `daywear.fits.write`. All seven remote tools executed successfully against the live owner library. A test-note update appeared in the sidebar and was restored. New-fit creation retained all three piece snapshots, and identical request retry returned the same fit without a second write.
- Browser tools: all seven executed in the actual reopened Codex sidebar and production website in the Codex in-app browser. Search changes the visible grid; inspection opens details; fits list/open/build and current-fit reads work. Save was exercised on an existing combination, preserving the existing record through the controller's duplicate check. No extra fit was created by browser-tool tests. The original sidebar fit selection and all-piece filter were restored.
- Preservation: final private cloud revision10 has102 pieces (52 owned,50 wishlist) and3 saved fits. Every garment and both pre-agent saved-fit records compare exactly equal to revision7. The only addition is Agent sync check, intentionally retained as a verification fit. The earlier Phone sync check remains. Agent-created fit was observed in both website and sidebar.
- Tests:316 web/backend tests,1771 assertions; native23 unit and3 UI tests. The optimized signed native Release is installed and physically reopened, with phone-to-web saved-fit creation and web-to-phone note editing proven. This is owner-only development-signed Release, not App Store/TestFlight or invited-tester acceptance.

Release source is the isolated candidate built from the prior live UI. Changes were merged into the canonical repository while preserving separate unfinished sign-in work; the complete dirty canonical tree was not deployed. The final OAuth compatibility patch exists identically in both source copies. No commit, push or PR was performed. Private acceptance receipts are in Cortex `.runtime/daywear-production-20261103/`: `private-agent-live-checks.json`, `sidebar-webmcp-live-checks.json`, `website-webmcp-live-checks.json`, `final-data-preservation.json` and `build-tools/release-build-receipt.json`.

## Owned garment metadata release, November 30, 2026

The private DayWear MCP serves Cloud Run revision `daywear-sync-00010-toy` at 100 percent. Image digest `sha256:b61129cdf0424c66d36106143df62b5c333100d37f0f0ae6314180d4df624200`. The release was isolated from the November 3 serving source and retained the seven installed tools and OAuth flow. It adds searchable curated descriptions, catalog fit observations, and preservation of description fields on older-client saves. The logo, size comparison tool and frontend remain on their separate release paths.

The private wardrobe migration advanced revision 11 to 12. Installed connector reads verified all 52 curated owned descriptions, 25 preserved tagged sizes, 27 unrecorded tag sizes, a successful search for the owned khaki trousers, and the documented fit observation. The three saved outfits matched the pre-release response. The metadata write and Firestore read-back preserved the wishlist and existing photos.

## Fit and sizing candidate

`list_pieces` searches descriptive terms across owned or wishlist garments. `get_piece` accepts `includeImages: false` to return the tagged size, personal fit details and any actual garment measurements without image links. Garment measurements use centimeters and include their recorded source.

The local private closet catalog supplies a description for every owned garment and a separate fit observation where the source supports one. The MCP uses an owner-written description first, then the curated catalog text, then a summary of recorded fields. The description source is included in the result. Catalog fit observations are separate from fit ratings and measurements. Raw recording notes stay out of the MCP response.

The private MCP candidate advertises the DayWear app mark when using protocol 2025-11-25, and the local public launcher uses the same mark. The installed host controls how it renders the mark. The November 30 metadata release already synced the item-specific catalog text for the owner. The broader sizing and logo changes are separate.

`compare_sizing` is a read-only tool with the existing private wardrobe scope. Supply the exact candidate product and source URL, chart basis, units, and size rows. For garment charts, the tool uses a measured owned reference rated 4 or 5, prioritizing comparable cut and measurement coverage. For body charts, it requires the owner to opt in under **Settings → Body measurements**. It returns comparisons without returning the raw body measurements. Incomplete or tied evidence stays explicit. The tool does not fetch the URL or infer dimensions from a tagged size.

The new data lives in the private wardrobe document separately from saved outfit snapshots. Older clients that omit this record preserve it and annotations for retained garments. A private backup includes the data and requires a new opt-in when restored in the UI.
