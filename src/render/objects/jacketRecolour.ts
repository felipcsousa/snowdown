import type * as THREE from 'three';

/** The rider's own jacket as painted in the model's texture (sRGB). */
export const PLAYER_JACKET_COLOR = 0xf26b25;

/** Mean red (linear) of the jacket texels in the crowd's rider texture: a
 *  texel this bright takes the target colour as it is. */
export const RIDER_JACKET_RED = 0.45;
/** The same for the player's own rider (rider-hero.glb), measured by
 *  tools/blender/build_staff.py when it is built. */
export const HERO_JACKET_RED = 0.59;

/**
 * Jacket recolour: replaces the texture's red jacket texels (clearly red,
 * saturated) with the target hue, keeping the painted shading (scaled by the
 * texel's own brightness). Everything else — pants, helmet, pack — untouched.
 * `mix` (0..1) fades the recolour, so one program serves "own jacket" too.
 * `cacheKey` must be unique per distinct uniform set sharing a base material.
 * `baseRed` is the texture's own jacket level (see RIDER_JACKET_RED).
 */
export function installJacketRecolour(
  material: THREE.MeshStandardMaterial,
  target: THREE.Color,
  cacheKey: string,
  mix: { value: number } = { value: 1 },
  baseRed = RIDER_JACKET_RED,
): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uJacket = { value: target };
    shader.uniforms.uJacketMix = mix;
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform vec3 uJacket;\nuniform float uJacketMix;\nvoid main() {')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec3 c = diffuseColor.rgb;
          float red = step(c.g * 1.8, c.r) * step(c.b * 1.8, c.r) * smoothstep(0.08, 0.2, c.r);
          diffuseColor.rgb = mix(c, clamp(uJacket * (c.r / ${baseRed.toFixed(3)}), 0.0, 1.0), red * uJacketMix);
        }`,
      );
  };
  material.customProgramCacheKey = () => `${cacheKey}-${baseRed.toFixed(3)}`;
}
