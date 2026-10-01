# Mountain contact implementation plan

**Goal:** Cover missing solid mountain props, replace crude timing cabins, and make pine branches react audibly without causing falls.

**Architecture:** Reuse deterministic placement for render and Rapier collision. Keep swept foliage contact in a pure spatial tracker; pass rider state through the existing world visual seam and drain sound events into RideAudio. Author timber cabins with shared dimensions rather than replacing unrelated library assets.

**Tech Stack:** TypeScript, Three.js, Rapier, WebAudio, Vitest.

- [x] Extract near-detail placement so saplings and rocks share collision data.
- [x] Add language prop collision shapes with open gate passages and terrain-seated fence posts.
- [x] Replace timing cabins with timber siding, pitched snow roofs, framed windows and equipment details.
- [x] Add swept pine contact, decaying branch flex and a speed-sensitive rustle; suppress contact on lifts, falls and teleports.
- [x] Verify contact edge cases, obstacle coverage, build and existing mountain tests; document intentional soft props.
