import type { BodyHandle, PhysicsWorld } from '../../physics/PhysicsWorld';
import type { InputSnapshot } from '../state/InputSnapshot';
import { MOVEMENT_DEFAULTS } from '../config';

export interface MovementConfig {
  moveSpeed: number;
  groundAccel: number;
  airAccel: number;
  jumpSpeed: number;
}

/**
 * Bootstrap placeholder locomotion: the player expresses intent and this system
 * steers the rigid body's velocity towards it. No snowboard behavior here yet —
 * this will be replaced by the edge/pressure model in docs/PHYSICS.md.
 */
export class PlayerMovementSystem {
  constructor(
    private readonly physics: PhysicsWorld,
    private readonly handle: BodyHandle,
    private readonly config: MovementConfig = MOVEMENT_DEFAULTS,
  ) {}

  update(input: InputSnapshot, dtSec: number, grounded: boolean): void {
    const vel = this.physics.getLinvel(this.handle);
    const targetX = input.moveRight * this.config.moveSpeed;
    const targetZ = -input.moveForward * this.config.moveSpeed;

    const accel = grounded ? this.config.groundAccel : this.config.airAccel;
    const blend = Math.min(1, accel * dtSec);

    const vx = vel.x + (targetX - vel.x) * blend;
    const vz = vel.z + (targetZ - vel.z) * blend;
    const vy = input.jumpPressed && grounded ? this.config.jumpSpeed : vel.y;

    this.physics.setLinvel(this.handle, { x: vx, y: vy, z: vz });
  }
}
