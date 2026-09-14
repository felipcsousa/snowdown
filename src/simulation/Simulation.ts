import type { ArenaHandles } from './systems/WorldSetup';
import type { BodyHandle, PhysicsWorld } from '../physics/PhysicsWorld';
import { createInputSnapshot, type InputSnapshot } from './state/InputSnapshot';
import type { SimulationState } from './state/SimulationState';
import type { Vec3 } from './state/Vec3';
import type { SnowboardControlIntent } from './controls/ControlTypes';
import { createBootstrapArena } from './systems/WorldSetup';
import { DEFAULT_SEED, FIXED_DT } from './config';
import { Rng } from './Rng';
import { SnowboardPhysicsSystem } from './systems/SnowboardPhysicsSystem';
import { GroundProbeSystem } from './systems/GroundProbeSystem';
import { DEFAULT_TUNING, type SnowboardTuning } from './tuning/SnowboardTuning';
import { ASSIST_BY_MODE, type AssistSettings, type ControlMode } from './controls/ControlTypes';
import { ControlIntentResolver } from './controls/ControlIntentResolver';
import type { MountainDefinition } from './mountain/MountainDefinition';
import { PisteTrackingSystem, createPisteTracking } from './mountain/PisteTrackingSystem';
import { RunSystem } from './runs/RunSystem';
import { LiftSystem, type LiftInput } from './mountain/LiftSystem';
import { createRunState } from './state/RunState';
import { createTransportState } from './state/TransportState';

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

    if (options.mountain) {
      this.mountainSystems = {
        pisteTracker: new PisteTrackingSystem(options.mountain),
        runSystem: new RunSystem(options.mountain),
        liftSystem: new LiftSystem(options.mountain, this.physics, arena.player),
      };
    }

    this.curr = this.makeInitialState(arena.spawn);
    this.prev = this.makeInitialState(arena.spawn);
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
    return intent;
  }

  /** Advances exactly one fixed tick. */
  step(): void {
    const { curr, prev } = this;
    copyState(prev, curr);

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

    curr.tick = prev.tick + 1;

    if (this.mountainSystems) {
      const { pisteTracker, runSystem, liftSystem } = this.mountainSystems;
      const tracking = pisteTracker.update(curr.player.position.x, curr.player.position.z);
      copyTracking(curr.piste, tracking);
      runSystem.update(curr.run, prev.player, curr.player, tracking, curr.tick, this.fixedDt);
      liftSystem.update(curr.tick, this.fixedDt, curr.player, this.liftCommand(), curr.run);
      copyTransport(curr.transport, liftSystem.transport);

      const ridingNow = curr.transport.status === 'RIDING';
      if (ridingNow !== riding) {
        // Assist pressure state doesn't survive a lift round trip.
        this.resolver.reset();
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
  }

  private makeInitialState(spawn: Vec3): SimulationState {
    return {
      tick: 0,
      player: {
        position: { ...spawn },
        velocity: { x: 0, y: 0, z: 0 },
        yaw: 0,
        grounded: false,
        board: {
          edgeSide: 'none',
          edgeAngleDeg: 0,
          edgePressure: 0,
          grip: 0,
          skidRatio: 0,
          turnRadius: 0,
          boardHeadingDeg: 0,
          velocityHeadingDeg: 0,
          slipAngleDeg: 0,
        },
        groundNormal: { x: 0, y: 1, z: 0 },
        groundPoint: { ...spawn },
        distanceFromGround: 0,
        slopeAngleDeg: 0,
        airtimeSec: 0,
        boardForward: { x: 0, y: 0, z: -1 },
        boardLateral: { x: 1, y: 0, z: 0 },
        boardUp: { x: 0, y: 1, z: 0 },
      },
      run: createRunState(),
      piste: createPisteTracking(),
      transport: createTransportState(),
    };
  }
}

/** Copies src into dst, reusing dst's allocations (hot path: once per tick). */
function copyState(dst: SimulationState, src: SimulationState): void {
  dst.tick = src.tick;
  const p = src.player;
  const d = dst.player;
  copyVec(d.position, p.position);
  copyVec(d.velocity, p.velocity);
  d.yaw = p.yaw;
  d.grounded = p.grounded;
  d.board.edgeSide = p.board.edgeSide;
  d.board.edgeAngleDeg = p.board.edgeAngleDeg;
  d.board.edgePressure = p.board.edgePressure;
  d.board.grip = p.board.grip;
  d.board.skidRatio = p.board.skidRatio;
  d.board.turnRadius = p.board.turnRadius;
  d.board.boardHeadingDeg = p.board.boardHeadingDeg;
  d.board.velocityHeadingDeg = p.board.velocityHeadingDeg;
  d.board.slipAngleDeg = p.board.slipAngleDeg;
  copyVec(d.groundNormal, p.groundNormal);
  copyVec(d.groundPoint, p.groundPoint);
  d.distanceFromGround = p.distanceFromGround;
  d.slopeAngleDeg = p.slopeAngleDeg;
  d.airtimeSec = p.airtimeSec;
  copyVec(d.boardForward, p.boardForward);
  copyVec(d.boardLateral, p.boardLateral);
  copyVec(d.boardUp, p.boardUp);
  dst.run.status = src.run.status;
  dst.run.index = src.run.index;
  dst.run.startTick = src.run.startTick;
  dst.run.finishTick = src.run.finishTick;
  dst.run.elapsedTicks = src.run.elapsedTicks;
  dst.piste.currentPisteId = src.piste.currentPisteId;
  dst.piste.nearestPisteId = src.piste.nearestPisteId;
  dst.piste.distanceFromCenterline = src.piste.distanceFromCenterline;
  dst.piste.insideKnownPiste = src.piste.insideKnownPiste;
  dst.piste.offPiste = src.piste.offPiste;
  dst.transport.status = src.transport.status;
  dst.transport.liftId = src.transport.liftId;
  dst.transport.speedScale = src.transport.speedScale;
}

function copyTracking(
  dst: SimulationState['piste'],
  src: Readonly<SimulationState['piste']>,
): void {
  dst.currentPisteId = src.currentPisteId;
  dst.nearestPisteId = src.nearestPisteId;
  dst.distanceFromCenterline = src.distanceFromCenterline;
  dst.insideKnownPiste = src.insideKnownPiste;
  dst.offPiste = src.offPiste;
}

function copyTransport(
  dst: SimulationState['transport'],
  src: Readonly<SimulationState['transport']>,
): void {
  dst.status = src.status;
  dst.liftId = src.liftId;
  dst.speedScale = src.speedScale;
}

function copyVec(dst: Vec3, src: Vec3): void {
  dst.x = src.x;
  dst.y = src.y;
  dst.z = src.z;
}
