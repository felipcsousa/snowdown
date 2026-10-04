import * as THREE from 'three';
import { BoardSurfaceClearance, type BoardSurfaceProbe } from './boardSurfaceClearance';
import { PLAYER_JACKET_COLOR, HERO_JACKET_RED, installJacketRecolour } from './jacketRecolour';
import type { Vec3 } from '../../simulation/state/Vec3';
import { cross } from '../../simulation/physics/snowboardMath';
import { smoothstep01 } from '../../simulation/math';
import { disposeObject3D } from '../disposeObject3D';
import { bodyEdgeSign, bodyYawSign, type Stance } from '../stance';
import {
  RIDER_CLIPS,
  clipBlendRate,
  riderAnimTargets,
  bodyPoseWeight,
  clipPlaybackRate,
  type RiderAnimInput,
  type RiderClip,
} from './riderAnimation';
import { RiderBodyDynamics, noise1, type BodyLayer } from './riderBodyDynamics';
import { RiderBoneLayer } from './riderBoneLayer';
import { buildPrimitiveRiderBody } from './primitiveRiderBody';
import { RiderMorphPose } from './riderMorphPose';

/**
 * Snowboarder avatar. Preferred body: the rigged rider with the Blender clip
 * library (`attachSkinnedModel` + `setAnimState`, see riderAnimation.ts);
 * fallbacks: a rigid GLB posed by CPU morphs (`attachModel`), then the
 * primitive-built rider kept until (and in case) an asset loads. The root sits at the physics body center and the whole group is
 * oriented by the board frame (X=right, Y=up, Z=−forward). Lean is a purely
 * visual banking hint driven by steering intent. A dark board with an orange
 * tip is always kept under the model (the GLB ships none).
 *
 * Body-work lives in sibling modules: primitiveRiderBody.ts (fallback body),
 * riderMorphPose.ts (fallback pose morphs — never bound on the skinned
 * rider), riderBoneLayer.ts + riderBodyDynamics.ts (the physics-driven layer
 * on the rig's bones).
 */

/** Rider total height the GLB is auto-scaled to (bounding box, metres). */
const RIDER_HEIGHT_M = 1.8;
/** Board-top height in rig space — where the model's feet are planted. */
const FEET_Y = -0.7125;
/** Deck-top height of the Blender board above its own origin (m). */
const BOARD_TOP_Y = 0.014;
/** Board held at the side on foot: below the grip hand, toward the rider's
 *  outside (rig), rotated so the deck plane is vertical. */
const CARRY_EDGE_M = 0.15;
/** Nose raised and tail lowered, like a relaxed grip beside the hip. */
const CARRY_PITCH_RAD = 0.35;
/** R_Hand is the wrist joint; the grip sits on the glove's outside surface. */
// (Far enough out to clear the cargo pockets of the player's rider too.)
const CARRY_GRIP_OUTSET_M = 0.065;
const CARRY_AXIS = new THREE.Vector3(0, 0, 1);
const CARRY_PITCH_AXIS = new THREE.Vector3(1, 0, 0);
const CARRY_PITCH_Q = new THREE.Quaternion().setFromAxisAngle(CARRY_PITCH_AXIS, CARRY_PITCH_RAD);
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
/** Boot centre along the ankle→toe-base direction (heel behind the ankle,
 *  toe tip past the toe base): 0.73 lands mid-boot on the Tripo rig. */
const BOOT_CENTER_T = 0.73;
/** Height of the rider's middle over the board (m): what a tumble turns about. */
const TUMBLE_PIVOT_M = 0.6;

/**
 * T-pose → stance warp (model space, height = 1): vertices beyond the shoulder
 * pivot swing down around it, outer vertices most, so the rigid mesh reads as
 * arms relaxed at the sides. Calibrated on the Tripo rider (arms ±0.43).
 */
const ARM_PIVOT_X = 0.15;
const ARM_PIVOT_Y = 0.78;
const ARM_SPAN = 0.3;
const ARM_DROP_RAD = 1.0;

const DARK = 0x1e2126;

export class SnowboarderAvatar {
  readonly object: THREE.Group;
  /** Board-tail anchor (world position sampled for the carve spray). */
  readonly sprayAnchor: THREE.Object3D;

