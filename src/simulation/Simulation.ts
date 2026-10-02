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
import { OnFootSystem } from './systems/OnFootSystem';
import { TrickSystem, type TrickLanding } from './systems/TrickSystem';
import { DEFAULT_TUNING, type SnowboardTuning } from './tuning/SnowboardTuning';
import {
  ASSIST_BY_MODE,
  ASSIST_LIMITS,
  type AssistSettings,
  type ControlMode,
} from './controls/ControlTypes';
import { ControlIntentResolver } from './controls/ControlIntentResolver';
import type { KickerDefinition, MountainDefinition } from './mountain/MountainDefinition';
import { LIP_POP_WINDOW_M, kickerRampAt } from './mountain/parkGeometry';
import {
  KICKER_POP_SHARE,
  LIP_POP_BONUS,
  POP_COYOTE_SEC,
  POP_MAX_CHARGE_SEC,
  canPop,
  popScaleFor,
} from './systems/popPolicy';
import { PisteTrackingSystem } from './mountain/PisteTrackingSystem';
import { RunSystem } from './runs/RunSystem';
import { LiftSystem, type LiftInput } from './mountain/LiftSystem';
import { copySimulationState, createSimulationState } from './state/SimulationState';
import type { PlayerState } from './state/PlayerState';
import { isFiniteVec3, sanitizeVec3, type Vec3 } from './state/Vec3';

export type WorldSetup = (physics: PhysicsWorld) => ArenaHandles;

/**
 * A discrete player action (press edges). Queued by `applyInput`, drained by
 * the first tick that runs after the press — exactly-once regardless of how
 * rendered frames group simulation ticks (P12.1 A).
 */
export type DiscreteEventKind =
  'jump' | 'jumpRelease' | 'skate' | 'interact' | 'liftSpeed' | 'liftSkip';

export interface DiscreteEvent {
  kind: DiscreteEventKind;
  /** Seq of the snapshot that carried the edge (debug/replay). */
  seq: number;
}

const DISCRETE_EVENT_KINDS: readonly DiscreteEventKind[] = [
  'jump',
  'jumpRelease',
  'skate',
  'interact',
  'liftSpeed',
  'liftSkip',
];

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
   * The systems consume only this definition, never PinePeak-specific data
   * (docs/ARCHITECTURE.md).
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
 * readback. See docs/ARCHITECTURE.md.
 */
export class Simulation {
  readonly fixedDt: number;

  private readonly physics: PhysicsWorld;
  private readonly playerHandle: BodyHandle;
  private readonly snowboard: SnowboardPhysicsSystem;
  private readonly probe: GroundProbeSystem;
  private readonly surfaceFollow: SurfaceFollowSystem;
  private readonly riderCondition: RiderConditionSystem;
  private readonly onFoot: OnFootSystem;
  private readonly tricks: TrickSystem;
  private readonly resolver = new ControlIntentResolver();
  private readonly tuning: SnowboardTuning;
  readonly controlMode: ControlMode;
  readonly assist: AssistSettings;
  private readonly rng: Rng;
  /** Current authoritative state; mutated in place by step(). */
  private readonly curr: SimulationState;
  /** Snapshot of the previous tick, kept for render interpolation. */
  private readonly prev: SimulationState;
  private currentInput: InputSnapshot = createInputSnapshot(-1);

  /** Last applied input snapshot (read-only view for visual drivers). */
  get input(): Readonly<InputSnapshot> {
    return this.currentInput;
  }
  private readonly intent: SnowboardControlIntent = {
    steering: 0,
    heelEdge: 0,
    toeEdge: 0,
    frontBackWeight: 0,
    pressure: 0,
    tuck: 0,
    brake: 0,
    pop: false,
    popScale: 1,
    skate: false,
  };
  /** Sim-time deadline each buffered press stays armed (pop / skate). */
  private popArmedUntilSec = -1;
  /** Pop load (P20): charging between the jump press and its release. */
  private popCharging = false;
  /** Impulse scale the armed pop will fire with. */
  private popArmedScale = 1;
  /** Held state of the last applied snapshot (release edge detection). */
  private jumpHeld = false;
  private readonly kickers: readonly KickerDefinition[];
  private skateArmedUntilSec = -1;

