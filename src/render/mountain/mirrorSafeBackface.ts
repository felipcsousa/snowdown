import type * as THREE from 'three';

/**
 * Canvas text on a double-sided panel reads backwards from behind: the back of
 * a quad shows the same texture with U running the other way. Every text face
 * in the game (the mountain-language faces, the navigation signs, the piste
 * banner fallback) hits this, so the fix lives here once instead of being
 * copy-pasted into each shader.
 *
 * The test is `gl_FrontFacing` — screen-space facing, not a property of the
 * object — so the flip follows the side the viewer actually sees. Every
 * placement here is a plain yaw with positive uniform scale
 * (`placementMatrix`, `buildSigns`, `addArch`): no text face is instanced
 * mirrored, and a front view passes the test untouched.
 *
 * `onBeforeCompile` hands us the fragment shader with the `#include`
 * directives still unresolved (that is the level flag patches like the wind
 * flag's `#include <begin_vertex>` also work at), so the patch swaps the two
 * chunk includes for local copies with the sampling line flipped. The local
 * copies are pinned to the installed three by `mirrorSafeBackface.test.ts`:
 * if an upgrade changes `map_fragment`/`emissivemap_fragment`, that test
 * fails instead of the patch silently no-oping.
 *
 * No geometry and no extra draw call: this rides on the program the material
 * was already going to compile. `customProgramCacheKey` is what keeps the
 * patched program from being shared with an unpatched one that happens to have
 * the same parameters (three appends it to the full parameter key, so the rest
 * of the discrimination is untouched).
 */
export function mirrorSafeBackface<T extends THREE.Material>(material: T): T {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_fragment>', MAP_FRAGMENT_MIRROR_SAFE)
      .replace('#include <emissivemap_fragment>', EMISSIVEMAP_FRAGMENT_MIRROR_SAFE);
  };
  material.customProgramCacheKey = () => 'mirror-safe-backface';
  return material;
}

/**
 * `map_fragment` from the installed three (0.186), with the one sampling line
 * flipped on a back face. Everything else must stay byte-identical to the
 * upstream chunk — the test re-derives this comparison from the installed
 * package.
 */
export const MAP_FRAGMENT_MIRROR_SAFE = /* glsl */ `
#ifdef USE_MAP

	vec4 sampledDiffuseColor = texture2D( map, gl_FrontFacing ? vMapUv : vec2( 1.0 - vMapUv.x, vMapUv.y ) );

	#ifdef DECODE_VIDEO_TEXTURE

		// use inline sRGB decode until browsers properly support SRGB8_ALPHA8 with video textures (#26516)

		sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );

	#endif

	diffuseColor *= sampledDiffuseColor;

#endif
`;

/** `emissivemap_fragment`, same treatment (only FaceMaterial ships one). */
export const EMISSIVEMAP_FRAGMENT_MIRROR_SAFE = /* glsl */ `
#ifdef USE_EMISSIVEMAP

	vec4 emissiveColor = texture2D( emissiveMap, gl_FrontFacing ? vEmissiveMapUv : vec2( 1.0 - vEmissiveMapUv.x, vEmissiveMapUv.y ) );

	#ifdef DECODE_VIDEO_TEXTURE_EMISSIVE

		// use inline sRGB decode until browsers properly support SRGB8_ALPHA8 with video textures (#26516)

		emissiveColor = sRGBTransferEOTF( emissiveColor );

	#endif

	totalEmissiveRadiance *= emissiveColor.rgb;

#endif
`;
