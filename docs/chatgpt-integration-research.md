# Daywear: Sign in with ChatGPT integration research

Reverified against current official OpenAI documentation on October 1, 2026 (America/New_York). This is research and an implementation contract, not a claim that Daywear has received partner access or completed OAuth.

## Recommendation

Keep the first deployed Daywear experience a clearly labeled interactive demo. Design a provider boundary now, then add hosted ChatGPT sign-in after OpenAI provisions a client. Do not make this integration a dependency for uploading clothes, editing the closet, or viewing existing images.

The new integration is useful, but does **not** currently provide the complete advertised Daywear pipeline. Sign-in, ChatGPT plan usage, garment analysis, and try-on image generation are separate capabilities.

## Verified capability matrix

| Capability | Current documented support | Daywear consequence |
| --- | --- | --- |
| Identity on a hosted website | Selected commercial partners in a limited trial; a provisioned OAuth client is required | Gate the real sign-in button until approved and configured |
| User-funded inference | Eligible Plus/Pro users can separately authorize eligible Responses requests | Distinguish being signed in from permitting plan usage |
| ChatGPT conversations or memories | Not shared by sign-in or plan usage | Collect an editable style profile within Daywear; do not promise a memory import |
| Image understanding | Image inputs supported when the selected model accepts them | Analyze already extracted clothing stills through an eligible provider |
| Image generation | Explicitly unsupported through this plan-usage preview | Try-on and unseen angle generation require a separate image provider or existing generated assets |
| Raw video/audio or transcription | Unsupported through this flow | Extract frames separately; obtain transcription separately if needed |
| Existing allowance | Counts toward existing Codex / ChatGPT work limits | Never describe this as free, unlimited, or an additional allowance |

