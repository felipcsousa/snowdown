import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash01 } from '../../../simulation/mountain/pinepeak/noise';
import { PROP_SCALE } from './pinepeakScale';

/**
 * Village crowd built from the player's own rider (skinned clones of the
 * character GLB): same model, different jacket colours and boards. Queue
 * riders stand strapped in on their board (`ride` clip, slowed); everyone
 * else stands around (`stand` clip) with their board planted upright in the
 * snow beside them. Mixers only run while the camera is near the village.
 */

export interface CrowdPerson {
  x: number;
  z: number;
  yaw: number;
  /** Strapped in, waiting for the lift (board under the feet). */
  riding: boolean;
  /** Arrival area the person belongs to (distance gating is per zone). */
  zone?: string;
  /** Paces between (x, z) and this point, back and forth (carried-board walk). */
  walk?: { toX: number; toZ: number; speed: number; phase: number };
}

/** Jacket palette (sRGB): resort crowd, the player keeps orange. */
const JACKETS = [0x2f6fd6, 0x1f9e7a, 0xe8c12c, 0x8b3fc7, 0xe3453a, 0x2a2f38, 0xf07aa8, 0x3fb3e0];
const BOARDS = [0x1d2026, 0xd94f2b, 0x2f6fd6, 0xf2f2f2, 0x1f9e7a, 0xe8c12c];
/** The player is 1.8 m; the crowd is drawn at the uniform stylised scale. */
const RIDER_HEIGHT_M = 1.8 * PROP_SCALE;
/** Mid-boot along ankle→toe-base (same calibration as SnowboarderAvatar). */
const BOOT_CENTER_T = 0.73;

/**
 * Board pose under a strapped rider, in the person's local frame: centred on
 * both mid-boots, length along the rear→front foot axis (measured on the
 * posed skeleton, so it follows whatever stance the clip authors).
 */
function boardUnderFeet(
  person: THREE.Object3D,
  body: THREE.Object3D,
): { center: THREE.Vector3; yaw: number } | null {
  const bones = new Map<string, THREE.Object3D>();
  body.traverse((o) => {
    if (/^(L|R)_(Foot|ToeBase)$/.test(o.name)) bones.set(o.name, o);
  });
  person.updateWorldMatrix(true, true);
  const mid: Record<string, THREE.Vector3> = {};
  for (const side of ['L', 'R']) {
    const a = bones.get(`${side}_Foot`);
    const t = bones.get(`${side}_ToeBase`);
    if (!a || !t) return null;
    const ankle = person.worldToLocal(a.getWorldPosition(new THREE.Vector3()));
    const toe = person.worldToLocal(t.getWorldPosition(new THREE.Vector3()));
    mid[side] = ankle.lerp(toe, BOOT_CENTER_T);
  }
  const l = mid.L!;
  const r = mid.R!;
  return {
    center: l.clone().add(r).multiplyScalar(0.5),
    yaw: Math.atan2(-(l.z - r.z), l.x - r.x),
  };
}
/** Animate only inside this radius (m) of the crowd centre. */
const ANIMATE_RADIUS_M = 450;
/** Hide a person beyond this (m): 10 k-tri skinned clones are not scenery. */
const VISIBLE_RADIUS_M = 700;
/** How long a pacing person stands at either end of the path (s). */
const WALK_DWELL_S = 3;
/** People within this radius cast shadows (m). */
const SHADOW_RADIUS_M = 120;
/** People within this radius animate every frame; beyond, every other (m). */
const FULL_RATE_RADIUS_M = 70;

/**
 * Jacket recolour: replaces the texture's red jacket texels (clearly red,
 * saturated) with the target hue, keeping the painted shading (scaled by the
 * texel's own brightness). Everything else — pants, helmet, pack — untouched.
 */
