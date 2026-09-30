import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash01 } from '../../../simulation/mountain/pinepeak/noise';
import { VILLAGE } from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import { SUN_UNIFORM } from '../../timeOfDay';
import { BUILDING_TYPES, type BuildingType } from './pinepeakVillageTypes';
import {
  chaletFloorH,
  plazaLampPositions,
  WINDOW_DAY_COLOR,
  WINDOW_DUSK_COLOR,
  type VillageBuilding,
} from './pinepeakVillage';
import type { PinePeakLibrary } from './pinepeakLibrary';
import { buildAmbientProps, type AmbientPropVisuals } from './pinepeakAmbientProps';

/**
 * Village ambience on top of the geometry: chimney smoke, the warm glow of the
 * chalet windows toward dusk, and string lights between the plaza lamps. Plus
 * the mount point of the ambient props (café terraces, wildlife…), which need
 * the Blender GLB and so arrive with `applyLibrary`.
 *
 * All of it is cheap and distance-gated: the smoke is ONE Points draw whose
 * animation runs in the vertex shader, the string lights are two draws
 * (wire + bulbs), the glow is a material uniform.
 */

// ---------------------------------------------------------------------------
// chimney smoke
// ---------------------------------------------------------------------------

/**
 * Where each Blender building type's chimney tops out: template-frame x / y as
 * a fraction of the nominal width / depth (Blender −Y is the front) and the
 * height of the cap (village_buildings.chimney). Mirrors that script; a type
 * missing here simply has no smoke.
 */
const CHIMNEYS: Record<BuildingType, ReadonlyArray<readonly [number, number, number]>> = {
  CHALET: [[0.22, 0.2, 12.1]],
  LCHALET: [[0.3, 0.2, 10.3]],
  HOTEL: [
    [-0.3, 0.18, 19.7],
    [0.32, 0.18, 19.7],
  ],
  SHOP: [[0.18, 0.15, 7.4]],
  AFRAME: [[0.18, 0.15, 8.9]],
  STONEHOUSE: [[-0.2, 0.15, 12.1]],
};

/** Share of chimneys that are lit (a village where every stack smokes reads as a factory). */
const SMOKING_SHARE = 0.65;
const PUFFS_PER_CHIMNEY = 5;
/** Smoke puffs fade out by this camera distance (m) — see SMOKE_VERTEX. */
const SMOKE_FADE_END_M = 420;
/**
 * Beyond this from the village centre the smoke is not drawn at all (m): the
 * farthest chimney plus the fade end plus the ~8 m downwind drift. The fade is
 * Euclidean, so past this every puff is already fully transparent.
 */
const SMOKE_VISIBLE_M = VILLAGE.radius + SMOKE_FADE_END_M + 15;
/** Window lights read from further out than the smoke (m). */
const LIGHTS_VISIBLE_M = VILLAGE.radius + 520;

/** World positions of the chimney caps of the village (deterministic). */
export function chimneyTops(village: readonly VillageBuilding[]): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  const v = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  village.forEach((b, i) => {
    const spec = b.spec;
    // Local (three) offsets from the building origin: x across, y up, z back.
    const local: THREE.Vector3[] = [];
    if (spec.type) {
      const n = BUILDING_TYPES[spec.type];
      const sx = spec.width / n.width;
      const sz = spec.depth / n.depth;
      const sy = (sx + sz) / 2;
      for (const [fx, fy, top] of CHIMNEYS[spec.type]) {
        local.push(new THREE.Vector3(fx * n.width * sx, top * sy, -fy * n.depth * sz));
      }
    } else if (spec.kind === 'lodge' || spec.kind === 'chapel') {
      // Procedural chalet (buildChalet): stack beside the ridge, behind centre.
      const wallH = spec.floors * chaletFloorH(spec);
      const rise = spec.width * (spec.kind === 'lodge' ? 0.36 : 0.42);
      local.push(
        new THREE.Vector3(spec.width * 0.22, 1 + wallH + rise * 0.7 + 1.2, -spec.depth * 0.2),
      );
    }
    local.forEach((offset, k) => {
      if (hash01(i, k, 211) > SMOKING_SHARE) return;
      q.setFromAxisAngle(up, spec.yaw);
      v.copy(offset).applyQuaternion(q);
      out.push(new THREE.Vector3(spec.x + v.x, b.baseY + v.y, spec.z + v.z));
    });
  });
  return out;
}

