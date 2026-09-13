export type RunStatus = 'IDLE' | 'RUNNING' | 'FINISHED';

/**
 * A run is the descent the player actually made (P7) — not necessarily one
 * piste. Starts when crossing a `run-start` region, freezes at `run-finish`.
 * Tick-based: authoritative timing derives from the simulation clock only.
 */
export interface RunState {
  status: RunStatus;
  /** 1-based count of runs STARTED this session (continues across runs). */
  index: number;
  startTick: number;
  finishTick: number;
  /** Simulation ticks accumulated while RUNNING; frozen when FINISHED. */
  elapsedTicks: number;
}

export function createRunState(): RunState {
  return { status: 'IDLE', index: 0, startTick: 0, finishTick: 0, elapsedTicks: 0 };
}
