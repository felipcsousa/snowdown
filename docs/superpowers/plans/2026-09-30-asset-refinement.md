# PinePeak asset refinement implementation plan

**Goal:** Refine near scenery geometry and surface detail, and integrate three snowgun models with shared placement and collisions.

**Architecture:** Preserve existing GLB hierarchy and low-distance LODs. Add reusable procedural surface textures to existing batched materials. Place snowguns from terrain/piste data before the forest bake, and render their GLBs through the existing library lifecycle.

**Tech Stack:** Blender, GLB, TypeScript, Three.js, Rapier, Vitest.

- [x] Author denser near pine crowns and improve wildlife silhouette without changing world scale.
- [x] Add shared wood, stone, bark/needle, metal, rubber, fabric and fur surface detail with material relief and roughness.
- [x] Refine large rocks near the rider while preserving the matching base collision geometry and distant budget.
- [x] Round cabin/sled hard edges and apply surface finishes to cabins, buildings, stations, chairs and vehicles.
- [x] Load snowgun GLBs, place them clear of slopes/traffic/buildings, add keep-outs and matching collider envelopes.
- [x] Verify GLB contracts, placement, collision queries, surface lifecycle, build/lint/full tests and browser screenshots.
