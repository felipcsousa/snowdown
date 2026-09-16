import * as THREE from 'three';

/**
 * Snow terrain material (P10).
 *
 * Injects world-space procedural detail into MeshStandardMaterial so three's
 * lights/fog/shadows keep working:
 *  - groom weight (uv.x, authored in Blender as the 'groom' UV map) blends
 *    groomed vs natural snow;
 *  - groomed: corduroy striping along the local fall line (fades with
 *    distance), slightly lower roughness, tiny surface chatter;
 *  - off-piste: multi-octave sastrugi-style normal variation and rougher,
 *    subtly warmer snow;
 *  - steep faces expose rock with a noisy boundary (vertex colors already
 *    darken them; here we add roughness/color break-up).
 *
 * The macro albedo still comes from the vertex 'color' attribute (altitude
 * + slope), kept swappable by MeshTerrain.setDebugTint.
 */

export interface SnowMaterial extends THREE.MeshStandardMaterial {
  uniforms: {
    snowHazeColor: { value: THREE.Color };
  };
}

const VERTEX_HEAD = /* glsl */ `
  attribute float groomW;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormalS;
  varying float vGroom;
`;

const VERTEX_BODY = /* glsl */ `
  vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vWorldNormalS = normalize(mat3(modelMatrix) * objectNormal);
  vGroom = groomW;
`;

const FRAG_HEAD = /* glsl */ `
  varying vec3 vWorldPos;
  varying vec3 vWorldNormalS;
  varying float vGroom;
  uniform vec3 snowHazeColor;

  float hash13(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  float vnoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash13(i);
    float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
      mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
      f.z
    );
  }

  // Two-octave drifting-snow relief in metres-ish units.
  float snowRelief(vec3 p, float scale) {
    float a = vnoise(p * scale) - 0.5;
    float b = vnoise(p * scale * 3.7 + 19.7) - 0.5;
    return a + 0.45 * b;
  }

  // Surface-gradient normal perturbation from a scalar height field.
  // g satisfies g·dpx = dhx and g·dpy = dhy (screen-space derivatives).
  vec3 perturbWorldNormal(vec3 wN, float h, float amp) {
    vec3 dpx = dFdx(vWorldPos);
    vec3 dpy = dFdy(vWorldPos);
    float dhx = dFdx(h);
    float dhy = dFdy(h);
    float det = dot(wN, cross(dpx, dpy));
    if (abs(det) < 1e-12) return wN;
    vec3 grad = (dhx * cross(dpy, wN) + dhy * cross(wN, dpx)) / det;
    return normalize(wN - amp * grad);
  }
`;

const FRAG_BODY = /* glsl */ `
  vec3 wN = normalize(vWorldNormalS);
  float groom = vGroom;

  float distToCam = length(vWorldPos - cameraPosition);

  // --- relief height: off-piste gets wind-formed chatter, groomed near flat
  float reliefScale = mix(0.55, 0.28, groom);
  float reliefAmp = mix(0.06, 0.02, groom);
  float detailFade = 1.0 - smoothstep(120.0, 900.0, distToCam);
  float h = snowRelief(vWorldPos.xzy, reliefScale) * reliefAmp * detailFade;

  // corduroy: stripes across the fall line (fall line = projected gravity)
  if (groom > 0.05 && detailFade > 0.01) {
    vec3 g = vec3(0.0, -1.0, 0.0);
    vec3 tangential = g - dot(g, wN) * wN;
    float slope = length(tangential);
    if (slope > 0.02) {
      vec3 fall = tangential / slope;
      vec2 perp = normalize(vec2(-fall.z, fall.x));
      float camFade = 1.0 - smoothstep(8.0, 40.0, distToCam);
      float stripe = sin(dot(vWorldPos.xz, perp) * 8.0);
      stripe = stripe * 0.5 + 0.5;
      h += (stripe - 0.5) * 0.011 * camFade * groom * detailFade;
    }
  }

  // grazing-angle guard: kills derivative moiré when the surface is seen
  // edge-on (streak artifacts at distance)
  float grazing = clamp(dot(normalize(cameraPosition - vWorldPos), wN), 0.5, 1.0);

  vec3 perturbed = perturbWorldNormal(wN, h, mix(0.4, 0.16, groom) * detailFade * grazing);
  normal = normalize((viewMatrix * vec4(perturbed, 0.0)).xyz);

  // --- albedo/roughness variation --------------------------------------
  float sector = vnoise(vWorldPos.xzy * 0.008) - 0.5;
  float macro = vnoise(vWorldPos.xzy * 0.045 + sector) - 0.5;
  float fine = vnoise(vWorldPos.xzy * 0.5) - 0.5;

  // off-piste snow is a touch warmer/bluer-dappled; groomed cleaner & brighter
  vec3 groomTint = vec3(0.98, 0.988, 1.0);
  vec3 offTint = vec3(1.0, 0.982, 0.958);
  vec3 tint = mix(offTint, groomTint, groom);
  diffuseColor.rgb *= tint * (1.0 + 0.075 * macro + 0.05 * sector + 0.04 * fine);

  float groomRough = 0.84 + 0.06 * fine;
  float offRough = 0.93 + 0.05 * macro + 0.04 * fine;
  roughnessFactor *= mix(offRough, groomRough, groom);

  // --- steep faces: noisy rock exposure --------------------------------
  float rockMask = smoothstep(0.66, 0.52, wN.y) * (0.55 + 0.45 * smoothstep(0.35, 0.75, vnoise(vWorldPos.xzy * 0.11)));
  if (rockMask > 0.01) {
    vec3 rock = vec3(0.29, 0.27, 0.26) * (0.8 + 0.4 * macro);
    diffuseColor.rgb = mix(diffuseColor.rgb, rock * diffuseColor.rgb * 2.4, rockMask);
    roughnessFactor = mix(roughnessFactor, 1.0, rockMask);
  }
`;

/** Builds the P10 snow terrain material (world-space detail + groom mask). */
export function makeSnowMaterial(): SnowMaterial {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0,
  }) as SnowMaterial;
  material.uniforms = {
    snowHazeColor: { value: new THREE.Color(0xd7e5f2) },
  };

  material.onBeforeCompile = (shader) => {
    shader.uniforms.snowHazeColor = material.uniforms.snowHazeColor;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_HEAD}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\n${VERTEX_BODY}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_HEAD}`)
      .replace(
        '#include <normal_fragment_maps>',
        `${FRAG_BODY}\n#include <normal_fragment_maps>`,
      );
  };
  // The injection always runs; skip the program cache keyed without it.
  material.customProgramCacheKey = () => 'snow-terrain-p10';
  return material;
}
