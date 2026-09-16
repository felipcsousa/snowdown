import * as THREE from 'three';
import type { Vec3 } from '../../simulation/state/Vec3';
import { cross } from '../../simulation/physics/snowboardMath';

/**
 * Snowboarder avatar (dream-loop low-poly pass): the user-provided rigid GLB
 * rider (`attachModel`, no rig/animations) posed by the board frame, with the
 * primitive-built rider kept as an instant fallback until (and in case) the
 * asset loads. The root sits at the physics body center and the whole group is
 * oriented by the board frame (X=right, Y=up, Z=−forward). Lean is a purely
 * visual banking hint driven by steering intent. A dark board with an orange
 * tip is always kept under the model (the GLB ships none).
 */

/** Rider total height the GLB is auto-scaled to (bounding box, metres). */
const RIDER_HEIGHT_M = 1.8;
/** Board-top height in rig space — where the model's feet are planted. */
const FEET_Y = -0.7125;
/**
 * Carve stance: the rigid GLB faces +Z; yawing ≈½π+ puts the chest across the
 * board (toward the +X rail, twisted slightly down-slope) so the chase camera
 * reads backpack-first like the target imagery.
 */
const MODEL_YAW = Math.PI / 2 + 0.35;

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

    // --- board (always present: dark deck, orange top inlay + tail graphic) --
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.055, 1.5), boardMat);
    board.position.y = -0.74;
    board.castShadow = true;
    this.rig.add(board);
    // full-length orange deck inlay (the target's board reads orange-on-dark)
    const deckInlay = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.014, 1.42), boardGraphicMat);
    deckInlay.position.y = -0.718;
    this.rig.add(deckInlay);
    // tail graphic (faces the chase camera)
    const tailGraphic = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.058, 0.42), boardGraphicMat);
    tailGraphic.position.set(0, -0.737, 0.5);
    tailGraphic.rotation.x = -0.06;
    this.rig.add(tailGraphic);
    const noseGraphic = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.058, 0.3), boardGraphicMat);
    noseGraphic.position.set(0, -0.737, -0.56);
    noseGraphic.rotation.x = 0.06;
    this.rig.add(noseGraphic);
    // raised tip + tail
    for (const [z, rot] of [
      [-0.78, 0.22],
      [0.78, -0.22],
    ] as const) {
      const tip = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.16), boardMat);
      tip.position.set(0, -0.72, z);
      tip.rotation.x = rot;
      this.rig.add(tip);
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

    this.object = root;
  }

  /**
   * Swaps the primitive body for the user-provided rigid GLB rider. The T-pose
   * arms are warped down into a stance, the model is auto-scaled to
   * RIDER_HEIGHT_M, planted feet-on-board, and yawed into the carve stance.
   * The setPose contract and the board under the feet are untouched.
   */
  attachModel(gltfScene: THREE.Object3D): void {
    this.warpArmsToStance(gltfScene);

    gltfScene.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(gltfScene);
    const size = new THREE.Vector3();
    box.getSize(size);
    const scale = RIDER_HEIGHT_M / Math.max(size.y, 1e-4);

    // Low-poly pivot: facets on the character too. The GLB's baked jacket reads
    // dark crimson at distance — reddish materials get hue-snapped so the rider
    // identity matches the target's saturated orange.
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
    this.bodyGroup.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        const material = child.material;
        for (const m of Array.isArray(material) ? material : [material]) m.dispose();
      }
    });
    this.bodyGroup.removeFromParent();
  }

  /** Removes primitive bindings + boots so they don't double the GLB's feet. */
  private disposeRigFootwear(): void {
    for (const mesh of [...this.bindings, ...this.boots]) {
      mesh.geometry.dispose();
      const material = mesh.material;
      for (const m of Array.isArray(material) ? material : [material]) m.dispose();
      mesh.removeFromParent();
    }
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

  setPose(position: Vec3, right: Vec3, up: Vec3, forward: Vec3, leanRad: number): void {
    this.tmpRight.set(right.x, right.y, right.z);
    this.tmpUp.set(up.x, up.y, up.z);
    const back = cross(right, up); // Z local = −forward
    this.tmpBack.set(back.x, back.y, back.z);
    this.basis.makeBasis(this.tmpRight, this.tmpUp, this.tmpBack);
    this.object.quaternion.setFromRotationMatrix(this.basis);
    this.object.position.set(position.x, position.y, position.z);
    this.leanGroup.rotation.z = leanRad;
  }

  /** World position of the board-tail spray anchor (matrix updated here). */
  getSprayOrigin(out: THREE.Vector3): THREE.Vector3 {
    this.object.updateMatrixWorld(true);
    return out.copy(this.sprayAnchor.getWorldPosition(this.worldScratch));
  }

  dispose(): void {
    this.object.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        const material = child.material;
        for (const m of Array.isArray(material) ? material : [material]) {
          if (m instanceof THREE.MeshStandardMaterial) m.map?.dispose();
          m.dispose();
        }
      }
    });
  }
}
