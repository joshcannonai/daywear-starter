# Daywear: reference capture, instant styling, generated try-on, and shopping

Verified September 30, 2026 against the primary sources linked below. Prices are USD list prices, before taxes, retries, storage, transport, analysis, and any subscription discount. No API keys were created, no paid inference ran, and no provider quality comparison was performed. Recommendations below are architecture decisions, not verified output-quality claims.

## Original recommendation, superseded for Instant preview

Update after user review: the schematic Instant view below was rejected and removed. The selected path is generated photos with Seedream 4 as the first candidate; see [security plan](seedream-security-plan.md). The original comparison is retained as research history.

Original proposal: two distinct layers of the fitting room:

1. **Instant preview:** changing one wardrobe slot immediately updates an approximate silhouette/composite, retaining the other selected pieces. Clearly label it an approximation. This is useful for colors and outfit composition; it is not a physical fit measurement.
2. **Generate a photo:** produce the front view of the current outfit on demand. Let the user request the remaining angles, retain each completed angle, and reuse the result whenever that exact outfit/reference returns. Do not precompute every combination.

Keep eight positions in one direction: **Front → Front right → Right → Back right → Back → Back left → Left → Front left**. With labels defined from the viewer's perspective, a subject turning over their own left shoulder initially moves toward the viewer's right. Name the angle convention once, test the real image sequence, and never mirror an image to invent an unseen side. The slider should have eight unique stops; it need not duplicate Front at the endpoint. Dragging changes cached views, not generation requests.

For the first provider evaluation, compare **FASHN Try-On Max** for individual garments/footwear and **Seedream 4 or paid Gemini 3.1 Flash Image** for multiple product references in one composition. Begin with one real, permissioned reference set and a small garment set. Compare identity, proportions, logo/detail preservation, unchanged clothing, and the same outfit across angles before selecting a production default.

## Capture experience

Offer **Photos** and **Enhanced reference video**. Accept 1–10 photos into the app; recommend a sharp full-body front image plus optional side, back, and a closer face reference. Rank by sharpness, full-body coverage, lighting, pose visibility, and distinct angle. Let the user select a primary face image. More duplicate photographs are not automatically better; only send the references needed for the chosen angle within the provider's limit.

For a self-turn video, the following are proposed Daywear instructions to validate during capture testing: place the phone upright on a stable support, use the normal lens, keep head and feet in frame, position the camera approximately at the middle of the body without tilting it sharply, and use even light. Wear ordinary close-fitting clothes, leave a little space between arms and torso, and turn slowly once with brief pauses at the main directions. A 15–25-second clip and a countdown are reasonable starting UX choices, not a proven scanning specification. A separate face photo is useful because a distant full-body frame contains fewer facial pixels.

The video provides **additional visual references**, not an automatic accurate body reconstruction. Actual photogrammetry has different capture requirements: Polycam's human scanning guidance keeps the subject motionless in an A-pose while the operator moves around them, with even illumination and more than one camera elevation. A rotating person against a fixed background is not interchangeable with that procedure. [Polycam human capture guide](https://learn.poly.cam/hc/en-us/articles/28271869062420-How-to-Capture-a-Person)

Browser recording can run on-device before any upload:

- Request `getUserMedia({video: {facingMode: 'user'}, audio: false})` only after **Record now**. HTTPS or a trustworthy localhost context and user permission are required. Handle denial, missing hardware, and the user leaving a permission prompt unanswered. [MDN camera capture](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)
- Use `MediaRecorder`, detect formats with `isTypeSupported`, collect chunks into a local Blob, and provide preview, retake, remove, and confirm. Set visible duration/size limits. Stop every media track when recording ends, capture is canceled, or its component unmounts; revoke obsolete object URLs. Offer file upload when recording is unsupported. No microphone is needed. [MDN MediaRecorder](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder)
- In the current synthetic demo, keep a sample path. Any optional real capture must say it remains local and must not silently substitute an unrelated generated model as the person's likeness. Live upload/inference requires the separately configured backend.

