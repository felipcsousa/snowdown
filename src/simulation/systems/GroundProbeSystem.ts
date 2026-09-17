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
import { isFiniteVec3 } from '../state/Vec3';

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
      // NaN guard: a non-finite normal would poison the average (and every
      // dot product downstream) — treat the ray as a no-hit.
      if (!isFiniteVec3(hit.normal)) continue;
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

      this.senseRoughness(position, player, maxDist, dtSec);
    } else {
      player.grounded = false;
      player.airtimeSec += dtSec;
      player.distanceFromGround = Number.POSITIVE_INFINITY;
      // No contact → the feel channel decays to zero.
      this.blendRoughness(player, 0, dtSec);
    }

    this.updateBoardFrame(player, dtSec);
  }

  /**
   * Feel-only roughness (P8): height residual of a small sampling cross
   * against the contact plane. Roughness modulates grip/drag feedback — it
   * never touches collision (macro terrain does that).
   */
  private senseRoughness(
    position: Vec3,
    player: PlayerState,
    maxDist: number,
    dtSec: number,
  ): void {
    const n = player.groundNormal;
    if (n.y < 0.2) {
      this.blendRoughness(player, 0, dtSec);
      return;
    }
    const forward = yawToForward(player.yaw);
    const right = { x: -forward.z, y: 0, z: forward.x };
    const r = this.tuning.roughnessSampleRadius;
    const centerY = player.groundPoint.y;

    let residualSum = 0;
    const offsets = [
      { x: forward.x * r, z: forward.z * r },
      { x: -forward.x * r, z: -forward.z * r },
      { x: right.x * r, z: right.z * r },
      { x: -right.x * r, z: -right.z * r },
    ];
    for (const offset of offsets) {
      const origin = { x: position.x + offset.x, y: position.y, z: position.z + offset.z };
      const hit = this.physics.raycast(origin, DOWN, maxDist, this.handle);
      // Expected height of the contact plane at this offset (tilt removed —
      // only deviation from the plane counts as roughness).
      const expected = centerY - (n.x * offset.x + n.z * offset.z) / n.y;
      const groundY = hit ? position.y - hit.distance : position.y - maxDist;
      residualSum += Math.abs(groundY - expected);
    }
    const instant = Math.min(1, residualSum / offsets.length / this.tuning.roughnessNormalization);
    this.blendRoughness(player, instant, dtSec);
  }

  private blendRoughness(player: PlayerState, instant: number, dtSec: number): void {
    const blend = rateBlend(this.tuning.readoutSmoothRate, dtSec);
    player.surfaceRoughness += (instant - player.surfaceRoughness) * blend;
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