const SMOKE_VERTEX = /* glsl */ `
  attribute vec3 aSeed; // x: chimney phase, y: puff offset in the cycle, z: random
  uniform float uTime;
  uniform float uPx;
  uniform vec2 uWind;
  varying float vAlpha;
  varying float vAge;
  void main() {
    const float LIFE = 8.0;
    float age = fract(uTime / LIFE + aSeed.x + aSeed.y);
    vec3 p = position;
    p.y += age * LIFE * 1.35;
    // Drifts downwind, wobbling a little as it rises.
    p.xz += uWind * age * LIFE * (0.55 + 0.45 * aSeed.z);
    p.x += sin(age * 5.0 + aSeed.z * 40.0) * 0.5 * age;
    p.z += cos(age * 4.0 + aSeed.x * 40.0) * 0.5 * age;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    // Euclidean (not view depth) so the fade does not shift as the camera turns.
    float dist = max(length(mv.xyz), 1.0);
    float size = mix(0.8, 4.2, sqrt(age)) * (0.8 + 0.4 * aSeed.z);
    gl_PointSize = min(size * uPx / dist, 160.0);
    gl_Position = projectionMatrix * mv;
    float fadeIn = smoothstep(0.0, 0.07, age);
    float fadeOut = 1.0 - smoothstep(0.4, 1.0, age);
    float far = 1.0 - smoothstep(260.0, ${SMOKE_FADE_END_M.toFixed(1)}, dist);
    vAlpha = fadeIn * fadeOut * far * 0.5;
    vAge = age;
  }
`;

const SMOKE_FRAGMENT = /* glsl */ `
  uniform vec3 uTint;
  varying float vAlpha;
  varying float vAge;
  void main() {
    // Hexagonal puff: low-poly to match the rest of the mountain.
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float hex = max(abs(p.x) * 0.866 + abs(p.y) * 0.5, abs(p.y));
    float a = (1.0 - smoothstep(0.15, 1.0, hex)) * vAlpha;
    if (a < 0.01) discard;
    vec3 base = mix(vec3(0.95, 0.96, 0.98), vec3(0.74, 0.77, 0.83), vAge);
    gl_FragColor = vec4(base * uTint, a);
  }
`;

interface Smoke {
  points: THREE.Points;
  material: THREE.ShaderMaterial;
  dispose(): void;
}

