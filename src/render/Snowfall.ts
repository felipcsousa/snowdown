import * as THREE from 'three';
import { SUN_TINT_UNIFORM } from './timeOfDay';

/**
 * Light snowfall (presentation only; off in `#low`): one THREE.Points of a
 * sparse volume that wraps around the camera. Flake positions are computed
 * in the vertex shader from a static seed + time (wind drift, fall speed,
 * per-flake sway), so the CPU does nothing per frame but write two uniforms.
 * The soft round sprite is drawn procedurally in the fragment shader — no
 * texture. World-anchored (not glued to the lens): riding past reads as
 * motion. Depth-tested against the scene, never written.
 */

export const SNOWFALL_COUNT = 1600;
/** Box (m) the flakes live in around the camera. */
const BOX = new THREE.Vector3(70, 34, 70);

const VERT = /* glsl */ `
  attribute vec4 aSeed; // xyz: start in [0,1)^3, w: size/speed variety
  uniform float uTime;
  uniform vec3 uBox;
  uniform vec3 uWind;
  uniform float uFall;
  uniform float uPxPerM; // viewport px per (world m at 1 m distance)
  uniform float uDensity; // 0..1 share of the flakes in the air (weather)
  varying float vAlpha;
  void main() {
    // Which flakes fall today (weather density) is picked by an independent
    // hash of the seed — w stays purely the size/speed variety, so clear
    // weather keeps flakes of every size, not just the smallest and slowest.
    if (fract(aSeed.x * 7919.0) > uDensity) {
      // Not falling today: off screen, nothing to rasterise.
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vAlpha = 0.0;
      return;
    }
    vec3 start = aSeed.xyz * uBox;
    float variety = 0.75 + 0.5 * aSeed.w;
    vec3 drift = vec3(uWind.x, -uFall * variety, uWind.z) * uTime;
    vec3 rel = mod(start + drift - cameraPosition + 0.5 * uBox, uBox) - 0.5 * uBox;
    // Lazy flutter on top of the drift.
    rel.x += sin(uTime * 0.9 + aSeed.x * 40.0) * 0.6;
    rel.z += cos(uTime * 0.7 + aSeed.z * 40.0) * 0.6;
    vec4 mv = viewMatrix * vec4(cameraPosition + rel, 1.0);
    gl_Position = projectionMatrix * mv;
    float d = -mv.z;
    // Flake diameter ~5 cm..9 cm, never below one pixel.
    gl_PointSize = clamp((0.05 + 0.04 * aSeed.w) * uPxPerM / max(d, 0.1), 1.6, 9.0);
    vec3 a = abs(rel) / (0.5 * uBox);
    float edge = 1.0 - smoothstep(0.75, 1.0, max(a.x, max(a.y, a.z)));
    vAlpha = edge * smoothstep(0.8, 3.0, d) * (1.0 - smoothstep(30.0, 60.0, d));
  }
`;

const FRAG = /* glsl */ `
  uniform vec3 uTint;
  varying float vAlpha;
  void main() {
    float r = length(gl_PointCoord - 0.5) * 2.0;
    float a = (1.0 - smoothstep(0.15, 1.0, r)) * vAlpha * 0.85;
    if (a < 0.01) discard;
    gl_FragColor = vec4(uTint, a);
  }
`;

export interface Snowfall {
  update(elapsedSec: number, viewportHeightPx: number, camera: THREE.PerspectiveCamera): void;
  /** Weather: share of the flakes in the air (0..1) and their fall speed (m/s). */
  setWeather(density: number, fallMs: number): void;
  dispose(): void;
}

/** Static seeds (deterministic, mulberry-ish hash): no Math.random. */
export function snowSeeds(count: number): Float32Array {
  const out = new Float32Array(count * 4);
  let s = 0x9e3779b9;
  const next = (): number => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < out.length; i++) out[i] = next();
  return out;
}

export function addSnowfall(scene: THREE.Scene): Snowfall {
  const geometry = new THREE.BufferGeometry();
  // Positions are unused (the shader derives them) but three needs the count.
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array(SNOWFALL_COUNT * 3), 3),
  );
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(snowSeeds(SNOWFALL_COUNT), 4));
  const material = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uTime: { value: 0 },
      uBox: { value: BOX.clone() },
      uWind: { value: new THREE.Vector3(1.6, 0, 0.7) },
      uFall: { value: 1.3 },
      uDensity: { value: 1 },
      uPxPerM: { value: 800 },
      uTint: SUN_TINT_UNIFORM,
    },
    transparent: true,
    depthWrite: false,
    fog: false,
  });
  const points = new THREE.Points(geometry, material);
  points.name = 'snowfall';
  points.frustumCulled = false;
  scene.add(points);
  return {
    update(elapsedSec, viewportHeightPx, camera): void {
      material.uniforms.uTime!.value = elapsedSec;
      // px per metre at 1 m: half the viewport height over tan(fov/2).
      material.uniforms.uPxPerM!.value =
        (viewportHeightPx * 0.5) / Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5);
    },
    setWeather(density, fallMs): void {
      material.uniforms.uDensity!.value = density;
      material.uniforms.uFall!.value = fallMs;
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
      points.removeFromParent();
    },
  };
}
