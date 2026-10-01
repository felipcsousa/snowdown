# Summit first impression and smooth scenery implementation plan

**Goal:** Smooth forest LOD transitions and improve shared summit materials without changing physics or distant horizon coverage.

**Architecture:** A pure three-band blend maintains complementary weights over 0.3 seconds. Per-mesh material uniforms dissolve opaque LODs, including shadow depth, while preserving shared source geometry and existing foliage/surface shader hooks. Residency prewarms nearby frustum edges. A single 256-pixel-per-surface atlas improves summit cabins, trunks, rocks and equipment everywhere it is reused.

**Tech Stack:** TypeScript, Three.js, Vitest, Vite.

- [x] Create `forestLodBlend.ts` and tests: initial far band, timed interpolation, interrupted transitions and shadow/material disposal.
- [x] Integrate blends in `pinepeakForest.ts`; keep supertile aggregation only beyond the detailed transition range and preserve fallback on residency loss. Add optional 100 m frustum margin to `sceneryResidency.ts` and test preparation before entry.
- [x] Upgrade `assetSurfaces.ts` atlas to 256 per surface; replace regular grain/waves with periodic multi-scale wood grain, knots, mineral variation and fractures; reduce canopy contrast and bump. Keep one shared atlas, mipmaps, bounded bytes and snow mask. Verify surface distribution and reuse.
- [x] Run targeted tests, full suite, build and lint. Inspect actual summit and preview screenshots, shaders and residency diagnostics in browser. Record measured texture size and remaining limitations.