function buildSmoke(tops: readonly THREE.Vector3[]): Smoke {
  const count = tops.length * PUFFS_PER_CHIMNEY;
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 3);
  tops.forEach((top, c) => {
    const phase = hash01(Math.round(top.x), Math.round(top.z), 223);
    for (let k = 0; k < PUFFS_PER_CHIMNEY; k++) {
      const i = c * PUFFS_PER_CHIMNEY + k;
      positions.set([top.x, top.y, top.z], i * 3);
      seeds.set([phase, k / PUFFS_PER_CHIMNEY, hash01(c, k, 227)], i * 3);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
  // The puffs rise ~11 m and drift ~8 m: pad the bounds so culling never clips them.
  geometry.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(VILLAGE.x, 0, VILLAGE.z),
    VILLAGE.radius + 260,
  );
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPx: { value: 800 },
      uWind: { value: new THREE.Vector2(0.55, -0.2) },
      uTint: { value: new THREE.Color(1, 1, 1) },
    },
    vertexShader: SMOKE_VERTEX,
    fragmentShader: SMOKE_FRAGMENT,
    transparent: true,
    depthWrite: false,
  });
  const points = new THREE.Points(geometry, material);
  points.name = 'pinepeak-chimney-smoke';
  points.frustumCulled = true;
  points.renderOrder = 2;
  // Point size in pixels needs the render target's height: read it per draw.
  points.onBeforeRender = (renderer, _scene, camera) => {
    const target = renderer.getRenderTarget();
    const height = target ? target.height : renderer.getDrawingBufferSize(new THREE.Vector2()).y;
    const fov = (camera as THREE.PerspectiveCamera).fov ?? 60;
    material.uniforms.uPx!.value = (height * 0.5) / Math.tan((fov * Math.PI) / 360);
  };
  return {
    points,
    material,
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// string lights
// ---------------------------------------------------------------------------

/** Lamp-top height above the ground the wire is tied to (m). */
const WIRE_TIE_M = 4.3;
/** Sag of a span as a share of its length (a shallow catenary). */
const SAG_SHARE = 0.055;
const WIRE_SEGMENTS = 12;
const BULBS_PER_SPAN = 9;

interface StringLights {
  group: THREE.Group;
  dispose(): void;
}

/** Thin dark wire (a chain of little boxes) plus warm bulbs, between neighbouring lamps of the plaza ring. */
function buildStringLights(groundY: (x: number, z: number) => number): StringLights {
  const lamps = plazaLampPositions().filter((l) => l.ring === 'inner');
  const wire: THREE.BufferGeometry[] = [];
  const bulbMatrices: THREE.Matrix4[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const point = (
    from: THREE.Vector3,
    to: THREE.Vector3,
    t: number,
    sag: number,
    out: THREE.Vector3,
  ) =>
    out
      .lerpVectors(from, to, t)
      .setY(THREE.MathUtils.lerp(from.y, to.y, t) - sag * 4 * t * (1 - t));
  for (let i = 0; i + 1 < lamps.length; i++) {
    const l0 = lamps[i]!;
    const l1 = lamps[i + 1]!;
    a.set(l0.x, groundY(l0.x, l0.z) + WIRE_TIE_M, l0.z);
    b.set(l1.x, groundY(l1.x, l1.z) + WIRE_TIE_M, l1.z);
    const sag = a.distanceTo(b) * SAG_SHARE;
    for (let s = 0; s < WIRE_SEGMENTS; s++) {
      point(a, b, s / WIRE_SEGMENTS, sag, p);
      point(a, b, (s + 1) / WIRE_SEGMENTS, sag, q);
      const len = p.distanceTo(q);
      const box = new THREE.BoxGeometry(0.05, 0.05, len);
      quat.setFromUnitVectors(new THREE.Vector3(0, 0, 1), q.clone().sub(p).normalize());
      box.applyMatrix4(
        new THREE.Matrix4().compose(
          p.clone().add(q).multiplyScalar(0.5),
          quat,
          new THREE.Vector3(1, 1, 1),
        ),
      );
      box.deleteAttribute('uv');
      wire.push(box);
    }
    for (let k = 0; k < BULBS_PER_SPAN; k++) {
      const t = (k + 0.5) / BULBS_PER_SPAN;
      point(a, b, t, sag, p);
      // The bulb hangs a hand below the wire.
      bulbMatrices.push(new THREE.Matrix4().makeTranslation(p.x, p.y - 0.1, p.z));
    }
  }
  const group = new THREE.Group();
  group.name = 'pinepeak-string-lights';
  const wireGeo = mergeGeometries(wire)!;
  for (const g of wire) g.dispose();
  const wireMat = new THREE.MeshBasicMaterial({ color: 0x1d1a18 });
  group.add(new THREE.Mesh(wireGeo, wireMat));
  const bulbGeo = new THREE.OctahedronGeometry(0.15, 0);
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffd98a });
  const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, bulbMatrices.length);
  bulbMatrices.forEach((m, i) => bulbs.setMatrixAt(i, m));
  bulbs.instanceMatrix.needsUpdate = true;
  bulbs.computeBoundingSphere();
  group.add(bulbs);
  return {
    group,
    dispose() {
      wireGeo.dispose();
      wireMat.dispose();
      bulbGeo.dispose();
      bulbMat.dispose();
      bulbs.dispose();
      group.removeFromParent();
    },
  };
}

