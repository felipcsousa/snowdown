import type { PlayerState } from './PlayerState';
import { copyPlayerState, createPlayerState } from './PlayerState';
import type { RunState } from './RunState';
import { createRunState } from './RunState';
import type { TransportState } from './TransportState';
import { createTransportState } from './TransportState';
import type { PisteTracking } from '../mountain/PisteTrackingSystem';
import { createPisteTracking } from '../mountain/PisteTrackingSystem';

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

/** Fresh state at `spawn` (tick 0, run IDLE, transport RIDING). */
export function createSimulationState(spawn: { x: number; y: number; z: number }): SimulationState {
  return {
    tick: 0,
    player: createPlayerState(spawn),
    run: createRunState(),
    piste: createPisteTracking(),
    transport: createTransportState(),
  };
}

/**
 * Copies src into dst, reusing dst's allocations (hot path: once per tick).
 * The ONLY place that knows how a state transitions between ticks — new
 * fields must be added here and to the factories above, both in this file.
 */
export function copySimulationState(dst: SimulationState, src: SimulationState): void {
  dst.tick = src.tick;
  copyPlayerState(dst.player, src.player);
  dst.run.status = src.run.status;
  dst.run.index = src.run.index;
  dst.run.startRegionId = src.run.startRegionId;
  dst.run.startTick = src.run.startTick;
  dst.run.finishTick = src.run.finishTick;
  dst.run.elapsedTicks = src.run.elapsedTicks;
  dst.piste.currentPisteId = src.piste.currentPisteId;
  dst.piste.nearestPisteId = src.piste.nearestPisteId;
  dst.piste.distanceFromCenterline = src.piste.distanceFromCenterline;
  dst.piste.insideKnownPiste = src.piste.insideKnownPiste;
  dst.piste.offPiste = src.piste.offPiste;
  copyTransportState(dst.transport, src.transport);
}

/**
 * Copies the transport block field by field — shared by the tick copy above
 * and by the Simulation's readback of LiftSystem's scratch transport each
 * step (one field list, two consumers, no drift).
 */
export function copyTransportState(dst: TransportState, src: TransportState): void {
  dst.status = src.status;
  dst.liftId = src.liftId;
  dst.rideProgress = src.rideProgress;
  dst.phase = src.phase;
  dst.phaseKind = src.phaseKind;
  dst.phaseT = src.phaseT;
  dst.arrival = src.arrival;
  dst.chair = src.chair;
  dst.speedScale = src.speedScale;
  dst.speedScaleTarget = src.speedScaleTarget;
}
