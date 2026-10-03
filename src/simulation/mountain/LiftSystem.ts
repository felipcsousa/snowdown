import type { BodyHandle, PhysicsWorld } from '../../physics/PhysicsWorld';
import {
  regionById,
  regionContains,
  regionContainsY,
  spawnById,
  type MountainDefinition,
  type RegionDefinition,
} from './MountainDefinition';
import { LiftLoop, type LoopSample } from './LiftLoop';
import {
  createSlidePath,
  remainingSlidePoints,
  sampleSlidePath,
  setSlidePath,
  type SlidePath,
  type SlideSample,
} from './slidePath';
import { arcToPhase, detachSpeedFactor, phaseToArc, type DetachProfile } from './detachProfile';
import {
  applyTransportPhase,
  createTransportState,
  type TransportState,
} from '../state/TransportState';
import { DOWN, FIXED_DT } from '../config';
import type { PlayerState } from '../state/PlayerState';
import type { Vec3 } from '../state/Vec3';

/** Dev controls captured in the input stream (replayable, tick-based). */
export interface LiftInput {
  interactPressed: boolean;
  liftSpeedToggle: boolean;
  liftSkipToTop: boolean;
  /** Steering held (−1 left … +1 right): picks a side exit while getting off. */
  steer?: number;
}

/** Drained by the app layer to feed MountainSession.liftsTaken. */
export interface LiftRideCompleted {
  liftId: string;
  /** Simulation ticks from boarding press to disembark. */
  rideTicks: number;
}

export interface ChairPose {
  /** Rider seat position (rope height minus the seat drop). */
  position: Vec3;
  /** Heading of the chair; turns 180° around each bullwheel. */
  yaw: number;
  /** Arc length along the rope loop (0 = bottom loading point). */
  arc: number;
}

/** Real detachable-quad spacing: every chair is simulated (boardable). */
const CHAIR_SPACING_M = 30;
/** Visual/boarding-wait floor: even a short lift shows a few chairs. */
const MIN_CHAIRS = 4;
const BOARDING_TICKS = 72; // ~1.2 s parando na estação
/** Boarding cable sync never drops below this fraction of line speed. */
const BOARDING_MIN_RATE = 0.5;
const BOARD_MAX_SPEED_MS = 4;
const TOP_TRIGGER_M = 2;
/** The rider gets ready to stand over this much of the line before it (m). */
const ARRIVAL_M = 9;
const EXIT_SPEED_MS = 2;
/** Steering that counts as picking a side exit, and how long after standing
 *  up the pick may still change (ticks). */
const EXIT_CHOICE_STEER = 0.35;
const EXIT_CHOICE_TICKS = 50;
/** The dismount push of a plaza top (m/s — enough to coast across a flat
 *  plaza): every exit of one releases the rider with it (see plazaTop). */
const PLAZA_EXIT_SPEED_MS = 6;
/** Getting off: the rider stands up and slides from the seat to the exit at
 *  about this pace (m/s), within these bounds (ticks). */
const UNLOAD_PACE_MS = 4;
const UNLOAD_MIN_TICKS = 40;
const UNLOAD_MAX_TICKS = 160;
/** A way out through a chute is longer than a straight slide: its cap. */
const UNLOAD_VIA_MAX_TICKS = 300;
/** Standing up from the chair takes this long whatever the way out (ticks),
 *  and shapes this share of the transport phase: the rider stays seated
 *  exactly while that stand-up window runs — the sim publishes the window
 *  itself as phaseKind 'seated' (UNLOAD_SEATED_UNTIL, see TransportState). */
const UNLOAD_STAND_TICKS = 8;
const UNLOAD_STAND_PHASE = 0.15;
/** Pace of the way in (m/s), its longest hold (ticks), and the last step
 *  onto the chair: this long whatever the way in (ticks), this share of the
 *  transport phase — the sim publishes the skate → step → sit windows as
 *  phaseKind (see TransportState). */
