import { Simulation } from '../Simulation';
import type { SimulationState } from '../state/SimulationState';
import type { InputSnapshot } from '../state/InputSnapshot';
import { createInputSnapshot } from '../state/InputSnapshot';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import type { WorldSetup } from '../Simulation';
import type { TelemetryRecorder } from '../telemetry/TelemetryRecorder';
import type { SnowboardTuning } from '../tuning/SnowboardTuning';
import type { AssistSettings, ControlMode } from '../controls/ControlTypes';
import { Rng } from '../Rng';

/**
 * Headless, reproducible simulation scenarios (docs/PROGRESS.md — P1.5).
 * A scenario is pure data + a builder; the caller picks the physics backend
 * (StubPhysicsWorld for fast determinism tests, Rapier for contact realism).
 */
export interface ScenarioDefinition {
  name: string;
  seed: number;
  ticks: number;
  worldSetup: WorldSetup;
  /**
   * Authoritative input per tick. Receives the pre-step simulation state so
   * scenarios can script reactive policies (line-keeping, chases…). Must be
   * deterministic.
   */
  input(tick: number, state: Readonly<SimulationState>): InputSnapshot;
}

export interface ScenarioRunOptions {
  physics: PhysicsWorld;
  recorder?: TelemetryRecorder;
  /** Mechanical tuning override (ice, stiffer edge curves…). */
  tuning?: SnowboardTuning;
  /** Controller mode under test (default: simple). */
  controlMode?: ControlMode;
  /** Assist override (default: mode preset). */
  assist?: AssistSettings;
}

export interface ScenarioResult {
  name: string;
  seed: number;
  ticks: number;
  /** Deep copy (JSON round-trip) — safe to store/compare. */
  finalState: SimulationState;
  recorder?: TelemetryRecorder;
}

export function runScenario(
  definition: ScenarioDefinition,
  options: ScenarioRunOptions,
): ScenarioResult {
  const simulation = new Simulation({
    physics: options.physics,
    seed: definition.seed,
    worldSetup: definition.worldSetup,
    tuning: options.tuning,
    controlMode: options.controlMode,
    assist: options.assist,
  });

  for (let tick = 0; tick < definition.ticks; tick++) {
    simulation.applyInput(definition.input(tick, simulation.state));
    simulation.step();
    options.recorder?.record(simulation.state);
  }

  return {
    name: definition.name,
    seed: definition.seed,
    ticks: definition.ticks,
    finalState: JSON.parse(JSON.stringify(simulation.state)) as SimulationState,
    recorder: options.recorder,
  };
}

/** Constant (usually neutral) input for every tick. */
export function constantInput(
  partial: Partial<InputSnapshot> = {},
): (tick: number) => InputSnapshot {
  return () => ({
    ...createInputSnapshot(),
    ...partial,
    jumpPressed: partial.jump ?? false,
  });
}

/**
 * Deterministic pseudo-random intent stream (fixed seed), including correct
 * jumpPressed edges. Use whenever a scenario needs "arbitrary" input.
 */
export function randomInput(seed: number, jumpChance = 0.1): (tick: number) => InputSnapshot {
  const rng = new Rng(seed);
  let previousJump = false;
  return () => {
    const jump = rng.next() < jumpChance;
    const snapshot: InputSnapshot = {
      seq: 0,
      moveForward: rng.range(-1, 1),
      moveRight: rng.range(-1, 1),
      heelPressure: 0,
      toePressure: 0,
      jump,
      jumpPressed: jump && !previousJump,
      brake: 0,
      tuck: 0,
    };
    previousJump = jump;
    return snapshot;
  };
}
