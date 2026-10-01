# Rider Animation Implementation Plan

**Goal:** improve walking, falls and tricks while retaining physics-driven riding.

**Architecture:** state-to-clip mapping stays in riderAnimation; spring history
stays in riderBodyDynamics; model-space contacts stay in riderBoneLayer. Blender
authors the source poses and exports the existing runtime GLB.

**Tech Stack:** TypeScript, Three.js, Vitest, Blender Python, Vite.

- [x] Reproduce stale reset/reactivation impulses in riderBodyDynamics.test.ts;
      clear history and initialize from the first active sample in riderBodyDynamics.ts.
- [x] Reproduce boot drift with a bent synthetic rig in riderBoneLayer.test.ts;
      solve the knee bend then swing the resulting ankle direction onto its target.
- [x] Cover partial walking weights, fall precedence, recovery overlap and grab
      release in riderAnimation.test.ts. Adjust riderAnimation.ts and avatar playback
      so pose contacts remain owned by the clips and walk cadence has no noise.
- [x] Use horizontal walking speed in riderPresentation.ts and test slope motion.
- [x] Refine foot placement, boot roll, support sway and impact timing in
      tools/blender/animate_rider.py. Rebuild explorer-rigged.glb using Blender.
- [x] Run focused tests after each change, then npm test, npm run lint and npm run
      build. Inspect screenshots of walk, both falls, grabs and live gameplay with
      agent-browser. Record verification and any limits in the final report.

Verification: 503 Vitest tests passed (77 files), 5 Blender pose checks passed, lint and production build passed. The build retains the documented bundle-size warning. Actual-GLB contact tests cover ride, both carves, tuck and air. Browser checks cover Regular/Goofy walk, both falls and recovery, four grabs, pop loading, switch and jib balance. Live input smoke test walked at 1.7 m/s, then popped, grabbed, spun and landed back in RIDING without console errors. Independent code review found no actionable issues.