const BOARD_PACE_MS = 3.2;
const BOARDING_MAX_TICKS = 420;
const BOARD_STEP_TICKS = 29;
const BOARD_STEP_PHASE = 0.4;
/** Pace the slide starts and ends at, as shares of its mean pace. */
const UNLOAD_PUSH = 0.75;
const UNLOAD_GLIDE = 0.5;
/** Share of the slide spent dropping from the seat onto the snow. */
const UNLOAD_DROP_SHARE = 0.4;
/** Exits flatter than this don't push the rider (slope = acos of ground normal.y). */
const EXIT_FLAT_SLOPE_RAD = (1 * Math.PI) / 180;
/** Authoring tolerance: |ground − exit.y| beyond this snaps the rider. */
const EXIT_Y_TOLERANCE_M = 1.5;
/** Capsule clearance over the probed ground after a snap. */
const EXIT_SNAP_CLEARANCE_M = 1;
/** Ray origins above the authored exit (m): retries catch floating exits. */
const EXIT_PROBE_HEIGHTS_M = [3, 8, 15];
/** Cable speed multiplier ramp rate (scale units/s) after the dev toggle. */
const LIFT_SPEED_SCALE_RATE = 1.5;

/**
 * Moves `current` toward `target` by at most `rate * dt` (pure; unit-tested).
 * Smooths the dev 1x↔4x cable toggle: the target flips instantly, the applied
 * scale ramps so the chair visibly accelerates/decelerates.
 */
export function rampToward(current: number, target: number, rate: number, dt: number): number {
  const delta = target - current;
  const maxStep = rate * dt;
  if (Math.abs(delta) <= maxStep) return target;
  return current + Math.sign(delta) * maxStep;
}

/** Immutable per-lift data resolved from the MountainDefinition. */
interface LiftSpec {
  id: string;
  speed: number;
  boarding: RegionDefinition;
  seatDropM: number;
  exit: { position: Vec3; yawDeg: number };
  exitChoices: MountainDefinition['lifts'][number]['exitChoices'];
  plazaTop: boolean;
  boardingVia: ReadonlyArray<{ x: number; z: number }>;
  unloadVia: ReadonlyArray<{ x: number; z: number }>;
}

/** Mutable per-lift ride state. */
interface LiftRuntime {
  spec: LiftSpec;
  /** The whole rope: up line, both bullwheel turns, return line. */
  loop: LiftLoop;
  /** Detachable terminals: chairs crawl through both stations and turns. */
  profile: DetachProfile;
  chairCount: number;
  /** Integrated cable distance in meters, wrapped to the loop length. The
   *  cable always runs; only the rider's lift follows the dev speed scale. */
  cableDistance: number;
  /** Cable rate (m/s) during this lift's boarding hold (chair sync). */
  boardingRate: number;
  /** Chair the player occupies while ON_LIFT. */
  playerChair: number;
  boardingTicksLeft: number;
  /** Length of the boarding hold in progress (ticks): the way in at a
   *  skating pace, never shorter than BOARDING_TICKS. */
  boardingTicks: number;
  boardPath: SlidePath;
  unloadPath: SlidePath;
  rideStartTick: number;
  poses: ChairPose[];
  /** Scratch for seatPlayer (avoids per-tick allocation). */
  seatScratch: ChairPose;
  sampleScratch: LoopSample;
  /** Where the rider stood when boarding began (walked in to the loading point). */
  boardFrom: Vec3;
  boardFromYaw: number;
  /** Getting off: seat pose the slide starts from, where it ends, its clock. */
  unloadFrom: Vec3;
  unloadFromYaw: number;
  unloadTo: Vec3;
  unloadYaw: number;
  unloadSpeed: number;
  /** Ticks since the rider stood up (the pick stays open for the first ones). */
  unloadElapsedTicks: number;
  /** Side exit picked while getting off (−1 left, 0 none, +1 right). */
  unloadChoice: -1 | 0 | 1;
  unloadTicks: number;
  unloadTicksLeft: number;
}

/**
 * Chairlift state machine (P7 §15–22): RIDING → LIFT_BOARDING → ON_LIFT →
 * DISEMBARKING → RIDING. No cable mechanics — chairs are equally spaced
 * phases over the closed rope loop (up line, bullwheel turns, return line;
 * see LiftLoop), advanced by integrated cable distance. Every lift's
 * cable runs every tick (the resort is alive whether or not you ride); during
 * the boarding hold the rider's lift retimes its cable so the next chair
 * reaches the loading point exactly when the hold ends. While not RIDING, the
 * Simulation skips snowboard physics and the player follows the chair
 * transform kinematically (setTranslation/setLinvel every tick).
 */
