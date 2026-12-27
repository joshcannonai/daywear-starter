# Daywear V1 candidate specification

Status: draft for owner review. This combines the product-vision recording and answered interview decisions. It is not a release claim or approval to provision infrastructure. Until confirmed, PRODUCT.md remains the accepted implementation baseline; this document makes the proposed changes explicit.

## Current execution phase: clothing references only

Owner-selected October 27, 2026: first finish trustworthy reference images for the entire owned closet and the suggested Wishlist. Keep the recorded owned pieces in My Closet and the suggested unowned pieces in Wishlist, accessible within the same personal workspace. Continue discussing the vision while reference preparation runs in parallel.

No on-person image generation belongs in this phase. Source-backed front/back and useful product details are being audited; the owner has now requested all eight reviewed views for every owned and wishlist item, followed by eight additional intermediate views to reach sixteen. Preserve genuine retailer photos and original recorded frames, label prepared or inferred assets, deduplicate by piece identity, and expose missing or uncertain views clearly. The later full-product scope below does not expand this phase automatically.

## Goal and launch audience

Help the owner decide what to wear and what to buy by combining owned clothes and prospective purchases, then previewing the outfit on their own reference. Prove the entire workflow with the owner first, then invited testers. Ship the website, authenticated agent integration and native iPhone app together with shared accounts and data.

The first useful session ends with a reviewed closet, a wishlist item, a composed outfit and a saved preview that the same account can reopen on another surface.

## Canonical product concepts

- A piece is one identifiable garment or accessory. Repeated imports add evidence or propose a duplicate; they do not silently create another copy.
- My Closet contains owned pieces. Wishlist contains prospective purchases. Ownership is editable and independent of import method.
- Source assets are original photos, videos and retailer evidence. Prepared assets isolate a piece. Inferred views estimate unobserved angles. These roles remain separate through editing, sync, export and restore.
- A rotation is an ordered sequence of still photographs at known angles. Advancing through them should feel like a video. The viewer does not create or play a video file, and it does not imply a reconstructed mesh.
- An outfit is a saved selection of pieces. A preview is generated imagery of that outfit on a person reference. Saving or editing an outfit does not itself trigger a paid generation.
- A person reference is a user-reviewed set of body views captured through a guided turn video or photo fallback. This capture video is separate from the still-photo item viewer.

## V1 behavior

1. Sign in with Apple or Google on web and iPhone. Invitation controls restrict the tester release. Account identity and ownership apply equally to web, native and agent operations.
2. Import a narrated wardrobe recording. Transcribe the whole recording, propose pieces and useful source frames, and preserve brands and sizes as confirmed or uncertain evidence. Show possible duplicates for review. Accepting the review creates owned pieces; rerunning the same accepted import does not duplicate them.
3. Prepare individual garment images while retaining original evidence. Hold outputs that visibly alter graphics or unsupported construction. A failed preparation leaves the source view usable and offers a clear retry or replacement path.
4. Import a shopping item from a retailer link or image into Wishlist. Review selected photos and metadata before saving. Blocked retailer access is visible. Exact merchant identification is not a prerequisite for a visual preview; proposed matches require confirmation.
5. Browse, search, filter, inspect and edit pieces. Item detail opens separately from Add to fit. Explore the proposed compact horizontal row in design review while preserving Atelier as the current layout until that design is accepted.
6. Inspect an item through ordered still images. Prefer recorded or supplied photos of each angle when available. Support pointer drag or slider, touch and keyboard controls. Keep camera framing and garment scale stable. Missing angles remain unavailable. Generated views are identified as estimates and never silently replace source evidence.
7. Compose owned and wishlist pieces into an outfit, ask for an explanation or substitutions, compare alternatives and save freely. A ten-point personal rating may be stored with a saved outfit; it is not a predicted fit score.
8. Capture a guided person turn or choose photos, review selected frames, then explicitly request an on-person preview. Show the provider transfer and cost before submission. Do not upload person references just because they were selected.
9. Persist source references, accepted edits, outfits, previews and job progress across devices. Resume known jobs after reload or process interruption without duplicate paid submissions. Reuse outputs only when the input assets and relevant generation settings match.
10. Expose useful authenticated agent operations: list and inspect pieces, prepare import reviews, compose and save outfits, and explicitly request generation. Agent actions use the same ownership checks, cost reservations and review rules as the other surfaces. Do not promise access to ChatGPT memory or subscription-funded generation.

