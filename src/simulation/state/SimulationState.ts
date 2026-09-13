import type { PlayerState } from './PlayerState';
import type { RunState } from './RunState';
import type { TransportState } from './TransportState';
import type { PisteTracking } from '../mountain/PisteTrackingSystem';

/**
 * The full authoritative game state for a simulation tick. Plain data:
 * JSON-serializable by design (multiplayer/replay requirement).
 *
 * v2 (P7): continuous mountain — piste tracking, transport (lift) FSM and
 * the run state machine live in the tick state.
 */
export interface SimulationState {
  tick: number;
  player: PlayerState;
  run: RunState;
  piste: PisteTracking;
  transport: TransportState;
}
