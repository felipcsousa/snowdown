import * as THREE from 'three';
import { hash2 } from './mountain/placement';
import { SUN_TINT_UNIFORM, SUN_UNIFORM } from './timeOfDay';

/**
 * Drifting low-poly clouds (presentation only): a handful of flat-shaded
 * cumulus puffs merged into ONE non-indexed mesh (one draw call), lit by the
 * time-of-day sun (sun-facing facets take the sun colour, undersides fall
 * into cool shade). The drift lives entirely in the vertex shader: every
 * cloud keeps a centre attribute, moves along the wind and wraps around the
 * camera, shrinking to nothing at the wrap edge so nothing ever pops. Zero
 * CPU work per frame beyond a time uniform.
 */

/** Wrap half-extent around the camera (m); clouds live inside ±this. */
const WRAP_M = 4200;
/** Wind (m/s, xz): slow enough to read as a drift, not motion. */
const WIND = new THREE.Vector2(9, 3.5);

const VERT = /* glsl */ `
  attribute vec3 aCenter;
  uniform float uTime;
  uniform vec2 uWind;
  uniform float uWrap;
  varying vec3 vNormalW;
  varying float vHeight;
  #include <fog_pars_vertex>
  void main() {
    // Wrapped cloud centre relative to the camera (xz), altitude fixed.
    vec2 rel = mod(aCenter.xz + uWind * uTime - cameraPosition.xz + uWrap, 2.0 * uWrap) - uWrap;
    float edge = max(abs(rel.x), abs(rel.y)) / uWrap;
    float grow = 1.0 - smoothstep(0.72, 0.98, edge);
    vec3 local = (position - aCenter) * grow;
    vec3 world = vec3(cameraPosition.x + rel.x, aCenter.y, cameraPosition.z + rel.y) + local;
    vNormalW = normal;
    vHeight = local.y;
    vec4 mvPosition = viewMatrix * vec4(world, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const FRAG = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uSunTint;
  varying vec3 vNormalW;
  varying float vHeight;
  #include <fog_pars_fragment>
  void main() {
    float len = length(vNormalW);
    vec3 n = len > 1e-4 ? vNormalW / len : vec3(0.0, -1.0, 0.0);
    float ndl = dot(n, normalize(uSunDir));
    // Sun-facing facets bright and warm, undersides cool lavender-blue.
    float lit = smoothstep(-0.2, 0.6, ndl);
    vec3 shade = vec3(0.50, 0.60, 0.86);
    // Per-facet tone jitter keeps the flat shading readable at a glance.
    float jitter = fract(sin(dot(n, vec3(12.9898, 78.233, 37.719))) * 43758.5453) - 0.5;
    vec3 col = mix(shade, uSunTint * 0.98, lit) * (1.0 + jitter * 0.26);
    col = mix(col, shade * 0.9, clamp(-n.y, 0.0, 1.0) * 0.5);
    col *= 0.94 + 0.06 * smoothstep(-40.0, 40.0, vHeight);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

/**
 * Builds the merged cloud mesh data: `count` clouds of 4–7 stretched
 * icosahedron puffs with flat bottoms, scattered on golden-angle rings.
 * Deterministic (same hash placement as the rest of the mountain).
 */
export function buildCloudLayout(
  count: number,
  baseAltitudeM: number,
  centerX: number,
  centerZ: number,
): { geometry: THREE.BufferGeometry; cloudCount: number } {
  const parts: THREE.BufferGeometry[] = [];
  for (let c = 0; c < count; c++) {
    const angle = c * 2.39996 + hash2(c * 3.1, 7.7) * 0.7;
    const radius = 700 + hash2(c * 7.3, 1.9) * 3000;
    const cx = centerX + Math.sin(angle) * radius;
    const cz = centerZ + Math.cos(angle) * radius;
    const cy = baseAltitudeM + hash2(c * 11.7, 4.2) * 260 + radius * 0.04;
    const yaw = hash2(c * 13.3, 2.8) * Math.PI;
    const size = 90 + hash2(c * 17.9, 6.5) * 110;
    const puffs = 5 + Math.floor(hash2(c * 5.4, 9.1) * 4);
    const cloudParts: THREE.BufferGeometry[] = [];
    for (let p = 0; p < puffs; p++) {
      const geo = new THREE.IcosahedronGeometry(1, 0);
      const s = size * (0.5 + hash2(c * 23.1 + p, 5.5) * 0.7);
      geo.scale(s * 1.2, s * 0.7, s);
      // Flat bottom: everything below the cloud base collapses onto it.
      const pos = geo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) if (pos.getY(i) < -s * 0.18) pos.setY(i, -s * 0.18);
      const px = (hash2(c * 31.7 + p, 3.3) - 0.5) * size * 3.2;
      const pz = (hash2(c * 41.3 + p, 8.8) - 0.5) * size * 1.7;
      geo.translate(px, s * 0.18 + hash2(c * 9.7 + p, 1.1) * size * 0.12, pz);
      cloudParts.push(geo);
    }
    const merged = mergeNonIndexed(cloudParts);
    merged.rotateY(yaw);
    merged.translate(cx, cy, cz);
    // Per-vertex cloud centre (the shader moves/scales each cloud rigidly).
    const centers = new Float32Array(merged.getAttribute('position').count * 3);
    for (let i = 0; i < centers.length; i += 3) {
      centers[i] = cx;
      centers[i + 1] = cy;
      centers[i + 2] = cz;
    }
    merged.setAttribute('aCenter', new THREE.BufferAttribute(centers, 3));
    merged.computeVertexNormals(); // non-indexed → flat facet normals
    parts.push(merged);
    for (const g of cloudParts) g.dispose();
  }
  const geometry = mergeNonIndexed(parts);
  for (const g of parts) g.dispose();
  return { geometry, cloudCount: count };
}

/** Concatenates non-indexed geometries (position + optional aCenter / normal). */
function mergeNonIndexed(list: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0;
  for (const g of list) total += g.getAttribute('position').count;
  const hasCenter = list.every((g) => g.getAttribute('aCenter') !== undefined);
  const positions = new Float32Array(total * 3);
  const centers = hasCenter ? new Float32Array(total * 3) : null;
  const hasNormal = list.every((g) => g.getAttribute('normal') !== undefined);
  const normals = hasNormal ? new Float32Array(total * 3) : null;
  let offset = 0;
  for (const g of list) {
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    positions.set(pos.array as Float32Array, offset * 3);
    if (centers) centers.set(g.getAttribute('aCenter').array as Float32Array, offset * 3);
    if (normals) normals.set(g.getAttribute('normal').array as Float32Array, offset * 3);
    offset += pos.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (centers) out.setAttribute('aCenter', new THREE.BufferAttribute(centers, 3));
  if (normals) out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return out;
}

export interface DriftClouds {
  update(elapsedSec: number): void;
  dispose(): void;
}

/**
 * Adds the cloud mesh. `baseAltitudeM` is the world altitude of the lowest
 * clouds (kept above the summit so the whole run sees them overhead).
 */
export function addDriftClouds(
  scene: THREE.Scene,
  baseAltitudeM: number,
  centerX: number,
  centerZ: number,
): DriftClouds {
  const { geometry } = buildCloudLayout(11, baseAltitudeM, centerX, centerZ);
  const material = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uWind: { value: WIND.clone() },
        uWrap: { value: WRAP_M },
        uSunDir: SUN_UNIFORM,
        uSunTint: SUN_TINT_UNIFORM,
      },
    ]),
    fog: true,
    side: THREE.FrontSide,
  });
  // Share the live objects (THREE.UniformsUtils.merge clones values).
  material.uniforms.uSunDir = SUN_UNIFORM;
  material.uniforms.uSunTint = SUN_TINT_UNIFORM;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'drift-clouds';
  mesh.frustumCulled = false; // vertices are relocated in the shader
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  scene.add(mesh);
  return {
    update(elapsedSec: number): void {
      material.uniforms.uTime!.value = elapsedSec;
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
      mesh.removeFromParent();
    },
  };
}
