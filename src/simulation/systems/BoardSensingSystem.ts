import type { BodyHandle, PhysicsWorld } from '../../physics/PhysicsWorld';
import type { PlayerState } from '../state/PlayerState';
import type { Vec3 } from '../state/Vec3';
import { DOWN, MOVEMENT_DEFAULTS, PLAYER_HALF_EXTENT } from '../config';

export interface SensingConfig {
  groundCheckMargin: number;
}

/**
 * Turns physics readback into player observables: grounded, ground normal,
 * slope angle, airtime and the board's world-space axes.
 *
 * Also writes the snowboard placeholders (edge/grip/skid/turn radius — all
 * zero) so debug and telemetry consumers see a stable schema before the real
 * snowboard model exists (docs/PHYSICS.md).
 */
export class BoardSensingSystem {
  constructor(
    private readonly physics: PhysicsWorld,
    private readonly handle: BodyHandle,
    private readonly config: SensingConfig = MOVEMENT_DEFAULTS,
  ) {}

  sense(position: Vec3, dtSec: number, player: PlayerState): void {
    const hit = this.physics.raycast(
      position,
      DOWN,
      PLAYER_HALF_EXTENT + this.config.groundCheckMargin,
      this.handle,
    );

    if (hit) {
      player.groundNormal.x = hit.normal.x;
      player.groundNormal.y = hit.normal.y;
      player.groundNormal.z = hit.normal.z;
      const dot = Math.min(1, Math.max(-1, hit.normal.y));
      player.slopeAngleDeg = (Math.acos(dot) * 180) / Math.PI;
      player.airtimeSec = 0;
      player.grounded = true;
    } else {
      player.airtimeSec += dtSec;
      player.grounded = false;
    }

    const sin = Math.sin(player.yaw);
    const cos = Math.cos(player.yaw);
    player.boardForward.x = sin;
    player.boardForward.y = 0;
    player.boardForward.z = -cos;
    player.boardLateral.x = cos;
    player.boardLateral.y = 0;
    player.boardLateral.z = sin;

    player.board.edge = 'none';
    player.board.edgeAngleDeg = 0;
    player.board.grip = 0;
    player.board.skidRatio = 0;
    player.turnRadiusEstimate = 0;
  }
}
