import type { BodyHandle, PhysicsWorld } from '../../physics/PhysicsWorld';
import type { PlayerState } from '../state/PlayerState';
import {
  addVec,
  cross,
  decomposeVelocity,
  dot,
  forwardOnSurface,
  lateralFromForwardNormal,
  projectOnPlane,
  rateBlend,
  scaleVec,
  vecLength,
} from '../physics/snowboardMath';
import { smoothstep01 } from '../math';
import {
  availableLateralGrip,
  edgeGripFactor,
  normalLoad,
  yawSpeedFactor,
  DEFAULT_TUNING,
  type SnowboardTuning,
} from '../tuning/SnowboardTuning';
import type { ResolvedControls } from '../controls/ControlTypes';
import { popCanFire } from './popPolicy';

/**
 * Degree-space companion of wrapPi. NOT derived from it (`wrapPi(deg·π/180)
 * ·180/π` is only mathematically equal): the round-trip through radians
 * differs from this expression by whole ulps (wrapDeg(359) is exactly −1,
 * the derived form is not), and slipAngleDeg drives grip, scrub and the fall
 * FSM — a refactor must not move the physics by a float hair.
 */
function wrapDeg(deg: number): number {
  return ((deg + 540) % 360) - 180;
}

/**
 * Snowboard model (P3 — one physics for both controllers).
 *
 * Consumes ResolvedControls (the output of the mode/assist layer): steering
 * rotates the board's yaw with authority that scales with EDGE ENGAGEMENT
 * (a flat base pivots poorly — you turn a snowboard by edging it); the edge
 * can only rotate the velocity by what the available grip allows
 * (θ_v = a_max·dt/v). Unmet rotation becomes slip — kinetic snow friction
 * scrubs energy and the slip angle releases the edge grip. Carve, skid,
 * braking (plow + skid scrub), excessive edge and ice are regimes of this
 * single loop.
 */
export class SnowboardPhysicsSystem {
  constructor(
    private readonly physics: PhysicsWorld,
    private readonly handle: BodyHandle,
    private readonly tuning: SnowboardTuning = DEFAULT_TUNING,
  ) {}