/**
 * Heading along a slide: the rider turns from the heading they had onto the
 * path's own, follows it, and turns onto the final heading at the end.
 */
function slideYaw(fromYaw: number, pathYaw: number, toYaw: number, share: number): number {
  const turn = (a: number, b: number, t: number): number => {
    let d = b - a;
    d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
    const c = Math.max(0, Math.min(1, t));
    return a + d * c * c * (3 - 2 * c);
  };
  return turn(turn(fromYaw, pathYaw, share / 0.2), toYaw, (share - 0.7) / 0.3);
}

/**
 * Share of the way out covered at time share `t`: the rider pushes off the
 * seat (it leaves at UNLOAD_PUSH of the slide's mean pace, ahead of the chair
 * crawling through the terminal — never standing up inside it) and is still
 * gliding at the end, where the exit speed takes over.
 */
function unloadEase(t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (t3 - 2 * t2 + t) * UNLOAD_PUSH + (3 * t2 - 2 * t3) + (t3 - t2) * UNLOAD_GLIDE;
}

/** Phase 0..1 of `ticks` whose LAST `tailTicks` take `tailPhase` of it. */
function tailPhase(tick: number, ticks: number, tailTicks: number, tailShare: number): number {
  const tail = Math.min(tailTicks, ticks);
  const head = ticks - tail;
  if (tick <= head) return head > 0 ? (1 - tailShare) * (tick / head) : 0;
  return 1 - tailShare + tailShare * ((tick - head) / tail);
}

/** Phase 0..1 of `ticks` whose FIRST `headTicks` take `headShare` of it. */
function headPhase(tick: number, ticks: number, headTicks: number, headShare: number): number {
  const head = Math.min(headTicks, ticks);
  if (tick <= head) return headShare * (tick / head);
  return headShare + (1 - headShare) * ((tick - head) / Math.max(1, ticks - head));
}

export class LiftSystem {
  private readonly slideScratch: SlideSample = { x: 0, z: 0, yaw: 0 };
  readonly completedRides: LiftRideCompleted[] = [];
  readonly transport: TransportState = createTransportState();

  private readonly lifts = new Map<string, LiftRuntime>();

  constructor(
    definition: MountainDefinition,
    private readonly physics: PhysicsWorld,
    private readonly playerHandle: BodyHandle,
  ) {
    for (const def of definition.lifts) {
      const region = regionById(definition, def.boardingRegionId);
      const exit = spawnById(definition, def.exitSpawnId);
      if (!region || !exit) {
        throw new Error(`LiftSystem: lift ${def.id} sem região de embarque/spawn de saída`);
      }
      const loop = new LiftLoop(def.path, def.returnSide ?? 1);
      const profile = loop.detachProfile();
      // Every chair is on the one loop; spacing is measured at line speed
      // (phase). Floor keeps a minimum chair presence (density / boarding wait).
      const chairCount = Math.max(MIN_CHAIRS, Math.floor(profile.phaseLength / CHAIR_SPACING_M));
      this.lifts.set(def.id, {
        spec: {
          id: def.id,
          speed: def.speedMetersPerSecond,
          boarding: region,
          seatDropM: def.seatDropM,
          exit: { position: exit.position, yawDeg: exit.yawDeg },
          exitChoices: def.exitChoices,
          plazaTop: def.plazaTop ?? false,
          boardingVia: def.boardingVia ?? [],
          unloadVia: def.unloadVia ?? [],
        },
        loop,
        profile,
        chairCount,
        cableDistance: 0,
        boardingRate: def.speedMetersPerSecond,
        playerChair: 0,
        boardingTicksLeft: 0,
        boardingTicks: BOARDING_TICKS,
        boardPath: createSlidePath(),
        unloadPath: createSlidePath(),
        rideStartTick: 0,
        poses: Array.from({ length: chairCount }, () => ({
          position: { x: 0, y: 0, z: 0 },
          yaw: 0,
          arc: 0,
        })),
        seatScratch: { position: { x: 0, y: 0, z: 0 }, yaw: 0, arc: 0 },
        sampleScratch: { x: 0, y: 0, z: 0, yaw: 0 },
        boardFrom: { x: 0, y: 0, z: 0 },
        boardFromYaw: 0,
        unloadFrom: { x: 0, y: 0, z: 0 },
        unloadFromYaw: 0,
        unloadTo: { x: 0, y: 0, z: 0 },
        unloadYaw: 0,
        unloadSpeed: 0,
        unloadElapsedTicks: 0,
        unloadChoice: 0,
        unloadTicks: 1,
        unloadTicksLeft: 0,
      });
    }
  }

