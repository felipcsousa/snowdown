/**
 * A run is the descent the player actually made (P7) — not necessarily one
 * piste. Starts when crossing a `run-start` region, freezes at the
 * `run-finish` region(s) associated with that start (P12.1 B). Tick-based:
 * authoritative timing derives from the simulation clock only.
 *
 * ABORTED (P12.1 B): boarding a lift interrupts the active run — a lift is
 * transport, not descent. An aborted run is never recorded as completed;
 * another run starts by reaching a valid run-start after dismounting.
 */
export type RunStatus = 'IDLE' | 'RUNNING' | 'FINISHED' | 'ABORTED';

export interface RunState {
  status: RunStatus;
  /** 1-based count of runs STARTED this session (continues across runs). */
  index: number;
  /** Start gate that opened the run in progress; null when none. */
  startRegionId: string | null;
  startTick: number;
  finishTick: number;
  /** Simulation ticks accumulated while RUNNING; frozen at FINISHED/ABORTED. */
  elapsedTicks: number;
}

export function createRunState(): RunState {
  return {
    status: 'IDLE',
    index: 0,
    startRegionId: null,
    startTick: 0,
    finishTick: 0,
    elapsedTicks: 0,
  };
}
