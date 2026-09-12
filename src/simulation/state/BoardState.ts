export type EdgeKind = 'none' | 'heel' | 'toe';

/**
 * State of the snowboard itself. Bootstrap placeholder: nothing drives these
 * fields yet. The edge/pressure/carving model is designed in docs/PHYSICS.md.
 */
export interface BoardState {
  edge: EdgeKind;
  /** Signed edge angle in degrees. Positive = toe side, negative = heel side. */
  edgeAngleDeg: number;
}
