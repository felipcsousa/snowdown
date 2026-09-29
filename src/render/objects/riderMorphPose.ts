import * as THREE from 'three';

/**
 * CPU pose morphs for the FALLBACK bodies only (the primitive rider and the
 * rigid GLB): a baked crouch/lean pair plus the GLB-authored pose library
 * (pose_carve/brake/skate), driven from setPose. The skinned rider never
 * binds — its pose comes from the clip mix + riderBodyDynamics — so update()
 * is a cheap no-op there instead of dead per-frame work.
 *
 * All body meshes share one GPU morph-weight array: no vertex/mesh walk per
 * frame. The two baked morphs come first; GLB-authored poses follow (present
 * only when the GLB ships the pose library).
 */
export class RiderMorphPose {
  /**
   * Pose-morph strength: the GLB deltas are authored on the Blender-side
   * stance (arms pre-folded), which the runtime base matches when attached
   * with `preStanced`. 0.6 reads as a clear carve crouch without detaching
   * the rider from the board.
   */
  // r38: 0.6 -> 0.9 — deep carve/brake pose reads at chase distance like the
  // reference rider's aggressive stance.
  private static readonly POSE_MORPH_STRENGTH = 0.9;

  private readonly influences = [0, 0];
  private readonly poseIndices: Partial<Record<'carve' | 'brake' | 'skate', number>> = {};
  private readonly poseValues = { carve: 0, brake: 0, skate: 0 };
  private lastPoseMs = 0;
  private bound = false;

  /** True once bind() baked morphs onto a body (update() does real work). */
  get active(): boolean {
    return this.bound;
  }

  /**
   * Bakes stance-relative deltas once; boots stay planted below 12% height.
   * `chestX/Z` is the carve direction and `railX/Z` the lean rail, both in
   * model space (the rigid GLB yaws its chest off the board's +X rail).
   */
  bind(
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
        const lower = THREE.MathUtils.smoothstep(h, 0.12, 0.5);
        const upper = THREE.MathUtils.smoothstep(h, 0.5, 0.88);
        // Knee goes forward, hip sits back, chest recovers over the board.
        const knee = Math.sin(Math.PI * THREE.MathUtils.clamp((h - 0.12) / 0.4, 0, 1));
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
      const zeroNormal = new THREE.Float32BufferAttribute(new Float32Array(position.count * 3), 3);
      geometry.morphAttributes.position = [
        new THREE.Float32BufferAttribute(crouch, 3),
        new THREE.Float32BufferAttribute(lean, 3),
        ...glbPoses,
      ];
      geometry.morphAttributes.normal = [zeroNormal.clone(), zeroNormal.clone(), ...glbNormals];
      child.updateMorphTargets();
      if (child.morphTargetInfluences) {
        while (this.influences.length < child.morphTargetInfluences.length) {
          this.influences.push(0);
        }
        child.morphTargetInfluences = this.influences;
        this.bound = true;
      }
      const dict = child.morphTargetDictionary;
      if (dict) {
        for (const [pose, key] of [
          ['carve', 'pose_carve'],
          ['brake', 'pose_brake'],
          ['skate', 'pose_skate'],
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

  /** Drives the morph weights from the frame's pose drivers (setPose). */
  update(
    leanRad: number,
    speed: number,
    edgePressure: number,
    grounded: boolean,
    controlAuthority: number,
    drive?: { brake?: number; skate?: number },
  ): void {
    if (!this.bound) return;
    const motion = THREE.MathUtils.smoothstep(speed, 1.5, 10);
    const edge = Math.min(1, Math.abs(leanRad) / 0.62);
    const load = THREE.MathUtils.clamp(edgePressure, 0, 1);
    const authority = grounded ? THREE.MathUtils.clamp(controlAuthority, 0, 1) : 0;
    // r42: deeper base tuck and faster edge ramp — the reference rider is
    // visibly crouched the whole descent, not only at peak edge.
    this.influences[0] = authority * (0.22 + motion * (0.3 + edge * 0.55 + load * 0.3));
    this.influences[1] = -Math.sign(leanRad) * edge * motion * authority * (0.65 + load * 0.35);

    // --- GLB-authored pose morphs (carve tuck / brake crouch / skate push) ---
    const hasPoses =
      this.poseIndices.carve !== undefined ||
      this.poseIndices.brake !== undefined ||
      this.poseIndices.skate !== undefined;
    if (!hasPoses) return;
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastPoseMs) / 1000));
    this.lastPoseMs = now;
    const smooth = (cur: number, target: number): number =>
      cur + (target - cur) * Math.min(1, dt * 7);
    this.poseValues.carve = smooth(
      this.poseValues.carve,
      authority * Math.min(1, Math.abs(leanRad) / 0.45) * Math.min(1, speed / 10),
    );
    this.poseValues.brake = smooth(
      this.poseValues.brake,
      authority * Math.min(1, drive?.brake ?? 0),
    );
    this.poseValues.skate = smooth(
      this.poseValues.skate,
      authority * Math.min(1, drive?.skate ?? 0),
    );
    if (this.poseIndices.carve !== undefined) {
      this.influences[this.poseIndices.carve] =
        this.poseValues.carve * RiderMorphPose.POSE_MORPH_STRENGTH;
    }
    if (this.poseIndices.brake !== undefined) {
      this.influences[this.poseIndices.brake] =
        this.poseValues.brake * RiderMorphPose.POSE_MORPH_STRENGTH;
    }
    if (this.poseIndices.skate !== undefined) {
      this.influences[this.poseIndices.skate] =
        this.poseValues.skate * RiderMorphPose.POSE_MORPH_STRENGTH;
    }
  }
}
