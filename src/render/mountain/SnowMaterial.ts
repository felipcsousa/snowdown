import * as THREE from 'three';
import { SUN_DIR } from '../SkyDome';

/**
 * Snow terrain material (P10, dream-loop LOW-POLY pivot).
 *
 * Injects world-space detail into MeshStandardMaterial so three's
 * lights/fog/shadows keep working:
 *  - FLAT FACETED SHADING: the lighting normal is the true triangle normal
 *    computed per fragment from screen-space derivatives —
 *    normalize(cross(dFdx(P), dFdy(P))) — so the terrain shades as crisp
 *    low-poly facets without touching the mesh or its smooth normals;
 *  - shaded snow leans lavender/periwinkle (indirect radiance tint) while
 *    direct sun keeps sunlit snow near-white;
 *  - groom weight (uv.x, authored in Blender as the 'groom' UV map) keeps a
 *    faint corduroy albedo striping on groomed pistes;
 *  - sun sparkles: rare view-dependent glints near the camera;
 *  - steep faces expose warm rock with a noisy boundary (smooth-normal mask).
 *
 * The macro albedo still comes from the vertex 'color' attribute (altitude
 * + slope), kept swappable by MeshTerrain.setDebugTint.
 */

export interface SnowMaterial extends THREE.MeshStandardMaterial {
  uniforms: {
    snowHazeColor: { value: THREE.Color };
    sunDir: { value: THREE.Vector3 };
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
  uniform vec3 sunDir;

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
`;

const FRAG_BODY = /* glsl */ `
  vec3 wN = normalize(vWorldNormalS); // smooth normal — albedo masks only
  float groom = vGroom;

  float distToCam = length(vWorldPos - cameraPosition);
  vec3 V = normalize(cameraPosition - vWorldPos);

  // --- low-poly pivot: flat face normal from screen-space derivatives ------
  // The lighting normal near the camera is the TRUE triangle normal — instant
  // faceted look with zero mesh regeneration. Oriented toward the camera so
  // front faces (the only ones rasterized) light correctly. The source mesh
  // is denser than the target's chunky facets, so full faceting is kept only
  // in the near field; beyond ~110 m the triangles alias into diamond moiré
  // and the smooth normal takes over (target keeps far snow clean).
  vec3 flatNw = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
  if (dot(flatNw, V) < 0.0) flatNw = -flatNw;
  float facet = 1.0 - smoothstep(18.0, 110.0, distToCam);
  vec3 lightNw = normalize(mix(wN, flatNw, facet));
  normal = normalize((viewMatrix * vec4(lightNw, 0.0)).xyz);

  // corduroy (groomed pistes): faint albedo striping across the fall line —
  // kept as albedo only; facets, not micro-normals, carry the shading now.
  float cordSheen = 0.0;
  {
    vec3 g = vec3(0.0, -1.0, 0.0);
    vec3 tangential = g - dot(g, lightNw) * lightNw;
    float slope = length(tangential);
    vec3 fall = tangential / max(slope, 1e-4);
    vec2 perp = normalize(vec2(-fall.z, fall.x));
    float phase = dot(vWorldPos.xz, perp) * 11.5;
    float aa = exp(-pow(fwidth(phase) * 0.75, 2.0));
    float camFade = 1.0 - smoothstep(25.0, 260.0, distToCam);
    float weight = step(0.02, slope) * groom * camFade;
    float stripe = (sin(phase) * 0.5 + 0.5) * aa;
    diffuseColor.rgb *= 1.0 + (stripe - 0.5 * aa) * 0.055 * weight;
    cordSheen = stripe * groom * (1.0 - smoothstep(80.0, 520.0, distToCam));
  }

  // --- albedo/roughness variation (gentle — facets carry the contrast) -----
  float sector = vnoise(vWorldPos.xzy * 0.008) - 0.5;
  float macro = vnoise(vWorldPos.xzy * 0.045 + sector) - 0.5;

  // lift vertex albedo toward bright sunlit snow with a cool cast (vertex
  // colors carry the altitude ramp; the target look is high-key, not gray)
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.962, 0.972, 1.0), 0.5);

  vec3 tint = mix(vec3(1.0, 0.985, 0.975), vec3(0.985, 0.992, 1.0), groom);
  diffuseColor.rgb *= tint * (1.0 + 0.05 * macro + 0.035 * sector);
  diffuseColor.rgb *= 1.0 + cordSheen * 0.06;

  float groomRough = 0.68 - cordSheen * 0.08;
  float offRough = 0.88 + 0.05 * macro;
  roughnessFactor *= mix(offRough, groomRough, groom);

  // --- sun sparkles: rare per-cell glints keyed to the FLAT facet normal ---
  vec3 L = normalize(sunDir);
  vec3 Hv = normalize(L + V);
  float cell = hash13(floor(vWorldPos.xzy * 7.5));
  float glintMask = step(0.988, cell);
  float align = smoothstep(0.9965, 0.9995, dot(flatNw, Hv));  float sparkle = glintMask * align * (1.0 - smoothstep(3.0, 40.0, distToCam));
  // emitted after lighting via emissive so glints stay hot
  sparkleGlow = sparkle;

  // --- steep faces: noisy warm rock exposure (smooth mask, no flicker) -----
  float rockMask = smoothstep(0.68, 0.5, wN.y) * (0.55 + 0.45 * smoothstep(0.35, 0.75, vnoise(vWorldPos.xzy * 0.11)));
  if (rockMask > 0.01) {
    vec3 rock = vec3(0.34, 0.28, 0.235) * (0.8 + 0.4 * macro);
    diffuseColor.rgb = mix(diffuseColor.rgb, rock * diffuseColor.rgb * 2.4, rockMask);
    roughnessFactor = mix(roughnessFactor, 1.0, rockMask);
    sparkleGlow *= 1.0 - rockMask;
  }
`;

const FRAG_TAIL = /* glsl */ `
  totalEmissiveRadiance += vec3(1.0, 0.98, 0.9) * sparkleGlow * 2.6;
`;

const FRAG_LIGHTS = /* glsl */ `
  // Low-poly pivot: shadowed snow leans lavender/periwinkle (target look).
  // Indirect (sky-dominated) radiance takes the hue shift; the direct sun
  // terms keep sunlit snow bright and warm-neutral.
  reflectedLight.indirectDiffuse.rgb *= vec3(0.92, 0.955, 1.13);
`;

/** Builds the low-poly snow terrain material (flat facets + groom mask). */
export function makeSnowMaterial(): SnowMaterial {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0,
  }) as SnowMaterial;
  material.uniforms = {
    snowHazeColor: { value: new THREE.Color(0xd7e5f2) },
    sunDir: { value: SUN_DIR.clone() },
  };

  material.onBeforeCompile = (shader) => {
    shader.uniforms.snowHazeColor = material.uniforms.snowHazeColor;
    shader.uniforms.sunDir = material.uniforms.sunDir;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_HEAD}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_HEAD}\nfloat sparkleGlow = 0.0;`)
      .replace('#include <normal_fragment_maps>', `${FRAG_BODY}\n#include <normal_fragment_maps>`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${FRAG_TAIL}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${FRAG_LIGHTS}`);
  };
  // The injection always runs; skip the program cache keyed without it.
  material.customProgramCacheKey = () => 'snow-terrain-lowpoly-pivot';
  return material;
}
