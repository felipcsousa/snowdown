import * as THREE from 'three';
import { HORIZON_COLOR, SUN_DIR } from './SkyDome';
import { renderQuality } from './quality';

/**
 * P12.4 — single home of the sun/sky/ambient/exposure/fog look (lighting &
 * atmosphere milestone). Renderer.ts consumes this once at construction and
 * keeps only the per-frame sun follow; every LOOK knob lives here so the
 * material milestone (P12.3) never needs to touch the same lines.
 *
 * Approved direction (Blender look dev, assets/mountains/dream/source/
 * dream_lookdev.blend, compared against .dream-loop/target.png):
 *  - Sun ~32° elevation, north-west sky (southern hemisphere): long-enough
 *    shadows that model the low-poly relief without banding the flanks;
 *  - Clean alpine air: the chase fog is pushed far out — aerial perspective
 *    is progressive (per-layer haze in HorizonMaterial), not a wall of mist;
 *  - ACES filmic + slight exposure lift keeps snow luminous with headroom.
 */

/** Chase-view fog: clean foreground air; backgrounds recede BLUE (the
 * horizon color) like the reference's progressive aerial perspective. The
 * deep-contrast duty for mid-distance terrain belongs to the snow shading
 * (P12.3), not to a wall of mist. */
// Foreground clean; backgrounds recede BLUE into the horizon color like the
// reference's deep aerial perspective (the hero's far ranges are strongly
// hazed; the village bowl gradient separates the south wall). Deep-contrast
// duty for MID-distance terrain belongs to the snow shading (P12.3), not
// to mist.
export const CHASE_FOG_NEAR = 750;
export const CHASE_FOG_FAR = 5200;

export interface LightingRig {
  sun: THREE.DirectionalLight;
  fog: THREE.Fog;
}

/** Configures renderer-level color management and the static light rig. */
export function setupLighting(scene: THREE.Scene, gl: THREE.WebGLRenderer): LightingRig {
  gl.toneMapping = THREE.ACESFilmicToneMapping;
  // Sunlit snow must land near-white (~#f0f5fa after ACES); the r4 judge
  // read 1.10 as a grey cast, r6 pushed to 1.25 to kill the beige cast.
  gl.toneMappingExposure = 1.12;

  const fog = new THREE.Fog(HORIZON_COLOR.getHex(), CHASE_FOG_NEAR, CHASE_FOG_FAR);
  scene.fog = fog;
  scene.environmentIntensity = 0.55;

  // Sky-blue ambient so shade reads clearly BLUE against sunlit snow (the
  // reference's sun/shade duality); cool ground bounce tints the flats.
  scene.add(new THREE.HemisphereLight(0xc4ddff, 0xa9c6ea, 1.35));

  const sun = new THREE.DirectionalLight(0xfffaf2, 4.0);
  sun.castShadow = true;
  sun.shadow.intensity = 0.82;
  const shadowSize = renderQuality() === 'low' ? 2048 : 4096;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  // The shadow volume follows the player and covers the whole visible slope
  // (~340 m each way): 4096² over 680 m ≈ 6 texels/m at PCFSoft quality.
  sun.shadow.camera.near = 20;
  sun.shadow.camera.far = 1600;
  sun.shadow.camera.left = -340;
  sun.shadow.camera.right = 340;
  sun.shadow.camera.top = 340;
  sun.shadow.camera.bottom = -340;
  sun.shadow.bias = -0.00015;
  // ~2 shadow texels in world units: suppress grazing-angle acne without
  // detaching tower/board contact shadows.
  sun.shadow.normalBias = 0.25;
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun);
  scene.add(sun.target);

  return { sun, fog };
}

/** Rigid sun offset vector (sun sits fixed in the sky along SUN_DIR). */
export function sunOffset(): THREE.Vector3 {
  return SUN_DIR.clone().multiplyScalar(700);
}
