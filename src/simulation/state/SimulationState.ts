import type { PlayerState } from './PlayerState';
import type { RunState } from './RunState';

/**
 * The full authoritative game state for a simulation tick. Plain data:
 * JSON-serializable by design (multiplayer/replay requirement).
 */
export interface SimulationState {
  tick: number;
  player: PlayerState;
  run: RunState;
}
