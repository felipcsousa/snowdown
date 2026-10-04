import { isMobileTier } from '../../quality';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { crowdLodGeometry, crowdLodIndex } from './crowdLod';
import { hash01 } from '../../../simulation/mountain/pinepeak/noise';
import type { Rng } from '../../../simulation/Rng';
import type { BoardSet } from './crowdBoards';
import { cheers } from './crowdIdle';
import { PROP_SCALE } from './pinepeakScale';
import { installJacketRecolour } from '../../objects/jacketRecolour';

/**
 * One member of the crowd: a skinned clone of the player's rider with its own
 * mixer, and the rig they are all cut from (same model, different jackets).
 * Mixers only run near the camera; far figures are hidden.
 */

/** Jacket palette (sRGB): resort crowd. No reds: the player's own jacket is
 *  red-orange, and a twin in the lift line reads as "is that me?". */
export const JACKETS = [
  0x2f6fd6, 0x1f9e7a, 0xe8c12c, 0x8b3fc7, 0xece4d0, 0x2a2f38, 0xf07aa8, 0x3fb3e0,
];
/**
 * The crowd's own looks (public/assets/characters/crowd.glb, built by
 * tools/blender/build_staff.py): generated characters on the rider's
 * skeleton, one skinned mesh each. Every jacket of the palette is one of
 * them (the one nearest its own colours): who a person is — on the piste, in
 * the queue, seated on a chair — is their jacket index. The plain rider in a
 * recoloured jacket only stands in while the GLB has not loaded.
 */
export const LOOK_BY_JACKET: Readonly<Record<number, string>> = {
  0: 'crowd_puffer', // cobalt puffer
  1: 'crowd_beanie', // teal anorak
  2: 'crowd_parka', // yellow and navy parka
  3: 'crowd_retro', // purple one-piece
  4: 'crowd_trapper', // cream shell, brown bibs
  5: 'crowd_hoodie', // dark olive hoodie
  6: 'crowd_braids', // pink jacket, white pants
  7: 'crowd_windbreaker', // sky-blue pullover
};

/** Ski-school red, worn only by the instructors (index past the palette). */
const INSTRUCTOR_COLOR = 0xd21f2b;
export const INSTRUCTOR_JACKET = JACKETS.length;
/** The player is 1.8 m; the crowd is drawn at the uniform stylised scale. */
const RIDER_HEIGHT_M = 1.8 * PROP_SCALE;
/** Animate only inside this radius (m) of the camera. */
export const ANIMATE_RADIUS_M = 450;
/** Hide a person beyond this (m): 10 k-tri skinned clones are not scenery. */
const VISIBLE_RADIUS_M = isMobileTier() ? 180 : 700;
/** People within this radius cast shadows (m). */
const SHADOW_RADIUS_M = 120;
/** Past this a figure draws the simplified mesh (see crowdLod.ts); the gap
 *  to LOD_NEAR_M keeps a figure at the threshold from flickering. */
const LOD_FAR_M = 26;
const LOD_NEAR_M = 21;
/** People within this radius animate every frame; beyond, every other (m). */
const FULL_RATE_RADIUS_M = 70;
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Cache-key stem of the recolour program: the target colour is a uniform, so
 * every jacket of a base material can share one compiled program. What does
 * change the shader text is the texture's own jacket red, which
 * `installJacketRecolour` appends to the key — one program per base red, not
 * one per palette index.
 */
const JACKET_PROGRAM = 'crowd-jacket';

