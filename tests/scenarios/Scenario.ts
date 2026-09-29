import { Simulation } from '../../src/simulation/Simulation';
import type { MountainDefinition } from '../../src/simulation/mountain/MountainDefinition';
import type { SimulationState } from '../../src/simulation/state/SimulationState';
import type { InputSnapshot } from '../../src/simulation/state/InputSnapshot';
import { createInputSnapshot } from '../../src/simulation/state/InputSnapshot';
import type { PhysicsWorld } from '../../src/physics/PhysicsWorld';
import type { WorldSetup } from '../../src/simulation/Simulation';
import type { TelemetryRecorder } from '../../src/simulation/telemetry/TelemetryRecorder';
import type { SnowboardTuning } from '../../src/simulation/tuning/SnowboardTuning';
import type { AssistSettings, ControlMode } from '../../src/simulation/controls/ControlTypes';
import { Rng } from '../../src/simulation/Rng';

/**
 * Headless, reproducible simulation scenarios.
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
  /** Mountain semantics (P7) — turns tracking/run/lift systems on. */
  mountain?: MountainDefinition;
}

export interface ScenarioResult {
  name: string;
  seed: number;
  ticks: number;
  /** Deep copy (JSON round-trip) — safe to store/compare. */
  finalState: SimulationState;
  recorder?: TelemetryRecorder;
  /** The ran instance: system outboxes (completed runs/rides) live outside state. */
  simulation: Simulation;
}

export function runScenario(
  definition: ScenarioDefinition,
  options: ScenarioRunOptions,
): ScenarioResult {
  const simulation = new Simulation({
    physics: options.physics,
    seed: definition.seed,
    worldSetup: definition.worldSetup,
    mountain: options.mountain,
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
    simulation,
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
 * jump/skate pressed edges. Use whenever a scenario needs "arbitrary" input.
 */
export function randomInput(
  seed: number,
  jumpChance = 0.1,
  skateChance = 0.1,
): (tick: number) => InputSnapshot {
  const rng = new Rng(seed);
  let previousJump = false;
  let previousSkate = false;
  return () => {
    const jump = rng.next() < jumpChance;
    const skate = rng.next() < skateChance;
    const snapshot = createInputSnapshot(0);
    snapshot.moveForward = rng.range(-1, 1);
    snapshot.moveRight = rng.range(-1, 1);
    snapshot.jump = jump;
    snapshot.jumpPressed = jump && !previousJump;
    snapshot.skate = skate;
    snapshot.skatePressed = skate && !previousSkate;
    previousJump = jump;
    previousSkate = skate;
    return snapshot;
  };
}
