import * as THREE from 'three';
import type { Vec3 } from '../../simulation/state/Vec3';
import { lerpAngle } from '../../simulation/state/interpolation';
import {
  CAMERA_TUNING,
  SOCIAL_FRAMING,
  socialScales,
  socialTarget,
  FOV_FRAMING_SCALE,
  fovCurveKmh,
  rollTargetDeg,
  springStep,
  type CameraFraming,
} from './cameraTuning';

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
  /** Riding a chairlift: wider, higher framing, no landing anticipation. */
  onLift?: boolean;
  /** Walking with the board in hand: the lens keeps its own heading. */
  onFoot?: boolean;
  /** Queueing / boarding / disembarking a lift (social framing). */
  boarding?: boolean;
  /** Sitting down on the chair or standing up off it (side framing). */
  chair?: boolean;
}

/**
 * Terrain probe injected by the app (PhysicsWorld raycast, player excluded).
 * Returns the hit distance or null.
 */
export type CollisionProbe = (origin: Vec3, dir: Vec3, maxDist: number) => number | null;

/** Target jumps beyond this snap the lens instead of springing (m). */
const SNAP_DISTANCE_M = 40;
/** On foot the heading drifts toward the walking direction at this rate
 *  (1/s), weighted by how much the rider walks AWAY from the lens. */
const FOOT_FOLLOW_RATE = 0.6;
/** Hand-over rate between the on-foot and riding headings (1/s). */
const FOOT_BLEND_RATE = 2.5;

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
/** Look-target height over the rider's centre (m). At hip level the board
 *  stays in frame at walking pace and on flats; aimed at the head the lens
 *  sat level and cropped the rider at the knees. */
const LOOK_HEIGHT_M = 0.7;

/** How far round to the rider's side the lens sits on the chair (rad). */
const CHAIR_SIDE_RAD = 0.5;
const LIFT_SIDE_RAD = 0.16;

