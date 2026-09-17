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
    sunDir: { value: THREE.Vector3 };
  };
}

const VERTEX_HEAD = /* glsl */ `
  attribute float groomW;
  attribute float groomBlend;
  varying float vGroomBlend;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormalS;
  varying float vGroom;
`;

const VERTEX_BODY = /* glsl */ `
  vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vWorldNormalS = normalize(mat3(modelMatrix) * objectNormal);
  vGroom = groomW;
  vGroomBlend = groomBlend;
`;

const FRAG_HEAD = /* glsl */ `
  varying float vGroomBlend;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormalS;
  varying float vGroom;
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
  float groom = clamp(vGroom, 0.0, 1.0);
  // Narrow only the visual albedo feather: on the existing 16 m geometric
  // mask these thresholds span roughly 3.5 m. Geometry/facet mask stay intact.
  float lane = smoothstep(0.78, 0.98, vGroomBlend);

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
  // The same broad mask as geometric grooming: smooth corduroy inside,
  // original low-poly face lighting outside, no hard piste-edge seam.
  float facet = (1.0 - smoothstep(18.0, 110.0, distToCam)) * (1.0 - vGroomBlend);
  vec3 lightNw = normalize(mix(wN, flatNw, facet));
  normal = normalize((viewMatrix * vec4(lightNw, 0.0)).xyz);

  // Parallel fine ribs along the smooth fall line; never derive their
  // direction from the intentionally faceted off-piste lighting normal.
  float cordRib = 0.0;
  float cordSheen = 0.0;
  {
    vec2 downhill = wN.xz;
    float slope = length(downhill);
    vec2 perp = vec2(-downhill.y, downhill.x) / max(slope, 1e-4);
    float phase = dot(vWorldPos.xz, perp) * 18.0;
    float footprint = fwidth(phase);
    float aa = 1.0 - smoothstep(0.65, 2.4, footprint);
    float camFade = 1.0 - smoothstep(30.0, 100.0, distToCam);
    float weight = smoothstep(0.02, 0.08, slope) * groom * lane * camFade * aa;
    float wave = sin(phase);
    // Second harmonic narrows the groove; fades before it can alias.
    float rib = wave + 0.25 * cos(2.0 * phase) * (1.0 - smoothstep(0.3, 1.2, footprint));
    cordRib = rib * weight;
    cordSheen = (wave * 0.5 + 0.5) * weight;

    // Churned traffic lanes (GoPro reference): broad soft bands along the
    // fall line — ski/board traffic packed over the corduroy. Wavier and
    // wider than the groom ribs; kills a bit of the fresh-corduroy sheen.
    float trkPhase = dot(vWorldPos.xz, perp) * 0.9 + vnoise(vWorldPos.xzy * 0.013) * 9.0;
    float trkAA = 1.0 - smoothstep(0.25, 1.1, fwidth(trkPhase));
    float trkLane = smoothstep(0.42, 0.72, sin(trkPhase) * 0.5 + 0.5) * trkAA;
    float trkFade = (1.0 - smoothstep(80.0, 420.0, distToCam)) * groom;
    cordRib -= trkLane * trkFade * 0.45;
    cordSheen -= trkLane * trkFade * 0.25;
  }

  // --- albedo/roughness variation (gentle — facets carry the contrast) -----
  float sector = vnoise(vWorldPos.xzy * 0.008) - 0.5;
  float macro = vnoise(vWorldPos.xzy * 0.045 + sector) - 0.5;

  // lift vertex albedo toward bright sunlit snow with a cool cast (vertex
  // colors carry the altitude ramp; the target look is high-key, not gray)
  // r41: lift 0.5 -> 0.56 — with the dimmer ambient, this keeps sunlit
  // snow high-key while shadows read deeper (contrast, not gloom).
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.962, 0.972, 1.0), 0.56);

  // Neutral clean snow, not a piste-color tint. Preserve off-piste texture;
  // groom suppresses dirt-like macro variation and lifts albedo slightly.
  diffuseColor.rgb *= 1.0 + (0.05 * macro + 0.035 * sector) * (1.0 - lane * 0.65);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), lane * 0.24);
  // Grooming reads as a clean, directional lane at gameplay distance while
  // staying far below a physical displacement or high-contrast stripe.
  diffuseColor.rgb *= 1.0 + lane * 0.035 + cordRib * 0.075;

  float groomRough = 0.68 - cordSheen * 0.08;
  float offRough = 0.88 + 0.05 * macro;
  roughnessFactor *= mix(offRough, groomRough, groom);

  // --- sun sparkles: rare per-cell glints keyed to the FLAT facet normal ---
  vec3 L = normalize(sunDir);
  vec3 Hv = normalize(L + V);
  float cell = hash13(floor(vWorldPos.xzy * 7.5));
  float glintMask = step(0.988, cell);
  float align = smoothstep(0.9965, 0.9995, dot(flatNw, Hv));
  float sparkle = glintMask * align * (1.0 - smoothstep(3.0, 40.0, distToCam));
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
    sunDir: { value: SUN_DIR.clone() },
  };

  material.onBeforeCompile = (shader) => {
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
