import type { LandingGrade } from '../../simulation/state/PlayerState';

/**
 * Physics-driven body layer (presentation only) — the part of the rider that
 * the clip library cannot author: how the body RESPONDS to the simulation.
 * The clips (riderAnimation.ts) give the pose family (ride / carve / brake /
 * air…); this layer adds, on top, what a real rider's body does because of
 * the forces on it:
 *
 *   - compression / extension: legs soak g-load, terrain and landings (an
 *     underdamped spring, so a heavy landing reverberates), extend on the pop
 *     and reach for the snow before touchdown;
 *   - weight shift: hips move fore/aft with braking/acceleration and the
 *     player's nose/tail weight, toe/heel with the edge load;
 *   - upper body: folds over the heel edge, stays tall over the toe edge,
 *     anticipates the turn with the shoulders, leads a spin;
 *   - arms: secondary motion — they trail a spin and overshoot after it,
 *     fly up on a heavy landing, rise for balance on chatter/skids;
 *   - head: stabilised against the bank, looks into the turn / over the
 *     shoulder when riding switch, nods on impact;
 *   - board flex: camber bows under edge load, whips on landings and pops;
 *   - microvariation: breathing (scaled by exertion), balance sway, glances.
 *
 * Pure TypeScript (no three.js): inputs are already in the rider's BODY frame
 * (the avatar resolves stance mirroring); outputs are small deltas the avatar
 * applies to bones after the mixer. Stateful but deterministic — unit-tested.
 *
 * Body frame: +nose = toward the board nose on the rider's front-foot side,
 * +toe = toward the toe edge (the chest side), +up. Rotations: `twist` about
 * up (+ = chest turns toward the nose), `fold` about the nose axis (+ = chest
 * goes over the toes), `bend` about the toe axis (+ = head goes toward nose).
 */

export interface BodyDynamicsInput {
  /** Strapped in and riding (not seated, on foot, fallen or recovering). */
  active: boolean;
  grounded: boolean;
  /** Arms belong to the grab clip while grabbing. */
  grabbing: boolean;
  speedMs: number;
  /** Edge angle in the BODY frame (deg, + = toe edge). */
  edgeDeg: number;
  edgePressure: number;
  /** 0 = clean carve, 1 = full sideslip. */
  skid: number;
  /** Terrain roughness 0..1 (probe). */
  roughness: number;
  /** World vertical velocity (m/s). */
  vy: number;
  /** Height of the body above the probed surface (m; 0 grounded). */
  heightAboveGround: number;
  airtimeSec: number;
  /** Trick spin (rad) in the body frame (+ = counter-clockwise from above). */
  spinRad: number;
  /** Steering intent in the BODY frame (−1..1, + = toe side). */
  steer: number;
  /** Nose/tail weight input along the direction of TRAVEL (+ = forward). */
  weightFore: number;
  brake: number;
  tuck: number;
  /** Visual bank toward the toe edge (rad). */
  bankRad: number;
  /** 0..1 riding tail-first (blended). */
  switchBlend: number;
  /** 0..1 pop load (jump held): the knees sink before the release. */
  popCharge?: number;
  /** Grade of the landing that just happened (read on touchdown). */
  landingGrade?: LandingGrade;
  /** On a jib: balance −1..1 in the BODY frame (+ = toward the toe edge). */
  jibBalance?: number;
  onJib?: boolean;
}

export interface BodyLayer {
  /** 0..1 how much of the layer is applied (fades on seat/foot/fall). */
  weight: number;
  /** Hip drop (m): + = legs flexed, − = extended. */
  compressM: number;
  /** Hip shift toward the nose (m). */
  hipNoseM: number;
  /** Hip shift toward the toe edge (m). */
  hipToeM: number;
  fold: number;
  bend: number;
  twist: number;
  headYaw: number;
  /** Head roll toward the toe edge (rad) — levels the eyes against the bank. */
  headRoll: number;
  /** Nod (rad, + = chin down toward the nose). */
  headNod: number;
  /** Arm raise (rad, + = away from the body) — front / rear arm. */
  armFront: number;
  armRear: number;
  /** Arms swung about the vertical (rad, + = toward the nose). */
  armSwing: number;
  /** Camber bow (m at the tips, + = tips up / reverse camber). */
  boardFlexM: number;
  /** Where the bow sits (−1 nose … +1 tail). */
  boardFlexBias: number;
  /** Torsion nose vs tail (rad). */
  boardTwist: number;
}