  /**
   * Steps the transport FSM one tick. Deliberately does NOT touch the run
   * state: RunSystem owns the P12.1 B rule — the first transport-owned tick
   * (riding=false) ABORTS a RUNNING run, so lift travel is never recorded as
   * descent and a new run starts by reaching a run-start after dismounting.
   */
  update(tick: number, dt: number, player: PlayerState, input: LiftInput): void {
    if (input.liftSpeedToggle) {
      this.transport.speedScaleTarget = this.transport.speedScaleTarget === 1 ? 4 : 1;
    }
    this.transport.speedScale = rampToward(
      this.transport.speedScale,
      this.transport.speedScaleTarget,
      LIFT_SPEED_SCALE_RATE,
      dt,
    );
    this.advanceCables(dt);

    switch (this.transport.status) {
      case 'RIDING': {
        if (input.interactPressed) {
          const lift = this.findBoardableLift(player);
          if (lift) this.beginBoarding(lift, tick, player);
        }
        break;
      }

      case 'LIFT_BOARDING': {
        const lift = this.activeLift();
        if (!lift) break;
        lift.boardingTicksLeft -= 1;
        this.setPhase(
          tailPhase(
            lift.boardingTicks - Math.max(0, lift.boardingTicksLeft),
            lift.boardingTicks,
            BOARD_STEP_TICKS,
            BOARD_STEP_PHASE,
          ),
        );
        this.walkToLoadingPoint(lift, player);
        if (lift.boardingTicksLeft <= 0) {
          this.transport.status = 'ON_LIFT';
          this.setPhase(0);
          this.attachToChair(lift);
          this.seatPlayer(lift, player);
        }
        break;
      }

      case 'ON_LIFT': {
        const lift = this.activeLift();
        if (!lift) break;
        if (input.liftSkipToTop) this.skipToTop(lift);
        this.transport.rideProgress = Math.min(1, this.playerPathS(lift) / lift.loop.lineLength);
        this.seatPlayer(lift, player);
        this.transport.arrival = Math.max(
          0,
          Math.min(
            1,
            (this.playerPathS(lift) - (lift.loop.lineLength - TOP_TRIGGER_M - ARRIVAL_M)) /
              ARRIVAL_M,
          ),
        );
        if (this.playerPathS(lift) >= lift.loop.lineLength - TOP_TRIGGER_M) {
          this.disembark(lift, player, tick, input.steer ?? 0);
        }
        break;
      }

      case 'DISEMBARKING': {
        const lift = this.activeLift();
        if (lift && lift.unloadElapsedTicks++ < EXIT_CHOICE_TICKS) {
          this.chooseExit(lift, player, input.steer ?? 0);
        }
        if (!lift || this.slideOff(lift, player)) {
          // A física da prancha volta no próximo tick.
          this.transport.status = 'RIDING';
          this.transport.liftId = null;
          this.transport.rideProgress = null;
          this.setPhase(0);
        }
        break;
      }
    }
  }

  /** Cached chair transforms for the renderer (positions updated in place). */
  chairPoses(liftId: string): readonly ChairPose[] {
    const lift = this.lifts.get(liftId);
    if (!lift) return [];
    this.refreshPoses(lift);
    return lift.poses;
  }

  chairCount(liftId: string): number {
    return this.lifts.get(liftId)?.chairCount ?? 0;
  }

  liftIds(): string[] {
    return [...this.lifts.keys()];
  }

  // --- internals ---

