# PinePeak — first progressive scenery stage

## Shipped behavior

- Core forest detail is created lazily in 150 m tiles. At most two detail chunks are built per frame, nearest first, within 650 m and the camera frustum. A 65 m buffer retains offscreen shadow casters. Nearby instances use the detailed Standard material; mid/far use a shared Lambert material without the surface relief/contact shader.
- Offscreen detail is hidden immediately and retired after five seconds without demand. Returning before expiration reuses buffers; returning later reconstructs them. Distance retention has 10% hysteresis; near-tree LOD has 12% hysteresis.
- Cheap core and surrounding-range silhouettes remain resident. Horizon forest is spatially partitioned into 600 m blocks for frustum culling; low quality retains one third of the surrounding trees instead of removing the carpet.
- Snowguns have cheap procedural silhouettes. Within 300 m, detail is built one placement per frame. Each of the three GLBs is downloaded only on first nearby demand, once per library lifetime. While loading/failing/evicted, the silhouette stays available. Each placement owns only its baked geometry; shared template geometry/materials belong to the library. A late fetch after library retirement is disposed safely.
- Terrain, colliders and gameplay state do not depend on camera visibility.
- F3 shows resident/total chunks, queued builds, accumulated retirements, and GPU geometry/texture counts. Counts are resource counts, not memory in MB. Render calls/triangles now accumulate scene, shadow and postprocessing passes, rather than reporting only the final fullscreen quad.

## Evidence

Vitest covers nearest-first construction budgets, stationary camera rotation, cache grace, eviction/reentry, asynchronous fallback, template ownership, demand deduplication and horizon preservation on low quality. Existing actual GLB extraction and physics tests also pass.

Browser validation on localhost with the actual mountain and exported assets: first frame 2/291 detailed forest chunks, settled summit 24/291; later descent 31/291 resident and 42 accumulated retirements. Snowguns transitioned from zero detail to one resident with one accumulated retirement. No console shader errors were captured. These are a residency sanity check, not a comparative FPS benchmark. Preview confirms detailed tree and all three snowgun models render.

## Limits and next work

The main/park/ambient libraries still download as whole GLBs. Shared templates and surface atlases remain cached; this stage retires instance buffers and per-placement baked geometry, not every source texture. Distant impostor buffers deliberately stay resident to preserve breadth. Terrain resolution/terrain streaming, rock spatial streaming, village/lift/furniture chunks, forward velocity prefetch and a measured before/after frame-time benchmark remain separate work.

Higher-resolution textures should be allocated selectively to nearby landmarks, with texture dimensions/VRAM and draw calls measured. KTX2 and independently downloadable texture/LOD bundles are the next prerequisites for a substantially larger texture budget. This stage does not raise all texture sizes or claim that higher-resolution textures are free.

Production build passes with the existing warning about the main JavaScript bundle exceeding the configured size threshold.