  private readonly leanGroup: THREE.Group;
  private readonly surfaceClearance = new BoardSurfaceClearance();
  /** Board + bindings — kept regardless of which body is displayed. */
  private readonly rig: THREE.Group;
  /** Primitive body (fallback display until the GLB is attached). */
  private readonly bodyGroup = buildPrimitiveRiderBody();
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
  /** Notebook jacket: target colour and how much of it shows (0 = the
   *  model's own orange). Shared by every rider material's recolour. */
  private readonly jacketColor = new THREE.Color(PLAYER_JACKET_COLOR);
  private readonly jacketMix = { value: 0 };
  /** Rig-space shift that centres both boots on the deck (measured once on
   *  the first animated frame — the bbox centre is skewed by the backpack). */
  private footOffset: THREE.Vector3 | null = null;
  /** Physics-driven body layer over the clip mix (riderBodyDynamics.ts). */
  private readonly body = new RiderBodyDynamics(7);
  private bodyLayer: BodyLayer | null = null;
  /** Pose morphs of the fallback bodies (skinned rider never binds). */
  private readonly morphs = new RiderMorphPose();
  /** Model-space application of the body layer on the rig's bones. */
  private readonly bones = new RiderBoneLayer();
  /** Visual bank from setPose (rad, + = top toward −X rail). */
  private leanRad = 0;
  private clipTime = 0;
  private readonly smoothedWeights = new Map<RiderClip, number>();
  /** Deck flex uniforms (shared by the player's cloned deck materials). */
  private readonly flexUniforms = {
    uFlex: { value: 0 },
    uFlexBias: { value: 0 },
    uTwist: { value: 0 },
  };

  constructor() {
    const root = new THREE.Group();
    this.leanGroup = new THREE.Group();
    root.add(this.leanGroup);
    this.rig = new THREE.Group();
    this.leanGroup.add(this.rig);
    this.leanGroup.add(this.bodyGroup);

    const darkMat = new THREE.MeshStandardMaterial({ color: DARK, roughness: 0.55 });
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

    // --- spray anchor behind the board tail (keeps the deck readable) --------
    this.sprayAnchor = new THREE.Object3D();
    this.sprayAnchor.position.set(0, -0.7, 0.92);
    this.rig.add(this.sprayAnchor);

    this.morphs.bind(this.bodyGroup, FEET_Y, RIDER_HEIGHT_M, 0, -1, 1, 0);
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
    this.morphs.bind(gltfScene, box.min.y, size.y, 0, 1, Math.cos(MODEL_YAW), Math.sin(MODEL_YAW));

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
   *
   * `crowd` is the template the world's crowds are cloned from and owns the
   * clips; `hero`, when given, is a denser mesh on the same skeleton for the
   * player alone — it borrows the clips and gets the hero jacket's own base
   * red in the recolour (the knowledge of which constant fits which GLB
   * lives here, not with the callers).
   */
  attachSkinnedModel(crowd: THREE.Object3D, hero?: THREE.Object3D | null): void {
    if (hero) hero.animations = crowd.animations;
    const gltfScene = hero ?? crowd;
    const jacketRed = hero ? HERO_JACKET_RED : undefined;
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
          installJacketRecolour(
            material,
            this.jacketColor,
            'player-jacket',
            this.jacketMix,
            jacketRed,
          );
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
      byName.set(o.name, o);
    });
    if (!this.bones.resolve(byName, gltfScene)) {
      console.warn('SnowboarderAvatar: rig lacks body-layer joints; clips only');
    }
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

