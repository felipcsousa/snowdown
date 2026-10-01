import * as THREE from 'three';

/**
 * Valley mist (presentation only): on top of the scene's distance fog, air
 * that is LOW and far away hazes toward the horizon colour — the cold air
 * pooled in the valley. From the summit the village and the lower forests
 * sit behind a veil and the mountain reads in layers; down in the village
 * everything is near, so nothing changes there.
 *
 * It rides the stock fog path of every material: the fog chunks are patched
 * once, adding one varying (world height, rebuilt from the view-space
 * position the chunk already has) and a few instructions per fragment. No
 * extra pass, so it costs the same on a phone as on a desktop.
 */

/** World height (m) where the mist is at full strength / gone. */
const MIST_FLOOR_M = 40;
const MIST_CEILING_M = 300;
/** Distance (m) over which it builds up (1/e), and how thick it gets. */
const MIST_REACH_M = 1800;
const MIST_STRENGTH = 0.5;

let installed = false;

/** Patches THREE's fog chunks. Call before any material compiles; idempotent. */
export function installValleyMist(): void {
  if (installed) return;
  installed = true;
  const chunk = THREE.ShaderChunk;
  chunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
	varying float vFogDepth;
	varying float vFogWorldY;
#endif`;
  chunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
	// World height from the view-space position: row 1 of the view rotation's
	// transpose, plus the camera's own height.
	vFogWorldY = dot( vec3( viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1] ), mvPosition.xyz ) + cameraPosition.y;
#endif`;
  chunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	varying float vFogWorldY;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif`;
  chunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	float valleyMist = ( 1.0 - exp( - vFogDepth / ${MIST_REACH_M.toFixed(1)} ) )
		* ( 1.0 - smoothstep( ${MIST_FLOOR_M.toFixed(1)}, ${MIST_CEILING_M.toFixed(1)}, vFogWorldY ) )
		* ${MIST_STRENGTH.toFixed(2)};
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, max( fogFactor, valleyMist ) );
#endif`;
}
