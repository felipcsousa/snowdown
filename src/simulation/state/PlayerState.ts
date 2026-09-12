import type { BoardState } from './BoardState';
import type { Vec3 } from './Vec3';

/**
 * Player observables. Everything here is measured/computed inside the
 * simulation tick so telemetry, debug overlay and scenarios see identical
 * values. The snowboard model itself lives in SnowboardPhysicsSystem
 * (docs/PHYSICS.md).
 */
export interface PlayerState {
  position: Vec3;
  velocity: Vec3;
  /** Facing direction around the Y axis, radians (0 = −Z, + = turning right). */
  yaw: number;
  grounded: boolean;
  board: BoardState;

  /** Normal of the last surface touched. Kept while airborne for reference. */
  groundNormal: Vec3;
  /** Contact point of the central probe ray (vertical projection). */
  groundPoint: Vec3;
  /** Height of the capsule above the probed surface (m; 0 when grounded). */
  distanceFromGround: number;
  /** Angle between groundNormal and world up, degrees. 0 = flat. */
  slopeAngleDeg: number;
  /** Seconds since the last grounded tick (0 when grounded). */
  airtimeSec: number;

  /** Board frame in world space (unit vectors). */
  boardForward: Vec3;
  boardLateral: Vec3;
  /** Board up axis: aligns to surfaceNormal when grounded, freezes in air. */
  boardUp: Vec3;

  /** Estimated turn radius in meters (0 when not turning). */
  turnRadiusEstimate: number;
}
