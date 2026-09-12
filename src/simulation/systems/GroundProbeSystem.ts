import type { BodyHandle, PhysicsWorld } from '../../physics/PhysicsWorld';
import type { PlayerState } from '../state/PlayerState';
import type { Vec3 } from '../state/Vec3';
import { DOWN, PLAYER_HALF_EXTENT } from '../config';
import {
  rateBlend,
  scaleVec,
  addVec,
  normalizeVec,
  vecLength,
  WORLD_UP,
  yawToForward,
  forwardOnSurface,
  lateralFromForwardNormal,
} from '../physics/snowboardMath';
import { DEFAULT_TUNING, type SnowboardTuning } from '../tuning/SnowboardTuning';

export interface GroundHit {
  distance: number;
  normal: Vec3;
}

/**
 * Ground probing via raycasts — authoritative ground state, independent of
 * collision callbacks (docs/PHYSICS.md). Three parallel rays along −worldUp
 * (center + fore/aft along the board) average their normals to smooth segment
 * seams; the central ray defines grounded/groundPoint/distance.
 */
export class GroundProbeSystem {
  constructor(
    private readonly physics: PhysicsWorld,
    private readonly handle: BodyHandle,
    private readonly tuning: SnowboardTuning = DEFAULT_TUNING,
  ) {}

  sense(position: Vec3, dtSec: number, player: PlayerState): void {
    const forward = yawToForward(player.yaw);
    const maxDist = PLAYER_HALF_EXTENT + this.tuning.groundCheckMargin;

    const offsets: Vec3[] = [
      { x: 0, y: 0, z: 0 },
      scaleVec(forward, this.tuning.probeSpread),
      scaleVec(forward, -this.tuning.probeSpread),
    ];

    let normalSum = { x: 0, y: 0, z: 0 };
    let normalHits = 0;
    let centerHit: GroundHit | null = null;

    for (let i = 0; i < offsets.length; i++) {
      const origin = addVec(position, offsets[i]!);
      const hit = this.physics.raycast(origin, DOWN, maxDist, this.handle);
      if (!hit) continue;
      normalSum = addVec(normalSum, hit.normal);
      normalHits += 1;
      if (i === 0) centerHit = hit;
    }

    if (centerHit) {
      player.grounded = true;
      player.airtimeSec = 0;
      player.distanceFromGround = Math.max(0, centerHit.distance - PLAYER_HALF_EXTENT);
      // Vertical projection of the contact point.
      player.groundPoint.x = position.x;
      player.groundPoint.y = position.y - centerHit.distance;
      player.groundPoint.z = position.z;

      const avg = normalizeVec(scaleVec(normalSum, 1 / normalHits));
      // Guard against inverted/degenerate normals; keep the previous one then.
      if (avg.y > 0.05 || Math.abs(avg.x) > 0.05 || Math.abs(avg.z) > 0.05) {
        player.groundNormal.x = avg.x;
        player.groundNormal.y = avg.y;
        player.groundNormal.z = avg.z;
      }
      const dotUp = Math.min(1, Math.max(-1, player.groundNormal.y));
      player.slopeAngleDeg = (Math.acos(dotUp) * 180) / Math.PI;
    } else {
      player.grounded = false;
      player.airtimeSec += dtSec;
      player.distanceFromGround = Number.POSITIVE_INFINITY;
    }

    this.updateBoardFrame(player, dtSec);
  }

  /** Recomputes the board frame from yaw + surface normal; aligns boardUp. */
  updateBoardFrame(player: PlayerState, dtSec: number): void {
    const forward = forwardOnSurface(player.yaw, player.groundNormal);
    const lateral = lateralFromForwardNormal(forward, player.groundNormal);
    player.boardForward.x = forward.x;
    player.boardForward.y = forward.y;
    player.boardForward.z = forward.z;
    player.boardLateral.x = lateral.x;
    player.boardLateral.y = lateral.y;
    player.boardLateral.z = lateral.z;

    const blend = player.grounded ? rateBlend(this.tuning.boardAlignRate, dtSec) : 0;
    player.boardUp.x += (player.groundNormal.x - player.boardUp.x) * blend;
    player.boardUp.y += (player.groundNormal.y - player.boardUp.y) * blend;
    player.boardUp.z += (player.groundNormal.z - player.boardUp.z) * blend;
    const upLen = vecLength(player.boardUp);
    if (upLen < 0.5) {
      player.boardUp.x = WORLD_UP.x;
      player.boardUp.y = WORLD_UP.y;
      player.boardUp.z = WORLD_UP.z;
    }
  }
}