/** Discrete moments the layer reacted to this frame (for tests/telemetry). */
export interface BodyEvents {
  landed: number;
  popped: boolean;
  edgeChange: boolean;
}

/** Damped spring, semi-implicit Euler, substepped for stability. */
class Spring {
  x = 0;
  v = 0;
  step(target: number, hz: number, zeta: number, dt: number): number {
    const w = 2 * Math.PI * hz;
    const n = Math.max(1, Math.ceil(dt * 240));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (w * w * (target - this.x) - 2 * zeta * w * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
  reset(): void {
    this.x = 0;
    this.v = 0;
  }
}

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
const clamp01 = (v: number): number => clamp(v, 0, 1);
const smooth = (v: number, a: number, b: number): number => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Smooth 1-D value noise in −1..1 (cheap, deterministic). */
export function noise1(t: number, seed: number): number {
  const i = Math.floor(t);
  const f = t - i;
  const h = (n: number): number => {
    const s = Math.sin((n + seed * 57.13) * 127.1) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  };
  const u = f * f * (3 - 2 * f);
  return h(i) + (h(i + 1) - h(i)) * u;
}

/** Landing impact (m/s of vertical speed) at which the body is fully loaded. */
const HEAVY_LANDING_MS = 10;
/** Airtime below this is a bump the legs soak, not a landing. */
const LANDING_MIN_AIR_SEC = 0.15;

export class RiderBodyDynamics {
  private readonly compress = new Spring();
  private readonly hipNose = new Spring();
  private readonly hipToe = new Spring();
  private readonly fold = new Spring();
  private readonly bend = new Spring();
  private readonly twist = new Spring();
  private readonly headYaw = new Spring();
  private readonly headNod = new Spring();
  private readonly armRaise = new Spring();
  private readonly armSwing = new Spring();
  private readonly flex = new Spring();
  private readonly flexBias = new Spring();
  private readonly torsion = new Spring();

  private weight = 0;
  private wasActive = false;
  private wasGrounded = true;
  private lastVy = 0;
  private airVy = 0;
  private airSec = 0;
  private lastSpeed = 0;
  private lastSpin = 0;
  private edgeSide = 0;
  /** Seconds since the last landing, and how heavy it was (0..1). */
  private sinceLanding = 99;
  private landingHeavy = 0;
  /** 0..1 accumulated effort: breathing gets deeper after hard riding. */
  private exertion = 0;
  /** 0..1 decaying "saving it" after a sketchy landing, and its side. */
  private sketchy = 0;
  private sketchySide = 1;
  private time = 0;
  readonly events: BodyEvents = { landed: 0, popped: false, edgeChange: false };

  /** @param seed per-rider style seed (microvariation phases). */
  constructor(private readonly seed = 1) {}

  /** Snap everything back to neutral (teleports, respawns). */
  reset(): void {
    for (const s of [
      this.compress,
      this.hipNose,
      this.hipToe,
      this.fold,
      this.bend,
      this.twist,
      this.headYaw,
      this.headNod,
      this.armRaise,
      this.armSwing,
      this.flex,
      this.flexBias,
      this.torsion,
    ]) {
      s.reset();
    }
    this.sinceLanding = 99;
    this.landingHeavy = 0;
    this.exertion = 0;
    this.sketchy = 0;
    this.weight = 0;
    this.wasActive = false;
    this.wasGrounded = true;
    this.lastVy = 0;
    this.airVy = 0;
    this.airSec = 0;
    this.lastSpeed = 0;
    this.lastSpin = 0;
    this.edgeSide = 0;
    this.sketchySide = 1;
    this.time = 0;
    this.events.landed = 0;
    this.events.popped = false;
    this.events.edgeChange = false;
  }

  update(s: Readonly<BodyDynamicsInput>, dtSec: number): BodyLayer {
    const dt = clamp(dtSec, 1e-4, 0.05);
    this.time += dt;
    const t = this.time;
    const ev = this.events;
    ev.landed = 0;
    ev.popped = false;
    ev.edgeChange = false;

    // A seat, a fall or a respawn is not part of a riding trajectory. Resume
    // from the current sample rather than deriving impulses from stale input.
    if (s.active && !this.wasActive) {
      this.wasGrounded = s.grounded;
      this.lastVy = s.vy;
      this.lastSpeed = s.speedMs;
      this.lastSpin = s.spinRad;
      this.airVy = s.vy;
      this.airSec = 0;
      this.edgeSide = Math.sign(s.edgeDeg);
      this.sinceLanding = 99;
      this.landingHeavy = 0;
      this.sketchy = 0;
    }

    this.weight += ((s.active ? 1 : 0) - this.weight) * Math.min(1, dt * (s.active ? 4 : 10));

    const speedK = smooth(s.speedMs, 3, 22);
    const edge = clamp01(Math.abs(s.edgeDeg) / 35);
    const side = Math.sign(s.edgeDeg);
    const load = edge * (0.5 + 0.5 * clamp01(s.edgePressure)) * smooth(s.speedMs, 2, 12);
    const toeLoad = side > 0 ? load : 0;
    const heelLoad = side < 0 ? load : 0;
    const sw = clamp01(s.switchBlend);
    /** Travel frame → body frame along the board (riding tail-first flips it). */
    const travel = 1 - 2 * sw;
    const steer = clamp(s.steer, -1, 1);

    // --- discrete moments -------------------------------------------------
    if (s.active) {
      if (s.grounded && !this.wasGrounded && this.airSec > LANDING_MIN_AIR_SEC) {
        const impact = Math.max(0, -this.airVy);
        const heavy = clamp01((impact - 1.5) / (HEAVY_LANDING_MS - 1.5));
        ev.landed = Math.max(0.05, heavy);
        this.landingHeavy = Math.max(this.landingHeavy * 0.5, heavy);
        this.sinceLanding = 0;
        // Legs soak it (deeper and slower the heavier), chest crunches over,
        // head nods, arms fly up, the board whips.
        this.compress.v += 0.7 + 2.6 * heavy;
        this.fold.v += 1.2 + 3.2 * heavy;
        this.headNod.v += 2 + 7 * heavy;
        this.armRaise.v += 2 + 7 * heavy;
        this.flex.v += 0.5 + 1.9 * heavy;
        this.exertion = clamp01(this.exertion + 0.35 * heavy);
        if (s.landingGrade === 'sketchy') {
          // Sketchy: it doesn't settle — hips thrown to one side, shoulders
          // wrenched, arms windmilling to save it.
          this.sketchy = 1;
          this.sketchySide = this.sketchySide > 0 ? -1 : 1;
          this.hipToe.v += this.sketchySide * 0.9;
          this.twist.v += this.sketchySide * 5;
          this.armRaise.v += 7;
          this.compress.v += 0.8;
        } else if (s.landingGrade === 'stomped') {
          // Stomped: absorbed and quiet — the arms stay composed.
          this.armRaise.v *= 0.5;
        }
      }
      if (!s.grounded && this.wasGrounded && s.vy > 1.5) {
        // Pop: explosive extension off a loaded tail, chest lifts.
        ev.popped = true;
        this.compress.v -= 1.3;
        this.fold.v -= 0.8;
        this.flex.v += 0.35;
        this.flexBias.v += 6;
      }
      if (s.grounded && edge > 0.18 && side !== 0 && side !== this.edgeSide) {
        // Edge-to-edge: a short up-unweighting between turns.
        if (this.edgeSide !== 0) {
          ev.edgeChange = true;
          this.compress.v -= 0.35 * speedK;
          this.torsion.v += side * 0.4 * speedK;
        }
        this.edgeSide = side;
      }
    }
    if (s.grounded) {
      this.airSec = 0;
    } else {
      this.airSec += dt;
      this.airVy = s.vy;
    }

    // Terrain absorption: a sudden upward push of the ground (vy rising while
    // grounded) folds the legs; a drop-away lets them extend. High-pass by
    // construction — smooth slopes change vy slowly.
    if (s.active && s.grounded && this.wasGrounded) {
      const dvy = clamp(s.vy - this.lastVy, -1.5, 1.5);
      this.compress.v += dvy * 0.55;
    }
    // Longitudinal acceleration (travel frame): braking throws weight back.
    const accel = clamp((s.speedMs - this.lastSpeed) / dt, -12, 12);
    // Spin rate (body frame, rad/s).
    let dSpin = s.spinRad - this.lastSpin;
    if (Math.abs(dSpin) > 1.5) dSpin = 0; // spin reset at touchdown
    const spinRate = clamp(dSpin / dt, -12, 12);

    this.sinceLanding += dt;
    this.sketchy = Math.max(0, this.sketchy - dt * 1.1);
    const charge = clamp01(s.popCharge ?? 0);
    const jib = s.onJib ? clamp(s.jibBalance ?? 0, -1.3, 1.3) : 0;
    this.landingHeavy = Math.max(0, this.landingHeavy - dt * 0.8);
    this.exertion = clamp01(this.exertion + (load * 0.04 - 0.03) * dt);

    // --- targets ----------------------------------------------------------
    const airborne = !s.grounded && s.airtimeSec > 0.05;
    const descending = airborne && s.vy < -1;
    /** 0..1 the snow is coming: legs reach for it just before touchdown. */
    const spotting = descending ? 1 - smooth(s.heightAboveGround, 0.4, 1.8) : 0;
    const instability = clamp01(
      s.skid * 0.8 * speedK +
        s.roughness * speedK * 0.7 +
        (airborne ? 0.25 : 0) +
        this.landingHeavy * 0.6,
    );

    let compressT: number;
    if (!s.grounded && s.airtimeSec < 0.15 && s.vy > 1) {
      // Just off the lip: the legs are still extending from the pop.
      compressT = -0.04;
    } else if (airborne) {
      // Knees come up after the pop, then extend toward the landing.
      compressT = 0.09 * (1 - spotting) - 0.03 * spotting;
    } else {
      compressT =
        0.015 + 0.06 * speedK + 0.07 * load + 0.03 * clamp01(s.brake) + 0.02 * s.skid - 0.03 * sw;
      // Loading the pop: the knees sink, ready to spring.
      compressT += 0.13 * charge;
      // On a box: soft knees, centred.
      if (s.onJib) compressT += 0.03;
    }
    // A heavy landing softens the legs for a moment: deeper, slower sink.
    const legHz = airborne ? 4 : 3.2 - 1.1 * this.landingHeavy;
    const legZeta = airborne ? 0.8 : 0.42 + 0.1 * sw;
    const jitter = s.grounded ? noise1(t * 11, this.seed) * s.roughness * speedK * 0.018 : 0;

    const hipNoseT =
      travel *
      (0.05 * clamp(s.weightFore, -1, 1) - clamp(accel * 0.004, -0.045, 0.045) - 0.012 * sw);
    const hipToeT =
      0.045 * toeLoad -
      0.05 * heelLoad -
      0.025 * clamp01(s.brake) +
      // Balancing on a jib: the hips chase the balance point.
      0.05 * jib +
      Math.sin(t * 9) * 0.05 * this.sketchy * this.sketchySide;

    const breath =
      Math.sin(t * 2 * Math.PI * (0.24 + 0.14 * this.exertion)) * (0.012 + 0.03 * this.exertion);
    const sway = noise1(t * 0.45, this.seed + 3) * 0.035 * (1 + 1.6 * sw) * (1 - 0.6 * speedK);
    const foldT =
      0.3 * heelLoad -
      0.12 * toeLoad +
      0.16 * speedK +
      0.1 * clamp01(s.brake) +
      (airborne ? 0.12 * (1 - spotting) : 0) -
      0.08 * sw +
      breath +
      // Loading the pop folds the chest over the knees.
      0.12 * charge;
    const bendT =
      travel * (0.12 * clamp(s.weightFore, -1, 1) - clamp(accel * 0.01, -0.1, 0.1)) + sway;
    // Shoulders lead the turn (toe turn closes the chest toward the tail) and
    // lead a spin; riding switch opens them toward the travel direction.
    const leadSpin = clamp(spinRate * 0.07, -0.6, 0.6);
    const twistT =
      -steer * travel * 0.3 * (0.4 + 0.6 * speedK) -
      0.38 * sw +
      leadSpin +
      noise1(t * 0.3, this.seed + 7) * 0.04 +
      // Balancing on a box: small corrections, bigger the closer to falling.
      (s.onJib ? noise1(t * 2.3, this.seed + 19) * 0.12 * (0.3 + Math.abs(jib)) : 0) +
      // Saving a sketchy landing: the shoulders wrench back and forth.
      Math.sin(t * 7) * 0.25 * this.sketchy * this.sketchySide;
    // Head: into the turn, spotting the spin, over the shoulder in switch;
    // glances around at low speed, locks on at speed.
    const glance = noise1(t * 0.22, this.seed + 11) * 0.3 * (1 - speedK) * (airborne ? 0 : 1);
    const headYawT = -steer * travel * 0.35 - 1.05 * sw + clamp(spinRate * 0.1, -0.8, 0.8) + glance;
    const headNodT = 0.1 * speedK - 0.1 * spotting + 0.05 * clamp01(s.brake);
    // Arms: balance on chatter/skids/air; a touch wider in switch.
    const armT =
      0.45 * instability +
      0.18 * sw +
      noise1(t * 0.7, this.seed + 5) * 0.05 +
      // Jib: arms out like a tightrope, higher the closer to falling off.
      (s.onJib ? 0.35 + 0.5 * Math.abs(jib) : 0) +
      0.6 * this.sketchy;
    // Arms trail the shoulders and a spin (lagging spring → overshoot).
    const swingT = clamp(-spinRate * 0.1, -0.9, 0.9) - 0.35 * (this.twist.x - leadSpin);

    // Board: camber bows under edge load and the rider's weight; chatter.
    const chatter = s.grounded
      ? noise1(t * 37, this.seed + 13) * 0.004 * (s.roughness + s.skid) * speedK
      : 0;
    const flexT = s.grounded ? 0.028 * load + 0.012 * speedK + 0.01 * clamp01(s.brake) : -0.004;
    const biasT = clamp(-hipNoseT * 12, -0.6, 0.6);
    const torsionT = s.grounded ? steer * 0.05 * speedK : 0;

    // --- integrate (inactive: everything relaxes to neutral) ---------------
    const on = s.active ? 1 : 0;
    const compressM = this.compress.step(compressT * on, legHz, legZeta, dt);
    const hipNoseM = this.hipNose.step(hipNoseT * on, 2.4, 0.75, dt);
    const hipToeM = this.hipToe.step(hipToeT * on, 2.8, 0.7, dt);
    const fold = this.fold.step(foldT * on, 2.2, 0.5, dt);
    const bend = this.bend.step(bendT * on, 2, 0.7, dt);
    const twist = this.twist.step(twistT * on, 2.6 - 0.6 * sw, 0.6, dt);
    const headYaw = this.headYaw.step(headYawT * on, 3.5, 0.85, dt);
    const headNod = this.headNod.step(headNodT * on, 4.5, 0.35, dt);
    const armRaise = this.armRaise.step(armT * on, 2.2, 0.38, dt);
    const armSwing = this.armSwing.step(swingT * on, 1.5, 0.32, dt);
    const flex = this.flex.step(flexT * on, 7, 0.28, dt);
    const flexBias = this.flexBias.step(biasT * on, 5, 0.5, dt);
    const torsion = this.torsion.step(torsionT * on, 5, 0.4, dt);

    this.wasGrounded = s.grounded;
    this.lastVy = s.vy;
    this.lastSpeed = s.speedMs;
    this.lastSpin = s.spinRad;
    this.wasActive = s.active;

    const arms = s.grabbing ? 0 : 1;
    // Front arm leads the turn/balance a bit more than the rear arm.
    const armBias = noise1(t * 0.5, this.seed + 17) * 0.06;
    return {
      weight: this.weight,
      compressM: clamp(compressM + jitter, -0.06, 0.24),
      hipNoseM: clamp(hipNoseM, -0.08, 0.08),
      hipToeM: clamp(hipToeM, -0.08, 0.08),
      fold: clamp(fold, -0.4, 0.7),
      bend: clamp(bend, -0.3, 0.3),
      twist: clamp(twist, -0.8, 0.8),
      headYaw: clamp(headYaw, -1.3, 1.3),
      headRoll: clamp(-s.bankRad * 0.5 * on, -0.35, 0.35),
      headNod: clamp(headNod, -0.3, 0.6),
      armFront: arms * clamp(armRaise * (1.1 + 0.25 * steer * travel) + armBias, -0.3, 1.3),
      armRear: arms * clamp(armRaise * (0.9 - 0.25 * steer * travel) - armBias, -0.3, 1.3),
      armSwing: arms * clamp(armSwing, -1, 1),
      boardFlexM: clamp(flex + chatter, -0.02, 0.06),
      boardFlexBias: clamp(flexBias, -1, 1),
      boardTwist: clamp(torsion, -0.12, 0.12),
    };
  }
}
