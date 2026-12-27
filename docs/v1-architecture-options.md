# Shared V1 architecture proposal

Status: proposed, not configured or deployed. The owner has selected a website, agent integration and native iPhone app sharing accounts and data, initially for personal use and then invited testers.

## One product backend

Keep React for the website and use SwiftUI for the native iPhone app. A shared backend owns pieces, collections, source assets, person references, outfits, preferences and generation jobs. The browser's existing IndexedDB wardrobe remains an import source and an offline cache, rather than the authoritative cross-device database.

Supabase Auth, Postgres and private Storage are a candidate default. Its official SwiftUI guide demonstrates authenticated database and media workflows, and its social-login documentation covers Apple and Google. Provider registration, callbacks and native application setup still have to be completed and tested. Apple web OAuth requires recurring secret maintenance. These sign-in options do not grant Gmail or Calendar access. Sources: [SwiftUI](https://supabase.com/docs/guides/getting-started/tutorials/with-swift), [Apple](https://supabase.com/docs/guides/auth/social-sign-in/auth-apple), [Google](https://supabase.com/docs/guides/auth/social-sign-in/auth-google).

Every private record and storage object must enforce owner access on the server. Service credentials never enter a web or native client. Original recordings, person references and generated assets belong in private storage with authorized retrieval. Sources: [Storage access control](https://supabase.com/docs/guides/storage/security/access-control).

## Agent access is a product API

The current MCP endpoint only launches the hosted interface. It does not authenticate a user or expose their closet. V1 needs useful authenticated operations such as list/inspect pieces, compose/save outfits, review import proposals and request generation. Private operations must verify identity, resource audience and ownership, while expensive operations also enforce budget and explicit user intent. Tool annotations alone are not authorization. Sources: [OpenAI authentication](https://developers.openai.com/plugins/build/auth), [MCP server](https://developers.openai.com/plugins/build/mcp-server).

Supabase documents MCP OAuth support tied to existing users, consent and row-level security. Its OIDC scopes do not themselves constrain database access. Ownership and client restrictions remain separate policies. Before selecting the final MCP token issuer, test the exact resource/audience binding, discovery, PKCE, revocation and cross-user denial with the intended agent host. Documentation does not prove the eventual configuration interoperates. Sources: [MCP authentication](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication), [token security](https://supabase.com/docs/guides/auth/oauth-server/token-security).

MCP Apps can attach UI resources to tools and support embedded or sidebar experiences. Reuse the product interface where practical while keeping authorization in the backend. WebMCP is a complementary way to expose actions in an already open browser page; it does not replace authenticated remote MCP or shared persistence. Sources: [MCP Apps UI](https://developers.openai.com/plugins/build/chatgpt-ui), [sidebar apps](https://developers.openai.com/plugins/build/extensions#sidebar-apps), [WebMCP](https://developer.chrome.com/docs/ai/webmcp).

## Durable processing

Proposed: request handlers accept uploads and create jobs; a separate worker handles long video analysis and image generation. Store progress, source hashes, review proposals, cancellation, retry history and budget reservations durably. A reload or deployment must not erase a user's import or bill twice for the same request. Provider selection and rotation count follow the benchmark rather than being baked into garment identity.

Keep source photos, cleaned garment images, inferred angles and on-person previews as separate asset roles. An output's provenance must survive sync, export and restore. Generated views cannot overwrite source evidence.

## First proofs before broad implementation

1. One account can sign in on web and iPhone and read the same private test garment; another account cannot read it or its images.
2. An authorized MCP client can read and compose from that account's pieces. Expired, revoked and wrong-audience tokens are denied.
3. One import job survives a client reload and resumes from persisted progress without duplicating garments.
4. One generation request reserves cost, produces an inspectable result, records its actual outcome, and reuses that result for identical inputs without a second charge.

Cloud provisioning, provider credentials, personal-media migration, live paid tests and releases remain separate execution steps. This proposal does not claim any of them are complete.

## Shared first-party platform exploration, October 28 evening

Owner-confirmed direction:
- One user account across first-party personal products and Cannon AI products, with separate product permissions and data. Shared identity does not grant cross-product data access.
- Pilot with Daywear. Client systems are excluded; no existing client or employer data migration is authorized.
- Optimize for a reusable platform with manageable operations, building shared capabilities gradually.

Google Cloud is under evaluation, not selected or provisioned. This reopens the earlier Supabase-only candidate direction for comparison; it does not replace the global hosting preference or authorize migration, spending or deployment.

Candidate GCP design: Cloud Run for a modular API; a managed identity provider for shared accounts; per-product entitlements enforced server-side; PostgreSQL for relational records and usage/job ledgers; private Cloud Storage for media; Cloud Tasks for bounded asynchronous dispatch and Cloud Run Jobs for longer processing. Reuse deployment, authentication, observability and metering conventions. Keep product data, service credentials and access controls separate, with stronger separate-project boundaries for business/client environments as required. Avoid a broad microservice split until independent deployment or security needs justify it.

One shared account should not be confused with one Identity Platform tenant per product: Google tenants isolate their user pools. Identity provider selection must also prove native sign-in and authenticated MCP token flows, not just browser login.

Next proof: a synthetic Daywear garment accessible by account A across authorized clients; account B and a product without Daywear permission are denied. Persist one background job and reconcile its cost without duplicate submission. Compare the operational effort and measured baseline costs with the existing managed-stack proposal before choosing the platform. Cloud adoption does not automatically choose an image model/provider.

Cost evaluation must separate compute, always-provisioned database capacity, media storage/egress, logs and AI requests. Cloud Run bills for resource use and has a billing-account-aggregated free tier; Identity Platform currently has a free first tier through 50,000 monthly active users for email/social authentication, with separate pricing for other methods. No all-in monthly estimate is verified yet. Product-level reservations and monthly allowances are still required; cloud budget alerts alone are not the per-user generation limiter.

Sources checked: [Cloud Run pricing](https://cloud.google.com/run/pricing), [Identity Platform pricing](https://cloud.google.com/identity-platform/pricing), [Identity tenants](https://docs.cloud.google.com/identity-platform/docs/multi-tenancy), [Cloud SQL pricing](https://cloud.google.com/sql/pricing), [Cloud Tasks](https://docs.cloud.google.com/tasks/docs/create-tasks), [Cloud Run Jobs](https://docs.cloud.google.com/run/docs/create-jobs), [Resource hierarchy](https://docs.cloud.google.com/architecture/landing-zones/decide-resource-hierarchy).
