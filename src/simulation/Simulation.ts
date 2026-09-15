import type { ArenaHandles } from './systems/WorldSetup';
import type { BodyHandle, PhysicsWorld } from '../physics/PhysicsWorld';
import { createInputSnapshot, type InputSnapshot } from './state/InputSnapshot';
import type { SimulationState } from './state/SimulationState';
import type { SnowboardControlIntent } from './controls/ControlTypes';
import { createBootstrapArena } from './systems/WorldSetup';
import { DEFAULT_SEED, FIXED_DT } from './config';
import { Rng } from './Rng';
import { SnowboardPhysicsSystem } from './systems/SnowboardPhysicsSystem';
import { GroundProbeSystem } from './systems/GroundProbeSystem';
import { SurfaceFollowSystem } from './systems/SurfaceFollowSystem';
import { RiderConditionSystem } from './systems/RiderConditionSystem';
import { DEFAULT_TUNING, type SnowboardTuning } from './tuning/SnowboardTuning';
import { ASSIST_BY_MODE, type AssistSettings, type ControlMode } from './controls/ControlTypes';
import { ControlIntentResolver } from './controls/ControlIntentResolver';
import type { MountainDefinition } from './mountain/MountainDefinition';
import { PisteTrackingSystem } from './mountain/PisteTrackingSystem';
import { RunSystem } from './runs/RunSystem';
import { LiftSystem, type LiftInput } from './mountain/LiftSystem';
import { copySimulationState, createSimulationState } from './state/SimulationState';

export type WorldSetup = (physics: PhysicsWorld) => ArenaHandles;

/** Mountain-layer systems, built together when a definition is present. */
interface MountainSystems {
  pisteTracker: PisteTrackingSystem;
  runSystem: RunSystem;
  liftSystem: LiftSystem;
}

export interface SimulationOptions {
  physics: PhysicsWorld;
  /** Seed for the deterministic RNG (replay/multiplayer requirement). */
  seed?: number;
  fixedDt?: number;
  /** Arena builder — swap for scenario terrain (slopes, drops, no ground…). */
  worldSetup?: WorldSetup;
  /** Mechanical tuning; scenarios override (ice, edge curves…). */
  tuning?: SnowboardTuning;
  /** Controller mode. Fixed for the run's lifetime (no mid-run switching). */
  controlMode?: ControlMode;
  /** Assist overrides; defaults come from the mode preset. */
  assist?: AssistSettings;
  /**
   * Mountain semantics (P7): pistes/lifts/regions/spawns over ONE world.
   * Absent → all mountain systems stay inert (bootstrap arenas, scenarios).
   * Swapping the graybox for another mountain never touches the systems —
   * they consume only this definition (docs/MOUNTAIN_SYSTEM.md).
   */
  mountain?: MountainDefinition;
}

/**
 * Deterministic, serializable gameplay simulation. Owns the authoritative game
 * state and depends only on the PhysicsWorld port — never on the DOM or on
 * Three.js (docs/ARCHITECTURE.md).
 *
 * Per tick: snowboard physics (velocity shaping) → physics integrate →
 * ground probe → mountain systems (piste tracking, run, lift) → state
 * readback. See docs/PHYSICS.md and docs/MOUNTAIN_SYSTEM.md.
 */
export class Simulation {
  readonly fixedDt: number;

  private readonly physics: PhysicsWorld;
  private readonly playerHandle: BodyHandle;
  private readonly snowboard: SnowboardPhysicsSystem;
  private readonly probe: GroundProbeSystem;
  private readonly surfaceFollow: SurfaceFollowSystem;
  private readonly riderCondition: RiderConditionSystem;
  private readonly resolver = new ControlIntentResolver();
  readonly controlMode: ControlMode;
  readonly assist: AssistSettings;
  private readonly rng: Rng;
  /** Current authoritative state; mutated in place by step(). */
  private readonly curr: SimulationState;
  /** Snapshot of the previous tick, kept for render interpolation. */
  private readonly prev: SimulationState;
  private currentInput: InputSnapshot = createInputSnapshot(-1);
  private readonly intent: SnowboardControlIntent = {
    steering: 0,
    heelEdge: 0,
    toeEdge: 0,
    frontBackWeight: 0,
    pressure: 0,
    tuck: 0,
    brake: 0,
    pop: false,
    skate: false,
  };
  /** Mountain systems; null when no mountain definition was provided. */
  readonly mountainSystems: MountainSystems | null = null;

  constructor(options: SimulationOptions) {
    this.fixedDt = options.fixedDt ?? FIXED_DT;
    this.physics = options.physics;
    this.rng = new Rng(options.seed ?? DEFAULT_SEED);
    const tuning = options.tuning ?? DEFAULT_TUNING;
    this.controlMode = options.controlMode ?? 'simple';
    this.assist = options.assist ?? ASSIST_BY_MODE[this.controlMode];

    const arena = (options.worldSetup ?? createBootstrapArena)(this.physics);
    this.playerHandle = arena.player;
    this.snowboard = new SnowboardPhysicsSystem(this.physics, arena.player, tuning);
    this.probe = new GroundProbeSystem(this.physics, arena.player, tuning);
    this.surfaceFollow = new SurfaceFollowSystem(this.physics, arena.player, this.probe, tuning);
    this.riderCondition = new RiderConditionSystem(tuning);

    if (options.mountain) {
      this.mountainSystems = {
        pisteTracker: new PisteTrackingSystem(options.mountain),
        runSystem: new RunSystem(options.mountain),
        liftSystem: new LiftSystem(options.mountain, this.physics, arena.player),
      };
    }

    this.curr = createSimulationState(arena.spawn);
    this.prev = createSimulationState(arena.spawn);
  }

