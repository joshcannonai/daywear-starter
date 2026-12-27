# Daywear V1 discovery

Status: draft for owner discussion, October 26, 2026. This records the product vision and open decisions. It does not replace the accepted implementation baseline in PRODUCT.md until the V1 scope is confirmed.

October 27 checkpoint: CHANGED immediate phase to clothing references for My Closet and Wishlist only. No on-person generation yet. LOCKED later ambition includes faithful appearance, purchase-size recommendations and physical fit/drape, per "all of the above"; method and validation are still OPEN. Suggested unowned clothes belong in Wishlist. The owner wants to continue discussing the fully transcribed vision while clothing preparation proceeds in parallel.

## Product promise

Help someone evaluate clothes before buying by previewing them on themselves with pieces they already own. Choosing outfits from an existing closet is a complementary use case. Success means the owner finds the workflow useful enough to return to regularly.

## Direction expressed by the owner

- Keep owned clothes in My Closet and prospective purchases in Wishlist. A new shopping image normally belongs in Wishlist; adding owned clothing must be an explicit, separate path.
- Onboard an existing wardrobe from a narrated clothing video, producing individual garment images without requiring a separate photo of every piece. Retain item identity across repeated imports and keep possible duplicates for review.
- Accept retailer links and product images. Image discovery proposes likely retailer matches; the user confirms the match. A preview should not depend on finding an exact listing first.
- Combine owned and wishlist pieces into a fit, then explicitly request a preview on the user.
- Present each garment as an ordered set of still images from different angles. Dragging or stepping through those images should feel like a rotating video; the item viewer does not play or generate a video file. Benchmark eight versus sixteen views before choosing the count. This is not evidence of a reconstructed mesh or measured physical fit.
- Reuse successful generation outputs and evaluate cost, clothing fidelity, person fidelity, and consistency before increasing generation volume. More synthetic views do not establish hidden garment details.
- Ship a responsive website, an MCP interface for agents and a native iPhone app together for the owner and invited testers, with shared accounts and data. Embedded ChatGPT UI details remain open.
- Provide a compact stylist interface with access to the user's approved wardrobe and preference context.
- Use Figma for the interaction and visual design, with implementation and designs kept aligned.
- Explore a horizontal clothing row with about five visible pieces, an overflow cue, details on click, and a separate Add to fit control. Rotation autoplay behavior needs a final decision and a reduced-motion alternative.
- Save outfits separately from generating new imagery. Allow a ten-point personal outfit rating without star icons.
- Apple and Google sign-in are requested capabilities. Authentication, private storage and account deletion need an explicit implementation design.

## Later ideas, not automatic V1 commitments

Calendar-based daily styling is explicitly later. Other ideas to prioritize separately include purchase-email suggestions, delivery notifications, purchase rationale, Pinterest inspiration import, personal-scene image composition, and affiliate links. Affiliate arrangements must be disclosed and must not displace the best product recommendation. The vision does not authorize mailbox, calendar or Pinterest access, purchases, publication or additional provider spending.

## Current implementation and gaps

The current web app supports browser-local wardrobe and saved-fit persistence, photo import, retailer-link import, manual recording-catalog import, garment details, outfit comparison and explicit provider generation requests. My Closet is a private local development workspace. The cleaned images prepared from recording frames are AI interpretations with original evidence retained.

Automatic video ingestion, image-based product discovery, cross-device accounts/storage, a conversational stylist and a native app are not complete. Sizing is currently descriptive text. Existing generation orchestration is not proof of acceptable try-on quality. The historical generation allowance in PRODUCT.md is not a renewed budget.

## Open decisions

1. LOCKED: owner first, then invited testers. Public launch is outside the initial acceptance gate.
2. LOCKED: website, agent integration and a native iPhone app ship together in V1, with shared accounts and data. Embedded ChatGPT UI details remain to be resolved.
3. CHANGED: complete eight reviewed still views per piece, then extend to sixteen with intermediate views. Built-in preparation only; reject failed views rather than filling slots with duplicates.
4. LOCKED: guided person turn video with a photo fallback; the user reviews selected reference frames before use. Clothing-video import remains a separate flow.
5. LOCKED later target: faithful appearance, purchase-size advice and physical fit/drape. OPEN: measurement inputs, method, validation and acceptable error. Deferred from the clothing-reference phase.
6. Save outfit, preview outfit and create scene image: exact user actions and when credits are spent.
7. CHANGED: built-in-only preparation supersedes the earlier $20 API benchmark execution plan. Production costs, monthly beta limits and retry policy remain separate decisions.

8. Which shopping and inspiration features are required for the first useful session.
9. Rotation autoplay: one pass versus continuous loop; hover, touch and keyboard behavior.
10. Private persistence, export/deletion and data boundaries for web and agent access.

The [rotation benchmark plan](rotation-benchmark.md) defines the selected comparison without assuming a winner or granting paid execution.
The [shared architecture proposal](v1-architecture-options.md) describes a candidate web, iPhone and MCP backend and its required integration proofs.

## Proposed first acceptance journey

Import a wardrobe video, review inferred pieces and possible duplicates, correct details, and save owned items. Add a prospective item by link or photo to Wishlist. Combine it with owned pieces, inspect available views, explicitly generate a preview, and save the fit. Reopening the product must preserve the wardrobe, source evidence, user corrections and saved results.

This journey is a proposal for the interview, not a completed feature claim. Resolve the open launch decisions, write the executable SPEC.md, confirm shared understanding with the owner, and then sequence implementation against observable acceptance checks.

## October 28 owner updates

The owner selected completion of eight still views for every item, followed by sixteen total. Earlier benchmark and $20 API decisions are superseded for current execution by built-in image-tool-only preparation; production will use an API. No subscription-funded website generation integration is implied. Website and native iPhone designs are required now; shared-account web, iPhone and agent delivery remain the full V1 target. Reference preparation remains ahead of on-person generation. See SPEC.md and the Figma handoff for the implementation checkpoint.

## October 28 evening product decisions

LOCKED: invited testers must be able to choose outfits and see a convincing visual preview on themselves. Size recommendations and validated physical fit/drape come later; label try-on as a visual preview. The current clothing-reference phase remains unchanged.

LOCKED: a newly imported piece is usable immediately from its original image while background removal and inferred views are prepared. Preparation failures never block closet use or replace source evidence.

LOCKED: start with a free invitation-only beta, per-user monthly limits and an owner-funded total cap. Show actual generation cost and progress toward the monthly allowance. Record provider-reported costs when available; label estimates and pending reconciliation honestly. Built-in preparation costs are not exposed and cannot be presented as measured API cost. Numeric limits and failed-generation accounting remain open. This policy does not authorize spending or provider setup.

OPEN: exact monthly allowances, quality/retry policy, visual-quality acceptance test, retention/deletion defaults and minimum stylist behavior. Web, native iPhone and authenticated agent access remain the agreed V1 target.
