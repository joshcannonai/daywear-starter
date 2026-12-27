# Seedream connection verification

Verified locally September 30, 2026. No production deployment or real provider prediction was performed. The real local server reports `configured: false`; the ignored `.env.local` template needs a Replicate token.

- `bun test tests`: 42 tests, 218 assertions, all pass. The Node middleware test needs permission to listen on localhost; the initial sandboxed run could not bind its ephemeral port, then passed with localhost access.
- `VITE_APP_MODE=demo bun run build`: passes.
- The Vercel entrypoint passes a separate strict TypeScript check with Node and DOM types. Its deployed runtime remains unverified.
- Browser verification used the real Vite middleware and generation UI with an injected synthetic provider on a separate localhost port. No test requests left the machine and no personal media was used.
- Verified sequential front → front right → right → back right → back → back left → left → front left requests, progressive completion, final-angle selection, enlargement, image download links, saved piece selections, completed-outfit cache reuse, cancellation, a failed angle with earlier views retained, and the missing-token state on the normal server.
- A synthetic silent MP4 exercised browser frame extraction with four selected clothing pieces. Mobile verification at 390 pixels had no horizontal overflow; progress and cancellation remained available. No camera or microphone was activated.
- A targeted review found and fixed duplicate generation after a successful prediction's image download failed. Download/continuity retries now reuse the completed prediction. The regression test finishes eight views with eight generation POSTs.

The test provider deliberately returns a fictional fixture. These checks establish request flow and UI behavior only, not likeness, clothing accuracy, physical fit, live latency, real billing or eight-angle consistency. Those require a real token and a provider run. Accounts, ownership checks and persistence remain intentionally deferred.