  /** The lift whose boarding zone currently contains the player. */
  private findBoardableLift(player: Readonly<PlayerState>): LiftRuntime | null {
    const speed = Math.hypot(player.velocity.x, player.velocity.z);
    if (!player.grounded || speed >= BOARD_MAX_SPEED_MS) return null;
    for (const lift of this.lifts.values()) {
      const b = lift.spec.boarding;
      if (!regionContains(b, player.position.x, player.position.z)) continue;
      // Optional Y band (runtime guard): a boarding zone that authors one only
      // admits riders inside it. Without a band regionContainsY is false for
      // every y — skip the check and keep the legacy XZ-only semantics.
      if (
        (b.minY !== undefined || b.maxY !== undefined) &&
        !regionContainsY(b, player.position.y)
      ) {
        continue;
      }
      return lift;
    }
    return null;
  }

  /** Lift of the ride in progress (liftId is set by beginBoarding). */
  private activeLift(): LiftRuntime | undefined {
    return this.transport.liftId ? this.lifts.get(this.transport.liftId) : undefined;
  }

  /**
   * Advances the transport phase gauge and publishes its meaning (phaseKind,
   * phaseT) with it — the one way phase moves, so the kind and the
   * within-window progress can never drift from the number.
   */
  private setPhase(phase: number): void {
    this.transport.phase = phase;
    applyTransportPhase(this.transport);
  }

  /** Every cable runs every tick; the rider's lift follows the dev speed
   *  scale on the ride and the chair-sync rate while boarding. */
  private advanceCables(dt: number): void {
    const active = this.activeLift();
    for (const lift of this.lifts.values()) {
      let rate = lift.spec.speed;
      if (lift === active) {
        if (this.transport.status === 'LIFT_BOARDING') rate = lift.boardingRate;
        else if (this.transport.status === 'ON_LIFT') rate *= this.transport.speedScale;
      }
      lift.cableDistance += rate * dt;
      // Wrap only between rides: the ride math (skipToTop) may run past the loop.
      if (lift !== active && lift.cableDistance >= lift.profile.phaseLength) {
        lift.cableDistance %= lift.profile.phaseLength;
      }
    }
  }

  /**
   * Retimes the cable for the boarding hold: the next chair to wrap onto the
   * loading point travels exactly to it in BOARDING_TICKS (skipping to the
   * following chair when the next one would force a crawl).
   */
  private syncBoardingChair(lift: LiftRuntime): void {
    const len = lift.profile.phaseLength;
    const spacing = len / lift.chairCount;
    let gap = Number.POSITIVE_INFINITY;
    for (let k = 0; k < lift.chairCount; k++) gap = Math.min(gap, len - this.chairPhase(lift, k));
    const holdSec = lift.boardingTicks * FIXED_DT;
    let travel = gap;
    while (travel < lift.spec.speed * holdSec * BOARDING_MIN_RATE) travel += spacing;
    // A hair past the point: the arriving chair reads s ≈ 0⁺, never len⁻.
    lift.boardingRate = (travel + 1e-4) / holdSec;
  }

  private beginBoarding(lift: LiftRuntime, tick: number, player: Readonly<PlayerState>): void {
    this.transport.status = 'LIFT_BOARDING';
    this.transport.liftId = lift.spec.id;
    this.transport.rideProgress = 0;
    // The way in: from where the rider stands, through the station's gate,
    // to the loading point — at a skating pace, so a long way in takes its
    // time instead of becoming a dash.
    const load = lift.loop.poseAt(0, lift.sampleScratch);
    setSlidePath(lift.boardPath, [player.position, ...lift.spec.boardingVia, load]);
    // (A lift that authors no way in keeps the plain step to the chair.)
    lift.boardingTicks =
      lift.spec.boardingVia.length === 0
        ? BOARDING_TICKS
        : Math.min(
            BOARDING_MAX_TICKS,
            Math.max(
              BOARDING_TICKS,
              Math.round(lift.boardPath.length / (BOARD_PACE_MS * FIXED_DT)),
            ),
          );
    lift.boardingTicksLeft = lift.boardingTicks;
    lift.rideStartTick = tick;
    lift.playerChair = -1;
    this.transport.chair = -1;
    this.setPhase(0); // skate-in: the way to the loading line starts now
    lift.boardFrom.x = player.position.x;
    lift.boardFrom.y = player.position.y;
    lift.boardFrom.z = player.position.z;
    lift.boardFromYaw = player.yaw;
    this.syncBoardingChair(lift);
    // LiftSystem nunca toca em RunState (P12.1 B): a interrupção da run no
    // embarque é do RunSystem (primeiro tick com o corpo nas mãos do
    // transporte); a única interrupção de fora é o retry, abortado pela
    // Simulation.warpTo antes do próximo tick.
    // LiftSystem never touches RunState; only RunSystem (transport-owned
    // tick) and Simulation.warpTo (retry) abort a run.
  }

