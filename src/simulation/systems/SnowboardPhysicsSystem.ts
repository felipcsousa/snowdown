import type { BodyHandle, PhysicsWorld } from '../../physics/PhysicsWorld';
import type { InputSnapshot } from '../state/InputSnapshot';
import type { PlayerState } from '../state/PlayerState';
import type { Vec3 } from '../state/Vec3';
import { GRAVITY_ACCEL } from '../physics/snowboardMath';
import {
  addVec,
  decomposeVelocity,
  dot,
  forwardOnSurface,
  lateralFromForwardNormal,
  projectOnPlane,
  rateBlend,
  scaleVec,
  vecLength,
} from '../physics/snowboardMath';
import { SNOWBOARD } from '../config';

export interface SnowboardConfig {
  steerRate: number;
  steerSpeedRamp: number;
  airSteerFactor: number;
  alignRate: number;
  longFriction: number;
  brakeFriction: number;
  latGrip: number;
  latGripBrake: number;
  airLatGrip: number;
  drag: number;
  tuckDragFactor: number;
  jumpSpeed: number;
}

/**
 * Rudimentary snowboard model (docs/PHYSICS.md — P2). Runs at the start of
 * each fixed tick, shaping the rigid body's velocity before Rapier integrates:
 *
 *   steering → yaw → board frame → velocity alignment → friction/grip →
 *   drag → pop
 *
 * Gravity and contact resolution stay in Rapier; carve emerges from strong
 * lateral grip plus yaw steering (no special "turn" command).
 */
export class SnowboardPhysicsSystem {
  constructor(
    private readonly physics: PhysicsWorld,
    private readonly handle: BodyHandle,
    private readonly config: SnowboardConfig = SNOWBOARD,
  ) {}

  update(input: InputSnapshot, dtSec: number, player: PlayerState): void {
    const velocity = this.physics.getLinvel(this.handle);
    const grounded = player.grounded;
    const normal = player.groundNormal;
    const speed = vecLength(velocity);

    // --- steering intent → yaw (authority grows with speed, reduced in air) ---
    const baseAuthority = 0.25;
    const authority =
      (baseAuthority + 0.75 * Math.min(1, speed / this.config.steerSpeedRamp)) *
      (grounded ? 1 : this.config.airSteerFactor);
    const yawRate = input.moveRight * this.config.steerRate * authority;
    player.yaw += yawRate * dtSec;

    // --- board frame from yaw + surface ---
    const forward = forwardOnSurface(player.yaw, normal);
    const lateral = lateralFromForwardNormal(forward, normal);
    player.boardForward.x = forward.x;
    player.boardForward.y = forward.y;
    player.boardForward.z = forward.z;
    player.boardLateral.x = lateral.x;
    player.boardLateral.y = lateral.y;
    player.boardLateral.z = lateral.z;

    // --- partial alignment: redirect INTO-surface velocity onto the plane ---
    // Only the into-normal component is removed (landings, slope changes);
    // a separating velocity (jump, cresting a rolloff) must pass untouched.
    let shaped = velocity;
    if (grounded && dot(velocity, normal) < 0) {
      const tangent = projectOnPlane(velocity, normal);
      const blend = rateBlend(this.config.alignRate, dtSec);
      shaped = addVec(scaleVec(tangent, blend), scaleVec(velocity, 1 - blend));
    }

    // --- decompose and apply longitudinal friction + lateral grip ---
    const dec = decomposeVelocity(shaped, normal, forward, lateral);
    const cosSlope = Math.max(0, normal.y); // ≈ cos(slope): normal force factor
    const mu = grounded ? (input.brake ? this.config.brakeFriction : this.config.longFriction) : 0;
    let longSpeed = dec.longSpeed;
    const frictionDelta = mu * GRAVITY_ACCEL * cosSlope * dtSec;
    if (Math.abs(longSpeed) <= frictionDelta) {
      longSpeed = 0;
    } else {
      longSpeed -= Math.sign(longSpeed) * frictionDelta;
    }

    const gripRate = grounded
      ? input.brake
        ? this.config.latGripBrake
        : this.config.latGrip
      : this.config.airLatGrip;
    const latSpeed = dec.latSpeed * (1 - rateBlend(gripRate, dtSec));

    let next: Vec3 = addVec(
      addVec(dec.normalV, scaleVec(forward, longSpeed)),
      scaleVec(lateral, latSpeed),
    );

    // --- quadratic drag (reduced while tucking) ---
    const dragK = this.config.drag * (input.tuck ? this.config.tuckDragFactor : 1);
    next = scaleVec(next, Math.max(0, 1 - dragK * vecLength(next) * dtSec));

    // --- pop along boardUp ---
    if (input.jumpPressed && grounded) {
      next = addVec(next, scaleVec(player.boardUp, this.config.jumpSpeed));
    }

    this.physics.setLinvel(this.handle, next);

    // --- observables for telemetry/debug ---
    const absLong = Math.abs(longSpeed);
    const absLat = Math.abs(latSpeed);
    player.board.skidRatio = absLong + absLat > 1e-4 ? absLat / (absLat + absLong) : 0;
    player.board.grip = Math.min(1, gripRate / this.config.latGrip);
    const speedAfter = vecLength(next);
    player.turnRadiusEstimate =
      Math.abs(yawRate) > 0.05 && speedAfter > 0.5 ? speedAfter / Math.abs(yawRate) : 0;
    // Sem Pro mode: edge continua placeholder até o modelo de edge/pressão.
    player.board.edge = 'none';
    player.board.edgeAngleDeg = 0;
  }
}
