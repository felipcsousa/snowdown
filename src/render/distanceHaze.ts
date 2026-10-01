import type * as THREE from 'three';

/** Chains `mutate` into the material's program build (keeps any previous
 *  hook and the compiler cache honest). Shared by the patches below. */
function patchMaterial(
  material: THREE.Material,
  cacheSuffix: string,
  mutate: (shader: THREE.WebGLProgramParametersWithUniforms) => void,
): void {
  const previous = material.onBeforeCompile;
  const cacheKey = material.customProgramCacheKey();
  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer);
    mutate(shader);
  };
  material.customProgramCacheKey = () => `${cacheKey}:${cacheSuffix}`;
  material.needsUpdate = true;
}

/**
 * Aerial perspective for SCATTER (distant trees, boulders): small dark or
 * snow-capped props against white slopes land as salt-and-pepper once they
 * shrink to a few pixels. Past `startM` they lean into the scene fog colour
 * (the horizon of the current time of day), so a far stand reads as one soft
 * blue mass instead of noise. Rides the stock fog path: no extra varyings,
 * one smoothstep per fragment.
 */
export function applyDistanceHaze(
  material: THREE.Material,
  startM: number,
  endM: number,
  strength: number,
): void {
  patchMaterial(material, `haze-${startM}-${endM}-${strength}`, (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <fog_fragment>',
      /* glsl */ `
      #ifdef USE_FOG
        float hazeFactor = max(
          smoothstep(fogNear, fogFar, vFogDepth),
          ${strength.toFixed(3)} * smoothstep(${startM.toFixed(1)}, ${endM.toFixed(1)}, vFogDepth)
        );
        // A touch cooler than the horizon: a low warm sun must not turn
        // far stands into dry grass.
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor * vec3(0.8, 0.88, 1.0), hazeFactor);
      #endif`,
    );
  });
}

/**
 * Instanced scatter sinks into its own origin between `startM` and `endM`
 * from the camera: boulders that would only be a 2–3 px dot on a far slope
 * ease out instead of popping, and stop costing fragments.
 */
export function applyDistanceShrink(material: THREE.Material, startM: number, endM: number): void {
  patchMaterial(material, `shrink-${startM}-${endM}`, (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      /* glsl */ `#include <begin_vertex>
      #ifdef USE_INSTANCING
      {
        vec3 scatterOrigin = (modelMatrix * instanceMatrix[3]).xyz;
        transformed *= 1.0 - smoothstep(${startM.toFixed(1)}, ${endM.toFixed(1)},
                                        distance(scatterOrigin, cameraPosition));
      }
      #endif`,
    );
  });
}
