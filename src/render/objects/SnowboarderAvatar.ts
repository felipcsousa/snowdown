import * as THREE from 'three';
import type { Vec3 } from '../../simulation/state/Vec3';
import { cross } from '../../simulation/physics/snowboardMath';
import { disposeObject3D } from '../disposeObject3D';
import { bodyEdgeSign, bodyYawSign, type Stance } from '../stance';
import {
  RIDER_CLIPS,
  clipBlendRate,
  riderAnimTargets,
  type RiderAnimInput,
  type RiderClip,
} from './riderAnimation';
import { RiderBodyDynamics, noise1, type BodyLayer } from './riderBodyDynamics';

/**
 * Snowboarder avatar. Preferred body: the rigged rider with the Blender clip
 * library (`attachSkinnedModel` + `setAnimState`, see riderAnimation.ts);
 * fallbacks: a rigid GLB posed by CPU morphs (`attachModel`), then the
 * primitive-built rider kept until (and in case) an asset loads. The root sits at the physics body center and the whole group is
 * oriented by the board frame (X=right, Y=up, Z=−forward). Lean is a purely
 * visual banking hint driven by steering intent. A dark board with an orange
 * tip is always kept under the model (the GLB ships none).
 */

/** Rider total height the GLB is auto-scaled to (bounding box, metres). */
const RIDER_HEIGHT_M = 1.8;
/** Board-top height in rig space — where the model's feet are planted. */
const FEET_Y = -0.7125;
/** Deck-top height of the Blender board above its own origin (m). */
const BOARD_TOP_Y = 0.014;
/** Board held at the side on foot: below the grip hand, toward the rider's
 *  outside (rig), rotated so the deck plane is vertical. */
const CARRY_OFFSET = new THREE.Vector3(0, -0.15, 0);
const CARRY_AXIS = new THREE.Vector3(0, 0, 1);
/** Dangling on the chair: nose-down pitch about the rig's lateral axis. */
const DANGLE_AXIS = new THREE.Vector3(1, 0, 0);
/**
 * Carve stance: the rigid GLB faces +Z; yawing ≈½π+ puts the chest across the
 * board (toward the +X rail, twisted slightly down-slope) so the chase camera
 * reads backpack-first like the target imagery.
 */
const MODEL_YAW = Math.PI / 2 + 0.35;
/**
 * Skinned rider yaw: the animation library (tools/blender/animate_rider.py)
 * authors the stance itself — boots along the board, shoulders opened toward
 * the nose — so the wrapper only turns model +Z (chest) onto the toe rail.
 */
const SKINNED_YAW = Math.PI / 2;
/** Chairlift seat (skinned rider): faces −Z (travel); the `seated` clip folds
 *  the legs and drops the hips, the wrapper only fits them onto the seat. */
const SEAT_YAW = Math.PI;
const SEAT_DROP = 0.26;
/** Sits forward on the seat: a backpack must clear the backrest (P17). */
const SEAT_BACK = -0.1;
/** Half-length of the Blender deck along its Z axis (m) — flex profile. */
const BOARD_HALF_LEN = 0.775;
/** Upper-body share of the spine layer per bone (Waist → Spine02). */
const SPINE_SPLIT: ReadonlyArray<readonly [keyof RiderBones, number]> = [
  ['waist', 0.3],
  ['spine1', 0.35],
  ['spine2', 0.35],
];
/** Boot centre along the ankle→toe-base direction (heel behind the ankle,
 *  toe tip past the toe base): 0.73 lands mid-boot on the Tripo rig. */
const BOOT_CENTER_T = 0.73;

/**
 * T-pose → stance warp (model space, height = 1): vertices beyond the shoulder
 * pivot swing down around it, outer vertices most, so the rigid mesh reads as
 * arms relaxed at the sides. Calibrated on the Tripo rider (arms ±0.43).
 */
const ARM_PIVOT_X = 0.15;
const ARM_PIVOT_Y = 0.78;
const ARM_SPAN = 0.3;
const ARM_DROP_RAD = 1.0;

const JACKET = 0xf26b25;
const JACKET_DARK = 0xd95a1c;
const PANTS = 0x2c3036;
const DARK = 0x1e2126;
const SKIN = 0xc99169;

/** Skeleton joints the procedural body layer drives (Tripo rig names). */
interface RiderBones {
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
  'Hip', 'Waist', 'Spine01', 'Spine02', 'NeckTwist01', 'Head', 'L_Upperarm', 'R_Upperarm',
  'L_Thigh', 'L_Calf', 'L_Foot', 'R_Thigh', 'R_Calf', 'R_Foot',
] as const;

// Scratch for the per-frame bone layer (no allocation in the hot path).
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _q4 = new THREE.Quaternion();
const _q5 = new THREE.Quaternion();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vT = new THREE.Vector3();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

/** Rotation of `node` in the rider's model space (the GLB scene root). */
function modelQuat(node: THREE.Object3D, root: THREE.Object3D, out: THREE.Quaternion): THREE.Quaternion {
  out.identity();
  for (let n: THREE.Object3D | null = node; n && n !== root; n = n.parent) out.premultiply(n.quaternion);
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
  const lat = THREE.MathUtils.clamp(target.distanceTo(a), 0.01, lab + lcb - 1e-3);
  const acos = (v: number): number => Math.acos(THREE.MathUtils.clamp(v, -1, 1));
  const ac = _v1.subVectors(c, a).normalize();
  const ab = _v2.subVectors(b, a).normalize();
  const at = _v3.subVectors(target, a).normalize();
  const acAb0 = acos(ac.dot(ab));
  const baBc0 = acos(_vT.subVectors(a, b).normalize().dot(_vC.subVectors(c, b).normalize()));
  const acAt0 = acos(ac.dot(at));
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
  // Swing the whole leg onto the target.
  const axis1 = _vC.crossVectors(ac, at);
  if (axis1.lengthSq() > 1e-10) {
    axis1.normalize().applyQuaternion(_q3.copy(aGR).invert());
    r0.multiply(_q3.setFromAxisAngle(axis1, acAt0));
  }
  thigh.quaternion.multiply(r0);
  // Foot keeps its model-space orientation.
  foot.quaternion.copy(modelQuat(calf, root, _q1).invert().multiply(footQ));
}

export class SnowboarderAvatar {
  readonly object: THREE.Group;
  /** Board-tail anchor (world position sampled for the carve spray). */
  readonly sprayAnchor: THREE.Object3D;