/** A clone of the rider's material wearing one of the crowd's jackets. */
function jacketMaterial(
  base: THREE.MeshStandardMaterial,
  jacket: number,
): THREE.MeshStandardMaterial {
  const m = base.clone();
  m.flatShading = true;
  installJacketRecolour(m, new THREE.Color(jacket), JACKET_PROGRAM);
  return m;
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
export function poseEnvelopes(
  probe: THREE.Object3D,
  clips: ReadonlyArray<THREE.AnimationClip>,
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
    mixer.stopAllAction();
    mixer.clipAction(clip).play();
    for (let i = 0; i <= POSE_SAMPLES; i++) sample((i / POSE_SAMPLES) * clip.duration);
    sampled = true;
  }
  if (!sampled) sample(0);
  mixer.stopAllAction();
  mixer.uncacheRoot(probe);
  // Gaps between samples (fast limbs, random mixer start times): small margin.
  for (const sphere of envelopes) sphere.radius = sphere.radius * 1.12 + 0.08;
  return envelopes;
}

/** Bones a gesture layers over whatever the legs are doing. */
const UPPER_BODY =
  /(Waist|Spine0[12]|NeckTwist0[12]|Head|[LR]_(Clavicle|Upperarm|UpperarmTwist0[12]|Forearm|ForearmTwist0[12]|Hand))\.quaternion$/;

/**
 * A one-shot gesture as an ADDITIVE upper-body layer: the difference to the
 * clip's own first frame (the relaxed standing pose), so it plays over a
 * stander's idle and a strapped-in rider's stance alike without moving a foot.
 */
function gestureLayer(clip: THREE.AnimationClip): THREE.AnimationClip {
  const layer = clip.clone();
  layer.name = `${clip.name}_layer`;
  layer.tracks = layer.tracks.filter((track) => UPPER_BODY.test(track.name));
  return THREE.AnimationUtils.makeClipAdditive(layer, 0, layer);
}

/**
 * The model frozen in one pose as plain geometry (model space): the seated
 * riders on the chairs are instances of it, no skeleton to animate.
 */
function bakePose(
  probe: THREE.Object3D,
  clip: THREE.AnimationClip | null,
  phase: number,
  /** Which skinned mesh of the probe (a template of several characters). */
  meshName?: string,
): BakedPose | null {
  let skinned: THREE.SkinnedMesh | null = null;
  let foot: THREE.Object3D | null = null;
  probe.traverse((o) => {
    if (!skinned && o instanceof THREE.SkinnedMesh && (!meshName || o.name === meshName))
      skinned = o;
    if (o.name === 'L_Foot') foot = o;
  });
  const mesh = skinned as THREE.SkinnedMesh | null;
  if (!mesh) return null;
  const mixer = new THREE.AnimationMixer(probe);
  if (clip) mixer.clipAction(clip).play();
  mixer.setTime((clip?.duration ?? 0) * phase);
  probe.updateMatrixWorld(true);
  const src = mesh.geometry;
  const count = src.attributes.position!.count;
  const positions = new Float32Array(count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld);
    positions[i * 3] = v.x;
    positions[i * 3 + 1] = v.y;
    positions[i * 3 + 2] = v.z;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const uv = src.getAttribute('uv');
  if (uv) geometry.setAttribute('uv', uv.clone());
  // Seated passengers hang overhead on the chairs: always the light index.
  if (src.index) geometry.setIndex(crowdLodIndex(src) ?? src.index.clone());
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  const frontFoot =
    (foot as THREE.Object3D | null)?.getWorldPosition(new THREE.Vector3()) ??
    v.set(0, 0, 0).clone();
  mixer.stopAllAction();
  mixer.uncacheRoot(probe);
  return { geometry, frontFoot };
}

/** Rotation of `node` in the body's model space (the cloned GLB root). */
function modelQuat(
  node: THREE.Object3D,
  root: THREE.Object3D,
  out: THREE.Quaternion,
): THREE.Quaternion {
  out.identity();
  for (let n: THREE.Object3D | null = node; n && n !== root; n = n.parent)
    out.premultiply(n.quaternion);
  return out;
}

const _lookParent = new THREE.Quaternion();
const _lookTurn = new THREE.Quaternion();
const _lookLocal = new THREE.Quaternion();