Store actual observed views as source references. Any generated missing views should retain a generated designation; they add a hypothesis about unseen detail, not new evidence. Use the user's stated height as a scale constraint, not an excuse to stretch their face or assume every body measurement from clothing size.

## Four API options

| API option | Published unit price and eight-output example | Inputs and garment scope | Consistency and commercial/privacy boundary |
| --- | --- | --- | --- |
| **FASHN Try-On Max, direct API** | On-demand credit **$0.075**; 1K fast **1 credit = $0.075**, 1K balanced **2 = $0.15**. Eight single-product outputs: **$0.60 fast / $1.20 balanced**. Minimum prepaid purchase $7.50. | One person image + one product image. Clothing, shoes, hats, bags, jewelry. 1K/2K/4K; optional styling instructions. | Preserves an input pose rather than providing a guaranteed eight-view reconstruction. Commercial API use is available. No customer-content training without a separate opt-in. |
| **FASHN v1.6 through fal** | **$0.075 per generation** at the displayed single-output setting; eight such calls **$0.60**. Confirm multi-sample billing before enabling it. | One person + one garment; categories tops, bottoms, one-pieces. Flat lay or on-model garment references; 864×1296 output. | Commercial-use endpoint; no documented shoe/accessory category. More samples are alternatives, not automatically different angles. Do not assume FASHN-direct retention terms govern fal's extra processing layer. |
| **ByteDance Seedream 4 through Replicate** | **$0.03 per output image**; eight outputs **$0.24**. | General image editing/generation, up to ten references, up to 4K; not a garment-specific fit model. Inputs plus outputs in a grouped generation cannot exceed 15 images. | Supports reference-based composition; not a consistency or measurement guarantee. Endpoint explicitly permits paid-product output use and labels inputs/outputs zero-training. API prediction data expires after one hour by default; copy accepted output to private app storage. |
| **Google Gemini 3.1 Flash Image, paid Gemini API** | At 1K **$0.067/output**, eight **$0.536**, plus **$0.50/million input tokens** and text/thinking charges. | General image generation/editing; up to 14 references, with documented character/object reference allocations. Appropriate to test multi-garment composition. | Documentation supports up to four character references and ten object references; no physical-fit or perfect cross-angle guarantee. Paid content is not used to improve Google's products; limited abuse-monitoring logs still apply. |

