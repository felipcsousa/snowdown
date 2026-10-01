# PinePeak branch code quality review — 2026-10-01

Scope: all scenery, foliage contact, collision, streamed LOD, asset surface and summit/arrival furniture changes against origin/main. Reviewed production integration, generated GLB contracts, previews and resource ownership using thermo-nuclear-code-quality-review.

## Findings corrected

1. Asset loading leaked into GameApp, monkey-patching library disposal and mutating optional fields. SnowgunAssets now owns demand requests, loaded templates and retirement. GameApp returns the extracted library directly. Concurrent requests share one promise; late downloads are disposed without publishing into a retired cache. The downloaded source scene is explicitly disposed after template extraction.
2. Near-detail placement was regenerated for rendering, collisions and foliage contact, while mountain language placement was regenerated independently. The scenery bake now emits one language plan and one near-detail plan. Those same plain-data lists feed rendering, collision construction and foliage queries, including across the worker boundary. Near-detail collider policy lives beside near-detail placement and geometry instead of branching inside world orchestration.
3. Park and mountain libraries duplicated GLB traversal, transforms and geometry cloning. meshTemplates centralizes extraction and the shared MeshTemplate contract. This also prevents a runtime dependency cycle between the library and its snowgun demand cache. Unsupported material arrays fail explicitly at the extraction boundary instead of being cast to a single material.
4. SceneryResidency exposed an unused invalidate layer only called by dispose. Removed that extra API. Forest dissolution now validates its single-material invariant instead of casting a union. Independent preview gun downloads run in parallel.

## Structural checks

No modified source file crosses 1,000 lines. Library templates remain separate from transient chunk buffers. Opaque forest fades retain complementary coverage, terrain seating and low-quality horizon silhouettes. Timing portal passages stay open and contain no central bar. Shared arrival/start faces preserve the existing timing and record behavior.

## Validation

- Full suite: 535 tests in 88 files passed.
- TypeScript, production build, ESLint and git diff --check passed.
- Regression coverage: concurrent demand loads, retirement during download, failure deduplication, nested template-local transforms and explicit material boundary rejection.
- Shipping GLBs tested through production extraction; face dimensions and furniture triangle budgets checked.
- Browser smoke test: mountain startup, descent and scenery rendering; no console errors in the final version. Close preview views were visually inspected for starts and arrivals.

## Limits

The existing production bundle-size warning remains. Resource counters measure objects, not GPU bytes, and no controlled percentage/FPS improvement is claimed. Compression codecs and a device performance matrix remain separate work. Final review found no unresolved blocker in the changed code under these checks.
