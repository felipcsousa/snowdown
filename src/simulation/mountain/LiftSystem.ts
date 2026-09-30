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
import { arcToPhase, detachSpeedFactor, phaseToArc, type DetachProfile } from './detachProfile';
import { createTransportState, type TransportState } from '../state/TransportState';
import { DOWN, FIXED_DT } from '../config';
import type { PlayerState } from '../state/PlayerState';
import type { Vec3 } from '../state/Vec3';

/** Dev controls captured in the input stream (replayable, tick-based). */
export interface LiftInput {
  interactPressed: boolean;
  liftSpeedToggle: boolean;
  liftSkipToTop: boolean;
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
const EXIT_SPEED_MS = 2;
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
  rideStartTick: number;
  poses: ChairPose[];
  /** Scratch for seatPlayer (avoids per-tick allocation). */
  seatScratch: ChairPose;
  sampleScratch: LoopSample;
  /** Where the rider stood when boarding began (walked in to the loading point). */
  boardFrom: Vec3;
  boardFromYaw: number;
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
export class LiftSystem {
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
        },
        loop,
        profile,
        chairCount,
        cableDistance: 0,
        boardingRate: def.speedMetersPerSecond,
        playerChair: 0,
        boardingTicksLeft: 0,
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
        this.walkToLoadingPoint(lift, player);
        if (lift.boardingTicksLeft <= 0) {
          this.transport.status = 'ON_LIFT';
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
        if (this.playerPathS(lift) >= lift.loop.lineLength - TOP_TRIGGER_M) {
          this.disembark(lift, player, tick);
        }
        break;
      }

      case 'DISEMBARKING':
        // Um tick de transição; física da prancha volta no próximo.
        this.transport.status = 'RIDING';
        this.transport.liftId = null;
        this.transport.rideProgress = null;
        break;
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
    const holdSec = BOARDING_TICKS * FIXED_DT;
    let travel = gap;
    while (travel < lift.spec.speed * holdSec * BOARDING_MIN_RATE) travel += spacing;
    // A hair past the point: the arriving chair reads s ≈ 0⁺, never len⁻.
    lift.boardingRate = (travel + 1e-4) / holdSec;
  }

  private beginBoarding(lift: LiftRuntime, tick: number, player: Readonly<PlayerState>): void {
    this.transport.status = 'LIFT_BOARDING';
    this.transport.liftId = lift.spec.id;
    this.transport.rideProgress = 0;
    lift.boardingTicksLeft = BOARDING_TICKS;
    lift.rideStartTick = tick;
    lift.playerChair = -1;
    lift.boardFrom.x = player.position.x;
    lift.boardFrom.y = player.position.y;
    lift.boardFrom.z = player.position.z;
    lift.boardFromYaw = player.yaw;
    this.syncBoardingChair(lift);
    // LiftSystem nunca toca em RunState (P12.1 B): quem interrompe a run é o
    // RunSystem ao ver o primeiro tick com o corpo nas mãos do transporte.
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
    const t = 1 - Math.max(0, lift.boardingTicksLeft) / BOARDING_TICKS;
    const e = t * t * (3 - 2 * t);
    const from = lift.boardFrom;
    player.position.x = from.x + (target.x - from.x) * e;
    player.position.y = from.y + (target.y - lift.spec.seatDropM - from.y) * e;
    player.position.z = from.z + (target.z - from.z) * e;
    let dyaw = target.yaw - lift.boardFromYaw;
    dyaw -= Math.round(dyaw / (2 * Math.PI)) * 2 * Math.PI;
    player.yaw = lift.boardFromYaw + dyaw * e;
    this.physics.setTranslation(this.playerHandle, player.position);
    this.physics.setLinvel(this.playerHandle, { x: 0, y: 0, z: 0 });
    player.velocity.x = 0;
    player.velocity.y = 0;
    player.velocity.z = 0;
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

  private disembark(lift: LiftRuntime, player: PlayerState, tick: number): void {
    const exit = lift.spec.exit;
    const yaw = exit.yawDeg * (Math.PI / 180);
    player.position.x = exit.position.x;
    player.position.y = exit.position.y;
    player.position.z = exit.position.z;
    player.yaw = yaw;

    // Exit validation (authoring tolerance): exit spawns are hand-placed and
    // can bury or float the rider. Probe the real ground below the authored
    // pose; a mismatch beyond EXIT_Y_TOLERANCE_M snaps the capsule to
    // ground + clearance (probes are height-bounded — a gross authoring error
    // stays visible instead of becoming a giant teleport).
    const ground = this.exitGround(exit.position);
    if (ground && Math.abs(ground.y - player.position.y) > EXIT_Y_TOLERANCE_M) {
      player.position.y = ground.y + EXIT_SNAP_CLEARANCE_M;
    }

    // Flat exits must not push: the exit nudge assumes a slope to slide down,
    // so on <1° ground (slope = acos of the hit normal) the horizontal push
    // is zeroed. No valid probe → keep the authored push verbatim.
    const slopeRad = ground !== null ? Math.acos(Math.min(1, ground.normalY)) : Math.PI / 2;
    const exitSpeed = slopeRad < EXIT_FLAT_SLOPE_RAD ? 0 : EXIT_SPEED_MS;
    player.velocity.x = Math.sin(yaw) * exitSpeed;
    player.velocity.y = 0;
    player.velocity.z = -Math.cos(yaw) * exitSpeed;
    this.physics.setTranslation(this.playerHandle, player.position);
    this.physics.setLinvel(this.playerHandle, player.velocity);
    this.transport.status = 'DISEMBARKING';
    this.completedRides.push({
      liftId: lift.spec.id,
      rideTicks: Math.max(0, tick - lift.rideStartTick),
    });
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
