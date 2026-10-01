# PinePeak progressive scenery plan

**Goal:** Bound nearby visual detail, retain a cheap distant mountain, and begin demand-driven asset loading.

**Architecture:** Share templates/materials; stream per-region instance buffers and exclusive baked geometry with a timed cache. Keep terrain and colliders independent of camera visibility. Start network streaming with snowguns and keep compatibility with eager libraries/previews.

**Tech Stack:** Three.js, TypeScript, Vitest.

- [x] Add bounded chunk residency, delayed eviction, camera-frustum priority and diagnostics.
- [x] Allocate forest near/mid instances progressively; keep inexpensive distant silhouettes with simpler materials.
- [x] Add snowgun proxies, nearby detail residency and demand-driven model downloads.
- [x] Preserve horizon in low quality; expose render and residency counters.
- [x] Verify turn-in-place, eviction/reentry, resource ownership, real asset loading, mountain regressions and browser shaders.
