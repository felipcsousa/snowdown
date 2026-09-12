export interface RunState {
  /** Simulation time accumulated by ticks, in seconds. Authoritative gameplay timestamp. */
  elapsedSec: number;
  started: boolean;
}
