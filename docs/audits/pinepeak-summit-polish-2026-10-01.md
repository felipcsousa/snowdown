# PinePeak — summit materials and forest transition polish

## Changes

Forest near/mid/far instances dissolve over 0.3 seconds using complementary opaque fragment intervals. Each tree has a position-derived dither seed. Reversing at a threshold retargets from the current weights; their sum remains one. Shadow-depth materials use the same intervals. Material clones own only fade uniforms and are disposed with their instance chunks; geometry and base surface atlas stay shared.

Forest residency prewarms a 100 m margin around the camera frustum and extends preparation to 800 m. Construction remains limited to two chunks per frame, with five-second cache retirement. Supertile aggregation happens past the detailed transition region, swapping identical cheap silhouettes rather than removing a stand during a near/mid transition. The additional preparation intentionally trades some buffer residency for fewer late arrivals.

The shared surface atlas increased from seven 128×128 tiles to eight 256×256 tiles (2048×256 RGBA). The new bark tile distinguishes vertical fissures from cabin wood. Wood has warped grain and knots, rock has mineral strata and cracks, painted metal has subtler brushing/wear, and foliage grain is softer with less normal perturbation. The atlas uses mipmaps and anisotropy 4. Surface contributions fade from 100 to 220 m. Summit sign/gate frames and other park equipment reuse the same material atlas; explicit LOD1 frames skip surface enrichment. Glass, sign text panels, snow and lights keep their existing palette/behavior.

Groomed snow grooves changed from 1.1 m to 0.22 m spacing, with lower contrast and relief and existing derivative antialiasing. A high-quality-only procedural snow grain is limited to the core terrain within 28 m, attenuated by projected pixel footprint. This enhances the visible ground at spawn without another texture download or distant shader work for the grain.

## Budget and validation

Atlas base storage: 2 MiB. Estimated total with mipmaps: 2.67 MiB, shared across all participating props (approximately 2.08 MiB above the previous mipmapped atlas). This is texture storage, not total GPU memory. No per-tree image textures or extra geometry were introduced. During a 0.3-second transition both LODs can draw; outside transitions only one band draws. Per-tree dither requires no transparency sorting.

529 tests pass across 86 files; production build, lint and whitespace checks pass. Tests cover blend coverage, interrupted transitions, actual forest near/mid visibility over time, main/shadow shader composition, source-material ownership, prewarming, residency eviction/reentry, atlas sharing, real asset loading and mountain physics.

Browser screenshots inspected the actual summit spawn, snowy horizon, near trees, cabin and rock materials. The preview now offers “Ver transição LOD”, repeatedly moving the camera through the near/mid threshold; the loop renders without captured shader errors. A descent snapshot showed 55/291 detailed chunks resident and 11 retirements, with 75 FPS in this local browser observation. These figures are not a controlled before/after performance benchmark and do not establish an FPS gain. The larger cache and temporary LOD overlap are intentional smoothness costs.

The existing large JavaScript bundle warning remains. Terrain/village streaming, rock LOD smoothing and full library/texture network eviction remain separate work.