Pricing and schemas: [FASHN API prices](https://help.fashn.ai/plans-and-pricing/api-pricing), [Try-On Max](https://docs.fashn.ai/api-reference/tryon-max), [fal v1.6 price](https://fal.ai/models/fal-ai/fashn/tryon/v1.6), [fal v1.6 schema](https://fal.ai/models/fal-ai/fashn/tryon/v1.6/api), [Seedream 4 schema and price](https://replicate.com/bytedance/seedream-4/api/schema), [Google pricing](https://ai.google.dev/gemini-api/docs/pricing), [Google image references](https://ai.google.dev/gemini-api/docs/image-generation).

Google's cheaper **3.1 Flash Lite Image** lists **$0.0336 per 1K output** (eight $0.2688 plus other tokens), but its reference table does not provide the character-consistency allocation offered by Flash Image. It is a cost experiment, not the default identity choice. Do not build on the former Gemini 2.5 Flash Image $0.039 rate: that model is deprecated with shutdown listed for **October 2, 2026**. Batch rates may reduce cost for deferred jobs but are not an instant-preview promise. [Google pricing](https://ai.google.dev/gemini-api/docs/pricing), [reference support](https://ai.google.dev/gemini-api/docs/image-generation)

For a shirt, trousers, and shoes, a single-product API may require three passes per angle: eight views become **24 outputs**, or $1.80 at $0.075/output, before retries. Later passes may alter earlier garments or the face. A multi-reference model may attempt the whole outfit in eight outputs, but needs a real preservation test. None of these prices proves that a generated set will be acceptable on the first attempt.

**Seedream** is the image family; **Seedance 2.5** generates audio/video. A video model is not a shortcut to a stable reusable wardrobe mesh. [ByteDance Seedance](https://seed.bytedance.com/en/seedance2_5), [Seedream API](https://replicate.com/bytedance/seedream-4/api/schema)

Hugging Face is a hosting/distribution option, not inherently free inference. Dedicated endpoints bill running/initializing compute at hardware rates, calculated by the minute, and require a payment method; an open SDK or downloadable model does not settle compute cost or commercial rights. An eventual self-hosted model needs its own model-card license and benchmarks on selected hardware. [Hugging Face endpoint pricing](https://huggingface.co/docs/inference-endpoints/en/pricing)

Privacy/terms details: FASHN-direct image outputs normally expire after three days; base64 output availability is 60 minutes. Request metadata/URL strings are not automatically deleted; use short-lived URLs or base64 for personal reference images. [FASHN retention](https://docs.fashn.ai/api-overview/data-retention-privacy) Replicate's one-hour policy applies to API predictions, whereas website runs persist until deletion. [Replicate retention](https://replicate.com/docs/topics/predictions/data-retention/) fal's reviewed general terms allow processing customer input to provide service; an exact endpoint-specific no-training/retention promise was not established here. Confirm that contract before personal-photo production use. [fal terms](https://fal.ai/legal/terms-of-service)

The paid Google terms cover business API use, do not claim ownership of generated content, and impose age/region restrictions; they are not a blanket clearance of third-party likeness or clothing IP. Unpaid services can use content for improvement and explicitly warn against personal/sensitive inputs. Daywear should use the paid route for real reference photos. [Google terms](https://ai.google.dev/gemini-api/terms)

## Why the game-character approach needs a separate track

Eight cutouts are eight 2D observations. They do not supply sewing patterns, body topology, fabric stretch, hidden seams, or garment-body collision data. A 2D warped layer or stylized 3D garment can update instantly and retain other layers. To claim true fit, the system would also need measured body geometry, garment dimensions/patterns, fabric properties, and validated simulation. CLO's own garment-simulation guidance depends on measured physical fabric properties. [CLO fabric guide](https://support.clo3d.com/hc/en-us/articles/360001436227-CLO-Fabric-Guide)

The earlier category-aware approximation recommendation was rejected after prototype review. Preserve source identity in the generated-photo workflow instead of repeatedly beautifying it. Do not label it “accurate fit.” A measured, rigged avatar and simulation pipeline is a later R&D project with its own acceptance criteria.

## Where to buy: search once, retain evidence

Use a backend search adapter; MCP is useful for an agent prototype, while the product should call a metered server-side API with persisted jobs. Prefer exact brand/style/SKU evidence when available; otherwise label the result **Similar item**. A clothing photo cannot establish where a person purchased it. Ask for an optional brand/tag photo, original link, or receipt rather than asserting purchase origin.

| Source | Current cost/coverage | Daywear use |
| --- | --- | --- |
| **Exa** | Instant $4/1,000 calls; Fast/Auto $7/1,000, each with up to ten results. Contents $1/1,000 pages; summaries add cost. Domain filters and content freshness controls available. | Recommended first general-web adapter: brand site first, then broad retail/resale discovery, followed by evidence extraction. Coverage is not a guarantee of every retailer's current inventory. |
| **Tavily** | Basic search one credit, advanced two; PAYG $0.008/credit; 1,000 monthly free credits. Supports domain restrictions/preferences. | Reasonable substitute. At paid basic rates two searches/item across 150 items cost $2.40 before extraction/analysis. Do not enable automatic advanced escalation without budgeting. |
| **eBay Browse** | Structured keyword/GTIN/image discovery and listing details; standard Browse quota shown as 5,000 calls/day, with production licensing requirements. | Add a direct adapter for resale condition, size, availability, and price. Affiliate links require the separate partner setup; discovery alone does not create affiliate revenue. |
| **Grailed / merchant sites** | No supported public Grailed inventory API was verified in this review. Grailed's code of conduct restricts scraping/private-API exploitation. | Discover public listing links through the search provider or approved partner feeds. Do not build a private-API scraper. Keep links without price when extraction is blocked or stale. |

Sources: [Exa pricing](https://exa.ai/pricing), [Exa search](https://exa.ai/docs/reference/search), [Exa freshness](https://exa.ai/docs/contents/quickstart), [Tavily pricing](https://docs.tavily.com/documentation/api-credits), [Tavily search](https://docs.tavily.com/documentation/api-reference/endpoint/search), [eBay Browse](https://www.developer.ebay.com/api-docs/buy/static/api-browse.html), [eBay limits](https://developer.ebay.com/develop/get-started/api-call-limits), [Grailed conduct](https://support.grailed.com/hc/en-us/articles/27294980902029-What-is-the-Code-of-Conduct).

Google Custom Search JSON API is closed to new customers and lists January 1, 2027 as the existing-customer transition deadline, so it should not be Daywear's new search dependency. [Google notice](https://developers.google.com/custom-search/v1/overview?hl=en)

Example budget: **150 items × (two Exa Auto searches at $0.007 + three separate contents reads at $0.001) = $2.55**, before any model analysis, summaries, retries, or extra results. This is a proposed budget, not a promise that two searches find three valid purchase offers for every item. Search only product attributes; there is no need to send a person's face, name, address, or private reference URL to a shopping provider.

Proposed persistent enrichment contract:

1. Commit reviewed garment records first. Queue one background lookup per versioned fingerprint: item identity evidence + normalized brand/style/color + relevant size + market + search-strategy version. Deduplicate jobs and save empty/no-match outcomes too.
2. Search the brand first, then other retailers and resale sources. Validate retrieved page evidence and rank up to three offers; never pad to three with invented matches. A bare search-results URL is a **Search** action, not a verified product offer.
3. Persist `url`, `retailer`, `matchType` (exact/similar), matching evidence, condition, currency, observed price, whether shipping/tax is included, availability, `checkedAt`, source timestamp when present, and optional affiliate URL separately. Unknown price remains unknown.
4. Show one batch progress indicator near the header. An opened item shows its existing per-item state and the small loading globe while queued/running. Opening or hovering never starts another search. When complete, hide aggregate progress; keep failures retryable rather than silently permanent.
5. Display prices as “$X (checked Sep 30)” and link to the merchant for current availability. Store identity matches longer than prices. Offer **Refresh links** explicitly, plus re-enrichment after material item edits; do not silently rerun on every view. Respect any provider-specific cache/display rules, hiding expired values when required.

## Backend boundary and acceptance gate

Keep `ReferenceAsset`, `GarmentView`, `OutfitSelection`, `PreviewJob`, and `ShoppingEnrichment` separate. A generated preview cache key should include user/reference revision, sorted garment IDs and image revisions, chosen angle, provider/model version, resolution, and prompt version. One slot change invalidates the current outfit result while preserving other selections. Re-selecting a previously rendered combination is a cache hit. Never show an old generated photo as if it represents a new outfit.

Use private object storage, a database, and a queue with idempotency, progress, cancel, retry/backoff, and cost ceilings. Keep provider keys on the server. Vercel can serve the UI/API; a persistent worker (for example on Railway) can extract silent video frames and run long jobs. Copy accepted provider outputs into controlled storage before temporary provider URLs expire. Deployment must not reset genuine accounts or references.

Before activating a live provider: test the same consented person and 10–20 diverse garments across front/side/back, including logos, wide sleeves, shoes, and layers. Review face identity, height/proportions, garment identity, unchanged items, and view sequence; record actual accepted-output cost including retries. Until that evidence exists, show this experience as a styling visualization and keep measured fit and guaranteed likeness out of product claims.
