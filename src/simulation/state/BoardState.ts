export type EdgeSide = 'none' | 'heel' | 'toe';

/**
 * Explicit snowboard state (P2.5). Every field is produced inside the
 * simulation tick by SnowboardPhysicsSystem and consumed by telemetry, HUD
 * and scenarios. Angles in degrees; headings follow the yaw convention
 * (0 = −Z, positive = right).
 */
export interface BoardState {
  /** Which edge is engaged. */
  edgeSide: EdgeSide;
  /** Signed edge angle: positive = toe (right side down), negative = heel. */
  edgeAngleDeg: number;
  /** Edge load in 0..1 — how hard the edge is working (smoothed). */
  edgePressure: number;
  /** Available lateral grip normalized to baseLateralGrip (0..1). */
  grip: number;
  /** Fraction of lateral demand the grip could not meet (0 = carve, 1 = slide). */
  skidRatio: number;
  /** Instantaneous turn radius (m); 0 when not turning. */
  turnRadius: number;
  /** Board direction (== yaw, mirrored here for the frame contract). */
  boardHeadingDeg: number;
  /** Direction of travel (horizontal velocity). */
  velocityHeadingDeg: number;
  /** velocityHeading − boardHeading, wrapped to [−180, 180]. */
  slipAngleDeg: number;
}