export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;

  private readonly pos = new THREE.Vector3(0, 6, 11);
  private readonly posVel = new THREE.Vector3();
  /** Low-passed PLAYER velocity driving the render lead (open loop). The lag
   *  cancel must NOT touch the spring state: adding posVel×lagSec to pos
   *  every frame inflates the integration step (ω·dt_eff → 1.7, on the edge
   *  of semi-implicit stability — marginal ringing, and a low-passed loop
   *  term goes outright unstable). Lead is output-only. */
  private readonly ffVel = new THREE.Vector3();
  private readonly look = new THREE.Vector3(0, 1, -10);
  private readonly lookVel = new THREE.Vector3();
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpC = new THREE.Vector3();

  /** Per-map chase framing (set once via setFraming by the map attach);
   *  defaults are the audited dream values from CAMERA_TUNING. */
  private behindDistM: number = CAMERA_TUNING.behindDist;
  private buzzTime = 0;
  private upDistM: number = CAMERA_TUNING.upDist;
  private fovFramingScale: number = FOV_FRAMING_SCALE;

  private fov = fovCurveKmh(0) * this.fovFramingScale;
  private rollDeg = 0;
  private shakeAmp = 0;
  /** Clock for the deterministic shake oscillation (advances while shaking). */
  private shakeTime = 0;
  private dip = 0;
  private dipVel = 0;
  /** Eased 0..1 blend into the chairlift framing. */
  private liftBlend = 0;
  /** Eased swing of the lens to the rider's side on the chair (rad). */
  private chairSide = 0;
  private snapped = false;
  /** Smoothed free distance along rider→lens (m); NaN until first probed. */
  private clearDist = Number.NaN;
  /** How long the rider→lens ray has been continuously blocked (s). */
  private blockedSec = 0;
  /** Critically damped 0..1 social-framing blend (+ velocity). */
  private social = 0;
  private socialVel = 0;
  /** On-foot heading (NaN when not walking) and its blend weight. */
  private footHeading = Number.NaN;
  private footBlend = 0;
  private heading = 0;

  /** Heading the lens follows (rad, PlayerState.yaw convention): the frame
   *  camera-relative walking controls are expressed in. */
  get headingYaw(): number {
    return this.heading;
  }

  constructor(aspect: number) {
    // Far 9000: the El Colorado world spans ~4 km (P9); the summit must stay
    // visible from the base valley.
    this.camera = new THREE.PerspectiveCamera(this.fov, aspect, 0.1, 9000);
    this.camera.position.copy(this.pos);
  }

  /** Applies a mountain's chase framing (Renderer.applyPresentation). */
  /** Far clip (m): nothing past the fog wall is worth drawing. */
  setFar(meters: number): void {
    this.camera.far = meters;
    this.camera.updateProjectionMatrix();
  }

  setFraming(framing: CameraFraming): void {
    this.behindDistM = framing.behindDistM;
    this.upDistM = framing.upDistM;
    this.fovFramingScale = framing.fovFramingScale;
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

  update(
    dtSecRaw: number,
    input: CameraFrameInput,
    probe?: CollisionProbe,
    groundProbe: CollisionProbe | undefined = probe,
  ): void {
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
    let heading = lerpAngle(input.yaw, velHeading, blendW);
    // On foot the lens does NOT turn with the rider (the controls are
    // camera-relative — a lens glued to the facing would spin the world
    // instead of the rider). It only eases in behind a rider walking away.
    const onFoot = input.onFoot === true;
    if (onFoot && Number.isNaN(this.footHeading)) this.footHeading = this.heading;
    this.footBlend = onFoot
      ? Math.min(1, this.footBlend + dt * FOOT_BLEND_RATE)
      : Math.max(0, this.footBlend - dt * FOOT_BLEND_RATE);
    if (onFoot && horizSpeed > 0.3) {
      const walkHeading = Math.atan2(input.velocity.x, -input.velocity.z);
      const diff = Math.atan2(
        Math.sin(walkHeading - this.footHeading),
        Math.cos(walkHeading - this.footHeading),
      );
      const away = Math.max(0, Math.cos(diff));
      this.footHeading +=
        diff * Math.min(1, dt * FOOT_FOLLOW_RATE * away * Math.min(1, horizSpeed / 1.7));
    }
    if (!Number.isNaN(this.footHeading)) {
      heading = lerpAngle(heading, this.footHeading, this.footBlend);
      if (!onFoot && this.footBlend === 0) this.footHeading = Number.NaN;
    }
    this.heading = heading;
    // Cancel the spring's steady-state follow lag where it lives. The r36
    // approach shortened the desired offset, but minFollowDist floors that
    // shortening above ~5.5 m/s, so the lens actually trailed the rider by
    // the FULL lag (~2v/ω) and the framing shrank with speed (P12.5 audit:
    // camera held 2.3 + 0.27·v m — 10 m at 90 km/h). The lag is cancelled by
    // FEED-FORWARD: a render-only lead of the low-passed player velocity ×
    // lag fraction (never written into the spring state — see ffVel note).
    const onLift = input.onLift === true;
    this.liftBlend += ((onLift ? 1 : 0) - this.liftBlend) * Math.min(1, dt * 1.5);
    const sr = springStep(
      this.social,
      this.socialVel,
      socialTarget({
        speedKmh: speed * 3.6,
        onFoot,
        boarding: input.boarding === true,
        onLift,
        grounded: input.grounded,
      }),
      SOCIAL_FRAMING.stiffness,
      1,
      dt,
    );
    this.social = Math.min(1, Math.max(0, sr.value));
    this.socialVel = sr.velocity;
    const sc = socialScales(this.social);
    const followDist = this.behindDistM * sc.dist + this.liftBlend * 3.2;
    const lagSec = (2 / Math.sqrt(t.stiffnessH)) * t.speedFollowCompensation;
    // On the chair (and getting on or off it) the lens swings out to the
    // rider's side: dead astern, the chair's hanger stands between the lens
    // and everything — the rider sitting down, the line ahead, the top.
    // (Wide while they sit down or stand up, close by; just clear of the
    // hanger on the long ride up, where the lens trails far behind and a
    // wider swing would carry it into the towers and the station walls.)
    const side = input.chair === true && !onLift ? CHAIR_SIDE_RAD : onLift ? LIFT_SIDE_RAD : 0;
    this.chairSide += (side - this.chairSide) * Math.min(1, dt * 2.2);
    const astern = heading - this.chairSide;
    const behindX = -Math.sin(astern) * followDist;
    const behindZ = Math.cos(astern) * followDist;

    const desired = this.tmpA.set(
      input.position.x + behindX,
      input.position.y + this.upDistM * sc.height + this.liftBlend * 1.6,
      input.position.z + behindZ,
    );

    // First frame — or the rider was relocated (lift exit, respawn): start
    // ON the framing point instead of flying across the mountain.
    if (!this.snapped || this.pos.distanceToSquared(desired) > SNAP_DISTANCE_M * SNAP_DISTANCE_M) {
      this.posVel.set(0, 0, 0);
      this.lookVel.set(0, 0, 0);
      this.snapped = true;
      this.clearDist = Number.NaN;
      this.blockedSec = 0;
      this.pos.copy(desired);
      this.look.set(input.position.x, input.position.y + LOOK_HEIGHT_M, input.position.z);
    }
    // --- critically damped spring; Y uses a softer stiffness (vertical smoothing) ---
    this.integrateAxis(this.pos, this.posVel, desired, t.stiffnessH, t.stiffnessV, dt);
    // Lead term (render output only): low-pass strips per-tick contact noise
    // so the lens doesn't shake; X/Z only — the softer Y keeps its own
    // smoothing untouched.
    const ffBlend = Math.min(1, dt * t.ffSmoothingRate);
    this.ffVel.x += (input.velocity.x - this.ffVel.x) * ffBlend;
    this.ffVel.y += (input.velocity.y - this.ffVel.y) * ffBlend;
    this.ffVel.z += (input.velocity.z - this.ffVel.z) * ffBlend;
    // Cap the lead at the spring's CURRENT lag (desired − pos): the lead
    // exists to cancel that lag, so it must never overshoot the target —
    // otherwise transients render the lens past the framing point and the
    // rider leaves the view axis (aim-error test).
    const lagX = desired.x - this.pos.x;
    const lagZ = desired.z - this.pos.z;
    let leadX = this.ffVel.x * lagSec;
    let leadZ = this.ffVel.z * lagSec;
    const leadDotLag = leadX * lagX + leadZ * lagZ;
    const lagLen2 = lagX * lagX + lagZ * lagZ;
    if (leadDotLag < 0) {
      leadX = 0;
      leadZ = 0;
    } else if (lagLen2 > 1e-6 && leadDotLag > lagLen2) {
      const s = Math.sqrt(lagLen2 / leadDotLag);
      leadX *= s;
      leadZ *= s;
    }

    // Ground clearance over the last contact point. While clamped, the Y
    // spring's downward recovery is killed — otherwise spring and clamp fight
    // at frame frequency and the lens bounces.
    const minY = input.groundPoint.y + t.groundClearance;
    if (!onLift && this.pos.y < minY) {
      this.pos.y = minY;
      if (this.posVel.y < 0) this.posVel.y = 0;
    }

    // Terrain clearance AT the camera's own footprint: on concave slopes the
    // up-slope terrain behind the rider rises above the spring position and
    // the camera ends up inside the hill (whiteout of backfaces). A downward
    // probe at the camera's XZ clamps it above the local ground. Runs EVERY
    // frame: the r41 alternate-frame gating made the clamp toggle on/off
    // between frames (visible vertical bounce once the feed-forward brought
    // the lens closer to the slope), and while clamped the spring's downward
    // recovery is killed so the two stops fighting.
    if (groundProbe) {
      const down: Vec3 = { x: 0, y: -1, z: 0 };
      const above = 60;
      const camGround = groundProbe(
        { x: this.pos.x, y: this.pos.y + above, z: this.pos.z },
        down,
        above + 40,
      );
      if (camGround !== null) {
        const camGroundY = this.pos.y + above - camGround + t.groundClearance;
        if (this.pos.y < camGroundY) {
          this.pos.y = camGroundY;
          if (this.posVel.y < 0) this.posVel.y = 0;
        }
      }
    }

    // --- obstruction along player→lens ---
    // Render-side only: the spring state is never clamped (snapping it to
    // the hit point made the spring and the clamp fight). The ray runs to
    // the lens AS RENDERED (spring + lead): probing the lagging spring state
    // swept metres of slope behind the shot at speed, and dropping the lead
    // on a hit jumped the lens by the whole follow lag. An occluder must
    // also persist before the lens reacts — a gate pole or a trunk crossing
    // the ray for a frame or two at speed is not a wall. The free distance
    // then closes fast and reopens slowly, and squeezed against a wall the
    // lens rises so it looks down over the rider.
    let occX = 0;
    let occY = 0;
    let occZ = 0;
    if (probe) {
      const origin: Vec3 = { x: input.position.x, y: input.position.y + 0.9, z: input.position.z };
      const dx = this.pos.x + leadX - origin.x;
      const dy = this.pos.y - origin.y;
      const dz = this.pos.z + leadZ - origin.z;
      const len = Math.hypot(dx, dy, dz);
      if (len > 0.5) {
        const dir: Vec3 = { x: dx / len, y: dy / len, z: dz / len };
        const hit = probe(origin, dir, len);
        this.blockedSec = hit === null ? 0 : this.blockedSec + dt;
        const blocked = hit !== null && this.blockedSec >= t.collisionHoldSec;
        const target = blocked ? Math.max(t.collisionMinDist, hit * t.collisionKeepFraction) : len;
        if (!Number.isFinite(this.clearDist)) this.clearDist = len;
        const rate = target < this.clearDist ? t.collisionInRate : t.collisionOutRate;
        this.clearDist += (target - this.clearDist) * Math.min(1, dt * rate);
        // Never tracked beyond the shot itself: once the lens is free the
        // next obstruction closes in from the framing distance, not from a
        // stale longer one.
        this.clearDist = Math.min(this.clearDist, len);
        const squeeze = 1 - this.clearDist / len;
        if (squeeze > 1e-3) {
          occX = -dx * squeeze;
          occY = -dy * squeeze + squeeze * t.collisionLift;
          occZ = -dz * squeeze;
        }
      }
    }

    // --- look target: position + look-ahead, pulled toward landing when airborne ---
    const la = Math.min(t.lookaheadMaxM, horizSpeed * t.lookaheadSec);
    const laX = horizSpeed > 0.5 ? (input.velocity.x / horizSpeed) * la : 0;
    const laZ = horizSpeed > 0.5 ? (input.velocity.z / horizSpeed) * la : 0;
    this.tmpB.set(input.position.x + laX, input.position.y + LOOK_HEIGHT_M, input.position.z + laZ);
    // On steep terrain the flat look-ahead sits ABOVE the line of travel and
    // the player sinks to the bottom of the frame — at speed, aim along the
    // velocity instead so the view pitches with the slope.
    if (speed > 1.5) {
      const aimDist = this.behindDistM * 0.8 + la;
      this.tmpC.set(
        input.position.x + (input.velocity.x / speed) * aimDist,
        input.position.y + (input.velocity.y / speed) * aimDist,
        input.position.z + (input.velocity.z / speed) * aimDist,
      );
      this.tmpB.lerp(this.tmpC, blendW);
    }
    if (onLift) {
      // Look up the line: the mountain and the pistes you're about to ride.
      this.tmpC.set(
        input.position.x + Math.sin(input.yaw) * 30,
        input.position.y + 6,
        input.position.z - Math.cos(input.yaw) * 30,
      );
      this.tmpB.lerp(this.tmpC, this.liftBlend);
    } else if (!input.grounded && input.airtimeSec > t.anticipationStartAir) {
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
    // Snow buzz: a faint continuous tremor on the ground at speed (the board
    // chattering over corduroy) — deterministic sines on the frame clock.
    this.buzzTime += dt;
    const buzz = input.grounded && !onLift ? smoothstep(speed, 14, 30) * 0.014 : 0;
    const shakeX =
      Math.sin(this.shakeTime * 220) * this.shakeAmp * 0.5 + Math.sin(this.buzzTime * 71) * buzz;
    const shakeZ =
      Math.sin(this.shakeTime * 187 + 1.3) * this.shakeAmp * 0.5 +
      Math.sin(this.buzzTime * 53 + 0.7) * buzz;
    // Rendered position = spring state + lead (output-only lag cancel).
    this.camera.position.set(
      this.pos.x + leadX + occX + shakeX,
      this.pos.y +
        occY -
        Math.max(-0.5, this.dip) +
        Math.sin(this.buzzTime * 63 + 2.1) * buzz * 0.7,
      this.pos.z + leadZ + occZ + shakeZ,
    );
    this.camera.lookAt(this.look);

    // --- dynamic FOV and camera roll ---
    const fovTarget = fovCurveKmh(speed * 3.6) * this.fovFramingScale + sc.fovDeg;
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