/** Turns `bone` by `yaw` about the model's vertical, on top of its clip pose. */
function yawInModel(bone: THREE.Object3D, root: THREE.Object3D, yaw: number): void {
  const parent = modelQuat(bone.parent ?? root, root, _lookParent);
  _lookTurn.setFromAxisAngle(UP, yaw);
  _lookLocal.copy(parent).invert().multiply(_lookTurn).multiply(parent);
  bone.quaternion.premultiply(_lookLocal);
}

interface Loop {
  action: THREE.AnimationAction;
  weight: number;
  target: number;
}

/** One skinned person: the clone, its clips and what it shares with nobody. */
export class Figure {
  readonly root = new THREE.Group();
  readonly body: THREE.Object3D;
  readonly meshes: THREE.Mesh[] = [];
  readonly hand: THREE.Object3D | null;
  private readonly mixer: THREE.AnimationMixer;
  private readonly loops = new Map<string, Loop>();
  private readonly gestures = new Map<string, THREE.AnimationAction>();
  private readonly head: THREE.Object3D | null;
  private readonly neck: THREE.Object3D | null;
  private look = 0;
  private pendingDt = 0;
  private readonly headBase = new THREE.Quaternion();
  private readonly neckBase = new THREE.Quaternion();
  private looked = false;
  private shadows = true;
  /** Distance to the camera this frame (m): see `see`. */
  private dist = Infinity;
  /** Drawing the simplified mesh. */
  private lod = false;
  /** A gesture waiting for its cue (s from now; < 0: none). */
  private cue = -1;
  private cued = '';
  /** Seconds since this figure last waved or cheered. */
  quiet = 99;
  /** A template of several characters: the ones this figure is not wearing
   *  (bound to its skeleton, off the scene), and where they hang. */
  private readonly wardrobe = new Map<string, THREE.Mesh>();
  private wardrobeParent: THREE.Object3D | null = null;

  constructor(
    template: THREE.Object3D,
    place: (body: THREE.Object3D) => void,
    /** Worn by every mesh; null keeps the model's own materials. */
    material: THREE.Material | null,
    envelopes: readonly THREE.Sphere[],
    loops: ReadonlyArray<THREE.AnimationClip>,
    gestures: ReadonlyArray<THREE.AnimationClip>,
    /** 0..1: desynchronises this figure's loops from its neighbours'. */
    seed: number,
    private readonly odd: boolean,
    /** A template holding several characters: the meshes this one keeps. */
    keep?: (meshName: string) => boolean,
    /** Where the simplified mesh takes over (m) and gives back. */
    private readonly detail: { far: number; near: number } = { far: LOD_FAR_M, near: LOD_NEAR_M },
  ) {
    this.body = cloneSkinned(template);
    place(this.body);
    const dropped: THREE.Object3D[] = [];
    // SkeletonUtils.clone preserves traverse order, so the envelopes line up
    // with the probe's skinned meshes one by one.
    let skinned = 0;
    let head: THREE.Object3D | null = null;
    let neck: THREE.Object3D | null = null;
    let hand: THREE.Object3D | null = null;
    this.body.traverse((o) => {
      if (o.name === 'Head') head = o;
      else if (o.name === 'NeckTwist01') neck = o;
      else if (o.name === 'R_Hand') hand = o;
      if (!(o instanceof THREE.Mesh)) return;
      // The envelopes follow the template's traverse order, dropped or not.
      const sphere = o instanceof THREE.SkinnedMesh ? envelopes[skinned++] : undefined;
      if (sphere && o instanceof THREE.SkinnedMesh) o.boundingSphere = sphere;
      if (keep && !keep(o.name)) {
        dropped.push(o);
        return;
      }
      if (material) o.material = material;
      o.castShadow = true;
      o.receiveShadow = false;
      this.meshes.push(o);
    });
    for (const o of dropped) {
      this.wardrobeParent = o.parent;
      o.removeFromParent();
      if (o instanceof THREE.Mesh) {
        o.castShadow = true;
        o.receiveShadow = false;
        this.wardrobe.set(o.name, o);
      }
    }
    this.head = head;
    this.neck = neck;
    this.hand = hand;
    this.root.add(this.body);
    this.mixer = new THREE.AnimationMixer(this.body);
    for (const clip of loops) {
      const action = this.mixer.clipAction(clip);
      action.setEffectiveWeight(0);
      action.play();
      action.time = seed * clip.duration;
      this.loops.set(clip.name, { action, weight: 0, target: 0 });
    }
    for (const clip of gestures) {
      const action = this.mixer.clipAction(clip);
      action.setLoop(THREE.LoopOnce, 1);
      this.gestures.set(clip.name.replace(/_layer$/, ''), action);
    }
  }

