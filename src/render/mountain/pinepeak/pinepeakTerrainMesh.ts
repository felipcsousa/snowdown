import * as THREE from 'three';
import { SUN_TINT_UNIFORM, SUN_UNIFORM } from '../../timeOfDay';
import { renderQuality } from '../../quality';
import { SNOW_SURFACE } from '../../snowSurface';
import { SceneryRegions, type SceneryRegion } from './sceneryRegions';
import type { PinePeakTerrain } from '../../../simulation/mountain/pinepeak/pinepeakTerrain';
import {
  baseHeight,
  CELL_SIZE_M,
  coreSignedDistance,
} from '../../../simulation/mountain/pinepeak/pinepeakTerrain';
import { fbm, smoothstep } from '../../../simulation/mountain/pinepeak/noise';
import { LAKE, LAKE_Y } from '../../../simulation/mountain/pinepeak/pinepeakLayout';

/**
 * PinePeak terrain visuals: the baked core heightfield (same grid as the
 * physics collider) split into chunks for frustum culling, the far low-poly
 * ranges around the resort, and the frozen Crystal Lake.
 *
 * Look: stylized low-poly alpine — off-piste snow is FACETED (per-fragment
 * derivative normals), groomed corridors are smooth with fine corduroy along
 * the fall line; steep faces expose cool grey-brown rock.
 */

const CHUNK_CELLS = 60;

const SNOW = new THREE.Color(0xf4f7fc);
const SNOW_SHADE = new THREE.Color(0xe6edf7);
const ROCK = new THREE.Color(0x767a86);
const ROCK_WARM = new THREE.Color(0x857c7a);
const FOREST_FLOOR = new THREE.Color(0xdfe7ef);
const FAR_FOREST = new THREE.Color(0x9fb3be);

