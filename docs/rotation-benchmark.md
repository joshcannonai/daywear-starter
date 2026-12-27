# Rotation benchmark: eight versus sixteen views

Status: owner-selected comparison. The owner authorized up to $20 total additional API spend for this benchmark on October 26, 2026, with a cost ledger, hard stop and no subscription upgrades or automatic top-ups. The harness has passed mocked budget, recovery and caching tests. A network-blocked request created no provider job, verified against the complete provider prediction listing. Automatic approval review subsequently blocked uploading private garment images to Replicate until the owner explicitly approves that destination. The owner requested built-in image generation instead. A visual pilot is now using the built-in tool; no paid API benchmark job has run. Native account usage and per-image cost are unavailable, so this pilot can compare visual quality, elapsed time and bytes, but cannot establish API unit economics.

## Decision

Choose the smallest still-image count that produces a useful, coherent rotation. The viewer advances through ordered angle photos to resemble video; it neither generates nor plays a video file. Compare eight and sixteen equally spaced angles using the same real garment references. Generated angles are estimates, not new evidence of hidden construction or measured fit.

## Staged experiment

1. Start with a plain garment whose recorded front and back are both usable. Verify each provider's current image-input limits, output controls, pricing and data handling before a live call.
2. Generate one pilot still and inspect it, then complete eight anchors at 45-degree steps. Stop if the pilot or sequence changes the garment substantially or produces unusable images.
3. Add eight intermediate angles at 22.5-degree offsets, reusing the original eight anchors in the sixteen-view sequence. Compare both under the same lighting, pose, crop, source references and prompt constraints. This isolates the benefit of denser angle spacing. Record differences in provider settings; do not imply an unsupported deterministic seed.
4. If promising and within budget, repeat with a graphic garment and a structurally different item, such as trousers or a jacket. Private test assets and receipts stay outside the repository.
5. Only after garment rotation passes, test its usefulness for one outfit preview. More reference images must not be sent blindly: the current application adapter accepts at most ten total input images, including person and continuity references.

## Evidence to record

For every request record provider/model/version, prompt version, source hashes, requested angle, generation settings, job identifier, start/end times, retries, output hash, known charge or explicitly labeled estimate, and QA result. Never store credentials in the receipt. Reuse successful results for the same inputs; a changed source or prompt creates a different experiment.

Reserve the estimated cost before each request, reconcile after completion, and stop at the approved ceiling. Unknown pricing blocks a paid request. No automatic top-up, subscription change or silent retry.

## Quality review

- Garment identity: color, silhouette, sleeve/leg length, collar, closures, pockets, graphics and visible labels.
- Reference agreement: compare generated front/back to the actual photos; flag details invented where no evidence exists.
- Rotation continuity: stable scale, hem length, texture and shape between adjacent angles and across the final-to-first transition.
- Transparency and composition: no person, room, broad matte or missing garment portions in isolated garment assets.
- Interaction: useful manual rotation on mouse, touch and keyboard; no required autoplay when reduced motion is requested.
- Performance: time to first usable view, time to full sequence, total bytes and measured cost per accepted sequence, including failed attempts.

Human side-by-side review is the deciding evidence. Automated visual review can flag likely defects but does not establish garment accuracy by itself. Record an explicit accept, reject or uncertain decision for each case.

## Selection rule

Choose sixteen only if its additional continuity or usefulness justifies the measured extra cost, delay and storage across the representative cases. Choose eight if additional frames provide little practical benefit. If neither preserves garment identity reliably, retain real views and report unavailable angles while testing another approach. The benchmark can legitimately reject both options.

## Initial built-in visual pilot

The plain-shirt pilot uses previously prepared front/back garment images and a shared front anchor. Two intermediate requests, targeting 67.5 and 112.5 degrees, appeared closer to broad three-quarter views than the requested near-side views. They were flagged through qualitative review, not measured pose estimation. The intermediate trial stopped after four images; the remaining four were not generated. The private viewer keeps the flagged candidates inspectable and missing angles blank.

This establishes a visual prototype and a limitation in precise angle control. It does not establish a complete accepted sixteen-view set, API cost, or a final count across garment types. Prefer captured angle photos where available, and resolve shape/angle consistency before expanding the test.