  private attachToChair(lift: LiftRuntime): void {
    // A cadeira prestes a embarcar é a de menor s (acabou de dar a volta).
    let bestChair = 0;
    let bestS = Number.POSITIVE_INFINITY;
    for (let k = 0; k < lift.chairCount; k++) {
      const s = this.chairS(lift, k);
      if (s < bestS) {
        bestS = s;
        bestChair = k;
      }
    }
    lift.playerChair = bestChair;
    this.transport.chair = bestChair;
  }

  /** Moves the player to the chair seat and sets ride velocity/yaw. */
  private seatPlayer(lift: LiftRuntime, player: PlayerState): void {
    const pose = this.chairPose(lift, lift.playerChair, lift.seatScratch);
    player.position.x = pose.position.x;
    player.position.y = pose.position.y;
    player.position.z = pose.position.z;
    player.yaw = pose.yaw;
    const speed =
      lift.spec.speed *
      this.transport.speedScale *
      detachSpeedFactor(this.playerPathS(lift), lift.profile);
    const vx = Math.sin(pose.yaw) * speed;
    const vz = -Math.cos(pose.yaw) * speed;
    this.physics.setTranslation(this.playerHandle, player.position);
    this.physics.setLinvel(this.playerHandle, { x: vx, y: 0, z: vz });
    player.velocity.x = vx;
    player.velocity.y = 0;
    player.velocity.z = vz;
  }

  /**
   * Boarding hold: the rider steps from the gate to the loading point (eased
   * over the hold) and waits there for the chair, which reaches the same
   * point exactly when the hold ends.
   */
  private walkToLoadingPoint(lift: LiftRuntime, player: PlayerState): void {
    const target = lift.loop.poseAt(0, lift.sampleScratch);
    const t = 1 - Math.max(0, lift.boardingTicksLeft) / lift.boardingTicks;
    const e = t * t * (3 - 2 * t);
    const from = lift.boardFrom;
    const at = sampleSlidePath(lift.boardPath, e, this.slideScratch);
    player.position.x = at.x;
    player.position.y = from.y + (target.y - lift.spec.seatDropM - from.y) * e;
    player.position.z = at.z;
    player.yaw = slideYaw(lift.boardFromYaw, at.yaw, target.yaw, e);
    this.faceBoard(player);
    this.physics.setTranslation(this.playerHandle, player.position);
    this.physics.setLinvel(this.playerHandle, { x: 0, y: 0, z: 0 });
    player.velocity.x = 0;
    player.velocity.y = 0;
    player.velocity.z = 0;
  }

  /** No board physics while the transport owns the body: the board frame
   *  follows the heading, flat, so nothing reads a stale one. */
  private faceBoard(player: PlayerState): void {
    const sin = Math.sin(player.yaw);
    const cos = Math.cos(player.yaw);
    player.boardForward.x = sin;
    player.boardForward.y = 0;
    player.boardForward.z = -cos;
    player.boardLateral.x = cos;
    player.boardLateral.y = 0;
    player.boardLateral.z = sin;
    player.boardUp.x = 0;
    player.boardUp.y = 1;
    player.boardUp.z = 0;
  }

  private skipToTop(lift: LiftRuntime): void {
    // Para 1 m antes do gatilho de desembarque: o tick seguinte cruza o topo
    // e desembarca pelo caminho normal (mesma transição do embarque real).
    // The jump cannot overshoot into a broken disembark: remaining ≥ 0 keeps
    // the player's chair arc at exactly lineLength − 1 (< lineLength, still
    // ≥ lineLength − TOP_TRIGGER_M); the loop wraps any arc past its end, so
    // a cableDistance beyond it is harmless by design.
    const target = arcToPhase(lift.loop.lineLength - 1, lift.profile);
    const remaining = target - this.chairPhase(lift, Math.max(0, lift.playerChair));
    lift.cableDistance += Math.max(0, remaining);
  }

