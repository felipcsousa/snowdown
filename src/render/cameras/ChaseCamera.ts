import * as THREE from 'three';
import type { Vec3 } from '../../simulation/state/Vec3';
import { lerpAngle } from '../../simulation/state/interpolation';
import { CAMERA_TUNING, FOV_FRAMING_SCALE, fovCurveKmh, rollTargetDeg, springStep } from './cameraTuning';

/** Per-frame camera inputs, all read from the current simulation state. */
export interface CameraFrameInput {
  position: Vec3;
  velocity: Vec3;
  /** Board yaw (rad). */
  yaw: number;
  grounded: boolean;
  airtimeSec: number;
  /** Last ground contact — reference for ground clearance. */
  groundPoint: Vec3;
  /** Signed edge angle (deg) — drives the camera roll. */
  edgeAngleDeg: number;
}

/**
 * Terrain probe injected by the app (PhysicsWorld raycast, player excluded).
 * Returns the hit distance or null.
 */
export type CollisionProbe = (origin: Vec3, dir: Vec3, maxDist: number) => number | null;

function smoothstep(x: number, a: number, b: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * Third-person chase camera (P3.5): critically-damped spring follow with
 * velocity/board direction blend, look-ahead, soft vertical smoothing,
 * terrain collision avoidance, speed FOV, subtle roll from the edge, landing
 * anticipation and data-driven impact shake/dip. Presentation only.
 */
export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;

  private readonly pos = new THREE.Vector3(0, 6, 11);
  private readonly posVel = new THREE.Vector3();
  private readonly look = new THREE.Vector3(0, 1, -10);
  private readonly lookVel = new THREE.Vector3();
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpC = new THREE.Vector3();

  private fov = fovCurveKmh(0) * FOV_FRAMING_SCALE;
  private rollDeg = 0;
  private shakeAmp = 0;
  /** Clock for the deterministic shake oscillation (advances while shaking). */
  private shakeTime = 0;
  private dip = 0;
  private dipVel = 0;
  /** Parity flag: the terrain probe runs every 2nd frame, reusing the hit. */
  private probeFrame = 0;
  private lastProbeHit: number | null = null;

  constructor(aspect: number) {
    // Far 9000: the El Colorado world spans ~4 km (P9); the summit must stay
    // visible from the base valley.
    this.camera = new THREE.PerspectiveCamera(this.fov, aspect, 0.1, 9000);
    this.camera.position.copy(this.pos);
  }

  /** Impact shake, scaled by vertical impact speed (no dip — see addLandingDip). */
  addImpact(impactSpeedMs: number): void {
    this.shakeAmp = Math.min(
      0.35,
      this.shakeAmp + impactSpeedMs * CAMERA_TUNING.shakeAmpPerImpactMs,
    );
  }

  /** Landing dip impulse (downward camera spring), separate from the shake. */
  addLandingDip(impactSpeedMs: number): void {
    this.dipVel += impactSpeedMs * CAMERA_TUNING.dipPerLandingMs;
  }

  update(dtSecRaw: number, input: CameraFrameInput, probe?: CollisionProbe): void {
    const dt = Math.min(dtSecRaw, 0.05);
    const t = CAMERA_TUNING;
    const speed = Math.hypot(input.velocity.x, input.velocity.y, input.velocity.z);
    const horizSpeed = Math.hypot(input.velocity.x, input.velocity.z);

    // --- follow direction: board yaw blended toward velocity heading ---
    // Below 0.5 m/s the velocity heading is noise — fall back to board yaw so
    // the camera stays put at standstill (ski-lift queues, pre-start idles).
    const velHeading =
      horizSpeed > 0.5 ? Math.atan2(input.velocity.x, -input.velocity.z) : input.yaw;
    const blendW =
      smoothstep(speed, t.velocityBlendStart, t.velocityBlendFull) * t.velocityBlendAmount;
    const heading = lerpAngle(input.yaw, velHeading, blendW);
    // Cancel the spring's steady-state follow lag where it lives. The r36
    // approach shortened the desired offset, but minFollowDist floors that
    // shortening above ~5.5 m/s, so the lens actually trailed the rider by
    // the FULL lag (~2v/ω) and the framing shrank with speed (P12.5 audit:
    // camera held 2.3 + 0.27·v m — 10 m at 90 km/h). The lag is cancelled by
    // FEED-FORWARD instead: after the spring integrates, the position is
    // advanced by the spring's own tracked velocity × lag fraction, landing
    // the lens at ~behindDist at every speed. No floor involved; standstill
    // is untouched (posVel ≈ 0).
    const followDist = t.behindDist;
    const lagSec = (2 / Math.sqrt(t.stiffnessH)) * t.speedFollowCompensation;
    const behindX = -Math.sin(heading) * followDist;
    const behindZ = Math.cos(heading) * followDist;

    const desired = this.tmpA.set(
      input.position.x + behindX,
      input.position.y + t.upDist,
      input.position.z + behindZ,
    );

    // --- critically damped spring; Y uses a softer stiffness (vertical smoothing) ---
    this.integrateAxis(this.pos, this.posVel, desired, t.stiffnessH, t.stiffnessV, dt);
    this.pos.x += this.posVel.x * lagSec;
    this.pos.z += this.posVel.z * lagSec;

    // --- collision avoidance along player→camera ---
    // Probe cost parity: the raycast runs every 2nd frame; the alternate frame
    // reuses the last hit distance (camera moves <1 m/frame, so the stale
    // clamp is visually identical).
    if (probe) {
      const origin: Vec3 = { x: input.position.x, y: input.position.y + 0.5, z: input.position.z };
      const dx = this.pos.x - origin.x;
      const dy = this.pos.y - origin.y;
      const dz = this.pos.z - origin.z;
      const len = Math.hypot(dx, dy, dz);
      if (len > 0.5) {
        const dir: Vec3 = { x: dx / len, y: dy / len, z: dz / len };
        this.probeFrame += 1;
        if (this.probeFrame % 2 === 1) {
          this.lastProbeHit = probe(origin, dir, len);
        }
        if (this.lastProbeHit !== null) {
          const keep = Math.max(0.5, this.lastProbeHit * t.collisionKeepFraction);
          this.pos.set(origin.x + dir.x * keep, origin.y + dir.y * keep, origin.z + dir.z * keep);
        }
      }
    }
    // Ground clearance over the last contact point.
    const minY = input.groundPoint.y + t.groundClearance;
    if (this.pos.y < minY) this.pos.y = minY;

    // Terrain clearance AT the camera's own footprint: on concave slopes the
    // up-slope terrain behind the rider rises above the spring position and
    // the camera ends up inside the hill (whiteout of backfaces). A downward
    // probe at the camera's XZ clamps it above the local ground.
    if (probe && this.probeFrame % 2 === 0) {
      const down: Vec3 = { x: 0, y: -1, z: 0 };
      const above = 60;
      const camGround = probe({ x: this.pos.x, y: this.pos.y + above, z: this.pos.z }, down, above + 40);
      if (camGround !== null) {
        const camGroundY = this.pos.y + above - camGround + t.groundClearance;
        if (this.pos.y < camGroundY) this.pos.y = camGroundY;
      }
    }

    // --- look target: position + look-ahead, pulled toward landing when airborne ---
    const la = Math.min(t.lookaheadMaxM, horizSpeed * t.lookaheadSec);
    const laX = horizSpeed > 0.5 ? (input.velocity.x / horizSpeed) * la : 0;
    const laZ = horizSpeed > 0.5 ? (input.velocity.z / horizSpeed) * la : 0;
    this.tmpB.set(input.position.x + laX, input.position.y + 1.1, input.position.z + laZ);
    // On steep terrain the flat look-ahead sits ABOVE the line of travel and
    // the player sinks to the bottom of the frame — at speed, aim along the
    // velocity instead so the view pitches with the slope.
    if (speed > 1.5) {
      const aimDist = t.behindDist * 0.8 + la;
      this.tmpC.set(
        input.position.x + (input.velocity.x / speed) * aimDist,
        input.position.y + (input.velocity.y / speed) * aimDist,
        input.position.z + (input.velocity.z / speed) * aimDist,
      );
      this.tmpB.lerp(this.tmpC, blendW);
    }
    if (!input.grounded && input.airtimeSec > t.anticipationStartAir) {
      const w =
        smoothstep(input.airtimeSec, t.anticipationStartAir, t.anticipationFullAir) *
        t.anticipationWeight;
      // Projected landing: current position plus 1 s of horizontal drift, looking down.
      this.tmpC.set(
        input.position.x + input.velocity.x * 1,
        input.position.y - t.anticipationDownM,
        input.position.z + input.velocity.z * 1,
      );
      this.tmpB.lerp(this.tmpC, w);
    }
    // Look spring: UNIFORM stiffness on all axes — a soft Y here makes the
    // view lag the player's descent and settle on the horizon (see ADR-014).
    this.springUniform(this.look, this.lookVel, this.tmpB, t.lookRate * t.lookRate, dt);

    // --- impact shake (deterministic decaying oscillation) and landing dip ---
    this.shakeAmp *= Math.exp(-t.shakeDecay * dt);
    if (this.shakeAmp < 1e-3) this.shakeAmp = 0; // explicit zero: no idle cost
    this.shakeTime += this.shakeAmp > 0 ? dt : 0;
    const dipResult = springStep(this.dip, this.dipVel, 0, t.dipStiffness, t.dipDampingRatio, dt);
    this.dip = dipResult.value;
    this.dipVel = dipResult.velocity;

    // Two out-of-phase sines on fixed diagonal axes: fully deterministic (no
    // per-frame RNG resample) and 0.5-scaled so the peak matches the old
    // ±amp/2 uniform jitter the tuning was calibrated against.
    const shakeX = Math.sin(this.shakeTime * 220) * this.shakeAmp * 0.5;
    const shakeZ = Math.sin(this.shakeTime * 187 + 1.3) * this.shakeAmp * 0.5;
    this.camera.position.set(
      this.pos.x + shakeX,
      this.pos.y - Math.max(-0.5, this.dip),
      this.pos.z + shakeZ,
    );
    this.camera.lookAt(this.look);

    // --- dynamic FOV and camera roll ---
    const fovTarget = fovCurveKmh(speed * 3.6) * FOV_FRAMING_SCALE;
    this.fov += (fovTarget - this.fov) * Math.min(1, t.fovRate * dt);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }

    const rollTarget = rollTargetDeg(input.edgeAngleDeg, input.grounded);
    this.rollDeg += (rollTarget - this.rollDeg) * Math.min(1, t.rollRate * dt);
    this.camera.rotateZ((this.rollDeg * Math.PI) / 180);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** Diagnostics (CAM overlay row). */
  get info(): { fovDeg: number; rollDeg: number } {
    return { fovDeg: this.camera.fov, rollDeg: this.rollDeg };
  }

  /** Per-axis spring with its own vertical stiffness (camera position only:
   *  the softer Y is the deliberate vertical smoothing). */
  private integrateAxis(
    value: THREE.Vector3,
    vel: THREE.Vector3,
    target: THREE.Vector3,
    stiffnessH: number,
    stiffnessV: number,
    dt: number,
  ): void {
    this.springAxis(value, vel, 'x', target, stiffnessH, dt);
    this.springAxis(value, vel, 'y', target, stiffnessV, dt);
    this.springAxis(value, vel, 'z', target, stiffnessH, dt);
  }

  /** Spring with the same stiffness on every axis (look target). */
  private springUniform(
    value: THREE.Vector3,
    vel: THREE.Vector3,
    target: THREE.Vector3,
    stiffness: number,
    dt: number,
  ): void {
    this.springAxis(value, vel, 'x', target, stiffness, dt);
    this.springAxis(value, vel, 'y', target, stiffness, dt);
    this.springAxis(value, vel, 'z', target, stiffness, dt);
  }

  private springAxis(
    value: THREE.Vector3,
    vel: THREE.Vector3,
    axis: 'x' | 'y' | 'z',
    target: THREE.Vector3,
    stiffness: number,
    dt: number,
  ): void {
    const r = springStep(
      value[axis],
      vel[axis],
      target[axis],
      stiffness,
      CAMERA_TUNING.dampingRatio,
      dt,
    );
    value[axis] = r.value;
    vel[axis] = r.velocity;
  }
}