const VERT_HEAD = /* glsl */ `
  attribute float groom;
  attribute vec2 gdir;
  attribute float gphase;
  varying float vGroom;
  varying vec2 vGdir;
  varying float vGPhase;
  varying vec3 vWPos;
  varying vec3 vWNormal;
`;
const VERT_BODY = /* glsl */ `
  vGroom = groom;
  vGdir = gdir;
  vGPhase = gphase;
  vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vWNormal = normalize(mat3(modelMatrix) * objectNormal);
`;
const FRAG_HEAD = /* glsl */ `
  varying float vGroom;
  varying vec2 vGdir;
  varying float vGPhase;
  varying vec3 vWPos;
  varying vec3 vWNormal;
  uniform float facetAmount;
  uniform float triCell;
  uniform vec3 sunDir;
  uniform vec3 sunTint;
  // The weather on the ground (snowSurface.ts).
  uniform float snowFresh;
  uniform float snowPowder;
  uniform float snowSunny;
  uniform vec4 snowWind;
  // ppHash/ppNoise are local to this material: the once-shared glslChunks
  // module was deleted unused, and this shader is the only consumer left.
  float ppHash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float ppNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(ppHash(i), ppHash(i + vec2(1.0, 0.0)), u.x),
               mix(ppHash(i + vec2(0.0, 1.0)), ppHash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  // Ice: polished patches on steep groomed pitches (black/red runs).
  float ppIce(vec3 wpos, vec3 n, float groom) {
    float steep = smoothstep(0.93, 0.83, n.y);
    float patchy = smoothstep(0.55, 0.75, ppNoise(wpos.xz / 18.0));
    // New snow buries the polish.
    return steep * patchy * groom * (1.0 - snowFresh);
  }
  // What is left of the groom to see: new snow lies over the corduroy until
  // the cats pass again.
  float ppGroom(float groom) {
    return groom * (1.0 - 0.85 * snowFresh);
  }
  // Snow blown along the ground: long filaments running with the wind,
  // let through in gusts. 0..1, near field only.
  float ppSpindrift(vec3 wpos, float dist) {
    float near = 1.0 - smoothstep(60.0, 150.0, dist);
    if (snowWind.z < 0.01 || near <= 0.0) return 0.0;
    vec2 dir = snowWind.xy;
    float along = dot(wpos.xz, dir) - snowWind.w;
    float across = dot(wpos.xz, vec2(-dir.y, dir.x));
    // The strands snake: a slow sideways wander, or they rule the slope
    // like a second corduroy.
    across += (ppNoise(vec2(along * 0.045, across * 0.06)) - 0.5) * 9.0;
    float strand = ppNoise(vec2(along * 0.14, across * 0.9));
    float fine = ppNoise(vec2(along * 0.41 + 17.0, across * 2.6));
    // Gusts travel faster than the snow they push.
    float gust = ppNoise(vec2((along - snowWind.w * 0.6) * 0.012, across * 0.03));
    float body = smoothstep(0.36, 0.7, strand * 0.72 + fine * 0.28);
    // A breeze lets a strand through here and there; a gale runs them
    // everywhere.
    float open = smoothstep(0.62 - 0.5 * snowWind.z, 0.9 - 0.4 * snowWind.z, gust + 0.15);
    return body * open * near * min(1.0, snowWind.z * 2.5);
  }
`;
// Corduroy: stripes ACROSS the fall line (grooves run along travel). Colour
// side: ridges keep the albedo, grooves lean cool. The relief side (normal
// perturbation, FRAG_POWDER) makes them catch the sun like real corduroy.
// Facet jitter: a per-triangle tone shift (same diagonal split as the mesh)
// so flat groomed plateaus still read as low-poly; hollows lean cool on a
// broad noise so the white never lands as one flat sheet.
const FRAG_COLOR = /* glsl */ `
  {
    float dist = length(vWPos - cameraPosition);
    float groomK = ppGroom(vGroom);
    // Bare rock and the far forests take a dusting while it snows: ledges
    // and gentle faces first, in patches; a wall stays bare.
    float bare = 1.0 - smoothstep(0.35, 0.8, min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b)));
    if (snowFresh > 0.01 && bare > 0.01) {
      float holds = smoothstep(0.5, 0.86, normalize(vWNormal).y) * (0.55 + 0.45 * ppNoise(vWPos.xz / 7.0));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.93, 0.97), bare * holds * min(1.0, snowFresh * 1.5) * 0.75);
    }
    // The stripe phase is baked per vertex (lateral offset to the corridor's
    // centre line), so interpolation can never slide it by whole stripes.
    float phase = vGPhase / 0.22;
    float fw = fwidth(phase);
    float stripe = 0.5 + 0.5 * cos(phase * 6.28318);
    // Fades out well before the stripes approach pixel pitch: past that
    // they stop reading as corduroy and start beating against the raster.
    float aa = 1.0 - smoothstep(0.1, 0.3, fw);
    float cord = mix(0.5, stripe, aa) - 0.5;
    float fade = 1.0 - smoothstep(90.0, 420.0, dist);
    diffuseColor.rgb *= 1.0 + cord * 0.065 * groomK * fade;
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.86, 0.93, 1.06),
                           (0.5 - cord) * 0.45 * groomK * fade);
    // Slightly brighter, cleaner snow on the groom; faint speckle off-piste.
    diffuseColor.rgb *= mix(0.985 + 0.03 * ppHash(floor(vWPos.xz * 0.5)), 1.02, groomK);
    if (triCell > 0.0) {
      vec2 tc = vWPos.xz / triCell;
      vec2 tf = fract(tc);
      float tri = ppHash(floor(tc) + (tf.x + tf.y < 1.0 ? vec2(0.0) : vec2(17.0, 31.0)));
      float tfade = 1.0 - smoothstep(250.0, 900.0, dist);
      // A groomed corridor is one machined sheet: the facet jitter and the
      // cool hollows stay off-piste, where the low-poly relief lives.
      float wild = 1.0 - 0.85 * groomK;
      diffuseColor.rgb *= 1.0 + (tri - 0.5) * 0.13 * tfade * wild;
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.82, 0.9, 1.1),
                             smoothstep(0.3, 0.8, 1.0 - ppNoise(vWPos.xz / 45.0)) * 0.8 * tfade * wild);
    }
    // Wind drifts off the groom: crests stay bright, troughs lean blue. The
    // same field the normal ripples use (FRAG_POWDER), so light and tone agree.
    float driftNear = (1.0 - groomK) * (1.0 - smoothstep(35.0, 140.0, dist));
    if (driftNear > 0.01) {
      float drift = ppNoise(vWPos.xz * vec2(0.9, 0.35)) - 0.5;
      diffuseColor.rgb *= 1.0 + drift * 0.1 * driftNear;
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.9, 0.95, 1.05),
                             clamp(-drift * 1.6, 0.0, 1.0) * driftNear);
    }
    // Ice patches read faintly blue-grey and glossy.
    float ice = ppIce(vWPos, normalize(vWNormal), vGroom);
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.86, 0.92, 1.0), ice * 0.8);
  }
`;
// Roughness: satin groom, matte powder, glossy ice.
const FRAG_SNOW_GRAIN = /* glsl */ `
  {
    float snowDist = length(vWPos - cameraPosition);
    if (snowDist < 28.0) {
      vec2 grainUv = vWPos.xz * 24.0;
      float footprint = max(length(dFdx(grainUv)), length(dFdy(grainUv)));
      float grainFade = (1.0 - smoothstep(12.0, 28.0, snowDist)) * (1.0 - smoothstep(0.3, 0.9, footprint));
      float isSnow = smoothstep(0.65, 0.9, min(diffuseColor.r,min(diffuseColor.g,diffuseColor.b)));
      diffuseColor.rgb *= 1.0 + (ppNoise(grainUv) - 0.5) * 0.055 * grainFade * isSnow;
    }
  }
`;
const FRAG_ROUGH = /* glsl */ `
  {
    float ice = ppIce(vWPos, normalize(vWNormal), vGroom);
    roughnessFactor = mix(mix(0.92, 0.74, ppGroom(vGroom)), 0.32, ice);
  }
`;
// Powder: wind ripples (sastrugi) perturb the normal off-piste, near field.
// Groom: the corduroy ridges tilt the normal across the fall line, so one
// flank of every ridge catches the sun and the other falls into blue shade.
const FRAG_POWDER = /* glsl */ `
  {
    float dist = length(vWPos - cameraPosition);
    float near = 1.0 - smoothstep(35.0, 140.0, dist);
    float groomK = ppGroom(vGroom);
    // Wind works the loose snow into ripples; deep powder in still air lies
    // in soft pillows instead.
    float amp = 0.17 * (1.0 - groomK) * near * (0.75 + 0.6 * snowWind.z - 0.25 * snowPowder);
    float cordAmp = groomK * (1.0 - smoothstep(40.0, 160.0, dist));
    if (amp > 0.001 || cordAmp > 0.001) {
      vec3 wn = normalize((inverse(viewMatrix) * vec4(normal, 0.0)).xyz);
      if (amp > 0.001) {
        vec2 q = vWPos.xz * vec2(0.9, 0.35);
        float e = 0.35;
        float h0 = ppNoise(q);
        float hx = ppNoise(q + vec2(e, 0.0));
        float hz = ppNoise(q + vec2(0.0, e));
        wn = normalize(wn + vec3(-(hx - h0), 0.0, -(hz - h0)) * amp / e);
        // A finer crust over the drifts, only close to the lens: off the
        // groom the snow is wind-worked, not a sheet of facets.
        float crust = amp * (1.0 - smoothstep(10.0, 45.0, dist));
        if (crust > 0.001) {
          vec2 f = vWPos.xz * vec2(3.4, 1.9);
          float f0 = ppNoise(f);
          wn = normalize(wn + vec3(-(ppNoise(f + vec2(e, 0.0)) - f0), 0.0,
                                   -(ppNoise(f + vec2(0.0, e)) - f0)) * crust * 0.9 / e);
        }
      }
      if (cordAmp > 0.001) {
        vec2 gd = normalize(vGdir + vec2(1e-4));
        vec2 gp = vec2(-gd.y, gd.x);
        float ph = vGPhase / 0.22;
        float ridge = -sin(ph * 6.28318) * (1.0 - smoothstep(0.1, 0.3, fwidth(ph)));
        wn = normalize(wn + vec3(gp.x, 0.0, gp.y) * ridge * 0.075 * cordAmp);
      }
      normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
    }
  }
`;
// Sparkle: sparse crystals that flash when their mirror points at the sun —
// only near the camera, stronger on fresh powder than on the groom.
const FRAG_SPARKLE = /* glsl */ `
  {
    float dist = length(vWPos - cameraPosition);
    float near = 1.0 - smoothstep(6.0, 45.0, dist);
    // Crystals flash in direct sun only, and loose snow is full of them.
    float loose = max(snowPowder * (1.0 - vGroom), snowFresh);
    if (near > 0.0 && snowSunny > 0.02) {
      vec2 cell = floor(vWPos.xz * 7.0);
      float h = ppHash(cell);
      if (h > 0.985 - 0.02 * loose) {
        vec3 jitter = normalize(vec3(ppHash(cell + 3.1) - 0.5, 1.6, ppHash(cell + 7.7) - 0.5));
        vec3 wn = normalize((inverse(viewMatrix) * vec4(normal, 0.0)).xyz);
        vec3 facetN = normalize(wn + jitter * 0.9);
        vec3 v = normalize(cameraPosition - vWPos);
        float mirror = max(dot(reflect(-v, facetN), normalize(sunDir)), 0.0);
        float lit = step(0.05, dot(wn, normalize(sunDir)));
        float glint = pow(mirror, 90.0) * lit * near * snowSunny * mix(1.0, 0.6, ppGroom(vGroom));
        // Radial falloff from the cell centre so the point reads round, not
        // as a square plateau. Steep (cubed) because the 6x gain saturates
        // the tone map: a gentle window would still clip to a hard square.
        float rr = 1.0 - smoothstep(0.0, 0.5, length(fract(vWPos.xz * 7.0) - 0.5));
        float win = rr * rr * rr;
        totalEmissiveRadiance += vec3(1.0, 0.98, 0.94) * glint * win * 6.0;
      }
    }
  }
`;
// Shade side leans cool blue-lavender (sky fill), sun-facing facets take a
// warm tint from the time-of-day sun colour and a touch less exposure so
// the snow keeps its facets instead of clipping to flat white.
const FRAG_SHADE = /* glsl */ `
  // (Under a closed sky there is no blue above to fill the shade with: the
  // snow goes a flat, near-neutral white.)
  reflectedLight.indirectDiffuse *= mix(vec3(0.95, 0.98, 1.05), vec3(0.78, 0.89, 1.18), snowSunny);
  reflectedLight.directDiffuse *= sunTint * 0.72;
  {
    // Grazing angles (the far slope) drift toward lavender like aerial haze.
    float graze = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0);
    vec3 cool = mix(vec3(1.0), vec3(0.78, 0.86, 1.08), graze * 0.4);
    reflectedLight.directDiffuse *= cool;
    reflectedLight.indirectDiffuse *= cool;
  }
  {
    // Blown snow, seen from above: where it runs it hides the sun from the
    // ground (a soft cool streak on lit snow) and scatters the sky's light
    // (a pale one in the shade). Either way the streak moves, and that is
    // what reads.
    float veil = ppSpindrift(vWPos, length(vWPos - cameraPosition));
    if (veil > 0.0) {
      float isSnow = smoothstep(0.55, 0.85, min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b)));
      veil *= isSnow;
      reflectedLight.indirectDiffuse *= 1.0 + veil * 0.9;
      reflectedLight.directDiffuse *= mix(vec3(1.0), vec3(0.66, 0.73, 0.86), veil);
    }
  }
`;
const FRAG_NORMAL = /* glsl */ `
  {
    vec3 flatN = normalize(cross(dFdx(vWPos), dFdy(vWPos)));
    if (dot(flatN, vWNormal) < 0.0) flatN = -flatN;
    float facet = facetAmount * (1.0 - vGroom);
    vec3 wN = normalize(mix(normalize(vWNormal), flatN, facet));
    normal = normalize((viewMatrix * vec4(wN, 0.0)).xyz);
  }
`;

