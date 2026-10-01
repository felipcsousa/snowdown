import * as THREE from 'three';
import type { BodyLayer } from './riderBodyDynamics';

/**
 * Model-space bone layer (P22): where the physics-driven body
 * (riderBodyDynamics) lands on the rigged rider. All math here is in the
 * rider's MODEL space (the GLB scene root: nose = +X, chest/toe = +Z,
 * up = +Y) — stance mirroring is already resolved by the time data arrives.
 *
 * Analytic two-bone IK keeps the boots on the bindings while the hips shift
 * and drop, then spine, head and arms go on top. The unmodified mixer pose is restored before the next mixer update:
 * Three caches unchanged track values, so clips alone cannot undo offsets.
 */

/** Skeleton joints the procedural body layer drives (Tripo rig names). */
export interface RiderBones {
  hip: THREE.Object3D;
  waist: THREE.Object3D;
  spine1: THREE.Object3D;
  spine2: THREE.Object3D;
  neck: THREE.Object3D;
  head: THREE.Object3D;
  /** Arm / leg on the nose side (model +X) and on the tail side. */
  armFront: THREE.Object3D;
  armRear: THREE.Object3D;
  legs: Array<{ thigh: THREE.Object3D; calf: THREE.Object3D; foot: THREE.Object3D }>;
}

const BONE_NAMES = [
  'Hip',
  'Waist',
  'Spine01',
  'Spine02',
  'NeckTwist01',
  'Head',
  'L_Upperarm',
  'R_Upperarm',
  'L_Thigh',
  'L_Calf',
  'L_Foot',
  'R_Thigh',
  'R_Calf',
  'R_Foot',
] as const;

/** Upper-body share of the spine layer per bone (Waist → Spine02). */
const SPINE_SPLIT: ReadonlyArray<readonly [keyof RiderBones, number]> = [
  ['waist', 0.3],
  ['spine1', 0.35],
  ['spine2', 0.35],
];

// Scratch for the per-frame bone layer (no allocation in the hot path).
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _q4 = new THREE.Quaternion();
const _q5 = new THREE.Quaternion();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vT = new THREE.Vector3();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

/** Rotation of `node` in the rider's model space (the GLB scene root). */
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