Sources: [website integration](https://developers.openai.com/siwc/website), [user-facing plan and privacy guide](https://learn.chatgpt.com/docs/sign-in-with-chatgpt), [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations).

## Hosted website access

The website guide requires an OpenAI client ID, exact registered callback URLs, OpenID discovery values, and the provisioned token-endpoint authentication method. A confidential client also has a server-side secret. The documented sign-in flow is OAuth Authorization Code with PKCE and OIDC; website identity scopes are `openid profile email`.

Its backend verifies the identity token and issues Daywear's own session. Account identity is keyed by issuer, client, and verified subject; an email match alone must not silently link an account. Fresh state, nonce, PKCE, single-use expiring transactions, and secure session cookies are part of the contract. Identity-only sign-in does not require an inference access token.

This is a partner availability gate, not a missing API key. Request access via the [official interest form](https://openai.com/form/sign-in-with-chatgpt-interest/). No request was submitted during this research. [Website guide](https://developers.openai.com/siwc/website), [request a client ID](https://developers.openai.com/siwc/request-client-id).

## Local open-source/personal route

The public dynamic registration route is for open-source/local applications. A paid or remotely hosted application must request access; publishing Daywear's source alone does not remove that remote-hosting boundary. The docs also describe self-hosted VMs, which should not be treated as approval for a multi-user SaaS. [Plan-usage overview](https://developers.openai.com/siwc/token-sharing-open-source), [integration cookbook](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt).

The local route persists one host ID and initially starts with `client_id=dynamic_agent_client`. It uses a running HTTP loopback callback on `127.0.0.1`, not a Vercel/Railway callback or a substitute `localhost` URL. The callback returns an issued client ID to retain and reuse; the bootstrap identifier is not the token-exchange client ID.

Requested scopes combine `openid profile email` with `offline_access resource.invoke chatgpt.tokens.use.direct`, using resource `https://api.openai.com/v1`. Verify granted scopes, not just requested scopes, before enabling inference. This flow needs no client secret or partner API key. Credentials stay in protected local storage, outside frontend JavaScript and source control. [Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in).

## Inference contract

Fetch the selected account's model list from `GET https://api.openai.com/v1/models`; display the returned public choices and use their returned slugs. Refresh on account changes instead of hardcoding a model from a documentation example.

Use the authorized OAuth access token at `POST https://api.openai.com/v1/responses`, with `store: false` and `stream: true`. Send the needed input context explicitly. Wait for `response.completed`; partial text or a populated model selector does not prove a successful request. Handle failed, incomplete, interrupted, and limit-exceeded results separately. Do not call ChatGPT's private backend endpoints. [Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference).

The preview also excludes hosted MCP/connectors, file search, Code Interpreter, native computer use, Responses tool search, Files uploads, and transcription. Its supported file input does not imply support for the Files upload API. Function/custom tools can supply app-managed operations within the documented restrictions. [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations).

## Proposed Daywear architecture

These are design recommendations inferred from the verified boundaries above:

1. `IdentityProvider`: demo identity now; approved hosted OAuth later.
2. `WardrobeImportProvider`: demo import now; eventual upload storage, silent video frame extraction, front/back pairing, item review, then catalog commit.
3. `GarmentAnalysisProvider`: structured tags, colors, garment facts, and source-image references. SIWC is an optional eligible provider, not the only path.
4. `TryOnProvider`: demo result now; separately billed image backend later. Keep job states and output provenance separate from garment analysis.
5. `StyleProfileStore`: user-controlled sizes, fit preferences, aesthetic choices, climate, and occasions. No claim that ChatGPT memory populated these fields.

Every provider returns a declared mode (`demo` or `live`) and capability flags. Demo buttons can simulate the complete journey without reading files or starting OAuth. Demo records should reset by build version plus a visible Reset demo action. No genuine user record should be erased by deployment once live storage exists.

For imported product URLs, preserve the original URL and distinguish a merchant's real images from generated angles. The eventual fetcher should reject private-network targets and require user review when a page presents multiple products or variants.

## UI wording

- Current prototype: **Explore the demo**; label preloaded photos and generated results as examples.
- Unavailable integration settings: **ChatGPT connection — awaiting partner access**.
- Real configured OAuth action: **Continue with ChatGPT**, using approved branding.
- After verified plan permission: **Using ChatGPT plan**, with **Manage usage** linked to [ChatGPT usage settings](https://chatgpt.com/settings/usage).
- A real usage-limit error should preserve the user's work and direct them to Manage usage. Explain Daywear charges separately if offered.

The official guidelines require transparent plan eligibility, usage controls, and a first-sign-in explanation. Their pricing illustrations mention hypothetical partner features; those illustrations do not override the explicit image-generation prohibition in the preview limitations. [UI/UX guidelines](https://developers.openai.com/siwc/ui-ux-guidelines).

## Launch gates and uncertainty

- Not verified: Daywear partner acceptance, provisioned client, eligible server-side plan-usage contract, actual sign-in, or successful live inference. No account access was performed.
- The published public preview cannot fund Daywear try-on images through ChatGPT plan usage. Do not assume a future partner arrangement changes that until documented for Daywear.
- Public X and official-web searches did not produce a more useful authoritative announcement than the current guides. The implementation guidance here relies on those guides rather than a paraphrase of a launch tweet.
- Today's Codex session can have image-generation tools independently of this public OAuth contract. Their presence does not establish an image-generation API entitlement for Daywear's website.

Recheck the availability and limitations documents immediately before implementing live auth or making public pricing claims; this launch-day surface can change.


## October 1 implementation check

Reopened the official website guide and plan-usage limitations. Hosted website sign-in is still documented as a selected-commercial-partner limited trial. Plan usage still excludes image generation; no video-generation entitlement for DayWear was established. The website cannot inherit a user's existing ChatGPT agents, image tools, or video allowance merely through sign-in. Local Codex tool availability is not proof of hosted API availability.

Settings now displays the unavailable hosted connection honestly and links to the official availability guide. No OAuth flow, account association, tokens, or inference calls were created. Activation requires a provisioned DayWear client and registered callback contract. Keep the separate Seedream provider for rendering; eligible future ChatGPT inference could support garment analysis and app-controlled styling tools.
