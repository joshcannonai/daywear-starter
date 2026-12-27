# Seedream 4: local connection and data flow

Updated September 30, 2026. The user selected Seedream 4 and explicitly deferred accounts, ownership checks and additional UX gates. The local Atelier connection uses Replicate's official Seedream 4 endpoint. A server token is required; implementation verification does not establish live model quality. No token is committed and deployment is a separate action.

## Setup

1. Create a Replicate API token in the provider dashboard.
2. Put `REPLICATE_API_TOKEN=your_token` in the repository's ignored `.env.local` file. Do not paste it into chat or prefix it with `VITE_`.
3. Restart `bun run prototype`, open Atelier and select pieces. Generate creates the front photograph followed by seven rotation views. At the reviewed $0.03/output price, eight successful images cost approximately $0.24; retries create additional billable predictions. [Model and pricing](https://replicate.com/bytedance/seedream-4)

`GET /api/try-on` reports configuration presence only. No browser key entry, account, ownership validation, consent modal or application billing gate is added. The Vite server and the Vercel API entrypoint share one handler; production hosting has not been activated by this change.

## Implemented flow

- Reference selection and camera capture remain local until Generate. The browser re-encodes up to five photos, primary first, or up to three silent video frames when no photos are selected, plus selected clothing cutouts. When photos and video coexist, the UI explicitly says video is not used. At most ten prepared images are sent per prediction, with a bounded JSON payload; original videos and photo metadata are not submitted.
- The server calls `bytedance/seedream-4` with its secret token. Prompt enhancement is disabled; the prompt requests the selected clothes and angle while retaining the person's natural features and proportions. The generated front image supplies continuity for later views. This remains an image preview, not a measured garment-fit simulation.
- The browser polls sanitized prediction status. Completed images pass through the server's fixed-host output fetch and become local object URLs. Pending or failed angles are not substituted with fictional results. There is no image database.
- Cancel, reference/selection changes and leaving the fitting room stop the browser job and request cancellation for known active predictions. A provider may finish before cancellation arrives, and completed predictions can still incur charges. Partial results are retained only for the same outfit in the mounted session; reset/reload clears local data.
- Download retains an image outside this temporary session. Saving a look saves the piece selection, not a permanent copy of the generated images. The API key, full provider errors, logs, reference payloads and signed output URLs are not exposed in status responses.

## Deferred by product direction

Accounts, ownership rules, persistent image storage, per-user quotas and application billing remain deferred. They are not prerequisites for this local workflow. The earlier production proposal below is retained as future planning, not as an instruction to introduce UX gates now.

## Recommendation

Seedream 4 through Replicate is the selected integration. Keep the provider replaceable and describe verified terms accurately; a no-training badge alone is not a US-only or zero-retention promise. A fully rigged, textured game character is a separate project; eight generated views remain separate images rather than a measured 3D asset.

## What the sources establish

- Replicate's model schema labels Seedream 4 zero-training, explaining that inputs and outputs are not used for training. It lists commercial output use and $0.03/output. The endpoint accepts up to ten reference images; grouped input plus generated images cannot exceed fifteen. [Model schema](https://replicate.com/bytedance/seedream-4/api/schema)
- Replicate says API prediction input parameters, outputs, files and logs are removed after one hour by default. Website predictions have a different policy and are retained indefinitely. This is the API service policy, not a proof of end-to-end deletion by every upstream processor. [Retention](https://replicate.com/docs/topics/predictions/data-retention)
- General privacy terms allow operational/legal retention and residual backups. Replicate's terms separately recognize marketplace models hosted by third parties. The reviewed Seedream page did not settle its precise inference host, region, upstream access or complete deletion chain. Its US-listed infrastructure subprocessors alone do not prove this model is US-only. [Privacy](https://replicate.com/privacy), [terms](https://replicate.com/terms), [subprocessors](https://replicate.com/docs/topics/site-policy/subprocessors)

Resolve with provider documentation or support before general customer-photo activation: Who executes this exact endpoint? In what countries? Does ByteDance/BytePlus or another downstream service receive the images? Does the no-training commitment bind every recipient? What downstream retention and deletion terms apply? No message to support was sent.

## Earlier production proposal (deferred)

1. Use an authenticated Daywear API. Keep `REPLICATE_API_TOKEN` in a server secret store, never `VITE_*`, the browser, a committed file or a chat message. Use separate development/production credentials and a feature flag off by default.
2. Accept uploaded asset IDs, garment IDs and an angle, not arbitrary remote URLs. Check ownership server-side for every reference, garment, job and result. Decode and re-encode approved images to remove EXIF/location metadata, enforce dimensions/byte limits, and select a few useful frames. Send only necessary reference/cutout images; do not send the whole Photos library, names, calendar details, or source video by default.
3. Keep originals, sanitized reference images and generated results in encrypted private object storage. Grant the provider temporary narrowly scoped read URLs with expiry that accommodates queued execution; never use public buckets. Treat signed URLs as credentials and redact them from logs. Do not call this end-to-end encryption: the inference service must read the submitted images.
4. Create an idempotent job keyed by user, reference revision, garment revisions, angle, provider/model configuration and prompt version. Enforce authentication, per-user rate limits, concurrent-job limits and a hard application-side generation budget. Reject duplicate submissions and bound retries; do not rely only on dashboard billing alerts.
5. Generate a front view first. Prompt for preserving identity, natural proportions, existing pose and all unmodified items; explicitly avoid beauty enhancement. Do not use automatic prompt enhancement for the first controlled evaluation. Request other angles individually when needed, and cache only within that user's permissions. Eight input views do not guarantee eight consistent outputs.
6. Poll from a worker or verify webhook signatures before accepting results. Validate output hosts/types/size; copy accepted results to private storage before provider URLs expire. Return only authenticated Daywear asset URLs to the client. Record job status, cost and technical error codes, excluding photos, prompts containing personal data, and signed URLs from application analytics/error logs.
7. Make the external processing disclosure clear at first generation. Provide deletion for references, generated views and cached outfits, including queued-job cancellation/tombstones so late callbacks cannot recreate deleted data. Define original-video retention separately; keep it only if the user chooses. Document provider retention limits honestly.

The local connection implements the server secret boundary, payload limits, fixed output host validation, sanitized status, cancellation and stale-result handling. The broader authenticated storage, quota and ownership design above remains unimplemented. Compare face, body proportions and garment detail once a real provider token is available; mocked tests cannot establish model quality.

## Alternative with more explicit deployment controls

Paid Gemini Developer API terms exclude submitted prompts/reference media and responses from product improvement, but still allow limited safety/legal logging and international transient storage. An active billing project is required for paid treatment. [Terms](https://ai.google.dev/gemini-api/terms)

Google Cloud's Gemini deployment offers more configurable retention and location controls. No-training is distinct from zero retention: caching, optional logging and abuse-monitoring conditions must be addressed. Global endpoints do not guarantee a processing location, and the exact image model's regional support must be verified. [Retention controls](https://docs.cloud.google.com/gemini-enterprise-agent-platform/resources/zero-data-retention), [residency](https://docs.cloud.google.com/gemini-enterprise-agent-platform/resources/data-residency)

If Daywear requires a contract-backed regional processing guarantee and Seedream's chain remains unclear, evaluate that Cloud route before collecting customer references. Provider brand alone does not establish image quality or privacy; preserve the same application security controls whichever model wins.