  update(controls: ResolvedControls, dtSec: number, player: PlayerState): void {
    const velocity = this.physics.getLinvel(this.handle);
    const grounded = player.grounded;
    const normal = player.groundNormal;
    const speed = vecLength(velocity);
    // Rider condition gate (P8): FALLEN suspends control, RECOVERING ramps
    // it back. The board keeps its friction/alignment loop (slides naturally).
    const control = player.controlAuthority;

    // --- 1. edge angle tracks the resolved target (rate-limited) ---
    const maxEdge = this.tuning.maxEdgeAngleDeg;
    const edgeTargetDeg = Math.max(-maxEdge, Math.min(maxEdge, controls.edgeTargetDeg)) * control;
    const edgeBlend = rateBlend(this.tuning.edgeResponseRate, dtSec);
    player.board.edgeAngleDeg += (edgeTargetDeg - player.board.edgeAngleDeg) * edgeBlend;
    player.board.edgeSide =
      player.board.edgeAngleDeg > 2 ? 'toe' : player.board.edgeAngleDeg < -2 ? 'heel' : 'none';
    const edgeMagnitude = Math.abs(player.board.edgeAngleDeg);

    // --- 2. steering → yaw: authority grows with speed AND edge engagement ---
    const stabilization =
      controls.stabilization * (1 - this.tuning.tuckStabilizationTradeoff * controls.tuck01);
    const slipMagnitude = Math.abs(player.board.slipAngleDeg);
    const stabilityDamp =
      1 -
      this.tuning.tuckStabilizationTradeoff *
        stabilization *
        Math.min(1, slipMagnitude / this.tuning.slipStabilityDampDeg);
    const edgeAuthority =
      this.tuning.flatBaseYawAuthority +
      this.tuning.edgeAuthorityRange * edgeGripFactor(edgeMagnitude, this.tuning);
    const tailness = Math.max(0, controls.frontBackWeight);
    const authority =
      yawSpeedFactor(speed, this.tuning) *
      edgeAuthority *
      (1 + this.tuning.tailAuthorityBonus * tailness) *
      (grounded ? 1 : this.tuning.airSteerFactor);
    const stickYawRate =
      controls.steerYaw * this.tuning.yawRateMax * authority * stabilityDamp * control;

    // --- 2b. what the edge can carry: the carve rate ---
    // Turn rate (rad/s) the edge's grip pays for right now (last tick's
    // slip): the yardstick of the assist's yaw limit.
    const nosiness = Math.max(0, -controls.frontBackWeight);
    const pressure01 = Math.min(
      1,
      Math.max(controls.pressure01, player.board.edgePressure) +
        this.tuning.nosePressureBonus * nosiness,
    );
    // Surface roughness (P8) is feel-only: it bleeds grip, never launches.
    const roughGrip = 1 - player.surfaceRoughness * this.tuning.roughGripLoss;
    const gripScale =
      (1 - this.tuning.brakeGripRelease * controls.brake01) * // brake breaks traction earlier (skid tool)
      roughGrip *
      control;
    const carveRate = grounded
      ? (availableLateralGrip(
          {
            edgeAngleDeg: edgeMagnitude,
            slipAngleDeg: player.board.slipAngleDeg,
            speed: Math.hypot(velocity.x, velocity.z),
            pressure01,
          },
          this.tuning,
        ) *
          gripScale *
          this.tuning.assistGripShare) /
        Math.max(speed, this.tuning.assistLimitFromMs)
      : 0;

    let yawRate = stickYawRate;

    // Grip-limited yaw (Simple assist): the board is not turned faster than
    // the edge can bring the rider round, plus the little it takes to hold
    // a hint of slide — so more stick is always more turn, at any speed.
    // Fades in with speed (a slow board pivots) and out with the brake.
    if (grounded && controls.yawGripLimit01 > 0 && yawRate !== 0) {
      // Slip is travel − board: positive `lead` = the board already ahead of
      // the travel in the direction it is being turned.
      const lead = -Math.sign(yawRate) * player.board.slipAngleDeg;
      const open =
        (Math.max(0, this.tuning.assistSlipTargetDeg - lead) *
          Math.PI *
          this.tuning.assistSlipGain) /
        180;
      const limited = Math.sign(yawRate) * Math.min(Math.abs(yawRate), carveRate + open);
      const weight =
        controls.yawGripLimit01 *
        smoothstep01(speed, this.tuning.assistLimitFromMs, this.tuning.assistLimitFullMs);
      yawRate += (limited - yawRate) * weight;
    }
    player.yaw += yawRate * dtSec;

    // --- 3. board frame from yaw + surface ---
    const forward = forwardOnSurface(player.yaw, normal);
    const lateral = lateralFromForwardNormal(forward, normal);
    player.boardForward.x = forward.x;
    player.boardForward.y = forward.y;
    player.boardForward.z = forward.z;
    player.boardLateral.x = lateral.x;
    player.boardLateral.y = lateral.y;
    player.boardLateral.z = lateral.z;

    // --- 4. partial alignment: only the INTO-surface velocity is redirected ---
    let shaped = velocity;
    if (grounded && dot(velocity, normal) < 0) {
      const tangent = projectOnPlane(velocity, normal);
      const blend = rateBlend(this.tuning.alignRate, dtSec);
      shaped = addVec(scaleVec(tangent, blend), scaleVec(velocity, 1 - blend));
    }

    // --- 5. headings & slip angle (the carve↔skid signal) ---
    const dec = decomposeVelocity(shaped, normal, forward, lateral);
    const boardHeadingDeg = (player.yaw * 180) / Math.PI;
    const horizontalSpeed = Math.hypot(shaped.x, shaped.z);
    const velocityHeadingDeg =
      horizontalSpeed > 0.3 ? (Math.atan2(shaped.x, -shaped.z) * 180) / Math.PI : boardHeadingDeg;
    const slipAngleDeg = wrapDeg(velocityHeadingDeg - boardHeadingDeg);

    // --- 6. grip budget: how much velocity rotation the edge can pay for ---
    const gN = normalLoad(normal.y);
    // Nose weight bites a bit more; pressure commitment adds to edge load
    // (pressure01 and the brake/roughness scale come from step 2b).
    const aMax = grounded
      ? availableLateralGrip(
          { edgeAngleDeg: edgeMagnitude, slipAngleDeg, speed: horizontalSpeed, pressure01 },
          this.tuning,
        ) * gripScale
      : 0;

    const deltaYaw = yawRate * dtSec;
    const tangentSpeed = vecLength(dec.tangent);
    let next = shaped;

    let aApplied = 0;
    let skidInstant = 0;
    if (grounded && tangentSpeed > 0.05 && Math.abs(deltaYaw) > 1e-6) {
      const budget = (aMax * dtSec) / Math.max(tangentSpeed, 0.5);
      const appliedYaw = Math.sign(deltaYaw) * Math.min(Math.abs(deltaYaw), budget);
      skidInstant = 1 - Math.abs(appliedYaw) / Math.abs(deltaYaw);

      // Rotate the in-plane velocity by the paid rotation (Rodrigues around N).
      const rotAngle = -appliedYaw;
      const cosA = Math.cos(rotAngle);
      const sinA = Math.sin(rotAngle);
      const rotated = addVec(
        scaleVec(dec.tangent, cosA),
        scaleVec(cross(normal, dec.tangent), sinA),
      );
      next = addVec(rotated, dec.normalV);
      aApplied = (tangentSpeed * Math.abs(appliedYaw)) / dtSec;
    }

    // --- 7. residual lateral kill within leftover grip (clean carve holds) ---
    if (grounded) {
      const after = decomposeVelocity(next, normal, forward, lateral);
      const leftover = Math.max(0, aMax - aApplied);
      const killPerSec = Math.abs(after.latSpeed) * this.tuning.carveLateralKillRate;
      const killApplied = Math.min(killPerSec * dtSec, leftover * dtSec, Math.abs(after.latSpeed));
      const latSpeed = after.latSpeed - Math.sign(after.latSpeed) * killApplied;
      next = addVec(
        addVec(after.normalV, scaleVec(forward, after.longSpeed)),
        scaleVec(lateral, latSpeed),
      );
      aApplied += killApplied / dtSec;
    }

    // --- 8. contact friction with the snow, by component ---
    // Longitudinal: base glide, plowing toward the flat-base μ with brake.
    // Lateral: kinetic scrub — sliding sideways over snow wastes energy.
    // Tail weight scrubs more (loose, pivot-happy stance).
    if (grounded) {
      const now = decomposeVelocity(next, normal, forward, lateral);
      let longSpeed = now.longSpeed;
      // Rough snow scrubs the base (P8 feel channel); a fallen rider slides
      // on the deck — extra scrub brings the tumble to a stop.
      const mu =
        this.tuning.glideFriction +
        (this.tuning.plowFriction - this.tuning.glideFriction) * controls.brake01 +
        player.surfaceRoughness * this.tuning.roughFrictionAdd +
        this.tuning.fallSlideFriction * (1 - control);
      const frictionDelta = mu * gN * dtSec;
      if (Math.abs(longSpeed) <= frictionDelta) {
        longSpeed = 0;
      } else {
        longSpeed -= Math.sign(longSpeed) * frictionDelta;
      }

      const slideFactor = smoothstep01(
        Math.abs(slipAngleDeg),
        this.tuning.slipBreakDeg,
        this.tuning.slipScrubSaturationFactor * this.tuning.slipFullReleaseDeg,
      );
      const scrubDecel =
        this.tuning.surface.kineticFriction *
        gN *
        slideFactor *
        (1 + this.tuning.tailScrubBonus * tailness);
      const scrubDelta = scrubDecel * dtSec;
      let latSpeed = now.latSpeed;
      if (Math.abs(latSpeed) <= scrubDelta) {
        latSpeed = 0;
      } else {
        latSpeed -= Math.sign(latSpeed) * scrubDelta;
      }

      next = addVec(addVec(now.normalV, scaleVec(forward, longSpeed)), scaleVec(lateral, latSpeed));
    }

    // --- 9. drag (tuck analog) + pop + skating ---
    const dragK = this.tuning.drag * (1 - (1 - this.tuning.tuckDragFactor) * controls.tuck01);
    next = scaleVec(next, Math.max(0, 1 - dragK * vecLength(next) * dtSec));
    // Pop (P20): the impulse scales with the load and the lip timing; a
    // release just after the board left the snow still pops (coyote time).
    if (controls.pop && popCanFire(player, grounded, control)) {
      // You can't pop while still sinking into the snow: the into-surface
      // velocity (a landing, a ramp curving up under the board) is spent
      // first, then the legs extend. Otherwise the pop nets a small rise
      // the contact retention reads as rolling over a crest and cancels.
      const up = player.boardUp;
      const into = next.x * up.x + next.y * up.y + next.z * up.z;
      if (into < 0) next = addVec(next, scaleVec(up, -into));
      next = addVec(next, scaleVec(up, this.tuning.jumpSpeed * controls.popScale));
    }

    // Skating (P8): propulsion on flats — an impulse along boardForward, not
    // a velocity set. Only while RIDING (full authority), grounded, slow and
    // on approximately flat terrain; cooldown paces repeated pushes.
    player.skateCooldownSec = Math.max(0, player.skateCooldownSec - dtSec);
    if (
      controls.skate &&
      grounded &&
      player.condition === 'RIDING' &&
      player.skateCooldownSec <= 0 &&
      speed <= this.tuning.skateMaxSpeedMs &&
      player.slopeAngleDeg <= this.tuning.skateMaxSlopeDeg
    ) {
      const speedFactor = Math.max(0, 1 - speed / this.tuning.skateMaxSpeedMs);
      // Pushes lose bite as the grade rises: skating a gentle incline is
      // possible but slow, and past skateMaxSlopeDeg it is gone entirely.
      const slopeFactor = Math.max(
        0,
        1 - (player.slopeAngleDeg / this.tuning.skateMaxSlopeDeg) * 0.7,
      );
      next = addVec(
        next,
        scaleVec(forward, this.tuning.skateImpulseMs * speedFactor * slopeFactor),
      );
      player.skateCooldownSec = this.tuning.skateCooldownSec;
    }

    // --- 9b. terminal velocity (hard cap on TOTAL speed) ---
    // 34 m/s sits above the drag-reachable tuck terminal (~32.5 on a 30° fall
    // line), so it only clamps extremes (teleport/edge-case blowups), never
    // real riding. See SnowboardTuning.terminalVelocityMs.
    const totalSpeed = vecLength(next);
    if (totalSpeed > this.tuning.terminalVelocityMs) {
      next = scaleVec(next, this.tuning.terminalVelocityMs / totalSpeed);
    }

    this.physics.setLinvel(this.handle, next);

    // --- 10. observables (smoothed; edgePressure feeds back into grip) ---
    const board = player.board;
    const usage01 = Math.min(1, aApplied / this.tuning.baseLateralGrip);
    const smooth = rateBlend(this.tuning.readoutSmoothRate, dtSec);
    board.edgePressure += (usage01 - board.edgePressure) * smooth;
    board.skidRatio += (skidInstant - board.skidRatio) * smooth;
    board.grip = Math.min(1, aMax / this.tuning.baseLateralGrip);
    board.boardHeadingDeg = boardHeadingDeg;
    board.velocityHeadingDeg = velocityHeadingDeg;
    board.slipAngleDeg = slipAngleDeg;
    board.turnRadius = aApplied > 0.2 ? (horizontalSpeed * horizontalSpeed) / aApplied : 0;
  }
}