  /** Plays `clip` alone, at once (no blend): the starting pose. */
  snapTo(clip: string): void {
    for (const [name, loop] of this.loops) {
      loop.target = name === clip ? 1 : 0;
      loop.weight = loop.target;
      loop.action.setEffectiveWeight(loop.weight);
    }
  }

  /** Clears every target: follow with `aim` for the clips that should play. */
  rest(): void {
    for (const loop of this.loops.values()) loop.target = 0;
  }

  aim(clip: string, weight: number): void {
    const loop = this.loops.get(clip);
    if (loop) loop.target = weight;
  }

  /** Playback rate of a loop (1 = as authored). */
  pace(clip: string, rate: number): void {
    const loop = this.loops.get(clip);
    if (loop) loop.action.timeScale = rate;
  }

  /** Holds a loop at a normalised time instead of letting it run. */
  scrub(clip: string, t: number): void {
    const loop = this.loops.get(clip);
    if (!loop) return;
    loop.action.timeScale = 0;
    loop.action.time = t * loop.action.getClip().duration;
  }

  /** A gesture is queued or playing: its layer wants a plain stance under it. */
  get gesturing(): boolean {
    if (this.cue >= 0) return true;
    for (const action of this.gestures.values()) if (action.isRunning()) return true;
    return false;
  }

  /** Queues a one-shot gesture `delay` seconds from now. */
  gesture(name: string, delay = 0): void {
    if (!this.gestures.has(name)) return;
    this.cued = name;
    this.cue = delay;
    this.quiet = 0;
  }

  /** Throws the arms up at a trick of `size` landed `distM` away — if this
   *  figure saw it, has not just cheered, and is the cheering kind today. */
  applaud(size: number, distM: number, rng: Rng): void {
    if (!this.root.visible || this.quiet < 4) return;
    if (!cheers(size, distM, rng.next())) return;
    // Some throw a fist up, some clap.
    this.gesture(rng.next() < 0.5 ? 'cheer' : 'clap', rng.range(0.1, 0.8));
  }

  /** Full mesh up close, the shared simplified index beyond. All-or-nothing:
   * every mesh resolves first, then the figure commits — a mesh the
   * simplifier can't handle must not leave the figure half-swapped with a
   * stale LOD flag (it would retry every frame, forever). */
  private setDetail(full: boolean): void {
    if (full !== this.lod) return;
    if (full) {
      for (const mesh of this.meshes) {
        mesh.geometry =
          (mesh.userData.crowdFull as THREE.BufferGeometry | undefined) ?? mesh.geometry;
      }
      this.lod = false;
      return;
    }
    const resolved: (THREE.BufferGeometry | null)[] = [];
    for (const mesh of this.meshes) {
      const source = (mesh.userData.crowdFull as THREE.BufferGeometry | undefined) ?? mesh.geometry;
      const light = crowdLodGeometry(source);
      if (!light) return; // simplifier still starting: stay full, ask again
      resolved.push(source, light);
    }
    for (let i = 0; i < resolved.length; i += 2) {
      const mesh = this.meshes[i / 2]!;
      mesh.userData.crowdFull = resolved[i];
      mesh.geometry = resolved[i + 1]!;
    }
    this.lod = true;
  }