  /** Jacket colour (sRGB); null wears the model's own. Skinned rider only —
   *  the fallback bodies keep their look. */
  setJacket(color: number | null): void {
    this.jacketMix.value = color === null ? 0 : 1;
    if (color !== null) this.jacketColor.setHex(color);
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
      const variation = 1 + 0.06 * noise1(this.clipTime * 0.35, 3);
      for (const [name, action] of this.clipActions) {
        action.setEffectiveWeight((this.smoothedWeights.get(name) ?? 0) / Math.max(total, 1e-4));
        const progress = targets.progress[name];
        if (progress !== undefined) {
          // State-driven clip: time comes from the simulation, not the clock.
          action.timeScale = 0;
          action.time = progress * action.getClip().duration * 0.999;
        } else {
          // Walking is distance-driven: noise changes foot speed against the
          // ground. Standing breathes at its own rate even when walk is paused.
          action.timeScale = clipPlaybackRate(name, targets.loopRate, variation);
        }
      }
    }
    this.bones.restore();
    this.mixer.update(dt);
    if (!this.footOffset) this.measureFootOffset();
    this.applyBodyLayer();
    this.applySeat(dt);
  }

  /** Feeds the physics-driven body layer (body frame) and the board flex. */
  private updateBodyLayer(input: RiderAnimInput, dt: number): void {
    const edgeSign = bodyEdgeSign(this.stance);
    const layer = this.body.update(
      {
        active: !input.seated && !input.onFoot && input.condition === 'RIDING',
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

  /** Fades the body layer (seat / on foot) and lays it on the bones. */
  private applyBodyLayer(): void {
    const layer = this.bodyLayer;
    if (!layer) return;
    const w = layer.weight * bodyPoseWeight(this.smoothedWeights);
    this.bones.apply(layer, w, 1 / Math.max(this.skinnedScale, 1e-4));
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
   * vertical, nose slightly raised along the walking direction.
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
    // Bindings face away from the legs; highbacks otherwise cut through the
    // pants even when the deck itself follows the carrying hand correctly.
    const side = this.stance === 'goofy' ? -1 : 1;
    this.carryQ.setFromAxisAngle(CARRY_AXIS, -side * (Math.PI / 2)).premultiply(CARRY_PITCH_Q);
    g.quaternion.identity().slerp(this.carryQ, f);
    // The deck sits at FEET_Y inside the group: place the group so that
    // point lands on the grip (rotation happens about the group origin).
    // Rotate around the gripped upper edge, so pitching the board cannot
    // move the grip away from the glove.
    const deck = this.carryDeck.set(-side * CARRY_EDGE_M, FEET_Y, 0).applyQuaternion(g.quaternion);
    const target = hand.sub(deck);
    target.x += side * CARRY_GRIP_OUTSET_M;
    g.position.set(0, 0, 0).lerp(target, f);
  }

  /**
   * On the chair the board stays strapped to the FRONT boot and hangs from
   * it: deck pointing forward-down along the travel direction.
   */
  private dangleBoard(k: number): void {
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
    const binding = this.carryDeck.set(0, FEET_Y, -0.27).applyQuaternion(this.carryQ);
    at.sub(binding);
    at.y -= 0.06;
    // k: 0 = flat under the feet (the riding rest), 1 = hanging off the boot.
    g.quaternion.identity().slerp(this.carryQ, k);
    g.position.set(0, 0, 0).lerp(at, k);
  }

  /** Chairlift: sit facing the travel direction, board hanging off the feet. */
  /** 0..1 how far the rider has settled onto the seat. */
  get seatBlend(): number {
    return this.seated < 0.001 ? 0 : this.seated;
  }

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
    // The deck leaves the snow with the boot it is strapped to: it swings up
    // to hang from it as the rider settles, and back down as they stand.
    if (w > 0) this.dangleBoard(smoothstep01(w, 0.12, 0.8));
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

  setPose(
    position: Vec3,
    right: Vec3,
    up: Vec3,
    forward: Vec3,
    leanRad: number,
    edgePressure = 0,
    speed = 0,
    grounded = true,
    controlAuthority = 1,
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
    // Fallback-body pose morphs (a no-op on the skinned rider, which never
    // binds them — its pose comes from the clips + the body layer).
    this.morphs.update(leanRad, speed, edgePressure, grounded, controlAuthority, drive);
    this.sprayAnchor.position.x = -Math.sign(leanRad) * 0.16;
  }

  /** Over the board's long axis, about the rider's middle rather than the
   *  snow: the body goes round in the air above the board's track instead
   *  of swinging through the ground. */
  applyTumbleRoll(rollRad: number): void {
    const rider = this.object;
    // Positive = over the toe rail: the rider's local +X, so a negative
    // turn about the board's forward axis (+Z).
    rider.translateY(TUMBLE_PIVOT_M);
    rider.rotateZ(-rollRad);
    rider.translateY(-TUMBLE_PIVOT_M);
  }

  /** Clears the deck after banking/animation, without moving the physics body. */
  clearBoardSurface(probe: BoardSurfaceProbe): number {
    return this.surfaceClearance.apply(this.object, this.boardGroup, probe);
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