// ---------------------------------------------------------------------------
// window glow
// ---------------------------------------------------------------------------

/**
 * Emissive strength of the lit windows in full daylight / at golden hour. At
 * noon a window is unlit glass — a dark pane catching the sky — so the day
 * value is a whisper, not a lamp. The glass colour and roughness follow the
 * same factor: dark and glassy in the sun, warm and soft at dusk.
 */
const GLOW_DAY = 0.04;
const GLOW_DUSK = 1.85;
const ROUGH_DAY = 0.16; // smooth enough to hold a little sky reflection
const ROUGH_DUSK = 0.45;

/** 0 in the high midday sun, 1 with the sun low (golden hour, early morning). */
function duskFactor(): number {
  const y = SUN_UNIFORM.value.y;
  const t = THREE.MathUtils.clamp((0.5 - y) / 0.3, 0, 1);
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------
// composition
// ---------------------------------------------------------------------------

export interface Ambience {
  group: THREE.Group;
  /** Points the glow at the CURRENT village window material (it is rebuilt with the library). */
  bindWindows(material: THREE.MeshStandardMaterial | null): void;
  /** Mounts the GLB-backed ambient props (no-op without ambient-props.glb). */
  applyLibrary(library: PinePeakLibrary): void;
  update(camera: THREE.Camera): void;
  dispose(): void;
}

export function buildAmbience(
  village: readonly VillageBuilding[],
  groundY: (x: number, z: number) => number,
): Ambience {
  const group = new THREE.Group();
  group.name = 'pinepeak-ambience';
  const smoke = buildSmoke(chimneyTops(village));
  group.add(smoke.points);
  const lights = buildStringLights(groundY);
  group.add(lights.group);

  let props: AmbientPropVisuals | null = null;
  let windows: THREE.MeshStandardMaterial | null = null;
  let lastGlow = -1;
  const cam = new THREE.Vector3();

  return {
    group,
    bindWindows(material) {
      windows = material;
      lastGlow = -1;
    },
    applyLibrary(library) {
      if (!library.ambient) return;
      props?.dispose();
      props = buildAmbientProps(library.ambient, groundY);
      group.add(props.group);
    },
    update(camera) {
      const now = performance.now() / 1000;
      camera.getWorldPosition(cam);
      const villageDist = Math.hypot(cam.x - VILLAGE.x, cam.z - VILLAGE.z);
      const smokeOn = villageDist < SMOKE_VISIBLE_M;
      smoke.points.visible = smokeOn;
      lights.group.visible = villageDist < LIGHTS_VISIBLE_M;
      if (smokeOn) smoke.material.uniforms.uTime!.value = now % 3600;
      props?.update(camera, now);
      // Windows glow harder as the sun drops (golden hour / morning presets).
      if (windows) {
        const dusk = duskFactor();
        if (Math.abs(dusk - lastGlow) > 0.005) {
          lastGlow = dusk;
          windows.emissiveIntensity = THREE.MathUtils.lerp(GLOW_DAY, GLOW_DUSK, dusk);
          windows.color.lerpColors(WINDOW_DAY_COLOR, WINDOW_DUSK_COLOR, dusk);
          windows.roughness = THREE.MathUtils.lerp(ROUGH_DAY, ROUGH_DUSK, dusk);
          // The smoke catches the low sun's warmth too.
          (smoke.material.uniforms.uTint!.value as THREE.Color).setRGB(
            1,
            1 - 0.1 * dusk,
            1 - 0.24 * dusk,
          );
        }
      }
    },
    dispose() {
      smoke.dispose();
      lights.dispose();
      props?.dispose();
      group.removeFromParent();
    },
  };
}
