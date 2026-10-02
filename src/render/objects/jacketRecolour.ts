import type * as THREE from 'three';

/** The rider's own jacket as painted in the model's texture (sRGB). */
export const PLAYER_JACKET_COLOR = 0xf26b25;

/**
 * Jacket recolour: replaces the texture's red jacket texels (clearly red,
 * saturated) with the target hue, keeping the painted shading (scaled by the
 * texel's own brightness). Everything else — pants, helmet, pack — untouched.
 * `mix` (0..1) fades the recolour, so one program serves "own jacket" too.
 * `cacheKey` must be unique per distinct uniform set sharing a base material.
 */
export function installJacketRecolour(
  material: THREE.MeshStandardMaterial,
  target: THREE.Color,
  cacheKey: string,
  mix: { value: number } = { value: 1 },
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
          diffuseColor.rgb = mix(c, clamp(uJacket * (c.r / 0.45), 0.0, 1.0), red * uJacketMix);
        }`,
      );
  };
  material.customProgramCacheKey = () => cacheKey;
}