  /** Changes the jacket (a rider handed over from another figure keeps theirs). */
  setMaterial(material: THREE.Material): void {
    for (const mesh of this.meshes) mesh.material = material;
  }

  /**
   * Becomes another character of its template (a rider handed over from
   * another figure stays the same person). False when the template has no
   * such character: the figure keeps what it wears.
   */
  wear(meshName: string): boolean {
    if (this.meshes.length === 1 && this.meshes[0]!.name === meshName) return true;
    const next = this.wardrobe.get(meshName);
    const parent = this.wardrobeParent;
    if (!next || !parent) return false;
    this.setDetail(true);
    for (const mesh of this.meshes) {
      mesh.removeFromParent();
      this.wardrobe.set(mesh.name, mesh);
    }
    this.wardrobe.delete(meshName);
    next.castShadow = this.shadows;
    parent.add(next);
    this.meshes.length = 0;
    this.meshes.push(next);
    return true;
  }

  /**
   * Tells the figure how far the camera is: hides it beyond the visible
   * radius, drops its shadow beyond the shadow radius. Returns whether it shows.
   */
  see(dist: number): boolean {
    this.dist = dist;
    this.root.visible = dist < VISIBLE_RADIUS_M;
    const shadows = dist < SHADOW_RADIUS_M;
    if (shadows !== this.shadows) {
      this.shadows = shadows;
      for (const mesh of this.meshes) mesh.castShadow = shadows;
    }
    if (this.root.visible)
      this.setDetail(this.lod ? dist < this.detail.near : dist < this.detail.far);
    return this.root.visible;
  }

  /**
   * Blends toward the aimed clips at `blend` per second and advances the
   * mixer — every frame near the camera, every other one further out, not at
   * all beyond the animation radius. `lookAt` (rad, model space) turns the
   * head on top of the clip pose.
   */
  animate(dt: number, frame: number, blend: number, lookAt: number): void {
    this.quiet += dt;
    if (this.dist > ANIMATE_RADIUS_M) {
      this.pendingDt = 0;
      return;
    }
    this.pendingDt += dt;
    if (this.dist >= FULL_RATE_RADIUS_M) {
      if ((frame % 2 === 1) !== this.odd) return;
    }
    const step = this.pendingDt;
    this.pendingDt = 0;
    const k = 1 - Math.exp(-step * blend);
    for (const loop of this.loops.values()) {
      if (loop.weight === loop.target) continue;
      loop.weight += (loop.target - loop.weight) * k;
      if (Math.abs(loop.target - loop.weight) < 0.004) loop.weight = loop.target;
    }
    let total = 0;
    for (const loop of this.loops.values()) total += loop.weight;
    for (const loop of this.loops.values())
      loop.action.setEffectiveWeight(total > 0 ? loop.weight / total : 0);
    if (this.cue >= 0) {
      this.cue -= step;
      if (this.cue < 0) this.gestures.get(this.cued)?.reset().play();
    }
    if (this.looked) {
      this.head?.quaternion.copy(this.headBase);
      this.neck?.quaternion.copy(this.neckBase);
      this.looked = false;
    }
    this.mixer.update(step);
    this.headBase.copy(this.head?.quaternion ?? this.headBase);
    this.neckBase.copy(this.neck?.quaternion ?? this.neckBase);
    this.look += (lookAt - this.look) * (1 - Math.exp(-step * 5));
    if (Math.abs(this.look) > 0.01 && this.head) {
      this.looked = true;
      if (this.neck) yawInModel(this.neck, this.body, this.look * 0.4);
      yawInModel(this.head, this.body, this.look * (this.neck ? 0.6 : 1));
    }
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.body);
  }
}

/** The model frozen in a pose, and where its front boot ended up. */
export interface BakedPose {
  geometry: THREE.BufferGeometry;
  frontFoot: THREE.Vector3;
}

/**
 * What every figure is cut from: the rider GLB measured once (size, culling
 * envelopes), its clips, and one material per jacket colour.
 */