/** Origin of `node` in the rider's model space. */
function modelPos(node: THREE.Object3D, root: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 {
  out.set(0, 0, 0);
  for (let n: THREE.Object3D | null = node; n && n !== root; n = n.parent) {
    out.multiply(n.scale).applyQuaternion(n.quaternion).add(n.position);
  }
  return out;
}

/** Pre-rotates `bone` by the model-space rotation `r` (about its own joint). */
function rotateInModel(bone: THREE.Object3D, root: THREE.Object3D, r: THREE.Quaternion): void {
  const parent = modelQuat(bone.parent ?? root, root, _q1);
  _q2.copy(parent).invert().multiply(r).multiply(parent);
  bone.quaternion.premultiply(_q2);
}

/**
 * Analytic two-bone IK (thigh → calf → foot) in model space: bends the knee
 * in its current plane so the ankle lands on `target`, then restores the
 * foot's model-space rotation (boots stay flat on the deck).
 */
function solveLeg(
  root: THREE.Object3D,
  thigh: THREE.Object3D,
  calf: THREE.Object3D,
  foot: THREE.Object3D,
  target: THREE.Vector3,
  footQ: THREE.Quaternion,
): void {
  const a = modelPos(thigh, root, _vA);
  const b = modelPos(calf, root, _vB);
  const c = modelPos(foot, root, _vC);
  const lab = b.distanceTo(a);
  const lcb = c.distanceTo(b);
  if (lab < 1e-6 || lcb < 1e-6) return;
  const lat = THREE.MathUtils.clamp(
    target.distanceTo(a),
    Math.abs(lab - lcb) + 1e-6,
    lab + lcb - 1e-6,
  );
  const acos = (v: number): number => Math.acos(THREE.MathUtils.clamp(v, -1, 1));
  const ac = _v1.subVectors(c, a).normalize();
  const ab = _v2.subVectors(b, a).normalize();
  const acAb0 = acos(ac.dot(ab));
  const baBc0 = acos(_vT.subVectors(a, b).normalize().dot(_vC.subVectors(c, b).normalize()));
  const acAb1 = acos((lcb * lcb - lab * lab - lat * lat) / (-2 * lab * lat));
  const baBc1 = acos((lat * lat - lab * lab - lcb * lcb) / (-2 * lab * lcb));
  // Bend axis: the knee's current plane (fallback: knees bend toward the chest).
  const axis0 = _vT.crossVectors(ac, ab);
  if (axis0.lengthSq() < 1e-8) axis0.crossVectors(ac, AXIS_Z);
  axis0.normalize();
  const aGR = modelQuat(thigh, root, _q1);
  const bGR = modelQuat(calf, root, _q2);
  // Knee: rotate about the bend axis expressed in each bone's frame.
  _vB.copy(axis0).applyQuaternion(_q3.copy(aGR).invert());
  const r0 = _q4.setFromAxisAngle(_vB, acAb1 - acAb0);
  _vB.copy(axis0).applyQuaternion(_q3.copy(bGR).invert());
  calf.quaternion.multiply(_q3.setFromAxisAngle(_vB, baBc1 - baBc0));
  thigh.quaternion.multiply(r0);
  // Bend first, then swing the resulting ankle direction in model space.
  // Combining the two rotations in the old order drifted off the binding
  // whenever a hip shift took the target out of the original knee plane.
  modelPos(thigh, root, _vA);
  modelPos(foot, root, _vC);
  _v1.subVectors(_vC, _vA).normalize();
  _v2.subVectors(target, _vA).normalize();
  rotateInModel(thigh, root, _q5.setFromUnitVectors(_v1, _v2));
  // Foot keeps its model-space orientation.
  foot.quaternion.copy(modelQuat(calf, root, _q1).invert().multiply(footQ));
}

export class RiderBoneLayer {
  private bones: RiderBones | null = null;
  private root: THREE.Object3D | null = null;
  private basePose: Array<{
    bone: THREE.Object3D;
    position: THREE.Vector3;
    quaternion: THREE.Quaternion;
  }> = [];
  private layered = false;

  /** Undo only our offsets, preserving the mixer's cached baseline. */
  restore(): void {
    if (!this.layered) return;
    for (const pose of this.basePose) {
      pose.bone.position.copy(pose.position);
      pose.bone.quaternion.copy(pose.quaternion);
    }
    this.layered = false;
  }

  private readonly footTargets = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly footQuats = [new THREE.Quaternion(), new THREE.Quaternion()];

  /**
   * Resolves the body-layer joints (front = the side nearer the nose, +X).
   * False when the rig lacks them — clips only, no body layer.
   */
  resolve(byName: Map<string, THREE.Object3D>, root: THREE.Object3D): boolean {
    for (const name of BONE_NAMES) if (!byName.has(name)) return false;
    const get = (n: (typeof BONE_NAMES)[number]): THREE.Object3D => byName.get(n)!;
    const lFront = modelPos(get('L_Foot'), root, _v1).x >= modelPos(get('R_Foot'), root, _v2).x;
    this.layered = false;
    this.basePose = BONE_NAMES.map((name) => ({
      bone: get(name),
      position: new THREE.Vector3(),
      quaternion: new THREE.Quaternion(),
    }));
    this.root = root;
    this.bones = {
      hip: get('Hip'),
      waist: get('Waist'),
      spine1: get('Spine01'),
      spine2: get('Spine02'),
      neck: get('NeckTwist01'),
      head: get('Head'),
      armFront: get(lFront ? 'L_Upperarm' : 'R_Upperarm'),
      armRear: get(lFront ? 'R_Upperarm' : 'L_Upperarm'),
      legs: (['L', 'R'] as const).map((side) => ({
        thigh: get(`${side}_Thigh`),
        calf: get(`${side}_Calf`),
        foot: get(`${side}_Foot`),
      })),
    };
    return true;
  }

  /**
   * Applies the layer on top of the mixer's pose: hips shift and drop, both
   * legs are re-solved by IK so the boots stay planted, then spine, head and
   * arms. `w` is the already-faded layer weight (seat/foot/fall), `toModel`
   * converts metres to model units.
   */
  apply(layer: BodyLayer, w: number, toModel: number): void {
    const bones = this.bones;
    const root = this.root;
    if (!bones || !root || w < 0.001) return;

    for (const pose of this.basePose) {
      pose.position.copy(pose.bone.position);
      pose.quaternion.copy(pose.bone.quaternion);
    }
    this.layered = true;

    // 1. Where the mixer put the boots (IK targets + orientations).
    bones.legs.forEach((leg, i) => {
      modelPos(leg.foot, root, this.footTargets[i]!);
      modelQuat(leg.foot, root, this.footQuats[i]!);
    });

    // 2. Hips: drop (compression), fore/aft and toe/heel weight shift.
    _v1.set(layer.hipNoseM, -layer.compressM, layer.hipToeM).multiplyScalar(w * toModel);
    const hipParent = modelQuat(bones.hip.parent ?? root, root, _q3);
    bones.hip.position.add(_v1.applyQuaternion(hipParent.invert()));

    // 3. Legs soak it: knees bend so the boots stay where they were.
    bones.legs.forEach((leg, i) => {
      solveLeg(root, leg.thigh, leg.calf, leg.foot, this.footTargets[i]!, this.footQuats[i]!);
    });

    // 4. Upper body: twist (about up), fold (over the toes), bend (to nose).
    for (const [key, share] of SPINE_SPLIT) {
      const k = share * w;
      _e.set(layer.fold * k, layer.twist * k, -layer.bend * k, 'YXZ');
      rotateInModel(bones[key] as THREE.Object3D, root, _q3.setFromEuler(_e));
    }
    // 5. Head: look (yaw), level against the bank (roll), nod.
    for (const [bone, share] of [
      [bones.neck, 0.4],
      [bones.head, 0.6],
    ] as const) {
      const k = share * w;
      _e.set(layer.headRoll * k, layer.headYaw * k, -layer.headNod * k, 'YXZ');
      rotateInModel(bone, root, _q3.setFromEuler(_e));
    }
    // 6. Arms: raise away from the body (front toward +X, rear toward −X),
    //    then swing about the vertical (trailing the shoulders / a spin).
    for (const [bone, raise, dir] of [
      [bones.armFront, layer.armFront, 1],
      [bones.armRear, layer.armRear, -1],
    ] as const) {
      _q5.setFromAxisAngle(AXIS_Z, raise * dir * w);
      _q4.setFromAxisAngle(AXIS_Y, layer.armSwing * w);
      rotateInModel(bone, root, _q4.multiply(_q5));
    }
  }
}