  /** The authoritative current state. Read-only for consumers. */
  get state(): Readonly<SimulationState> {
    return this.curr;
  }

  /** State of the previous tick — for render interpolation. */
  get previousState(): Readonly<SimulationState> {
    return this.prev;
  }

  get tick(): number {
    return this.curr.tick;
  }

  /** Physics handle of the player body (e.g. camera probe exclusion). */
  get playerBody(): BodyHandle {
    return this.playerHandle;
  }

  /** Supplies the input for the upcoming steps (the replay record stream). */
  applyInput(input: InputSnapshot): void {
    this.currentInput = input;
  }

  /** Maps the raw snapshot into the preallocated mode-independent intent. */
  private intentFromInput(): SnowboardControlIntent {
    const i = this.currentInput;
    const intent = this.intent;
    intent.steering = i.moveRight;
    intent.heelEdge = i.heelPressure;
    intent.toeEdge = i.toePressure;
    intent.frontBackWeight = i.moveForward;
    intent.tuck = i.tuck;
    intent.brake = i.brake;
    intent.pop = i.jumpPressed;
    intent.skate = i.skatePressed;
    return intent;
  }

  /** Advances exactly one fixed tick. */
  step(): void {
    const { curr, prev } = this;
    copySimulationState(prev, curr);

    // Snowboard controls only while RIDING; the lift carries the player
    // kinematically (P7 §19).
    const riding = curr.transport.status === 'RIDING';
    if (riding) {
      const controls = this.resolver.resolve(
        this.intentFromInput(),
        this.controlMode,
        this.assist,
        this.fixedDt,
      );
      this.snowboard.update(controls, this.fixedDt, curr.player);
    } else {
      this.zeroIntent();
    }
    this.physics.step(this.fixedDt);

    const pos = this.physics.getTranslation(this.playerHandle);
    const vel = this.physics.getLinvel(this.playerHandle);
    curr.player.position.x = pos.x;
    curr.player.position.y = pos.y;
    curr.player.position.z = pos.z;
    curr.player.velocity.x = vel.x;
    curr.player.velocity.y = vel.y;
    curr.player.velocity.z = vel.z;

    this.probe.sense(curr.player.position, this.fixedDt, curr.player);

    // P8: contact retention over rollers + rider condition FSM. Both only
    // while actually riding (the lift owns the body otherwise); they run
    // before the mountain systems so RunStats observes final tick state.
    if (riding) {
      this.surfaceFollow.retain(prev.player, curr.player, this.fixedDt);
      this.riderCondition.update(prev.player, curr.player, this.fixedDt);
    }

    curr.tick = prev.tick + 1;

    if (this.mountainSystems) {
      const { pisteTracker, runSystem, liftSystem } = this.mountainSystems;
      const tracking = pisteTracker.update(
        curr.player.position.x,
        curr.player.position.z,
        curr.piste,
      );
      runSystem.update(curr.run, prev.player, curr.player, tracking, curr.tick, this.fixedDt);
      liftSystem.update(curr.tick, this.fixedDt, curr.player, this.liftCommand(), curr.run);
      curr.transport.status = liftSystem.transport.status;
      curr.transport.liftId = liftSystem.transport.liftId;
      curr.transport.speedScale = liftSystem.transport.speedScale;

      const ridingNow = curr.transport.status === 'RIDING';
      if (ridingNow !== riding) {
        // Assist pressure state doesn't survive a lift round trip; neither
        // does a fall — the transport owns the body while suspended.
        this.resolver.reset();
        this.riderCondition.reset(curr.player);
      }
      if (!ridingNow) {
        // Suspended above the ground: not real airtime.
        curr.player.airtimeSec = 0;
      }
    }
  }

  /** Scratch view of the lift-relevant inputs (no per-tick allocation). */
  private readonly liftScratch: LiftInput = {
    interactPressed: false,
    liftSpeedToggle: false,
    liftSkipToTop: false,
  };

  private liftCommand(): LiftInput {
    const i = this.currentInput;
    const c = this.liftScratch;
    c.interactPressed = i.interactPressed;
    c.liftSpeedToggle = i.liftSpeedToggle;
    c.liftSkipToTop = i.liftSkipToTop;
    return c;
  }

  private zeroIntent(): void {
    this.intent.steering = 0;
    this.intent.heelEdge = 0;
    this.intent.toeEdge = 0;
    this.intent.frontBackWeight = 0;
    this.intent.tuck = 0;
    this.intent.brake = 0;
    this.intent.pop = false;
    this.intent.skate = false;
  }
}
