# Google sign-in

The website has optional Google account sign-in through Supabase Auth using the official `@supabase/supabase-js` client. It uses authorization code with PKCE, exchanges the callback once, removes callback credentials from the URL, restores and refreshes sessions, reflects account state across tabs, and supports sign-out on this browser. Settings shows provider failures with a retry instruction. The header opens account settings; sign-in never blocks the local wardrobe.

## Current setup status

No Supabase project URL or publishable key was configured in the local environment at implementation time. Google sign-in therefore remains disabled with an explicit setup-pending message. No project, billing resource, Google client or deployment was created. A real Google round trip is still unverified.

## Provider setup

1. Select the DayWear Supabase project. If none exists, the owner must authorize project provisioning separately.
2. In Google Cloud, configure Google Auth Platform branding/audience and create a Web application OAuth client. During testing, add the intended Google accounts as test users if required by its audience configuration. Set the authorized redirect URI to the exact Supabase Google provider callback displayed in its dashboard, normally `https://<project-ref>.supabase.co/auth/v1/callback`. Do not put the DayWear page URL in place of this provider callback.
3. In Supabase Authentication > Sign In / Providers > Google, enable Google and enter that client ID and client secret. Keep the Google secret in the provider dashboard, never in Vite or Git. Only standard identity scopes are needed; DayWear does not request Gmail or Drive access or Google offline access.
4. In Supabase Authentication > URL Configuration, set the deployed Site URL and allow the exact DayWear callback URLs. For this local server these are `http://127.0.0.1:5176/?auth=callback` and `http://127.0.0.1:5176/?closet=my&auth=callback`. Add the same paths on the final production HTTPS origin only when that origin is selected. Avoid production wildcard redirects.
5. In ignored `.env.local`, configure `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`, using the project's public `sb_publishable_...` key. Restart Vite. Hosted builds need the same public values at build time and a rebuild. The app deliberately does not accept legacy anon JWTs or service-role keys. A `VITE_*` value is bundled publicly even if runtime validation rejects it: never put any secret in these variables.
6. Confirm Google sign-in from both Wardrobe and My Closet, permission cancellation, expired/replayed callbacks, reload persistence, account switching, sign-out, and another-tab state updates. The callback stays on the originating browser origin and preserves My Closet selection.

## Data and launch boundary

Authentication establishes a DayWear account session only. This change does not upload or sync garments, wishlist pieces, references or generated images. Existing browser-local storage remains shared by anyone using the same browser profile and remains visible after sign-out. Local development catalog endpoints are not protected by Google login. Do not expose the private development server or treat these endpoints as an authenticated multi-user service.

Before invited testers receive private cloud wardrobes, implement server-validated identity on every private operation, per-user data and storage ownership, Row Level Security policies, private buckets and signed asset access, an explicit local import flow, account-scoped local caches, and cross-account isolation tests. Existing local assets must not silently attach to the first Google account. Native iPhone and agent authentication are separate integrations with this same backend, still pending.

The SDK persists its session in browser storage and manages refresh tokens there. No Google provider token is displayed, logged, sent to a garment provider, or used by DayWear. Signing out uses Supabase's local scope and leaves other devices signed in.

## References and checks

- [Supabase Google setup](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)
- [Supabase PKCE flow](https://supabase.com/docs/guides/auth/sessions/pkce-flow)
- [Supabase publishable and secret keys](https://supabase.com/docs/guides/getting-started/api-keys)
- `bun test tests/google-auth.test.ts`: config validation, redirect boundaries, callback success, cancellation, missing codes and expired-code cleanup. These tests use an auth stub and do not prove the provider is configured.
- `bun run build` and `VITE_APP_MODE=demo bun run build`: type and bundle checks.