## Quality and cost decisions

CURRENT: complete eight reviewed still views per piece first, then eight intermediate views for sixteen total, using only built-in image preparation. Quality review may reject an individual output; never fill missing views with repeated silhouettes. The earlier eight-versus-sixteen selection experiment is historical.

HISTORICAL: the earlier benchmark had a $20 additional API cap. The later built-in-only direction supersedes that execution plan. Built-in account-level cost is unavailable and cannot establish API unit economics. Production budgets and provider activation require separate confirmation.

LOCKED AS A LATER PRODUCT GOAL: the owner answered "all of the above" for faithful person/clothing appearance, purchase-size recommendations and physical fit/drape prediction. The current implementation provides visual estimates only. Physical prediction is not established by generated images: measurements, verified garment/brand data, a suitable method and validation against real fit remain unresolved prerequisites. All on-person generation and sizing validation are deferred from the current clothing-reference phase.

## Proposed implementation and defaults

Keep React for web and use SwiftUI for iPhone. Evaluate Supabase Auth, Postgres and private Storage as one shared backend, with a durable worker for transcription and generation. The [architecture proposal](docs/v1-architecture-options.md) contains the integration proofs required before committing to that stack.

Proposed low-risk defaults for review: manual rotation first; optional one-pass playback after explicit interaction; no automatic playback with reduced motion. Keep embedded ChatGPT UI optional until authenticated agent operations work. Store a small editable style profile, with inspiration supplied directly by the user. Scene composition remains separate from outfit preview.

Cloud provisioning, social-login registration, private-media migration, app distribution, pushes, pull requests and production releases require their applicable execution approvals. Repository code and public demonstration assets must never contain private source recordings, personal references or private catalog data.

## Explicit exclusions

Public launch, automated purchases, calendar styling, mailbox purchase import, Pinterest account import, delivery tracking, affiliate monetization and personal-scene composition are outside the initial acceptance gate. Apple or Google sign-in does not authorize access to mail or calendars. Physical sizing is a later requested capability with unresolved evidence and validation requirements.

## Acceptance checks

1. One account signs in on web and iPhone and sees the same owned and wishlist pieces. A second account cannot fetch their records, source images, person references or generated outputs, even with guessed identifiers.
2. A recorded wardrobe imports with a complete transcript, reviewable evidence and duplicate candidates. Reaccepting or resuming the same import does not create duplicate pieces or lose user edits.
3. Every prepared or inferred image retains a retrievable source relationship. Rejected outputs are not displayed as approved views. Export and restore preserve both original and prepared image bytes.
4. The selected still-photo rotation count passes an inspected comparison on a plain garment, a graphic garment and a structurally different garment. Pointer, touch and keyboard interactions select the same ordered angles, with stable layout and a reduced-motion alternative.
5. In the later try-on phase, the user imports a wishlist piece, combines it with owned pieces, saves without a paid request, explicitly generates a preview and reopens that result from another surface. Appearance, purchase-size recommendations and physical fit/drape each require an explicit evidence-based acceptance test before they can be claimed.
6. A job survives a client reload and worker restart. An uncertain provider submission cannot be retried automatically. Concurrent requests cannot exceed the authorized budget; repeated identical completed requests reuse their result.
7. An authorized agent can inspect the account's pieces and save a composition. Expired, revoked, wrong-audience and cross-user credentials are denied. A generation request requires the same explicit intent and cost checks as the website.
8. Account export and deletion cover private originals, prepared images, references and generated results. A deletion request cannot leave them publicly retrievable. Cancellation and retention behavior are described before inviting testers.