  /**
   * Leaves the chair: the rider stands up at the unloading point and slides
   * down to the exit spawn (see slideOff) instead of appearing there.
   */
  private disembark(lift: LiftRuntime, player: PlayerState, tick: number, steer: number): void {
    lift.unloadChoice = 0;
    lift.unloadElapsedTicks = 0;
    this.planUnload(lift, player, lift.spec.exit, lift.spec.unloadVia);
    this.chooseExit(lift, player, steer);
    lift.playerChair = -1;
    this.transport.chair = -1;
    this.transport.status = 'DISEMBARKING';
    this.transport.arrival = 0;
    this.setPhase(0); // seated: the stand-up window opens the slide
    this.completedRides.push({
      liftId: lift.spec.id,
      rideTicks: Math.max(0, tick - lift.rideStartTick),
    });
  }

  /**
   * Plans the slide from where the rider is now to an exit pose (the exit
   * spawn, or a side exit picked while getting off).
   */
  private planUnload(
    lift: LiftRuntime,
    player: PlayerState,
    exit: { position: Vec3; yawDeg: number },
    via: ReadonlyArray<{ x: number; z: number }>,
  ): void {
    const to = lift.unloadTo;
    to.x = exit.position.x;
    to.y = exit.position.y;
    to.z = exit.position.z;
    lift.unloadYaw = exit.yawDeg * (Math.PI / 180);

    // Exit validation (authoring tolerance): exit spawns are hand-placed and
    // can bury or float the rider. Probe the real ground below the authored
    // pose; a mismatch beyond EXIT_Y_TOLERANCE_M snaps the capsule to
    // ground + clearance (probes are height-bounded — a gross authoring error
    // stays visible instead of becoming a giant teleport).
    const ground = this.exitGround(exit.position);
    if (ground && Math.abs(ground.y - to.y) > EXIT_Y_TOLERANCE_M) {
      to.y = ground.y + EXIT_SNAP_CLEARANCE_M;
    }

    // Flat exits must not push: the exit nudge assumes a slope to slide down,
    // so on <1° ground (slope = acos of the hit normal) the horizontal push
    // is zeroed. No valid probe → keep the authored push verbatim. A top
    // authored as a plaza (plazaTop) is one the rider has to cross whichever
    // way they go: every one of its exits gets the push that carries them
    // over, whatever the slope under it.
    const slopeRad = ground !== null ? Math.acos(Math.min(1, ground.normalY)) : Math.PI / 2;
    lift.unloadSpeed = lift.spec.plazaTop
      ? PLAZA_EXIT_SPEED_MS
      : slopeRad < EXIT_FLAT_SLOPE_RAD
        ? 0
        : EXIT_SPEED_MS;

    const from = lift.unloadFrom;
    from.x = player.position.x;
    from.y = player.position.y;
    from.z = player.position.z;
    lift.unloadFromYaw = player.yaw;
    setSlidePath(lift.unloadPath, [from, ...via, to]);
    const dist = Math.hypot(lift.unloadPath.length, to.y - from.y);
    lift.unloadTicks = Math.min(
      via.length > 0 ? UNLOAD_VIA_MAX_TICKS : UNLOAD_MAX_TICKS,
      Math.max(UNLOAD_MIN_TICKS, Math.round(dist / (UNLOAD_PACE_MS * FIXED_DT))),
    );
    lift.unloadTicksLeft = lift.unloadTicks;
  }

  /**
   * Side exits: a rider leaning left / right as they get off is slid to that
   * side's own release point and heading (each clears what stands between
   * the chute and its piste). Only a lean changes the pick: letting go keeps
   * the side already chosen. A change of mind re-plans the slide from where
   * the rider is.
   */
  private chooseExit(lift: LiftRuntime, player: PlayerState, steer: number): void {
    const choices = lift.spec.exitChoices;
    if (!choices) return;
    const side = steer <= -EXIT_CHOICE_STEER ? -1 : steer >= EXIT_CHOICE_STEER ? 1 : 0;
    const choice = side < 0 ? choices.left : side > 0 ? choices.right : undefined;
    if (!choice || side === lift.unloadChoice) return;
    lift.unloadChoice = side;
    // What is left of the way out (the chute), then this side's own way.
    const t = 1 - Math.max(0, lift.unloadTicksLeft) / lift.unloadTicks;
    const ahead = remainingSlidePoints(lift.unloadPath, unloadEase(t));
    ahead.pop(); // the exit it is no longer heading for
    this.planUnload(lift, player, choice, [...ahead, ...(choice.via ?? [])]);
  }

