# Automatic Outfits gallery — 2026-09-30

Generated images now automatically accumulate into an Outfits entry as angles finish. A resumed run updates the existing entry; a genuinely new run gets a new entry. Each outfit retains its own image URLs independently of the fitting-room cache. Partial output remains available after cancellation. Reset/reload still clears all in-memory outfits.

Verification boundary: no Replicate or other paid-provider calls were made for this change. Unit tests use fake responses. Browser QA uses an isolated local provider adapter with previously generated fictional sample images, never an external generation endpoint.

State/lifecycle tests verify all eight angles, deduplication on cache hits, independent image ownership after fitting-room disposal, reset cleanup, partial accumulation, and rejection of late results for changed selections. Existing cancellation, download retry, imported-photo cleanup, and server validation tests remain in scope.

The prior visual-quality limitation remains: Seedream angle/pose consistency has not been improved or retested against the live provider in this change.

Final checks: 64 tests / 324 assertions passed; production build passed. In Chrome using the isolated fake provider, a card appeared after the first completed view and accumulated eight views. Mouse next/previous and keyboard controls changed image, angle caption, and download target; previous from front wrapped to front-left. Switching from Atelier to Rail retained loaded gallery images after fitting-room disposal. At 390px viewport the gallery had no horizontal overflow and visible controls. Browser review caught and fixed a global pressed-button transform that moved the arrow away before mouseup. No new model generation was used.