export function createTerrainMaterial(
  facetAmount: number,
  triCell = 0,
): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.82,
    metalness: 0,
  });
  // `#low` drops the crystal glints (per-fragment hash + reflect).
  const sparkle = renderQuality() !== 'low';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.facetAmount = { value: facetAmount };
    shader.uniforms.triCell = { value: triCell };
    shader.uniforms.sunDir = SUN_UNIFORM;
    shader.uniforms.sunTint = SUN_TINT_UNIFORM;
    shader.uniforms.snowFresh = SNOW_SURFACE.fresh;
    shader.uniforms.snowPowder = SNOW_SURFACE.powder;
    shader.uniforms.snowSunny = SNOW_SURFACE.sunny;
    shader.uniforms.snowWind = SNOW_SURFACE.wind;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_HEAD}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_HEAD}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>\n${FRAG_COLOR}\n${sparkle && triCell > 0 ? FRAG_SNOW_GRAIN : ''}`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>\n${FRAG_NORMAL}\n${FRAG_POWDER}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>\n${FRAG_ROUGH}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\n${sparkle ? FRAG_SPARKLE : ''}`,
      )
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${FRAG_SHADE}`);
  };
  return material;
}

/** Albedo of the core terrain at one grid point (snow / rock by slope).
 *  `padGullyMask` is the baked terrain's field of the same name. */
export function coreAlbedo(
  x: number,
  z: number,
  y: number,
  slopeDeg: number,
  groom: number,
  out: THREE.Color,
  padGullyMask: (x: number, z: number) => number,
): THREE.Color {
  const n = fbm(x / 40, z / 40, 2, 5);
  // Rock tint only where today's steepness is the terrain's own: a face the
  // stamps carved steeper than the analytic ground (pad falloffs, lift
  // pedestals, piste cuts) has no rock behind it and paints snow, while
  // genuinely steep terrain keeps its tint. The suppression squares once the
  // mask commits (>= 0.5 leaves <= 25 % tint even on a saturated rock window).
  const rockT =
    0.85 *
    smoothstep(36, 46, slopeDeg + n * 6) *
    (1 - Math.min(1, groom * 3)) *
    (1 - padGullyMask(x, z)) ** 2;
  out.copy(SNOW).lerp(SNOW_SHADE, 0.5 + 0.5 * fbm(x / 120, z / 120, 2, 9));
  if (y < 420) out.lerp(FOREST_FLOOR, 0.25 * (1 - groom));
  out.lerp(n > 0 ? ROCK_WARM : ROCK, rockT);
  return out;
}

export interface PinePeakTerrainVisuals {
  group: THREE.Group;
  /** Regional visibility for the far-range tiles (update with the camera). */
  regions: SceneryRegions;
  dispose(): void;
}

export function buildPinePeakTerrain(terrain: PinePeakTerrain): PinePeakTerrainVisuals {
  const group = new THREE.Group();
  group.name = 'pinepeak-terrain';
  const disposables: Array<{ dispose(): void }> = [];

  const coreMaterial = createTerrainMaterial(0.7, CELL_SIZE_M);
  const farMaterial = createTerrainMaterial(1.0);
  disposables.push(coreMaterial, farMaterial);

  const { grid } = terrain;
  const { cols, rows, cellSize, heights } = grid;
  const at = (c: number, r: number): number =>
    heights[Math.min(rows - 1, Math.max(0, r)) * cols + Math.min(cols - 1, Math.max(0, c))]!;

  const color = new THREE.Color();
  for (let r0 = 0; r0 < rows - 1; r0 += CHUNK_CELLS) {
    for (let c0 = 0; c0 < cols - 1; c0 += CHUNK_CELLS) {
      const r1 = Math.min(rows - 1, r0 + CHUNK_CELLS);
      const c1 = Math.min(cols - 1, c0 + CHUNK_CELLS);
      const w = c1 - c0 + 1;
      const hgt = r1 - r0 + 1;
      const vCount = w * hgt;
      const positions = new Float32Array(vCount * 3);
      const normals = new Float32Array(vCount * 3);
      const colors = new Float32Array(vCount * 3);
      const groomAttr = new Float32Array(vCount);
      const gdir = new Float32Array(vCount * 2);
      const gphaseAttr = new Float32Array(vCount);
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const v = (r - r0) * w + (c - c0);
          const k = r * cols + c;
          const x = grid.originX + c * cellSize;
          const z = grid.originZ + r * cellSize;
          const y = heights[k]!;
          positions[v * 3] = x;
          positions[v * 3 + 1] = y;
          positions[v * 3 + 2] = z;
          const dx = (at(c + 1, r) - at(c - 1, r)) / (2 * cellSize);
          const dz = (at(c, r + 1) - at(c, r - 1)) / (2 * cellSize);
          const len = Math.hypot(dx, 1, dz);
          normals[v * 3] = -dx / len;
          normals[v * 3 + 1] = 1 / len;
          normals[v * 3 + 2] = -dz / len;
          const slopeDeg = Math.acos(1 / len) * (180 / Math.PI);
          const g = terrain.groom[k]!;
          coreAlbedo(x, z, y, slopeDeg, g, color, terrain.padGullyMask);
          colors[v * 3] = color.r;
          colors[v * 3 + 1] = color.g;
          colors[v * 3 + 2] = color.b;
          groomAttr[v] = g;
          gdir[v * 2] = terrain.groomDirX[k]!;
          gdir[v * 2 + 1] = terrain.groomDirZ[k]!;
          gphaseAttr[v] = terrain.groomPhase[k]!;
        }
      }
      const indices: number[] = [];
      for (let r = 0; r < hgt - 1; r++) {
        for (let c = 0; c < w - 1; c++) {
          const a = r * w + c;
          const b = a + 1;
          const d = a + w;
          const e = d + 1;
          // Same diagonal split as the physics collider (RapierPhysicsAdapter
          // createTerrainCollider): the drawn surface IS the ridden one.
          indices.push(a, d, b, b, d, e);
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geometry.setAttribute('groom', new THREE.BufferAttribute(groomAttr, 1));
      geometry.setAttribute('gdir', new THREE.BufferAttribute(gdir, 2));
      geometry.setAttribute('gphase', new THREE.BufferAttribute(gphaseAttr, 1));
      geometry.setIndex(indices);
      geometry.computeBoundingSphere();
      geometry.computeBoundingBox();
      const mesh = new THREE.Mesh(geometry, coreMaterial);
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      mesh.name = `terrain-chunk-${r0}-${c0}`;
      group.add(mesh);
      disposables.push(geometry);
    }
  }

  const far = buildFarTerrain(farMaterial);
  group.add(far.group);
  const farRegions = new SceneryRegions(far.regions);
  disposables.push(...far.geometries);

  const lake = buildLake();
  group.add(lake);
  disposables.push(lake.geometry, lake.material as THREE.Material);

  return {
    group,
    regions: farRegions,
    dispose(): void {
      for (const d of disposables) d.dispose();
      group.removeFromParent();
    },
  };
}

const FAR_EXTENT_M = 9500;
const FAR_CELL_M = 70;
const FAR_N = Math.floor((FAR_EXTENT_M * 2) / FAR_CELL_M) + 1;

/** Far-mesh heights, filled on demand (the forest carpet asks for the same
 *  vertices thousands of times). A memo of the PURE baseHeight field — no
 *  per-world lifetime to own. NaN = not computed yet. */
const farHeights = new Float32Array(FAR_N * FAR_N).fill(Number.NaN);

/** Height of far-mesh vertex (c, r), including the sink under the core. */
function farVertexHeight(c: number, r: number): number {
  const k = r * FAR_N + c;
  const known = farHeights[k]!;
  if (!Number.isNaN(known)) return known;
  const x = -FAR_EXTENT_M + c * FAR_CELL_M;
  const z = -FAR_EXTENT_M + r * FAR_CELL_M;
  let y = baseHeight(x, z);
  // Hide under the baked core: deep inside sink far, near the edge only a
  // hair (coarse facets must not open a trench around the core).
  const d = coreSignedDistance(x, z);
  if (d < -FAR_CELL_M * 1.5) y -= 60;
  else if (d < 0) y -= 3;
  else if (d > 250) {
    // The distant ranges sample a ridged noise every 70 m, and a crest that
    // lands on one vertex stands up as a needle. Out past the resort's own
    // walls each vertex leans on its surroundings: the ranges keep their
    // height and their big shapes, the summits round off.
    const reach = FAR_CELL_M * 1.6;
    const around =
      (baseHeight(x + reach, z) +
        baseHeight(x - reach, z) +
        baseHeight(x, z + reach) +
        baseHeight(x, z - reach)) /
      4;
    const soften = 0.78 * smoothstep(250, 900, d);
    // Only crests are pulled down; valleys keep their floor.
    if (y > around) y += (around - y) * soften;
  }
  farHeights[k] = y;
  return y;
}

/** Exact far-mesh surface height (same triangulation as the drawn mesh). */
export function farSurfaceHeight(x: number, z: number): number {
  const fx = (x + FAR_EXTENT_M) / FAR_CELL_M;
  const fz = (z + FAR_EXTENT_M) / FAR_CELL_M;
  const c = Math.min(FAR_N - 2, Math.max(0, Math.floor(fx)));
  const r = Math.min(FAR_N - 2, Math.max(0, Math.floor(fz)));
  const u = Math.min(1, Math.max(0, fx - c));
  const v = Math.min(1, Math.max(0, fz - r));
  const a = farVertexHeight(c, r);
  const b = farVertexHeight(c + 1, r);
  const d = farVertexHeight(c, r + 1);
  const e = farVertexHeight(c + 1, r + 1);
  if ((r + c) % 2 === 0) {
    // Diagonal b–d.
    return u + v <= 1 ? a + (b - a) * u + (d - a) * v : e + (d - e) * (1 - u) + (b - e) * (1 - v);
  }
  // Diagonal a–e.
  return u >= v ? a + (b - a) * u + (e - b) * v : a + (d - a) * v + (e - d) * u;
}

/**
 * Far ranges: one coarse, flat-shaded grid over ±9.5 km whose vertices
 * inside the core sink below the baked terrain, split into tiles so the
 * camera submits only the ranges it can see (a single 147k-triangle mesh
 * was always drawn whole). Albedo: snow, grey rock on steep facets, dark
 * forest tint on low gentle valleys.
 */
const FAR_TILES = 4;

function buildFarTerrain(material: THREE.Material): {
  group: THREE.Group;
  regions: SceneryRegion[];
  geometries: THREE.BufferGeometry[];
} {
  const n = FAR_N;
  const CELL = FAR_CELL_M;
  const EXTENT = FAR_EXTENT_M;
  const positions = new Float32Array(n * n * 3);
  const colors = new Float32Array(n * n * 3);
  const heightsFar = new Float32Array(n * n);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) heightsFar[r * n + c] = farVertexHeight(c, r);
  }
  const color = new THREE.Color();
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const k = r * n + c;
      const x = -EXTENT + c * CELL;
      const z = -EXTENT + r * CELL;
      const y = heightsFar[k]!;
      positions[k * 3] = x;
      positions[k * 3 + 1] = y;
      positions[k * 3 + 2] = z;
      const hx =
        heightsFar[r * n + Math.min(n - 1, c + 1)]! - heightsFar[r * n + Math.max(0, c - 1)]!;
      const hz =
        heightsFar[Math.min(n - 1, r + 1) * n + c]! - heightsFar[Math.max(0, r - 1) * n + c]!;
      const slopeDeg = Math.atan(Math.hypot(hx, hz) / (2 * CELL)) * (180 / Math.PI);
      const nz = fbm(x / 500, z / 500, 2, 61);
      color.copy(SNOW);
      const forest = (1 - smoothstep(260, 520, y + nz * 140)) * (1 - smoothstep(24, 34, slopeDeg));
      color.lerp(FAR_FOREST, 0.6 * forest * smoothstep(-0.2, 0.3, nz + 0.25));
      color.lerp(nz > 0.1 ? ROCK_WARM : ROCK, 0.8 * smoothstep(38, 50, slopeDeg + nz * 10));
      colors[k * 3] = color.r;
      colors[k * 3 + 1] = color.g;
      colors[k * 3 + 2] = color.b;
    }
  }
  const group = new THREE.Group();
  group.name = 'far-ranges';
  const regions: SceneryRegion[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const step = Math.ceil((n - 1) / FAR_TILES);
  for (let r0 = 0; r0 < n - 1; r0 += step) {
    for (let c0 = 0; c0 < n - 1; c0 += step) {
      const r1 = Math.min(n - 1, r0 + step);
      const c1 = Math.min(n - 1, c0 + step);
      const w = c1 - c0 + 1;
      const hgt = r1 - r0 + 1;
      const tilePos = new Float32Array(w * hgt * 3);
      const tileCol = new Float32Array(w * hgt * 3);
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const v = ((r - r0) * w + (c - c0)) * 3;
          const k = (r * n + c) * 3;
          tilePos[v] = positions[k]!;
          tilePos[v + 1] = positions[k + 1]!;
          tilePos[v + 2] = positions[k + 2]!;
          tileCol[v] = colors[k]!;
          tileCol[v + 1] = colors[k + 1]!;
          tileCol[v + 2] = colors[k + 2]!;
        }
      }
      const indices: number[] = [];
      for (let r = 0; r < hgt - 1; r++) {
        for (let c = 0; c < w - 1; c++) {
          const a = r * w + c;
          const b = a + 1;
          const d = a + w;
          const e = d + 1;
          // The FULL grid's diagonal parity: farSurfaceHeight samples the
          // same split, and a tile boundary must not switch it.
          if ((r0 + r + c0 + c) % 2 === 0) indices.push(a, d, b, b, d, e);
          else indices.push(a, d, e, a, e, b);
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(tilePos, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(tileCol, 3));
      geometry.setAttribute('groom', new THREE.BufferAttribute(new Float32Array(w * hgt), 1));
      geometry.setAttribute('gdir', new THREE.BufferAttribute(new Float32Array(w * hgt * 2), 2));
      geometry.setIndex(indices);
      geometry.computeVertexNormals();
      geometry.computeBoundingSphere();
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `far-ranges-${r0}-${c0}`;
      mesh.receiveShadow = false;
      mesh.castShadow = false;
      group.add(mesh);
      geometries.push(geometry);
      regions.push({ root: mesh, bounds: geometry.boundingSphere!, castsShadows: false });
    }
  }
  return { group, regions, geometries };
}

/** Crystal Lake: frozen, faceted blue ice sitting on the flattened basin. */
function buildLake(): THREE.Mesh {
  const shape = new THREE.Shape();
  const SEG = 48;
  for (let i = 0; i <= SEG; i++) {
    const a = (i / SEG) * Math.PI * 2;
    const wobble = 1 + fbm(Math.cos(a) * 2, Math.sin(a) * 2, 2, 71) * 0.06;
    const x = Math.cos(a) * LAKE.rx * 1.02 * wobble;
    const y = Math.sin(a) * LAKE.rz * 1.02 * wobble;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  const geometry = new THREE.ShapeGeometry(shape, 6);
  geometry.rotateX(-Math.PI / 2);
  // Shape y → −z after rotation; mirror back so +y maps to +z.
  geometry.scale(1, 1, -1);
  geometry.translate(LAKE.x, LAKE_Y + 0.12, LAKE.z);
  const colors: number[] = [];
  const pos = geometry.attributes.position!;
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = fbm(pos.getX(i) / 60, pos.getZ(i) / 60, 2, 73);
    c.setRGB(0.55 + t * 0.08, 0.78 + t * 0.06, 0.95);
    colors.push(c.r, c.g, c.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.18,
    metalness: 0.05,
    flatShading: true,
    transparent: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'crystal-lake';
  mesh.receiveShadow = true;
  return mesh;
}
