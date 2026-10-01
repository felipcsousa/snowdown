# Summit furniture refinement

Goal: Replace flat-looking navigation signs, start information boards and timing portals with authored depth and coherent alpine construction.

- Refine START_BOARD and START_GATE in the existing Blender author script, preserving FACE names, UVs, dimensions and pivots. Add bevelled structural rails, roof covering, brackets, bolts and solid bases with shared materials.
- Refine procedural navigation sign backing/post and canvas hierarchy; retain text, placement and terrain seating.
- Update start-board canvas hierarchy and banner identity; retain all piste statistics and record updates.
- Align obstacle boxes to the thicker posts/panels; validate real GLB loading, tests/build/lint and screenshots in an explicit summit furniture preview.

## Validation

Completed: navigation sign now has rounded metal backing, rear brackets and a rear-offset post; board and portal rebuilt in Blender and shipped through the existing GLB library. Face dimensions, piste data and record update contracts remain intact. Coarse colliders now cover wider foundations and deeper roof/panel construction.

- Full suite: 530 tests, 86 files passed. Build and lint passed.
- Real exported GLB passes the production extraction contract and triangle budget checks.
- Exported board: 2,066 triangles including its face; gate: 4,018. Deduplicated full park library: 449,396 bytes (was 140,220). Added geometry is intentional; no new image downloads.
- Inspected all three close views at `/tools/preview/summit.html`; verified main game startup and new objects with no browser console errors.
- Shared replacements apply at every piste start and navigation sign, not just Summit Line.

## Arrival furniture extension

Rebuilt FINISH_ARCH with a thinner 24-segment steel curve, bolted baseplates, suspension fittings and a bevelled banner frame. FACE remains 8 × 1.6 m and origins/placement are unchanged. All finish faces share the navy header, orange accent and chequered ends; Pine Base and Ridge Base retain the refined shared timing-gate structure. Collider curve and bases match the narrower arch, with Rapier checks for open rider passage and blocked bases/banner. Production GLB extraction, face dimensions and triangle budget tests pass. Build and lint pass. Both arrival styles inspected in the preview without browser console errors.
