import type { BodyHandle, PhysicsWorld } from '../../physics/PhysicsWorld';
import type { InputSnapshot } from '../state/InputSnapshot';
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
import {
  availableLateralGrip,
  normalLoad,
  smoothstep01,
  yawSpeedFactor,
  DEFAULT_TUNING,
  type SnowboardTuning,
} from '../tuning/SnowboardTuning';

function wrapDeg(deg: number): number {
  return ((deg + 540) % 360) - 180;
}

/**
 * Snowboard model (P2.5 — demand vs. grip, docs/PHYSICS.md).
 *
 * Each tick: steering rotates the board's yaw; the edge can only rotate the
 * VELOCITY by what the available grip allows (θ_v = a_max·dt/v). Rotation the
 * grip cannot deliver becomes slip — the board is now skidding, kinetic snow
 * friction scrubs energy, and the slip angle feeds back into the grip curve
 * (the edge releases as it slides). Carve, skid, braking, excessive edge and
 * loss of grip are all regimes of this single loop — no special cases.
 */
export class SnowboardPhysicsSystem {
  constructor(
    private readonly physics: PhysicsWorld,
    private readonly handle: BodyHandle,
    private readonly tuning: SnowboardTuning = DEFAULT_TUNING,
  ) {}

  update(input: InputSnapshot, dtSec: number, player: PlayerState): void {
    const velocity = this.physics.getLinvel(this.handle);
    const grounded = player.grounded;
    const normal = player.groundNormal;
    const speed = vecLength(velocity);

    // --- 1. steering intent → yaw rate ---
    const steer = Math.min(1, Math.max(-1, input.moveRight));
    const authority =
      yawSpeedFactor(speed, this.tuning) * (grounded ? 1 : this.tuning.airSteerFactor);
    const yawRate = steer * this.tuning.yawRateMax * authority;
    player.yaw += yawRate * dtSec;

    // --- 2. edge angle: steering leans the board; braking releases it ---
    const braking = input.brake;
    const edgeTargetDeg = grounded && !braking ? steer * this.tuning.maxEdgeAngleDeg : 0;
    const edgeBlend = rateBlend(this.tuning.edgeResponseRate, dtSec);
    player.board.edgeAngleDeg += (edgeTargetDeg - player.board.edgeAngleDeg) * edgeBlend;
    player.board.edgeSide =
      player.board.edgeAngleDeg > 2 ? 'toe' : player.board.edgeAngleDeg < -2 ? 'heel' : 'none';
    const edgeMagnitude = Math.abs(player.board.edgeAngleDeg);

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
    const aMax = grounded
      ? availableLateralGrip(
          {
            edgeAngleDeg: edgeMagnitude,
            slipAngleDeg,
            speed: horizontalSpeed,
            pressure01: player.board.edgePressure,
          },
          this.tuning,
        )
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

      // Rotate the in-plane velocity by the paid rotation (Rodrigues around N;
      // negative angle = right-hand turn matches positive yaw).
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

    // --- 8. longitudinal friction: glide, plow while braking, skid scrub ---
    if (grounded) {
      const now = decomposeVelocity(next, normal, forward, lateral);
      let longSpeed = now.longSpeed;
      const mu = braking ? this.tuning.plowFriction : this.tuning.glideFriction;
      const frictionDelta = mu * gN * dtSec;
      if (Math.abs(longSpeed) <= frictionDelta) {
        longSpeed = 0;
      } else {
        longSpeed -= Math.sign(longSpeed) * frictionDelta;
      }

      // Kinetic scrub: sliding sideways over snow wastes forward energy.
      const slideFactor = smoothstep01(
        Math.abs(slipAngleDeg),
        this.tuning.slipBreakDeg,
        2 * this.tuning.slipFullReleaseDeg,
      );
      const scrubDecel = this.tuning.surface.kineticFriction * gN * slideFactor;
      if (Math.abs(longSpeed) <= scrubDecel * dtSec) {
        longSpeed = 0;
      } else {
        longSpeed -= Math.sign(longSpeed) * scrubDecel * dtSec;
      }

      next = addVec(
        addVec(now.normalV, scaleVec(forward, longSpeed)),
        scaleVec(lateral, now.latSpeed),
      );
    }

    // --- 9. drag + pop ---
    const dragK = this.tuning.drag * (input.tuck ? this.tuning.tuckDragFactor : 1);
    next = scaleVec(next, Math.max(0, 1 - dragK * vecLength(next) * dtSec));
    if (input.jumpPressed && grounded) {
      next = addVec(next, scaleVec(player.boardUp, this.tuning.jumpSpeed));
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