  private readonly leanGroup: THREE.Group;
  /** Board + bindings — kept regardless of which body is displayed. */
  private readonly rig: THREE.Group;
  /** Primitive body (fallback display until the GLB is attached). */
  private readonly bodyGroup = new THREE.Group();
  /** Rig footwear — disposed when the GLB rider (with its own boots) lands. */
  private readonly bindings: THREE.Mesh[] = [];
  private readonly boots: THREE.Mesh[] = [];
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpBack = new THREE.Vector3();
  private readonly basis = new THREE.Matrix4();
  private readonly worldScratch = new THREE.Vector3();
  private mixer: THREE.AnimationMixer | null = null;
  /** Clip library actions (skinned rider), keyed by clip name. */
  private readonly clipActions = new Map<RiderClip, THREE.AnimationAction>();
  private animInput: RiderAnimInput | null = null;
  // All body meshes share two GPU morph weights: no vertex/mesh walk per frame.
  // GLB-authored pose targets (pose_carve/brake/skate) are appended after these
  // two and driven from setPose via poseIndices (present only when the rider
  // GLB ships the pose library).
  private readonly carveInfluences = [0, 0];
  private readonly poseIndices: Partial<Record<'carve' | 'brake' | 'skate', number>> = {};
  /** Chairlift seat pose (0..1, eased) — skinned rider only. */
  private seatedTarget = 0;
  private seated = 0;
  private skinnedWrapper: THREE.Group | null = null;
  /** Board + bindings (one unit: swapped for the Blender board, carried on foot). */
  readonly boardGroup = new THREE.Group();
  /** Mid-boot of the front / rear foot, relative to the board centre (rig). */
  private bootCentres: { front: THREE.Vector3; rear: THREE.Vector3 } | null = null;
  private boardTemplate: { board: THREE.Object3D; binding: THREE.Object3D } | null = null;
  private onFoot = false;
  private onFootBlend = 0;
  /** Hand bone that carries the board on foot. */
  private carryHand: THREE.Object3D | null = null;
  private leftFoot: THREE.Object3D | null = null;
  private rightFoot: THREE.Object3D | null = null;
  private readonly carryScratch = new THREE.Vector3();
  private readonly carryQ = new THREE.Quaternion();
  private readonly carryDeck = new THREE.Vector3();
  /** Uniform scale of the skinned rider (goofy mirrors its chest axis). */
  private skinnedScale = 1;
  private stance: Stance = 'regular';
  /** Rendered turned 180° over the (symmetric) board: riding tail-first. */
  private switchRiding = false;
  /** Rig-space shift that centres both boots on the deck (measured once on
   *  the first animated frame — the bbox centre is skewed by the backpack). */
  private footOffset: THREE.Vector3 | null = null;
  private readonly poseValues = { carve: 0, brake: 0, skate: 0 };
  /** Physics-driven body layer over the clip mix (riderBodyDynamics.ts). */
  private readonly body = new RiderBodyDynamics(7);
  private bodyLayer: BodyLayer | null = null;
  private bones: RiderBones | null = null;
  private modelRoot: THREE.Object3D | null = null;
  /** Visual bank from setPose (rad, + = top toward −X rail). */
  private leanRad = 0;
  private clipTime = 0;
  private readonly smoothedWeights = new Map<RiderClip, number>();
  private readonly footTargets = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly footQuats = [new THREE.Quaternion(), new THREE.Quaternion()];
  /** Deck flex uniforms (shared by the player's cloned deck materials). */
  private readonly flexUniforms = {
    uFlex: { value: 0 },
    uFlexBias: { value: 0 },
    uTwist: { value: 0 },
  };
  private lastPoseMs = 0;
  /**
   * Pose-morph strength: the GLB deltas are authored on the Blender-side
   * stance (arms pre-folded), which the runtime base matches when attached
   * with `preStanced`. 0.6 reads as a clear carve crouch without detaching
   * the rider from the board.
   */
  // r38: 0.6 -> 0.9 — deep carve/brake pose reads at chase distance like the
// reference rider's aggressive stance.
  private static readonly POSE_MORPH_STRENGTH = 0.9;

