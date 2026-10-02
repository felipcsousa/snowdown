import type { BodyHandle, PhysicsWorld } from '../../physics/PhysicsWorld';
import type { PlayerState } from '../state/PlayerState';
import { DOWN, PLAYER_HALF_EXTENT, PLAYER_CAPSULE } from '../config';
import { DEFAULT_TUNING, type SnowboardTuning } from '../tuning/SnowboardTuning';
import type { GroundProbeSystem } from './GroundProbeSystem';
import { isFiniteVec3 } from '../state/Vec3';

/**
 * Conservative contact retention over rollers (P8). Generic
 * terrain must not act as a jump sequence: right after a grounded tick, if
 * the probe just lost the surface but the body is within a small clearance
 * and not rising off it, the contact is reattached instead of classifying
 * the tick as airborne.
 *
 * Explicit launches are never absorbed:
 * - only runs after an already-grounded tick (inert once actually airborne);
 * - the rise threshold is measured along the CONTACT NORMAL — on a steep
 *   pitch a launched rider still has strongly negative world vy, so world
 *   vy alone cannot distinguish takeoff from terrain-follow. Pop and kicker
 *   lips leave the surface well above `surfaceFollowMaxRiseMs` along N;
 * - the clearance window is small — a real takeoff leaves it in one tick.
 */
export class SurfaceFollowSystem {
  constructor(
    private readonly physics: PhysicsWorld,
    private readonly handle: BodyHandle,
    private readonly probe: GroundProbeSystem,
    private readonly tuning: SnowboardTuning = DEFAULT_TUNING,
  ) {}

  /** Called after GroundProbeSystem.sense, before mountain systems. */
  retain(prev: Readonly<PlayerState>, curr: PlayerState, dtSec: number): void {
    if (!prev.grounded || curr.grounded) return;

    const maxDist = PLAYER_HALF_EXTENT + this.tuning.surfaceFollowClearance;
    const hit = this.physics.raycast(curr.position, DOWN, maxDist, this.handle);
    if (!hit) return;
    // NaN guard: the normal drives the outward-velocity projection and the
    // snap below — a non-finite hit would launch the body arbitrarily.
    // Bailing out (staying airborne this tick) is the safest fallback.
    if (!isFiniteVec3(hit.normal)) return;

    // Rising along the contact normal = real takeoff (pop, kicker lip).
    // On steep terrain world vy stays negative even mid-launch — only the
    // normal component tells them apart.
    const n = hit.normal;
    const outward = curr.velocity.x * n.x + curr.velocity.y * n.y + curr.velocity.z * n.z;
    if (outward > this.tuning.surfaceFollowMaxRiseMs) return;

    // Snap the capsule back down toward the surface — but to a small GAP,
    // never to exact contact: teleporting the sphere to tangent distance on
    // a convex crease interpenetrates the facet ahead and Rapier's
    // depenetration turns the snap into a launch. A 5 cm float settles by
    // gravity in ~2 ticks while the probe margin keeps it grounded.
    // The capsule stays vertical: on a slope its lower hemisphere needs
    // radius / normal.y vertical clearance, not just the flat half extent.
    const groundY = curr.position.y - hit.distance;
    const support = PLAYER_CAPSULE.halfHeight + PLAYER_CAPSULE.radius / Math.max(0.1, n.y);
    const sink = Math.max(0, hit.distance - support - 0.05);
    if (sink > 1e-4) {
      this.physics.setTranslation(this.handle, {
        x: curr.position.x,
        y: curr.position.y - sink,
        z: curr.position.z,
      });
      curr.position.y -= sink;
    }

    // Rolling over a crest, never flying: kill the outward normal component.
    const v = curr.velocity;
    if (outward > 0) {
      this.physics.setLinvel(this.handle, {
        x: v.x - n.x * outward,
        y: v.y - n.y * outward,
        z: v.z - n.z * outward,
      });
      v.x -= n.x * outward;
      v.y -= n.y * outward;
      v.z -= n.z * outward;
    }

    curr.grounded = true;
    curr.airtimeSec = 0;
    curr.distanceFromGround = 0;
    curr.groundPoint.x = curr.position.x;
    curr.groundPoint.y = groundY;
    curr.groundPoint.z = curr.position.z;
    // Same degenerate-normal guard as the probe; keep the previous one else.
    if (n.y > 0.05 || Math.abs(n.x) > 0.05 || Math.abs(n.z) > 0.05) {
      curr.groundNormal.x = n.x;
      curr.groundNormal.y = n.y;
      curr.groundNormal.z = n.z;
    }
    const dotUp = Math.min(1, Math.max(-1, curr.groundNormal.y));
    curr.slopeAngleDeg = (Math.acos(dotUp) * 180) / Math.PI;

    this.probe.updateBoardFrame(curr, dtSec);
  }
}