function jacketMaterial(
  base: THREE.MeshStandardMaterial,
  jacket: number,
  key: number,
): THREE.MeshStandardMaterial {
  const m = base.clone();
  m.flatShading = true;
  const target = new THREE.Color(jacket);
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uJacket = { value: target };
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform vec3 uJacket;\nvoid main() {')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec3 c = diffuseColor.rgb;
          float red = step(c.g * 1.8, c.r) * step(c.b * 1.8, c.r) * smoothstep(0.08, 0.2, c.r);
          diffuseColor.rgb = mix(c, clamp(uJacket * (c.r / 0.45), 0.0, 1.0), red);
        }`,
      );
  };
  m.customProgramCacheKey = () => `crowd-jacket-${key}`;
  return m;
}

function boardGeometry(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1.5, 0.05, 0.3);
  g.deleteAttribute('uv');
  return g;
}

/**
 * Blender deck (glTF: length along Z, deck top at y = 0) re-framed for the
 * crowd (length along X, like boardGeometry), split into the tinted top
 * sheet and the untinted rest (base, edges, graphic) — instanceColor would
 * otherwise tint every material of the mesh.
 */
function splitBoard(
  board: THREE.Object3D,
): { top: THREE.BufferGeometry; rest: THREE.BufferGeometry; restMats: THREE.Material[] } | null {
  const toCrowd = new THREE.Matrix4().makeRotationY(Math.PI / 2);
  board.updateWorldMatrix(true, true);
  const rootInv = board.matrixWorld.clone().invert();
  const top: THREE.BufferGeometry[] = [];
  const rest: THREE.BufferGeometry[] = [];
  const restMats: THREE.Material[] = [];
  board.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const local = new THREE.Matrix4().multiplyMatrices(rootInv, o.matrixWorld).premultiply(toCrowd);
    const mats: THREE.Material[] = Array.isArray(o.material) ? o.material : [o.material];
    const groups = o.geometry.groups.length
      ? o.geometry.groups
      : [{ start: 0, count: Infinity, materialIndex: 0 }];
    for (const g of groups) {
      const mat = mats[g.materialIndex ?? 0]!;
      const part = extractGroup(o.geometry, g.start, g.count).applyMatrix4(local);
      if (mat.name === 'B_TOP') top.push(part);
      else {
        rest.push(part);
        restMats.push(mat);
      }
    }
  });
  if (top.length === 0 || rest.length === 0) return null;
  const topGeo = mergeGeometries(top);
  const restGeo = mergeGeometries(rest, true);
  for (const g of [...top, ...rest]) g.dispose();
  if (!topGeo || !restGeo) return null;
  return { top: topGeo, rest: restGeo, restMats };
}

/** Non-indexed copy of one draw range (position + normal only). */
function extractGroup(
  src: THREE.BufferGeometry,
  start: number,
  count: number,
): THREE.BufferGeometry {
  const flat = src.index ? src.toNonIndexed() : src.clone();
  const end = Math.min(start + count, flat.getAttribute('position').count);
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal'] as const) {
    const attr = flat.getAttribute(name) as THREE.BufferAttribute | undefined;
    if (!attr) continue;
    const arr = (attr.array as Float32Array).slice(start * 3, end * 3);
    out.setAttribute(name, new THREE.BufferAttribute(arr, 3));
  }
  if (!out.getAttribute('normal')) out.computeVertexNormals();
  flat.dispose();
  return out;
}

/** Poses sampled per clip for the culling envelope (bind, mid, end…). */
const POSE_SAMPLES = 12;

/**
 * Culling envelope per SkinnedMesh (traverse order), in mesh-local space:
 * the union over sampled poses of every clip the crowd plays. Skinned
 * vertices leave the bind-pose geometry sphere as soon as a mixer plays —
 * the reason frustumCulled used to be off (people vanished at the screen
 * edge) — so each clone tests against this envelope instead. One sphere per
 * mesh shared by all clones is safe: the frustum copies it out before
 * transforming by matrixWorld, it never mutates it.
 */
function poseEnvelopes(
  probe: THREE.Object3D,
  clips: ReadonlyArray<THREE.AnimationClip | null>,
): THREE.Sphere[] {
  const skinneds: THREE.SkinnedMesh[] = [];
  probe.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh) skinneds.push(o);
  });
  const envelopes = skinneds.map(() => {
    const sphere = new THREE.Sphere();
    sphere.makeEmpty();
    return sphere;
  });
  const mixer = new THREE.AnimationMixer(probe);
  const vertex = new THREE.Vector3();
  const sample = (time: number): void => {
    mixer.setTime(time);
    probe.updateMatrixWorld(true);
    skinneds.forEach((mesh, i) => {
      const sphere = envelopes[i]!;
      const count = mesh.geometry.attributes.position!.count;
      const stride = Math.max(1, Math.ceil(count / 800));
      for (let vi = 0; vi < count; vi += stride) {
        mesh.getVertexPosition(vi, vertex);
        sphere.expandByPoint(vertex);
      }
    });
  };
  let sampled = false;
  for (const clip of clips) {
    if (!clip) continue;
    mixer.stopAllAction();
    mixer.clipAction(clip).play();
    for (let i = 0; i <= POSE_SAMPLES; i++) sample((i / POSE_SAMPLES) * clip.duration);
    sampled = true;
  }
  if (!sampled) sample(0);
  // Gaps between samples (fast limbs, random mixer start times): small margin.
  for (const sphere of envelopes) sphere.radius = sphere.radius * 1.12 + 0.08;
  return envelopes;
}

export interface CrowdVisuals {
  group: THREE.Group;
  update(camera: THREE.Camera): void;
  /** Swaps the placeholder slabs for the Blender deck (same poses/colours). */
  setBoardModel(board: THREE.Object3D): void;
  dispose(): void;
}

export function buildCrowd(
  template: THREE.Object3D,
  people: readonly CrowdPerson[],
  groundY: (x: number, z: number) => number,
): CrowdVisuals {
  const group = new THREE.Group();
  group.name = 'pinepeak-crowd';
  const disposables: Array<{ dispose(): void }> = [];

  // Template metrics in bind pose (the clone inherits the same bounds).
  const probe = cloneSkinned(template);
  probe.position.set(0, 0, 0);
  probe.rotation.set(0, 0, 0);
  probe.scale.set(1, 1, 1);
  probe.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(probe);
  const size = box.getSize(new THREE.Vector3());
  const scale = RIDER_HEIGHT_M / Math.max(size.y, 1e-4);
  let baseMaterial: THREE.MeshStandardMaterial | null = null;
  probe.traverse((o) => {
    if (!baseMaterial && o instanceof THREE.SkinnedMesh)
      baseMaterial = o.material as THREE.MeshStandardMaterial;
  });
  if (!baseMaterial) throw new Error('pinepeakCrowd: template sem SkinnedMesh');
  const materials = JACKETS.map((c, i) => jacketMaterial(baseMaterial!, c, i));
  disposables.push(...materials);

  const clips = template.animations ?? [];
  const standClip = clips.find((c) => c.name === 'stand') ?? null;
  const rideClip = clips.find((c) => c.name === 'ride') ?? null;
  const walkClip = clips.find((c) => c.name === 'walk_carry') ?? standClip;
  // Culling envelopes before the people loop: the probe still stands in
  // bind pose for the metrics above, and the mixer here never touches it.
  const envelopes = poseEnvelopes(probe, [standClip, rideClip, walkClip]);

  const mixers: THREE.AnimationMixer[] = [];
  /** Per person: root, its meshes (shadow toggle) and mixer (if any). */
  const members: Array<{
    root: THREE.Object3D;
    meshes: THREE.Mesh[];
    mixer: THREE.AnimationMixer | null;
    odd: boolean;
    /** A pacing person: the path and its speed (m/s). */
    walk: {
      ax: number;
      az: number;
      bx: number;
      bz: number;
      len: number;
      speed: number;
      phase: number;
    } | null;
  }> = [];
  const boardGeo = boardGeometry();
  const boardMat = new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.2 });
  const boards = new THREE.InstancedMesh(boardGeo, boardMat, people.length);
  disposables.push(boardGeo, boardMat);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const tint = new THREE.Color();
  const boardScale = new THREE.Vector3(PROP_SCALE, PROP_SCALE, PROP_SCALE);
  const noBoard = new THREE.Vector3(0, 0, 0);

  people.forEach((p, i) => {
    const h = hash01(Math.round(p.x * 10), Math.round(p.z * 10), 97);
    const y = groundY(p.x, p.z);

    // Person frame: the rider model faces +Z; a strapped rider stands across
    // the board (board along local X), like the player's avatar.
    const person = new THREE.Group();
    person.position.set(p.x, y + (p.riding ? 0.05 : 0), p.z);
    person.rotation.y = p.yaw;
    const body = cloneSkinned(template);
    body.scale.setScalar(scale);
    body.position.set(
      -(box.min.x + box.max.x) * 0.5 * scale,
      -box.min.y * scale,
      -(box.min.z + box.max.z) * 0.5 * scale,
    );
    const material = materials[Math.floor(h * materials.length) % materials.length]!;
    // SkeletonUtils.clone preserves traverse order, so the envelopes line up
    // with the probe's skinned meshes one by one.
    let skinned = 0;
    body.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.material = material;
      o.castShadow = true;
      o.receiveShadow = false;
      if (o instanceof THREE.SkinnedMesh) {
        const sphere = envelopes[skinned++];
        if (sphere) o.boundingSphere = sphere;
      }
    });
    person.add(body);
    group.add(person);
    const meshes: THREE.Mesh[] = [];
    body.traverse((o) => {
      if (o instanceof THREE.Mesh) meshes.push(o);
    });
    const member = {
      root: person,
      meshes,
      mixer: null as THREE.AnimationMixer | null,
      odd: i % 2 === 1,
      walk: p.walk
        ? {
            ax: p.x,
            az: p.z,
            bx: p.walk.toX,
            bz: p.walk.toZ,
            len: Math.hypot(p.walk.toX - p.x, p.walk.toZ - p.z),
            speed: p.walk.speed,
            phase: p.walk.phase,
          }
        : null,
    };
    members.push(member);

    const clip = p.walk ? walkClip : p.riding ? rideClip : standClip;
    if (clip) {
      const mixer = new THREE.AnimationMixer(body);
      const action = mixer.clipAction(clip);
      action.timeScale = p.walk
        ? 0.9 + p.walk.speed * 0.25
        : p.riding
          ? 0.35 + h * 0.2
          : 0.8 + h * 0.4;
      action.play();
      mixer.setTime(h * clip.duration);
      mixers.push(mixer);
      member.mixer = mixer;
    }

    // Board: under the boots (riding) or planted upright beside them.
    const under = p.riding ? boardUnderFeet(person, body) : null;
    if (under) {
      const local = new THREE.Vector3(under.center.x, -0.025, under.center.z);
      m.compose(
        local.applyEuler(person.rotation).add(person.position),
        q.setFromEuler(new THREE.Euler(0, p.yaw + under.yaw, 0)),
        boardScale,
      );
    } else {
      const side = h > 0.5 ? 1 : -1;
      const off = new THREE.Vector3(side * 0.55, 0.72, -0.15)
        .multiplyScalar(PROP_SCALE)
        .applyEuler(person.rotation);
      q.setFromEuler(new THREE.Euler(0, p.yaw + 0.3 * side, Math.PI / 2 - 0.12 * side, 'YXZ'));
      // A pacer carries the board in hand (the walk clip): no planted one.
      m.compose(new THREE.Vector3(p.x, y, p.z).add(off), q, p.walk ? noBoard : boardScale);
    }
    boards.setMatrixAt(i, m);
    boards.setColorAt(i, tint.setHex(BOARDS[Math.floor(hash01(i, 7, 101) * BOARDS.length)]!));
  });
  boards.castShadow = true;
  boards.instanceMatrix.needsUpdate = true;
  if (boards.instanceColor) boards.instanceColor.needsUpdate = true;
  boards.computeBoundingSphere();
  group.add(boards);
  let modelBoards: THREE.InstancedMesh[] = [];

  let last = performance.now();
  let frame = 0;
  return {
    group,
    update(camera) {
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      // Near people cast shadows and animate every frame; farther ones skip
      // the shadow pass and tick at half rate (alternating halves). Each
      // arrival area's people appear and vanish on their own distance.
      frame++;
      const now01 = now / 1000;
      for (const m of members) {
        const dm = Math.hypot(
          camera.position.x - m.root.position.x,
          camera.position.z - m.root.position.z,
        );
        m.root.visible = dm < VISIBLE_RADIUS_M;
        if (dm > ANIMATE_RADIUS_M) continue;
        if (m.walk) {
          const w = m.walk;
          const leg = w.len / w.speed + WALK_DWELL_S;
          const t = (now01 + w.phase * leg * 2) % (leg * 2);
          const forward = t < leg;
          const u = Math.min(1, ((forward ? t : t - leg) * w.speed) / w.len);
          const f = forward ? u : 1 - u;
          const x = w.ax + (w.bx - w.ax) * f;
          const z = w.az + (w.bz - w.az) * f;
          m.root.position.set(x, groundY(x, z), z);
          m.root.rotation.y = Math.atan2(w.bx - w.ax, w.bz - w.az) + (forward ? 0 : Math.PI);
          // Standing at either end: hold the pose instead of walking in place.
          m.mixer?.update(u >= 1 ? 0 : dt);
          continue;
        }
        const near = dm < SHADOW_RADIUS_M;
        if (near !== m.meshes[0]?.castShadow) for (const mesh of m.meshes) mesh.castShadow = near;
        if (!m.mixer) continue;
        if (dm < FULL_RATE_RADIUS_M) m.mixer.update(dt);
        else if ((frame % 2 === 1) === m.odd) m.mixer.update(dt * 2);
      }
    },
    setBoardModel(board) {
      if (modelBoards.length > 0 || people.length === 0) return;
      const split = splitBoard(board);
      if (!split) return;
      const topMat = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.1 });
      disposables.push(split.top, split.rest, topMat);
      const top = new THREE.InstancedMesh(split.top, topMat, people.length);
      const rest = new THREE.InstancedMesh(split.rest, split.restMats, people.length);
      for (let i = 0; i < people.length; i++) {
        boards.getMatrixAt(i, m);
        // slab top sat at +0.025 above its centre; the deck top is its origin
        m.multiply(new THREE.Matrix4().makeTranslation(0, 0.025, 0));
        top.setMatrixAt(i, m);
        rest.setMatrixAt(i, m);
        boards.getColorAt(i, tint);
        top.setColorAt(i, tint);
      }
      for (const mesh of [top, rest]) {
        mesh.castShadow = true;
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
        group.add(mesh);
      }
      if (top.instanceColor) top.instanceColor.needsUpdate = true;
      boards.visible = false;
      modelBoards = [top, rest];
    },
    dispose() {
      for (const mixer of mixers) mixer.stopAllAction();
      for (const d of disposables) d.dispose();
      for (const mesh of modelBoards) mesh.dispose();
      boards.dispose();
      group.removeFromParent();
    },
  };
}