  /**
   * One tick of the slide off the chair; true once the rider is at the exit
   * with the exit velocity. The drop from the seat to the snow takes the
   * first part of the slide, the turn onto the exit heading all of it.
   */
  private slideOff(lift: LiftRuntime, player: PlayerState): boolean {
    lift.unloadTicksLeft -= 1;
    const t = 1 - Math.max(0, lift.unloadTicksLeft) / lift.unloadTicks;
    const done = lift.unloadTicksLeft <= 0;
    const e = unloadEase(t);
    const d = Math.min(1, t / UNLOAD_DROP_SHARE);
    const drop = d * d * (3 - 2 * d);
    const from = lift.unloadFrom;
    const to = lift.unloadTo;
    const at = sampleSlidePath(lift.unloadPath, e, this.slideScratch);
    const x = at.x;
    const y = from.y + (to.y - from.y) * drop;
    const z = at.z;
    player.yaw = slideYaw(lift.unloadFromYaw, at.yaw, lift.unloadYaw, e);
    if (done) {
      player.velocity.x = Math.sin(lift.unloadYaw) * lift.unloadSpeed;
      player.velocity.y = 0;
      player.velocity.z = -Math.cos(lift.unloadYaw) * lift.unloadSpeed;
    } else {
      // What the body actually does this tick: the camera and the rider's
      // animation read it.
      player.velocity.x = (x - player.position.x) / FIXED_DT;
      player.velocity.y = 0;
      player.velocity.z = (z - player.position.z) / FIXED_DT;
    }
    player.position.x = x;
    player.position.y = y;
    player.position.z = z;
    this.faceBoard(player);
    this.setPhase(
      headPhase(
        lift.unloadTicks - Math.max(0, lift.unloadTicksLeft),
        lift.unloadTicks,
        UNLOAD_STAND_TICKS,
        UNLOAD_STAND_PHASE,
      ),
    );
    this.physics.setTranslation(this.playerHandle, player.position);
    this.physics.setLinvel(this.playerHandle, player.velocity);
    return done;
  }

  /**
   * Ground below the exit spawn: downward raycast from +3 m, retrying from
   * +8/+15 for exits floating above their station. Hits need an
   * upward-facing normal (normal.y > 0.7 rejects walls). Null when nothing
   * solid is found — the authored pose is kept as-is then.
   */
  private exitGround(position: Vec3): { y: number; normalY: number } | null {
    for (const above of EXIT_PROBE_HEIGHTS_M) {
      const hit = this.physics.raycast(
        { x: position.x, y: position.y + above, z: position.z },
        DOWN,
        above + 50,
        this.playerHandle,
      );
      if (hit && hit.normal.y > 0.7) {
        return { y: position.y + above - hit.distance, normalY: hit.normal.y };
      }
    }
    return null;
  }

  /** Phase of chair k: chairs are evenly spaced in time over the loop. */
  private chairPhase(lift: LiftRuntime, k: number): number {
    const len = lift.profile.phaseLength;
    return (lift.cableDistance + (k * len) / lift.chairCount) % len;
  }

  /** Loop arc of chair k (slowed through the terminals and their turns). */
  private chairS(lift: LiftRuntime, k: number): number {
    return phaseToArc(this.chairPhase(lift, k), lift.profile);
  }

  private playerPathS(lift: LiftRuntime): number {
    return this.chairS(lift, Math.max(0, lift.playerChair));
  }

  /** Writes the pose of chair k into `out` (no per-call allocation). */
  private chairPose(lift: LiftRuntime, k: number, out: ChairPose): ChairPose {
    const s = this.chairS(lift, k);
    const sample = lift.loop.poseAt(s, lift.sampleScratch);
    out.position.x = sample.x;
    out.position.y = sample.y - lift.spec.seatDropM;
    out.position.z = sample.z;
    out.yaw = sample.yaw;
    out.arc = s;
    return out;
  }

  private refreshPoses(lift: LiftRuntime): void {
    for (let k = 0; k < lift.poses.length; k++) this.chairPose(lift, k, lift.poses[k]!);
  }
}