  constructor() {
    const root = new THREE.Group();
    this.leanGroup = new THREE.Group();
    root.add(this.leanGroup);
    this.rig = new THREE.Group();
    this.leanGroup.add(this.rig);
    this.leanGroup.add(this.bodyGroup);

    const jacketMat = new THREE.MeshStandardMaterial({ color: JACKET, roughness: 0.62 });
    const jacketDarkMat = new THREE.MeshStandardMaterial({ color: JACKET_DARK, roughness: 0.65 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: PANTS, roughness: 0.72 });
    const darkMat = new THREE.MeshStandardMaterial({ color: DARK, roughness: 0.55 });
    // Body-only materials (the primitive body is disposed when the GLB rider
    // attaches — nothing it uses may be shared with the kept board rig).
    const gloveMat = new THREE.MeshStandardMaterial({ color: DARK, roughness: 0.55 });
    const packMat = new THREE.MeshStandardMaterial({ color: DARK, roughness: 0.55 });
    const skinMat = new THREE.MeshStandardMaterial({ color: SKIN, roughness: 0.7 });
    const boardMat = new THREE.MeshStandardMaterial({
      color: 0x1d2026,
      roughness: 0.35,
      metalness: 0.25,
    });
    const boardGraphicMat = new THREE.MeshStandardMaterial({ color: 0xd94f2b, roughness: 0.45 });

    // --- board (procedural stand-in until the Blender board arrives) --------
    this.rig.add(this.boardGroup);
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.055, 1.5), boardMat);
    board.position.y = -0.74;
    board.castShadow = true;
    this.boardGroup.add(board);
    // full-length orange deck inlay (the target's board reads orange-on-dark)
    const deckInlay = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.014, 1.42), boardGraphicMat);
    deckInlay.position.y = -0.718;
    this.boardGroup.add(deckInlay);
    // tail graphic (faces the chase camera)
    const tailGraphic = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.058, 0.42), boardGraphicMat);
    tailGraphic.position.set(0, -0.737, 0.5);
    tailGraphic.rotation.x = -0.06;
    this.boardGroup.add(tailGraphic);
    const noseGraphic = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.058, 0.3), boardGraphicMat);
    noseGraphic.position.set(0, -0.737, -0.56);
    noseGraphic.rotation.x = 0.06;
    this.boardGroup.add(noseGraphic);
    // raised tip + tail
    for (const [z, rot] of [
      [-0.78, 0.22],
      [0.78, -0.22],
    ] as const) {
      const tip = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.16), boardMat);
      tip.position.set(0, -0.72, z);
      tip.rotation.x = rot;
      this.boardGroup.add(tip);
    }

    // --- bindings + boots (removed once the GLB rider — shod — attaches) -----
    for (const z of [-0.17, 0.18]) {
      const binding = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.07, 0.26), darkMat);
      binding.position.set(0, -0.685, z);
      binding.castShadow = true;
      this.rig.add(binding);
      this.bindings.push(binding);
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.2, 0.29), darkMat);
      boot.position.set(0, -0.57, z);
      boot.rotation.y = z < 0 ? 0.2 : -0.12;
      boot.castShadow = true;
      this.rig.add(boot);
      this.boots.push(boot);
    }

    // --- primitive body (fallback until the GLB rider is attached) -----------
    const body = this.bodyGroup;
    // legs: bent knees, feet planted across the board
    // hip anchors at ±0.1 x; ankles follow the boots
    this.buildLeg(body, pantsMat, -0.1, -0.3, 0.2);
    this.buildLeg(body, pantsMat, 0.1, 0.32, -0.14);

    // --- hips -----------------------------------------------------------------
    const hips = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.16, 4, 10), pantsMat);
    hips.scale.set(1.3, 1, 0.95);
    hips.position.set(0, -0.04, 0.02);
    hips.rotation.x = 0.3;
    hips.castShadow = true;
    body.add(hips);

    // --- torso: jacket, angled down-slope, twisted into the carve ------------
    const torso = new THREE.Group();
    torso.position.set(0, 0.06, 0.02);
    torso.rotation.order = 'YXZ';
    torso.rotation.y = 0.5; // shoulders rotate toward the fall line
    torso.rotation.x = 0.38; // lean down the slope
    body.add(torso);

    const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.3, 5, 12), jacketMat);
    chest.scale.set(1.35, 1, 0.9);
    chest.position.y = 0.24;
    chest.castShadow = true;
    torso.add(chest);

    // hood bunched at the collar
    const hood = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 10), jacketDarkMat);
    hood.scale.set(1.1, 0.7, 0.65);
    hood.position.set(0, 0.4, 0.13);
    hood.castShadow = true;
    torso.add(hood);

    // --- backpack (slim: the sunlit orange chest must read from behind) ------
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.34, 0.15), packMat);
    pack.position.set(0, 0.22, 0.18);
    pack.castShadow = true;
    torso.add(pack);
    const packLid = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.1, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x32363c, roughness: 0.7 }),
    );
    packLid.position.set(0, 0.34, 0.2);
    torso.add(packLid);
    for (const x of [-0.09, 0.09]) {
      const strap = new THREE.Mesh(
        new THREE.BoxGeometry(0.05, 0.34, 0.03),
        new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.8 }),
      );
      strap.position.set(x, 0.26, 0.03);
      strap.rotation.x = -0.25;
      torso.add(strap);
    }

    // --- arms: balancing, one out wide, one trailing ---------------------------
    this.buildArm(torso, jacketMat, jacketDarkMat, gloveMat, -0.235, 0.36, -1.15, -0.5);
    this.buildArm(torso, jacketMat, jacketDarkMat, gloveMat, 0.235, 0.36, 0.95, -0.2);

    // --- head: helmet, goggles, neck -----------------------------------------
    const head = new THREE.Group();
    head.position.set(0, 0.47, 0.05);
    head.rotation.x = 0.15;
    torso.add(head);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.1, 8), skinMat);
    head.add(neck);
    const face = new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 12), skinMat);
    face.position.y = 0.14;
    face.scale.set(0.92, 1, 0.95);
    face.castShadow = true;
    head.add(face);
    const helmet = new THREE.Mesh(
      new THREE.SphereGeometry(0.128, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62),
      new THREE.MeshStandardMaterial({ color: 0x23262c, roughness: 0.4 }),
    );
    helmet.position.y = 0.15;
    helmet.rotation.x = -0.12;
    helmet.castShadow = true;
    head.add(helmet);
    // goggles: mirrored lens at the front + strap around
    const goggles = new THREE.Mesh(
      new THREE.BoxGeometry(0.19, 0.06, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x10151c, roughness: 0.2, metalness: 0.4 }),
    );
    goggles.position.set(0, 0.16, -0.09);
    head.add(goggles);
    const strap = new THREE.Mesh(
      new THREE.BoxGeometry(0.25, 0.045, 0.24),
      new THREE.MeshStandardMaterial({ color: 0x181b20, roughness: 0.8 }),
    );
    strap.position.set(0, 0.16, 0.005);
    head.add(strap);

    // --- spray anchor behind the board tail (keeps the deck readable) --------
    this.sprayAnchor = new THREE.Object3D();
    this.sprayAnchor.position.set(0, -0.7, 0.92);
    this.rig.add(this.sprayAnchor);

    this.prepareCarveMorphs(this.bodyGroup, FEET_Y, RIDER_HEIGHT_M, 0, -1, 1, 0);
    this.object = root;
  }

  /**
   * Swaps the primitive body for the user-provided rigid GLB rider. The T-pose
   * arms are warped down into a stance — unless the model ships pre-posed
   * (the Blender pose library bakes the stance into its base) — the model is
   * auto-scaled to RIDER_HEIGHT_M, planted feet-on-board, and yawed into the
   * carve stance. The setPose contract and the board under the feet are
   * untouched.
   */
  attachModel(gltfScene: THREE.Object3D, opts?: { preStanced?: boolean }): void {
    if (!opts?.preStanced) this.warpArmsToStance(gltfScene);

    gltfScene.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(gltfScene);
    const size = new THREE.Vector3();
    box.getSize(size);
    const scale = RIDER_HEIGHT_M / Math.max(size.y, 1e-4);
    // Model +Z is chest-facing. Convert the board's +X rail to model space
    // for the independent, signed upper-body lean morph.
    this.prepareCarveMorphs(
      gltfScene, box.min.y, size.y, 0, 1, Math.cos(MODEL_YAW), Math.sin(MODEL_YAW),
    );

    // Low-poly pivot: facets on the character too. The GLB's baked jacket reads
    // dark crimson at distance — reddish materials get hue-snapped so the rider
    // identity matches the target's saturated orange. Calibrated against the
    // Tripo rider GLB specifically: a different character asset needs its own
    // snap (or none).
    gltfScene.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.castShadow = true;
      child.receiveShadow = false;
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (const material of materials) {
        if (material instanceof THREE.MeshStandardMaterial) {
          material.flatShading = true;
          material.roughness = Math.min(material.roughness, 0.72);
          const c = material.color;
          if (c.r > c.g * 1.15 && c.r > c.b * 1.15) {
            // hue-snap: the baked jacket reads crimson at distance; the target
            // jacket is saturated orange (hue ~25°, 0xf26b25)
            const hsl = { h: 0, s: 0, l: 0 };
            c.getHSL(hsl);
            c.setHSL(0.055, Math.min(hsl.s * 1.15 + 0.25, 0.95), Math.max(hsl.l, 0.5));
          }
          material.needsUpdate = true;
        }
      }
    });

    const wrapper = new THREE.Group();
    wrapper.name = 'rider-glb';
    wrapper.rotation.y = MODEL_YAW;
    wrapper.scale.setScalar(scale);
    // center the footprint, plant the lowest point exactly on the board top
    gltfScene.position.set(
      -(box.min.x + box.max.x) * 0.5,
      -box.min.y,
      -(box.min.z + box.max.z) * 0.5,
    );
    wrapper.position.y = FEET_Y;
    wrapper.add(gltfScene);

    this.disposePrimitiveBody();
    this.disposeRigFootwear();
    this.rig.add(wrapper);
  }

  /**
   * Skinned rider: rigged GLB carrying the riding clip library (ride, carves,
   * brake, tuck, skate, air, grab, fall, recover, seated). No CPU warps — the
   * skeleton drives the pose. Planted/scaled exactly like attachModel; every
   * clip plays in one AnimationMixer and setAnimState drives the blend.
   */
  attachSkinnedModel(gltfScene: THREE.Object3D): void {
    gltfScene.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(gltfScene);
    const size = new THREE.Vector3();
    box.getSize(size);
    const scale = RIDER_HEIGHT_M / Math.max(size.y, 1e-4);

    gltfScene.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.castShadow = true;
      child.receiveShadow = false;
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (const material of materials) {
        if (material instanceof THREE.MeshStandardMaterial) {
          material.flatShading = true;
          material.roughness = Math.min(material.roughness, 0.72);
          material.needsUpdate = true;
        }
      }
    });

    const wrapper = new THREE.Group();
    wrapper.name = 'rider-glb';
    wrapper.rotation.y = SKINNED_YAW;
    this.skinnedScale = scale;
    wrapper.scale.set(scale, scale, this.stance === 'goofy' ? -scale : scale);
    gltfScene.position.set(
      -(box.min.x + box.max.x) * 0.5,
      -box.min.y,
      -(box.min.z + box.max.z) * 0.5,
    );
    wrapper.position.y = FEET_Y;
    wrapper.add(gltfScene);

    this.disposePrimitiveBody();
    this.disposeRigFootwear();
    this.rig.add(wrapper);
    this.skinnedWrapper = wrapper;
    const byName = new Map<string, THREE.Object3D>();
    gltfScene.traverse((o) => {
      if (o.name === 'R_Hand') this.carryHand = o;
      if (o.name === 'L_Foot') this.leftFoot = o;
      if (o.name === 'R_Foot') this.rightFoot = o;
      if ((BONE_NAMES as readonly string[]).includes(o.name)) byName.set(o.name, o);
    });
    this.modelRoot = gltfScene;
    this.bones = this.collectBones(byName, gltfScene);
    if (!this.bones) console.warn('SnowboarderAvatar: rig lacks body-layer joints; clips only');
    this.mixer = new THREE.AnimationMixer(gltfScene);
    const clips = gltfScene.animations ?? [];
    for (const name of RIDER_CLIPS) {
      const clip = clips.find((a) => a.name === name);
      if (!clip) continue;
      const action = this.mixer.clipAction(clip);
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.setEffectiveWeight(name === 'ride' ? 1 : 0);
      action.play();
      this.clipActions.set(name, action);
    }
    if (this.clipActions.size === 0) {
      console.warn('SnowboarderAvatar: rider GLB ships no riding clips; bind pose only');
    }
  }

  /** Front foot: goofy mirrors the rider across its chest axis (right foot
   *  to the nose, chest still on the toe rail = the left rail of travel). */
  setStance(stance: Stance): void {
    this.stance = stance;
    const wrapper = this.skinnedWrapper;
    if (!wrapper) return;
    const k = this.skinnedScale;
    wrapper.scale.set(k, k, stance === 'goofy' ? -k : k);
    this.footOffset = null; // boots moved: re-centre them on the deck
  }

  /** Riding tail-first: the Renderer turns the rider around; the clips flip. */
  setSwitchRiding(on: boolean): void {
    this.switchRiding = on;
  }

  /** Simulation-derived animation input (see riderAnimation.ts). */
  setAnimState(input: RiderAnimInput): void {
    this.animInput = input;
  }

  /** Advances the skinned rider's AnimationMixer (no-op when primitive). */
  updateSkinned(frameDeltaSec: number): void {
    const dt = Math.min(0.05, Math.max(0.001, frameDeltaSec));
    this.clipTime += dt;
    // Body layer runs for every body (the board flex needs it even before
    // the rigged rider lands).
    if (this.animInput) this.updateBodyLayer(this.animInput, dt);
    if (!this.mixer) return;
    if (this.animInput) {
      // The clips are authored regular; a goofy (mirrored) rider has its body
      // on the other rail — flip the edge semantics.
      const sign = bodyEdgeSign(this.stance);
      const input = this.animInput;
      const targets = riderAnimTargets(
        sign > 0
          ? input
          : {
              ...input,
              edgeAngleDeg: -input.edgeAngleDeg,
              steer: -(input.steer ?? 0),
              fallSide: input.fallSide === 'toe' ? 'heel' : 'toe',
            },
      );
      // Per-clip blend rates (impacts snap, releases ease), then normalise:
      // a skeleton whose weights sum below 1 sags toward the bind pose.
      let total = 0;
      for (const name of this.clipActions.keys()) {
        const target = targets.weights[name];
        const cur = this.smoothedWeights.get(name) ?? (name === 'ride' ? 1 : 0);
        const k = Math.min(1, dt * clipBlendRate(name, target > cur, input));
        const next = cur + (target - cur) * k;
        this.smoothedWeights.set(name, next);
        total += next;
      }
      // Microvariation: the loops breathe a little instead of ticking like a
      // metronome.
      const rate = targets.loopRate * (1 + 0.06 * noise1(this.clipTime * 0.35, 3));
      for (const [name, action] of this.clipActions) {
        action.setEffectiveWeight((this.smoothedWeights.get(name) ?? 0) / Math.max(total, 1e-4));
        const progress = targets.progress[name];
        if (progress !== undefined) {
          // State-driven clip: time comes from the simulation, not the clock.
          action.timeScale = 0;
          action.time = progress * action.getClip().duration * 0.999;
        } else {
          action.timeScale = rate;
        }
      }
    }
    this.mixer.update(dt);
    if (!this.footOffset) this.measureFootOffset();
    this.applyBodyLayerToBones();
    this.applySeat(dt);
  }

  /** Feeds the physics-driven body layer (body frame) and the board flex. */
  private updateBodyLayer(input: RiderAnimInput, dt: number): void {
    const edgeSign = bodyEdgeSign(this.stance);
    const layer = this.body.update(
      {
        active:
          !input.seated && !input.onFoot && input.condition === 'RIDING',
        grounded: input.grounded,
        grabbing: input.grabbing,
        speedMs: input.speedMs,
        edgeDeg: input.edgeAngleDeg * edgeSign,
        edgePressure: input.edgePressure,
        skid: input.skid ?? 0,
        roughness: input.roughness ?? 0,
        vy: input.verticalSpeedMs ?? 0,
        heightAboveGround: input.heightAboveGround ?? 0,
        airtimeSec: input.airtimeSec,
        // Rendered spin is −trickSpin about the rig's up; the mirror flips it.
        spinRad: -(input.spinRad ?? 0) * bodyYawSign(this.stance),
        steer: (input.steer ?? 0) * edgeSign,
        weightFore: input.weightFore ?? 0,
        brake: input.brake,
        tuck: input.tuck,
        // leanRad > 0 tips the rider toward the −X rail; toe is +X for regular.
        bankRad: -this.leanRad * edgeSign,
        switchBlend: input.switchBlend ?? 0,
        popCharge: input.popCharge ?? 0,
        landingGrade: input.landingGrade,
        // Jib balance is measured across the box (+ = the box's right): in
        // the body frame that is the edge sign's rail.
        jibBalance: (input.jibBalance ?? 0) * edgeSign,
        onJib: input.onJib ?? false,
      },
      dt,
    );
    this.bodyLayer = layer;
    const w = layer.weight;
    this.flexUniforms.uFlex.value = layer.boardFlexM * w;
    // Body nose is the rig's −Z for both stances: bias + (tail) = rig +Z.
    this.flexUniforms.uFlexBias.value = layer.boardFlexBias;
    this.flexUniforms.uTwist.value = layer.boardTwist * w * edgeSign;
    // Spray from whichever end trails the travel direction.
    this.sprayAnchor.position.z = (input.switchBlend ?? 0) > 0.5 ? -0.92 : 0.92;
  }

  /**
   * Applies the body layer on top of the mixer's pose, in model space
   * (nose = +X, toe/chest = +Z, up = +Y): hips shift and drop, both legs are
   * re-solved by IK so the boots stay planted, then spine, head and arms.
   * Every joint here is keyed by every clip, so the mixer rewrites the base
   * pose each frame and these offsets never accumulate.
   */
  private applyBodyLayerToBones(): void {
    const bones = this.bones;
    const root = this.modelRoot;
    const layer = this.bodyLayer;
    if (!bones || !root || !layer || layer.weight < 0.001) return;
    const w = layer.weight * (1 - this.onFootBlend) * (1 - this.seated);
    if (w < 0.001) return;
    const toModel = 1 / Math.max(this.skinnedScale, 1e-4);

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

  /** Resolves the body-layer joints; front = the side nearer the nose (+X). */
  private collectBones(byName: Map<string, THREE.Object3D>, root: THREE.Object3D): RiderBones | null {
    for (const name of BONE_NAMES) if (!byName.has(name)) return null;
    const get = (n: (typeof BONE_NAMES)[number]): THREE.Object3D => byName.get(n)!;
    const lFront = modelPos(get('L_Foot'), root, _v1).x >= modelPos(get('R_Foot'), root, _v2).x;
    return {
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
  }

  /** Mid-boot of both feet in rig space → offset that puts it on the board
   *  centreline (x) and centres the stance along the deck (z). */
  private measureFootOffset(): void {
    const wrapper = this.skinnedWrapper;
    if (!wrapper) return;
    const bones = new Map<string, THREE.Object3D>();
    wrapper.traverse((o) => {
      if (/^(L|R)_(Foot|ToeBase)$/.test(o.name)) bones.set(o.name, o);
    });
    wrapper.updateWorldMatrix(true, true);
    const sum = new THREE.Vector3();
    const ankle = new THREE.Vector3();
    const toe = new THREE.Vector3();
    const mids: THREE.Vector3[] = [];
    let feet = 0;
    for (const side of ['L', 'R']) {
      const a = bones.get(`${side}_Foot`);
      const t = bones.get(`${side}_ToeBase`);
      if (!a || !t) continue;
      this.rig.worldToLocal(a.getWorldPosition(ankle));
      this.rig.worldToLocal(t.getWorldPosition(toe));
      const mid = ankle.clone().lerp(toe, BOOT_CENTER_T);
      mids.push(mid);
      sum.add(mid);
      feet++;
    }
    if (feet === 2) {
      // Board-relative boot centres (the wrapper is about to be centred);
      // the front foot is the one toward the nose (−Z in the rig).
      const c = sum.clone().multiplyScalar(0.5);
      const [a, b] = mids.map((m) => m.sub(c)) as [THREE.Vector3, THREE.Vector3];
      this.bootCentres = a.z < b.z ? { front: a, rear: b } : { front: b, rear: a };
      this.placeBindings();
    }
    // Relative to where the wrapper already sits (re-measures after a stance
    // change must not stack on the previous offset).
    this.footOffset =
      feet === 2
        ? new THREE.Vector3(wrapper.position.x - sum.x / 2, 0, wrapper.position.z - sum.z / 2)
        : new THREE.Vector3();
  }

  /**
   * Swaps the procedural board for the Blender snowboard (deck + bindings,
   * public/assets/characters/snowboard.glb). Bindings go under each measured
   * boot, duck-angled, highbacks on the heel rail of this stance.
   */
  setBoardModel(board: THREE.Object3D, binding: THREE.Object3D): void {
    this.boardTemplate = { board, binding };
    for (const child of [...this.boardGroup.children]) disposeObject3D(child);
    const deck = board.clone();
    deck.position.set(0, FEET_Y - BOARD_TOP_Y, 0);
    deck.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        // Own materials (the template is shared with the crowd) that flex.
        o.material = Array.isArray(o.material)
          ? o.material.map((m) => this.flexMaterial(m))
          : this.flexMaterial(o.material as THREE.Material);
      }
    });
    this.boardGroup.add(deck);
    this.placeBindings();
  }

  /**
   * Deck material that bends in the vertex shader: camber bow (tips rise
   * under load, biased toward the loaded end) and torsion about the length
   * axis. Deck space: length along Z (±BOARD_HALF_LEN), top up.
   */
  private flexMaterial(source: THREE.Material): THREE.Material {
    const m = source.clone();
    const u = this.flexUniforms;
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uFlex = u.uFlex;
      shader.uniforms.uFlexBias = u.uFlexBias;
      shader.uniforms.uTwist = u.uTwist;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform float uFlex;\nuniform float uFlexBias;\nuniform float uTwist;',
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          {
            float zn = clamp(transformed.z / ${BOARD_HALF_LEN.toFixed(3)}, -1.0, 1.0);
            transformed.y += uFlex * zn * zn * (1.0 + uFlexBias * zn);
            float tw = uTwist * zn;
            float c = cos(tw);
            float s = sin(tw);
            transformed.xy = vec2(c * transformed.x - s * transformed.y, s * transformed.x + c * transformed.y);
          }`,
        );
    };
    m.customProgramCacheKey = () => 'rider-deck-flex';
    return m;
  }

  private placeBindings(): void {
    const t = this.boardTemplate;
    const boots = this.bootCentres;
    if (!t || !boots) return;
    for (const child of [...this.boardGroup.children]) {
      if (child.name === 'binding') {
        child.removeFromParent();
      }
    }
    // Template toe points −X; the toe rail is +X for regular, −X for goofy.
    const base = this.stance === 'goofy' ? 0 : Math.PI;
    for (const [pos, duck] of [
      [boots.front, 0.26],
      [boots.rear, -0.1],
    ] as const) {
      const b = t.binding.clone();
      b.name = 'binding';
      b.position.set(pos.x * 0.35, FEET_Y, pos.z);
      b.rotation.y = base + (this.stance === 'goofy' ? -duck : duck);
      b.traverse((o) => {
        if (o instanceof THREE.Mesh) o.castShadow = true;
      });
      this.boardGroup.add(b);
    }
  }

  /** Unstrapped: walk with the board in hand. */
  setOnFoot(onFoot: boolean): void {
    this.onFoot = onFoot;
  }

  /**
   * Board in hand (blend f): the deck swings from under the feet to the
   * carrying hand — held by its top edge at the rider's side, plane
   * vertical, length along the walking direction.
   */
  private carryBoard(f: number): void {
    const g = this.boardGroup;
    if (f <= 0 || !this.carryHand) {
      if (g.position.lengthSq() > 0 || g.quaternion.w < 1) {
        g.position.set(0, 0, 0);
        g.quaternion.identity();
      }
      return;
    }
    this.skinnedWrapper?.updateWorldMatrix(true, true);
    const hand = this.rig.worldToLocal(this.carryHand.getWorldPosition(this.carryScratch));
    // Board origin is its centre on the deck plane; FEET_Y offsets are baked
    // into the children, so move the group by (target − rest centre).
    // Bindings face the body (deck top toward the rider's side).
    this.carryQ.setFromAxisAngle(CARRY_AXIS, (this.stance === 'goofy' ? -1 : 1) * (Math.PI / 2));
    g.quaternion.identity().slerp(this.carryQ, f);
    // The deck sits at FEET_Y inside the group: place the group so that
    // point lands on the grip (rotation happens about the group origin).
    const deck = this.carryDeck.set(0, FEET_Y, 0).applyQuaternion(g.quaternion);
    const target = hand.add(CARRY_OFFSET).sub(deck);
    g.position.set(0, 0, 0).lerp(target, f);
  }

  /**
   * On the chair the board stays strapped to the FRONT boot and hangs from
   * it: deck pointing forward-down along the travel direction.
   */
  private dangleBoard(): void {
    const foot = this.stance === 'goofy' ? this.rightFoot : this.leftFoot;
    const g = this.boardGroup;
    if (!foot) {
      g.visible = false;
      return;
    }
    g.visible = true;
    this.skinnedWrapper?.updateWorldMatrix(true, true);
    const at = this.rig.worldToLocal(foot.getWorldPosition(this.carryScratch));
    // Seated facing −Z: the deck points forward, nose dipping 35°; the front
    // binding (≈ board centre + 0.27 m toward the nose) sits under the boot.
    this.carryQ.setFromAxisAngle(DANGLE_AXIS, -0.6);
    g.quaternion.copy(this.carryQ);
    const binding = this.carryDeck.set(0, FEET_Y, -0.27).applyQuaternion(g.quaternion);
    g.position.copy(at).sub(binding);
    g.position.y -= 0.06;
  }

  /** Chairlift: sit facing the travel direction, board hanging off the feet. */
  setSeated(seated: boolean): void {
    this.seatedTarget = seated ? 1 : 0;
  }

  /** Seat overlay: wrapper turns to face the travel direction and drops onto
   *  the chair; the `seated` clip does the body. The board hides meanwhile. */
  private applySeat(dt: number): void {
    this.seated += (this.seatedTarget - this.seated) * Math.min(1, dt * 6);
    this.onFootBlend += ((this.onFoot ? 1 : 0) - this.onFootBlend) * Math.min(1, dt * 5);
    const w = this.seated < 0.001 ? 0 : this.seated;
    const f = this.onFootBlend < 0.001 ? 0 : this.onFootBlend;
    const wrapper = this.skinnedWrapper;
    if (!wrapper) return;
    // Seated and on foot both face the travel direction (chest forward).
    const face = Math.max(w, f);
    // Goofy mirrors the model's Z (scale.z < 0), so its chest sits at −Z:
    // the forward-facing yaw is a half turn from regular's (both are a
    // quarter turn from the riding yaw, in opposite senses).
    const faceYaw = this.stance === 'goofy' ? SEAT_YAW - Math.PI : SEAT_YAW;
    wrapper.rotation.y = SKINNED_YAW + (faceYaw - SKINNED_YAW) * face;
    const off = this.footOffset;
    wrapper.position.x = (off?.x ?? 0) * (1 - face);
    wrapper.position.y = FEET_Y - SEAT_DROP * w - BOARD_TOP_Y * 2 * f;
    wrapper.position.z = SEAT_BACK * w + (off?.z ?? 0) * (1 - face);
    if (w > 0.5) this.dangleBoard();
    else this.carryBoard(f);
    this.rig.children.forEach((child) => {
      if (child === wrapper || child === this.boardGroup) return;
      child.visible = w < 0.5;
    });
  }

  /**
   * Rigid-mesh stance pose: swings T-pose arm vertices down around shoulder
   * pivots in model space (outer vertices rotate most, so the arm reads bent).
   * Legs/feet sit inside the pivot and are untouched.
   */
  private warpArmsToStance(gltfScene: THREE.Object3D): void {
    gltfScene.updateWorldMatrix(true, true);
    const rootInverse = gltfScene.matrixWorld.clone().invert();
    gltfScene.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const geometry = child.geometry;
      const position = geometry.getAttribute('position');
      if (!position) return;
      const toRoot = new THREE.Matrix4().multiplyMatrices(rootInverse, child.matrixWorld);
      const fromRoot = toRoot.clone().invert();
      const v = new THREE.Vector3();
      for (let i = 0; i < position.count; i++) {
        v.fromBufferAttribute(position, i).applyMatrix4(toRoot);
        const side = Math.sign(v.x) || 1;
        const t = Math.min(Math.max((Math.abs(v.x) - ARM_PIVOT_X) / ARM_SPAN, 0), 1);
        if (t <= 0) continue;
        const angle = ARM_DROP_RAD * t * t * (3 - 2 * t) * -side;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const px = v.x - side * ARM_PIVOT_X;
        const py = v.y - ARM_PIVOT_Y;
        v.x = px * cos - py * sin + side * ARM_PIVOT_X;
        v.y = px * sin + py * cos + ARM_PIVOT_Y;
        v.applyMatrix4(fromRoot);
        position.setXYZ(i, v.x, v.y, v.z);
      }
      position.needsUpdate = true;
      geometry.computeBoundingSphere();
      geometry.computeBoundingBox();
    });
  }

  /** Bake stance-relative deltas once; boots stay planted below 12% height. */
  private prepareCarveMorphs(
    body: THREE.Object3D,
    feetY: number,
    height: number,
    chestX: number,
    chestZ: number,
    railX: number,
    railZ: number,
  ): void {
    body.updateWorldMatrix(true, true);
    const rootInverse = body.matrixWorld.clone().invert();
    body.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const geometry = child.geometry;
      const position = geometry.getAttribute('position');
      if (!position) return;
      const toRoot = new THREE.Matrix4().multiplyMatrices(rootInverse, child.matrixWorld);
      const fromRoot = toRoot.clone().invert();
      const crouch = new Float32Array(position.count * 3);
      const lean = new Float32Array(position.count * 3);
      const v = new THREE.Vector3();
      const warped = new THREE.Vector3();
      for (let i = 0; i < position.count; i++) {
        v.fromBufferAttribute(position, i).applyMatrix4(toRoot);
        const h = Math.max(0, (v.y - feetY) / Math.max(height, 1e-4));
        const lower = THREE.MathUtils.smoothstep(h, 0.12, 0.50);
        const upper = THREE.MathUtils.smoothstep(h, 0.50, 0.88);
        // Knee goes forward, hip sits back, chest recovers over the board.
        const knee = Math.sin(Math.PI * THREE.MathUtils.clamp((h - 0.12) / 0.40, 0, 1));
        const flex = height * (0.095 * knee - 0.055 * lower + 0.065 * upper);
        warped.copy(v);
        warped.x += chestX * flex;
        warped.z += chestZ * flex;
        warped.y -= height * 0.15 * lower;
        warped.applyMatrix4(fromRoot);
        crouch[i * 3] = warped.x - position.getX(i);
        crouch[i * 3 + 1] = warped.y - position.getY(i);
        crouch[i * 3 + 2] = warped.z - position.getZ(i);
        const bank = height * 0.17 * THREE.MathUtils.smoothstep(h, 0.12, 0.95);
        warped.copy(v);
        warped.x += railX * bank;
        warped.z += railZ * bank;
        warped.applyMatrix4(fromRoot);
        lean[i * 3] = warped.x - position.getX(i);
        lean[i * 3 + 1] = warped.y - position.getY(i);
        lean[i * 3 + 2] = warped.z - position.getZ(i);
      }
      geometry.morphTargetsRelative = true;
      // Preserve morph targets shipped in the GLB (Blender-authored poses)
      // — the CPU-baked crouch/lean morphs come first, GLB poses follow.
      // The GLB also ships morph NORMALS per target; the baked morphs are
      // pure position, so pad zero-delta normals to keep every attribute
      // list the same length (three.js requires 1:1 counts).
      const glbPoses = geometry.morphAttributes.position ?? [];
      const glbNormals = geometry.morphAttributes.normal ?? [];
      const zeroNormal = new THREE.Float32BufferAttribute(
        new Float32Array(position.count * 3), 3,
      );
      geometry.morphAttributes.position = [
        new THREE.Float32BufferAttribute(crouch, 3),
        new THREE.Float32BufferAttribute(lean, 3),
        ...glbPoses,
      ];
      geometry.morphAttributes.normal = [
        zeroNormal.clone(), zeroNormal.clone(), ...glbNormals,
      ];
      child.updateMorphTargets();
      if (child.morphTargetInfluences) {
        while (this.carveInfluences.length < child.morphTargetInfluences.length) {
          this.carveInfluences.push(0);
        }
        child.morphTargetInfluences = this.carveInfluences;
      }
      const dict = child.morphTargetDictionary;
      if (dict) {
        for (const [pose, key] of [
          ['carve', 'pose_carve'], ['brake', 'pose_brake'], ['skate', 'pose_skate'],
        ] as const) {
          if (dict[key] !== undefined) this.poseIndices[pose] = dict[key];
        }
      }
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      // The signed lean can also extend on the negative side of the target.
      if (geometry.boundingSphere) geometry.boundingSphere.radius += height * 0.17;
    });
  }

  /** Removes and frees the primitive fallback body (board stays). */
  private disposePrimitiveBody(): void {
    disposeObject3D(this.bodyGroup);
  }

  /** Removes primitive bindings + boots so they don't double the GLB's feet. */
  private disposeRigFootwear(): void {
    for (const mesh of [...this.bindings, ...this.boots]) disposeObject3D(mesh);
    this.bindings.length = 0;
    this.boots.length = 0;
  }

  /** One bent leg: hip → knee → ankle, feet across the board. */
  private buildLeg(
    parent: THREE.Group,
    material: THREE.MeshStandardMaterial,
    hipX: number,
    ankleZ: number,
    kneeZOffset: number,
  ): void {
    const hip = new THREE.Vector3(hipX, -0.08, 0.02);
    const knee = new THREE.Vector3(hipX * 1.5, -0.36, kneeZOffset);
    const ankle = new THREE.Vector3(hipX * 0.6, -0.56, ankleZ);
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.2, 4, 8), material);
    thigh.position.copy(hip).add(knee).multiplyScalar(0.5);
    thigh.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      knee.clone().sub(hip).normalize().negate(),
    );
    thigh.castShadow = true;
    parent.add(thigh);
    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.18, 4, 8), material);
    shin.position.copy(knee).add(ankle).multiplyScalar(0.5);
    shin.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      ankle.clone().sub(knee).normalize().negate(),
    );
    shin.castShadow = true;
    parent.add(shin);
  }

  /** One arm: shoulder pivot, upper + forearm with elbow bend, glove. */
  private buildArm(
    parent: THREE.Group,
    jacket: THREE.MeshStandardMaterial,
    cuff: THREE.MeshStandardMaterial,
    glove: THREE.MeshStandardMaterial,
    x: number,
    y: number,
    shoulderZRot: number,
    elbowBend: number,
  ): void {
    const shoulder = new THREE.Group();
    shoulder.position.set(x, y, 0.02);
    shoulder.rotation.z = shoulderZRot;
    parent.add(shoulder);
    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.062, 0.18, 4, 8), jacket);
    upper.position.y = -0.15;
    upper.castShadow = true;
    shoulder.add(upper);
    const elbow = new THREE.Group();
    elbow.position.y = -0.3;
    elbow.rotation.x = elbowBend;
    shoulder.add(elbow);
    const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.16, 4, 8), cuff);
    forearm.position.y = -0.13;
    forearm.castShadow = true;
    elbow.add(forearm);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 8), glove);
    hand.position.y = -0.27;
    hand.castShadow = true;
    elbow.add(hand);
  }

  setPose(
    position: Vec3, right: Vec3, up: Vec3, forward: Vec3, leanRad: number,
    edgePressure = 0, speed = 0, grounded = true, controlAuthority = 1,
    drive?: { brake?: number; skate?: number },
  ): void {
    this.tmpRight.set(right.x, right.y, right.z);
    this.tmpUp.set(up.x, up.y, up.z);
    const back = cross(right, up); // Z local = −forward
    this.tmpBack.set(back.x, back.y, back.z);
    this.basis.makeBasis(this.tmpRight, this.tmpUp, this.tmpBack);
    this.object.quaternion.setFromRotationMatrix(this.basis);
    this.object.position.set(position.x, position.y, position.z);
    this.leanGroup.rotation.z = leanRad;
    this.leanRad = leanRad;
    // Bank about the board top, not the pelvis. Lift by the half-width of
    // the deck so the loaded edge stays above the unmodified snow surface.
    this.leanGroup.position.set(
      FEET_Y * Math.sin(leanRad),
      FEET_Y * (1 - Math.cos(leanRad)) + 0.16 * Math.abs(Math.sin(leanRad)),
      0,
    );
    const motion = THREE.MathUtils.smoothstep(speed, 1.5, 10);
    const edge = Math.min(1, Math.abs(leanRad) / 0.62);
    const load = THREE.MathUtils.clamp(edgePressure, 0, 1);
    const authority = grounded ? THREE.MathUtils.clamp(controlAuthority, 0, 1) : 0;
    // r42: deeper base tuck and faster edge ramp — the reference rider is
    // visibly crouched the whole descent, not only at peak edge.
    this.carveInfluences[0] = authority * (0.22 + motion * (0.30 + edge * 0.55 + load * 0.30));
    this.carveInfluences[1] = -Math.sign(leanRad) * edge * motion * authority * (0.65 + load * 0.35);
    this.sprayAnchor.position.x = -Math.sign(leanRad) * 0.16;

    // --- GLB-authored pose morphs (carve tuck / brake crouch / skate push) ---
    const hasPoses = this.poseIndices.carve !== undefined
      || this.poseIndices.brake !== undefined || this.poseIndices.skate !== undefined;
    if (hasPoses) {
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastPoseMs) / 1000));
      this.lastPoseMs = now;
      const smooth = (cur: number, target: number): number =>
        cur + (target - cur) * Math.min(1, dt * 7);
      this.poseValues.carve = smooth(
        this.poseValues.carve,
        authority * Math.min(1, Math.abs(leanRad) / 0.45) * Math.min(1, speed / 10),
      );
      this.poseValues.brake = smooth(this.poseValues.brake, authority * Math.min(1, drive?.brake ?? 0));
      this.poseValues.skate = smooth(this.poseValues.skate, authority * Math.min(1, drive?.skate ?? 0));
      if (this.poseIndices.carve !== undefined) {
        this.carveInfluences[this.poseIndices.carve] = this.poseValues.carve * SnowboarderAvatar.POSE_MORPH_STRENGTH;
      }
      if (this.poseIndices.brake !== undefined) {
        this.carveInfluences[this.poseIndices.brake] = this.poseValues.brake * SnowboarderAvatar.POSE_MORPH_STRENGTH;
      }
      if (this.poseIndices.skate !== undefined) {
        this.carveInfluences[this.poseIndices.skate] = this.poseValues.skate * SnowboarderAvatar.POSE_MORPH_STRENGTH;
      }
    }
  }

  /** World position of the board-tail spray anchor (matrix updated here). */
  getSprayOrigin(out: THREE.Vector3): THREE.Vector3 {
    this.object.updateMatrixWorld(true);
    return out.copy(this.sprayAnchor.getWorldPosition(this.worldScratch));
  }

  dispose(): void {
    disposeObject3D(this.object);
  }
}