export class CrowdRig {
  readonly materials: THREE.MeshStandardMaterial[];
  /** Feet on the origin, centred, at the crowd's size: a body in its figure. */
  readonly bodyLocal = new THREE.Matrix4();
  private readonly probe: THREE.Object3D;
  private readonly library: Map<string, THREE.AnimationClip>;
  private readonly envelopes: THREE.Sphere[];
  /** The gestures as additive upper-body layers (shared with the staff). */
  readonly gestures: THREE.AnimationClip[];
  private readonly figures: Figure[] = [];
  /** The crowd's own looks, when their GLB loaded: the template holding
   *  them all, the meshes it carries and their culling envelopes. */
  private readonly looks: {
    template: THREE.Object3D;
    probe: THREE.Object3D;
    materials: Map<string, THREE.Material>;
    envelopes: THREE.Sphere[];
  } | null = null;

  /**
   * `clips`: every loop any figure will play (the envelopes cover them).
   * `looks`: the crowd's own characters (see LOOK_BY_JACKET); without them
   * everyone is the rider in a jacket of their own.
   */
  constructor(
    private readonly template: THREE.Object3D,
    clips: readonly string[],
    gestures: readonly string[],
    looks: THREE.Object3D | null = null,
  ) {
    // Template metrics in bind pose (the clones inherit the same bounds).
    this.probe = cloneSkinned(template);
    this.probe.position.set(0, 0, 0);
    this.probe.rotation.set(0, 0, 0);
    this.probe.scale.set(1, 1, 1);
    this.probe.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(this.probe);
    const scale = RIDER_HEIGHT_M / Math.max(box.getSize(new THREE.Vector3()).y, 1e-4);
    this.bodyLocal.compose(
      new THREE.Vector3(
        -(box.min.x + box.max.x) * 0.5 * scale,
        -box.min.y * scale,
        -(box.min.z + box.max.z) * 0.5 * scale,
      ),
      new THREE.Quaternion(),
      new THREE.Vector3(scale, scale, scale),
    );
    let base: THREE.MeshStandardMaterial | null = null;
    this.probe.traverse((o) => {
      if (!base && o instanceof THREE.SkinnedMesh) base = o.material as THREE.MeshStandardMaterial;
    });
    if (!base) throw new Error('pinepeakCrowd: template sem SkinnedMesh');
    this.materials = [...JACKETS, INSTRUCTOR_COLOR].map((c) => jacketMaterial(base!, c));
    this.library = new Map((template.animations ?? []).map((c) => [c.name, c] as const));
    this.gestures = this.clips(gestures).map(gestureLayer);
    // Culling envelopes before anyone is cloned: the probe still stands in
    // bind pose for the metrics above, and the mixer here never touches them.
    this.envelopes = poseEnvelopes(this.probe, this.clips([...clips, ...gestures]));
    if (looks) {
      const probe = cloneSkinned(looks);
      probe.position.set(0, 0, 0);
      probe.rotation.set(0, 0, 0);
      probe.scale.set(1, 1, 1);
      probe.updateWorldMatrix(true, true);
      const materials = new Map<string, THREE.Material>();
      looks.traverse((o) => {
        if (!(o instanceof THREE.SkinnedMesh)) return;
        materials.set(o.name, o.material as THREE.Material);
        // Faceted, like the rider they stand beside (the template's own
        // materials are shared by every clone: set once, here).
        const material = o.material as THREE.MeshStandardMaterial;
        if (!material.flatShading) {
          material.flatShading = true;
          material.needsUpdate = true;
        }
      });
      this.looks = {
        template: looks,
        probe,
        materials,
        envelopes: poseEnvelopes(probe, this.clips([...clips, ...gestures])),
      };
    }
  }

  /** The clips of that name the GLB actually carries (older exports lack some). */
  clips(names: readonly string[]): THREE.AnimationClip[] {
    return names.flatMap((n) => (this.library.has(n) ? [this.library.get(n)!] : []));
  }

