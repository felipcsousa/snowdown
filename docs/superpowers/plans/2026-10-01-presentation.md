# PinePeak Presentation Implementation Plan

**Goal:** Implement the approved menu, HUD, settings, map, reward and audio presentation roadmap.
**Architecture:** Keep simulation and score rules unchanged. Presentation owns modal state, preferences and event feedback; existing HUD models and audio mix remain boundaries.
**Tech Stack:** TypeScript, DOM/CSS, Web Audio, Three.js, Vite.

- [x] Preferences: validated persisted volumes, HUD scale, minimap, reduced motion and quality.
- [x] Frontend: cinematic title, preparation, loading stages and recovery; pause, controls, settings and last result.
- [x] Input: capture menu keys, trap focus, gamepad navigation, flush gameplay inputs at pause boundaries.
- [x] HUD/map/results: contextual density, authored SVG icons, prioritized notifications, readable responsive surfaces and inspectable results.
- [x] Audio: shared context, UI/reward cues, buses and suspended-tab lifecycle; enrich impact/ride material while preserving simulation mix.
- [x] Verification: targeted preference/input tests, existing suite, typecheck/lint/build, desktop and narrow browser inspection, pause/input/result persistence checks.

Direction updated by the user: low-poly faceted menus using an actual gameplay capture. Generated key art is not shipped. Animated in-world menu camera remains a later evolution, as requested. Shipped sound textures are original procedural assets, not field recordings.