## Implementation sequence after confirmation

First prove shared identity and ownership with one nonpersonal test piece across web, iPhone and MCP. Then implement durable import and review, private asset persistence and existing-closet migration. Add the approved rotation approach and explicit try-on jobs, followed by full cross-surface verification with the owner. Invite testers only after that journey passes.

The [discovery record](docs/v1-discovery.md) tracks interview decisions, and the [benchmark plan](docs/rotation-benchmark.md) defines the photo comparison. Continue the explicitly authorized clothing-reference phase now. Confirm the full implementation plan and resolve physical-fit validation before enacting the later V1 work.

## October 28 implementation checkpoint

Owner direction: finish eight still angles per piece first, then sixteen; use the built-in image tool during preparation and defer API use to production. No on-person generation in this phase. A ChatGPT subscription is not a website generation entitlement. API routes default off.

The web candidate now includes a neutral light/dark system, original logo, circular selection buttons, wishlist-safe imports, local stylist suggestions, optional Google auth UI and additive sixteen-view storage. Google provider configuration and shared private cloud storage are still pending. The Figma file contains editable web and iPhone designs; native iPhone implementation is not complete. See `docs/figma-handoff.md` for design links and limits.

At this checkpoint, four items have eight reviewed views; 28 new inferred transparent images have been integrated privately. Across 102 items, 660 eight-view slots remain. Sixteen-view asset generation has not begun. The private ledger is the live authority; these numbers are a dated snapshot.

## October 28 evening product decisions

LOCKED: invited testers must be able to choose outfits and see a convincing visual preview on themselves. Size recommendations and validated physical fit/drape come later; label try-on as a visual preview. The current clothing-reference phase remains unchanged.

LOCKED: a newly imported piece is usable immediately from its original image while background removal and inferred views are prepared. Preparation failures never block closet use or replace source evidence.

LOCKED: start with a free invitation-only beta, per-user monthly limits and an owner-funded total cap. Show actual generation cost and progress toward the monthly allowance. Record provider-reported costs when available; label estimates and pending reconciliation honestly. Built-in preparation costs are not exposed and cannot be presented as measured API cost. Numeric limits and failed-generation accounting remain open. This policy does not authorize spending or provider setup.

OPEN: exact monthly allowances, quality/retry policy, visual-quality acceptance test, retention/deletion defaults and minimum stylist behavior. Web, native iPhone and authenticated agent access remain the agreed V1 target.

## Measurement-based size comparisons

DayWear can record physical measurements and compare retailer size charts without estimating measurements from clothing images. Older wardrobes work with empty fit data.

- Settings records body measurements. Each wardrobe piece supports an optional description, personal fit rating from 1 to 5, separate notes for what fits well and what does not, and garment measurements from a tape or a linked retailer garment chart.
- Keep tagged size, body measurement, and garment measurement separate. Store measurement values in centimeters and accept inches or centimeters at entry. Measure flat garments consistently and double a flat width only for circumference fields.
- Save fit data in the private wardrobe, keyed by stable piece ID. Sync and backup are account or device scoped. Fit data stays separate from shareable outfit snapshots. Writes from older clients that omit fit data preserve the profile and annotations for retained IDs.
- Private agent tools can search owned pieces by words across catalog fields and fit descriptions. Read a piece with `includeImages: false` for text-only comparison.
- The read-only `compare_sizing` tool accepts chart rows and provenance for the exact retailer product. A garment chart compares like measurements against a well-fitting owned reference. A body chart requires the owner's explicit opt-in and uses recorded body measurements without returning them. If the chart basis or measurements are missing, report the evidence gap. Size rankings indicate dimensional proximity. Physical fit and drape remain unvalidated.
