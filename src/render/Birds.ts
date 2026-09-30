import * as THREE from 'three';
import { hash2 } from './mountain/placement';

/**
 * Distant birds (presentation only): a few small flocks of low-poly birds
 * circling slowly high above the valleys. Each bird is four triangles (body,
 * tail, two wings) in ONE merged geometry / one draw call; position, heading
 * and the wing flap are all computed in the vertex shader from per-bird
 * attributes + a time uniform, so the CPU does nothing per frame.
 */

export interface Flock {
  cx: number;
  cy: number;
  cz: number;
  /** Circling radius (m). */
  radius: number;
  birds: number;
  /** +1 / -1: circling direction. */
  turn: number;
}

/** Vertices per bird: body + tail + 2 wings, 3 vertices each. */
export const BIRD_VERTS = 12;

/** Stylised size boost: real birds vanish at flock distance (>500 m). */
const BIRD_SCALE = 3.4;

// Local space: +z forward, x across the wings. `wing` marks the flapping
// tips (sign = side). Sizes in metres (scaled up by BIRD_SCALE so they read at ~1 km).
const BIRD: ReadonlyArray<readonly [number, number, number, number]> = [
  // body
  [0, 0.15, 1.1, 0],
  [-0.28, 0, -0.5, 0],
  [0.28, 0, -0.5, 0],
  // tail
  [0, 0.05, -0.5, 0],
  [-0.4, 0, -1.3, 0],
  [0.4, 0, -1.3, 0],
  // left wing
  [-0.15, 0.05, 0.45, 0],
  [-0.15, 0.05, -0.55, 0],
  [-2.6, 0, -0.35, -1],
  // right wing
  [0.15, 0.05, 0.45, 0],
  [2.6, 0, -0.35, 1],
  [0.15, 0.05, -0.55, 0],
];

const VERT = /* glsl */ `
  attribute vec4 aLocal;  // xyz local vertex, w wing tip side (-1, 0, 1)
  attribute vec4 aFlock;  // cx, cy, cz, radius
  attribute vec4 aBird;   // phase, angular speed (rad/s, signed), flap phase, scale
  uniform float uTime;
  #include <fog_pars_vertex>
  varying float vShade;
  void main() {
    float a = aBird.x + aBird.y * uTime;
    // Circle, heading along the tangent, gentle altitude bob.
    vec3 centre = aFlock.xyz + vec3(cos(a), 0.0, sin(a)) * aFlock.w;
    centre.y += sin(uTime * 0.31 + aBird.z) * 4.0;
    float sgn = aBird.y >= 0.0 ? 1.0 : -1.0;
    vec2 fwd = vec2(-sin(a), cos(a)) * sgn;
    // Flap: tips swing up/down; bank a little into the turn.
    float flap = sin(uTime * 5.2 + aBird.z) * 0.85 + 0.25;
    vec3 p = aLocal.xyz;
    p.y += aLocal.w * aLocal.w * flap * 1.3 + p.x * 0.10 * -sgn;
    // Shrink away when the camera drifts close (a huge silhouette would break the scale).
    p *= aBird.w * smoothstep(120.0, 320.0, distance(centre, cameraPosition));
    // Yaw: local +z -> fwd.
    vec3 w = vec3(p.x * fwd.y + p.z * fwd.x, p.y, -p.x * fwd.x + p.z * fwd.y);
    vShade = 0.7 + 0.3 * clamp(flap * aLocal.w * 0.5 + 0.5, 0.0, 1.0);
    vec4 mvPosition = viewMatrix * vec4(centre + w, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const FRAG = /* glsl */ `
  uniform vec3 uColor;
  varying float vShade;
  #include <fog_pars_fragment>
  void main() {
    gl_FragColor = vec4(uColor * vShade, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

/**
 * Flock placement: flocks spread along the run, well off the piste
 * corridor, flying high above the local ground (and never below
 * `minAltitudeM`, so the summit sees them against the sky, not the slope).
 */
export function planFlocks(
  anchors: ReadonlyArray<{ x: number; z: number }>,
  groundY: (x: number, z: number) => number,
  minAltitudeM: number,
): Flock[] {
  const flocks: Flock[] = [];
  anchors.forEach((a, i) => {
    const side = i % 2 === 0 ? 1 : -1;
    const cx = a.x + side * (300 + hash2(i * 3.3, 1.7) * 140);
    const cz = a.z + (hash2(i * 5.1, 2.9) - 0.5) * 260;
    const ground = groundY(cx, cz);
    flocks.push({
      cx,
      cz,
      cy: Math.max(
        (Number.isFinite(ground) ? ground : 300) + 190 + hash2(i * 7.7, 3.1) * 90,
        minAltitudeM + hash2(i * 6.1, 5.3) * 90,
      ),
      radius: 90 + hash2(i * 9.3, 4.4) * 70,
      birds: 5 + (i % 2),
      turn: side,
    });
  });
  return flocks;
}

/** Merged geometry for all flocks (deterministic; one bird = BIRD_VERTS). */
export function buildBirdGeometry(flocks: readonly Flock[]): THREE.BufferGeometry {
  let total = 0;
  for (const f of flocks) total += f.birds * BIRD_VERTS;
  const local = new Float32Array(total * 4);
  const flock = new Float32Array(total * 4);
  const bird = new Float32Array(total * 4);
  // The shader needs a position attribute for the vertex count / bounds.
  const position = new Float32Array(total * 3);
  let v = 0;
  flocks.forEach((f, fi) => {
    for (let b = 0; b < f.birds; b++) {
      const phase = (b / f.birds) * 1.1 + hash2(fi * 11.3 + b, 6.1) * 0.35;
      const radius = f.radius + (hash2(fi * 5.7 + b, 8.3) - 0.5) * 24;
      const speed = (f.turn * (18 + hash2(fi * 2.9 + b, 1.3) * 4)) / radius; // ~20 m/s
      const flapPhase = hash2(fi * 7.1 + b, 9.9) * 6.283;
      const scale = (0.85 + hash2(fi * 13.7 + b, 2.2) * 0.45) * BIRD_SCALE;
      const dy = (hash2(fi * 3.9 + b, 4.7) - 0.5) * 16;
      for (const vert of BIRD) {
        local.set(vert, v * 4);
        flock.set([f.cx, f.cy + dy, f.cz, radius], v * 4);
        bird.set([phase * 6.283 + fi, speed, flapPhase, scale], v * 4);
        v++;
      }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('aLocal', new THREE.BufferAttribute(local, 4));
  geometry.setAttribute('aFlock', new THREE.BufferAttribute(flock, 4));
  geometry.setAttribute('aBird', new THREE.BufferAttribute(bird, 4));
  return geometry;
}

export interface Birds {
  update(elapsedSec: number): void;
  dispose(): void;
}

export function addBirds(
  scene: THREE.Scene,
  anchors: ReadonlyArray<{ x: number; z: number }>,
  groundY: (x: number, z: number) => number,
  minAltitudeM: number,
): Birds {
  const geometry = buildBirdGeometry(planFlocks(anchors, groundY, minAltitudeM));
  const material = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      { uTime: { value: 0 }, uColor: { value: new THREE.Color(0x1d2230) } },
    ]),
    fog: true,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'birds';
  mesh.frustumCulled = false;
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
