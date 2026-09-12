export type EdgeKind = 'none' | 'heel' | 'toe';

/**
 * State of the snowboard itself. Grip/skidRatio/edge are investigation
 * placeholders (always zero) until the edge/pressure model lands
 * (docs/PHYSICS.md) — the debug overlay and telemetry already expose them so
 * tuning infrastructure exists before the physics does.
 */
export interface BoardState {
  edge: EdgeKind;
  /** Signed edge angle in degrees. Positive = toe side, negative = heel side. */
  edgeAngleDeg: number;
  /** Grip level in [0, 1]. Placeholder: 0. */
  grip: number;
  /** Skid ratio in [0, 1] (0 = pure carve, 1 = full skid). Placeholder: 0. */
  skidRatio: number;
}