  // --- Discrete events (P12.1 A) ---
  // Edges are detected at sampling (InputManager) so the snapshot stream stays
  // self-contained for replay. A rendered frame may run 0..MAX_SUBSTEPS ticks,
  // so the sim cannot consume edges straight from the latest snapshot: a
  // multi-tick frame would fire them repeatedly and a 0-tick frame would drop
  // them. Instead, applyInput ENQUEUES each edge; the first step that runs
  // DRAINS the queue — every discrete action reaches exactly one tick.
  private pendingEvents: DiscreteEvent[] = [];
  /** Folded view of THIS tick's drained events (reset+folded at step start). */
  private readonly tickDiscrete: Record<DiscreteEventKind, boolean> = {
    jump: false,
    jumpRelease: false,
    skate: false,
    interact: false,
    liftSpeed: false,
    liftSkip: false,
  };
  /** Mountain systems; null when no mountain definition was provided. */
  readonly mountainSystems: MountainSystems | null = null;

  constructor(options: SimulationOptions) {
    this.fixedDt = options.fixedDt ?? FIXED_DT;
    this.physics = options.physics;
    this.rng = new Rng(options.seed ?? DEFAULT_SEED);
    this.tuning = options.tuning ?? DEFAULT_TUNING;
    this.kickers = options.mountain?.kickers ?? [];
    this.tricks = new TrickSystem(
      options.mountain?.jibs ?? [],
      this.kickers,
      (options.tuning ?? DEFAULT_TUNING).fallImpactMs,
    );
    const tuning = this.tuning;
    this.controlMode = options.controlMode ?? 'simple';
    this.assist = options.assist ?? ASSIST_BY_MODE[this.controlMode];

    const arena = (options.worldSetup ?? createBootstrapArena)(this.physics);
    this.playerHandle = arena.player;
    this.snowboard = new SnowboardPhysicsSystem(this.physics, arena.player, tuning);
    this.probe = new GroundProbeSystem(this.physics, arena.player, tuning);
    this.surfaceFollow = new SurfaceFollowSystem(this.physics, arena.player, this.probe, tuning);
    this.riderCondition = new RiderConditionSystem(tuning, this.physics, arena.player);
    this.onFoot = new OnFootSystem(this.physics, arena.player);

    if (options.mountain) {
      this.mountainSystems = {
        pisteTracker: new PisteTrackingSystem(options.mountain),
        runSystem: new RunSystem(options.mountain),
        liftSystem: new LiftSystem(options.mountain, this.physics, arena.player),
      };
    }

    this.curr = createSimulationState(arena.spawn);
    this.prev = createSimulationState(arena.spawn);
    this.curr.player.yaw = arena.spawnYaw ?? 0;
    this.prev.player.yaw = arena.spawnYaw ?? 0;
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

  /**
   * Supplies the input for the upcoming steps (the replay record stream).
   * Continuous values are valid for every tick the snapshot feeds; discrete
   * edges are enqueued and survive until a tick consumes them (0-tick frames
   * never drop a press).
   */
  applyInput(input: InputSnapshot): void {
    this.currentInput = input;
    if (input.jumpPressed) this.pendingEvents.push({ kind: 'jump', seq: input.seq });
    // Release edge derived from the held stream (replay-safe: the snapshots
    // ARE the record). A press released inside one snapshot is a tap.
    if ((this.jumpHeld || input.jumpPressed) && !input.jump) {
      this.pendingEvents.push({ kind: 'jumpRelease', seq: input.seq });
    }
    this.jumpHeld = input.jump;
    if (input.skatePressed) this.pendingEvents.push({ kind: 'skate', seq: input.seq });
    if (input.interactPressed) this.pendingEvents.push({ kind: 'interact', seq: input.seq });
    if (input.liftSpeedPressed) this.pendingEvents.push({ kind: 'liftSpeed', seq: input.seq });
    if (input.liftSkipPressed) this.pendingEvents.push({ kind: 'liftSkip', seq: input.seq });
  }

  /**
   * Puts the rider at a spawn point, standing still and strapped in — "back
   * to the start" of a piste. Refused (false) while a lift owns the body. A
   * run in progress is aborted, never recorded: the next one opens at its
   * gate like any other. Both tick states take the pose, so the renderer
   * does not interpolate across the mountain.
   */
  warpTo(spawn: { position: Vec3; yawDeg: number }): boolean {
    const { curr, prev } = this;
    if (curr.transport.status !== 'RIDING') return false;
    const player = curr.player;
    player.position.x = spawn.position.x;
    player.position.y = spawn.position.y;
    player.position.z = spawn.position.z;
    player.velocity.x = 0;
    player.velocity.y = 0;
    player.velocity.z = 0;
    player.yaw = (spawn.yawDeg * Math.PI) / 180;
    this.onFoot.reset(player);
    player.airtimeSec = 0;
    this.physics.setTranslation(this.playerHandle, player.position);
    this.physics.setLinvel(this.playerHandle, player.velocity);
    this.tricks.reset(player);
    this.handback(player);
    this.popArmedUntilSec = -1;
    this.skateArmedUntilSec = -1;
    this.zeroIntent();
    if (curr.run.status === 'RUNNING') this.mountainSystems?.runSystem.abortRun(curr.run);
    copySimulationState(prev, curr);
    return true;
  }

  /**
   * Hands the body back to the rider after the transport kept it (lift exit,
   * or a warp to a spawn): assist pressure state doesn't survive a transport
   * round trip — lift EXIT in Simple warm-starts the assist at its base
   * pressure so the first carve after has grip — and the fall FSM clears
   * (the body was safe while suspended).
   */
  private handback(player: PlayerState): void {
    if (this.controlMode === 'simple') {
      this.resolver.seedAssistPressure(ASSIST_LIMITS.autoPressureBase);
    } else {
      this.resolver.reset();
    }
    this.riderCondition.reset(player);
  }

  /** Landed/botched jumps since the last drain (game layer scoring). */
  get trickLandings(): TrickLanding[] {
    return this.tricks.landings;
  }

  /** Last intent mapped from the input (debug/tests view; do not mutate). */
  get lastIntent(): Readonly<SnowboardControlIntent> {
    return this.intent;
  }

  /** Sim time at the start of the current step (tick 0 == t=0). */
  private get simTimeSec(): number {
    return this.curr.tick * this.fixedDt;
  }

  /**
   * Maps the raw snapshot into the preallocated mode-independent intent.
   * Pop/skate presses go through a SIM-TIME buffer (tuning popBufferMs /
   * skateBufferMs): a press just before landing stays armed and fires on the
   * first tick the physics can apply it — exactly once per press (the drained
   * event queue guarantees the arming itself happens on a single tick).
   */
  private intentFromInput(): SnowboardControlIntent {
    const i = this.currentInput;
    const intent = this.intent;
    const nowSec = this.simTimeSec;
    const player = this.curr.player;
    // Pop (P20): the press starts loading (knees sink), the release fires.
    // The load sets the height; releasing on the kicker's lip adds a timed
    // bonus. A tap still pops — a small one.
    if (this.tickDiscrete.jump) {
      this.popCharging = true;
      player.popChargeSec = 0;
    }
    if (this.popCharging && i.jump && player.grounded) {
      player.popChargeSec = Math.min(POP_MAX_CHARGE_SEC, player.popChargeSec + this.fixedDt);
    }
    if (this.tickDiscrete.jumpRelease && this.popCharging) {
      this.popCharging = false;
      const ramp = kickerRampAt(this.kickers, player.groundPoint.x, player.groundPoint.z);
      const onRamp = ramp !== null && (player.grounded || player.airtimeSec < POP_COYOTE_SEC);
      const onLip = onRamp && ramp.station.along >= ramp.kicker.length - LIP_POP_WINDOW_M;
      // On a kicker the ramp does the lifting: the legs only add to it.
      this.popArmedScale =
        popScaleFor(player.popChargeSec) *
        (onLip ? LIP_POP_BONUS : 1) *
        (onRamp ? KICKER_POP_SHARE : 1);
      this.tricks.notePopRelease(player.popChargeSec, onLip, !player.grounded);
      player.popChargeSec = 0;
      this.popArmedUntilSec = nowSec + this.tuning.popBufferMs / 1000;
    }
    if (this.tickDiscrete.skate) {
      this.skateArmedUntilSec = nowSec + this.tuning.skateBufferMs / 1000;
    }

    intent.steering = i.moveRight;
    intent.heelEdge = i.heelPressure;
    intent.toeEdge = i.toePressure;
    intent.frontBackWeight = i.moveForward;
    // Equal both-edge press = committed weight without edge bias (in Pro,
    // heel == toe used to cancel out into zero grip).
    intent.pressure = Math.min(i.heelPressure, i.toePressure);
    intent.tuck = i.tuck;
    intent.brake = i.brake;
    intent.pop = this.popArmedUntilSec > nowSec;
    intent.popScale = this.popArmedScale;
    intent.skate = this.skateArmedUntilSec > nowSec;

    // The physics applies pop on the first grounded full-authority tick (and
    // skate on the first RIDING grounded tick): disarm there so each press
    // fires exactly once even when one snapshot feeds several fixed steps.
    if (intent.pop && canPop(player) && player.controlAuthority > 0.99) {
      this.popArmedUntilSec = -1;
    }
    if (intent.skate && player.grounded && player.condition === 'RIDING') {
      this.skateArmedUntilSec = -1;
    }
    return intent;
  }

  /** Advances exactly one fixed tick. */
  step(): void {
    const { curr, prev } = this;
    // Discrete events drained by the FIRST tick after the press: the queue is
    // folded once into per-kind flags, so later ticks of the same frame see
    // all-false (exactly-once) while ticks of a later frame still see events
    // queued by 0-tick frames (never dropped). The array is reused — no
    // allocation per tick.
    for (const kind of DISCRETE_EVENT_KINDS) this.tickDiscrete[kind] = false;
    for (const event of this.pendingEvents) this.tickDiscrete[event.kind] = true;
    this.pendingEvents.length = 0;

    copySimulationState(prev, curr);

    // Snowboard controls only while RIDING; the lift carries the player
    // kinematically (P7 §19). On foot is a sub-mode of riding (P17): the
    // strap hold toggles it, and a lift ride always straps the rider in.
    const riding = curr.transport.status === 'RIDING';
    const onFoot = riding && this.onFoot.strap(this.currentInput, curr.player, this.fixedDt);
    if (!riding) curr.player.onFoot = false;
    if (onFoot) {
      this.zeroIntent();
      this.onFoot.walk(this.currentInput, curr.player, this.fixedDt);
    } else if (riding) {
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

    // NaN guard (contagion containment): a single non-finite readback would
    // poison every later tick, so a bad pose keeps the previous tick's
    // position and the body velocity is force-zeroed.
    const pos = sanitizeVec3(this.physics.getTranslation(this.playerHandle), curr.player.position);
    const rawVel = this.physics.getLinvel(this.playerHandle);
    const vel = sanitizeVec3(rawVel, { x: 0, y: 0, z: 0 });
    if (!isFiniteVec3(rawVel)) this.physics.setLinvel(this.playerHandle, vel);
    curr.player.position.x = pos.x;
    curr.player.position.y = pos.y;
    curr.player.position.z = pos.z;
    curr.player.velocity.x = vel.x;
    curr.player.velocity.y = vel.y;
    curr.player.velocity.z = vel.z;

    this.probe.sense(curr.player.position, this.fixedDt, curr.player);

    // P8: contact retention over rollers + rider condition FSM. Both only
    // while actually riding on the board (the lift owns the body otherwise);
    // they run before the mountain systems so RunStats observes final tick
    // state. The condition FSM also applies the fall's body consequences
    // (impact, slide bleed, recovery pin) at its transition sites.
    if (riding && !onFoot) {
      this.surfaceFollow.retain(prev.player, curr.player, this.fixedDt);
      const botched = this.tricks.update(
        prev.player,
        curr.player,
        this.intent,
        this.fixedDt,
        curr.tick + 1,
      );
      this.riderCondition.update(prev.player, curr.player, this.fixedDt, {
        forcedFall: botched,
        absorbMs: this.tricks.landingAbsorbMs,
      });
    } else {
      this.tricks.reset(curr.player);
    }

    curr.tick = prev.tick + 1;

    if (this.mountainSystems) {
      const { pisteTracker, runSystem, liftSystem } = this.mountainSystems;
      const tracking = pisteTracker.update(
        curr.player.position.x,
        curr.player.position.z,
        curr.piste,
      );
      runSystem.update(
        curr.run,
        prev.player,
        curr.player,
        tracking,
        curr.tick,
        this.fixedDt,
        riding,
      );
      liftSystem.update(curr.tick, this.fixedDt, curr.player, this.liftCommand());
      curr.transport.status = liftSystem.transport.status;
      curr.transport.liftId = liftSystem.transport.liftId;
      curr.transport.rideProgress = liftSystem.transport.rideProgress;
      curr.transport.phase = liftSystem.transport.phase;
      curr.transport.chair = liftSystem.transport.chair;
      curr.transport.speedScale = liftSystem.transport.speedScale;
      curr.transport.speedScaleTarget = liftSystem.transport.speedScaleTarget;

      const ridingNow = curr.transport.status === 'RIDING';
      if (ridingNow !== riding) {
        if (ridingNow) {
          // DISEMBARK: assist pressure state doesn't survive a lift round
          // trip; lift EXIT in Simple warm-starts the assist at its base
          // pressure so the first carve after dismounting has grip. The fall
          // FSM clears here too — the transport kept the body safe while
          // suspended.
          this.handback(curr.player);
        }
        // BOARDING: nothing is reset. A fall penalty SURVIVES boarding (the
        // transport kinematics keep the body safe), so the rider dismounts
        // still owing the recovery — and a RUNNING run is ABORTED by
        // RunSystem on the first transport-owned tick (P12.1 B).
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
    steer: 0,
  };

  private liftCommand(): LiftInput {
    const c = this.liftScratch;
    c.interactPressed = this.tickDiscrete.interact;
    c.liftSpeedToggle = this.tickDiscrete.liftSpeed;
    c.liftSkipToTop = this.tickDiscrete.liftSkip;
    c.steer = this.currentInput.moveRight;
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
    this.popCharging = false;
    this.curr.player.popChargeSec = 0;
  }
}