  /** First of `names` the GLB carries, else the first name. */
  clip(...names: string[]): string {
    return names.find((n) => this.library.has(n)) ?? names[0]!;
  }

  /** A new figure playing `loops`; `slot` desynchronises it from its neighbours. */
  figure(loops: readonly string[], jacket: number, slot: number): Figure {
    const look = this.look(jacket);
    const looks = look ? this.looks : null;
    const place = (body: THREE.Object3D): void => {
      this.bodyLocal.decompose(body.position, body.quaternion, body.scale);
    };
    const figure = looks
      ? new Figure(
          looks.template,
          place,
          null,
          looks.envelopes,
          this.clips(loops),
          this.gestures,
          hash01(slot, 3, 97),
          slot % 2 === 1,
          (name) => name === look,
        )
      : new Figure(
          this.template,
          place,
          this.jacket(jacket),
          this.envelopes,
          this.clips(loops),
          this.gestures,
          hash01(slot, 3, 97),
          slot % 2 === 1,
        );
    this.figures.push(figure);
    return figure;
  }

  jacket(index: number): THREE.MeshStandardMaterial {
    return this.materials[index % this.materials.length]!;
  }

  /** The character of that jacket, when the crowd's own looks carry it. */
  private look(jacket: number): string | null {
    const look = LOOK_BY_JACKET[jacket];
    return look && this.looks?.materials.has(look) ? look : null;
  }

  /** Gives a figure the look of that jacket: another character of the
   *  crowd's own, or the plain rider's jacket in that colour. */
  dress(figure: Figure, jacket: number): void {
    const look = this.look(jacket);
    if (look && figure.wear(look)) return;
    if (!look) figure.setMaterial(this.jacket(jacket));
  }

  /** How many different people the chairs can carry (see `bake`). */
  get kinds(): number {
    return this.looks ? JACKETS.length : this.materials.length;
  }

  /**
   * The person of jacket `kind` frozen in an authored pose, as plain geometry
   * (model space), and what they wear: the seated passengers are instances.
   */
  bake(clip: string, phase = 0, kind = 0): (BakedPose & { material: THREE.Material }) | null {
    const look = this.look(kind);
    const pose = look
      ? bakePose(this.looks!.probe, this.library.get(clip) ?? null, phase, look)
      : bakePose(this.probe, this.library.get(clip) ?? null, phase);
    if (!pose) return null;
    return { ...pose, material: look ? this.looks!.materials.get(look)! : this.jacket(kind) };
  }

  dispose(): void {
    for (const figure of this.figures) figure.dispose();
    for (const material of this.materials) material.dispose();
  }
}

/** Where the camera is, for everyone who shows, hides or sneaks in by it. */
export class Sight {
  private readonly pos = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();

  aim(camera: THREE.Camera): void {
    camera.getWorldPosition(this.pos);
    camera.getWorldDirection(this.dir);
  }

  /** Ground distance from the camera (m). */
  dist(x: number, z: number): number {
    return Math.hypot(this.pos.x - x, this.pos.z - z);
  }

  /**
   * Can something appear or vanish at (x, z) unnoticed? Beyond `clearM` it
   * can; closer, only behind the camera — and never within `behindM` of it.
   */
  hidden(x: number, z: number, clearM: number, behindM: number): boolean {
    const d = this.dist(x, z);
    if (d > clearM) return true;
    if (d < behindM) return false;
    return (x - this.pos.x) * this.dir.x + (z - this.pos.z) * this.dir.z < 0;
  }
}

/** What the crowd's populations share while they are built and every frame. */
export interface Stage {
  rig: CrowdRig;
  boards: BoardSet;
  sight: Sight;
  rng: Rng;
  groundY(x: number, z: number): number;
  /** Frame counter (far figures animate on alternate frames). */
  frame: number;
  /** Hands out the next board slot: one per figure. */
  slot(): number;
}
