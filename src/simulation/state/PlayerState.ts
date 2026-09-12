import type { BoardState } from './BoardState';
import type { Vec3 } from './Vec3';

/**
 * Player observables. Everything here is measured/computed inside the
 * simulation tick so telemetry, debug overlay and scenarios see identical
 * values. Investigation placeholders are documented per-field.
 */
export interface PlayerState {
  position: Vec3;
  velocity: Vec3;
  /** Facing direction around the Y axis, radians (0 = -Z). */
  yaw: number;
  grounded: boolean;
  board: BoardState;

  /** Normal of the last surface touched. Kept while airborne for reference. */
  groundNormal: Vec3;
  /** Angle between groundNormal and world up, degrees. 0 = flat. */
  slopeAngleDeg: number;
  /** Seconds since the last grounded tick (0 when grounded). */
  airtimeSec: number;
  /** Board forward axis in world space, derived from yaw (unit, Y=0). */
  boardForward: Vec3;
  /** Board lateral (right) axis in world space, derived from yaw (unit, Y=0). */
  boardLateral: Vec3;
  /** Estimated turn radius in meters. Placeholder: 0 (unknown). */
  turnRadiusEstimate: number;
}
