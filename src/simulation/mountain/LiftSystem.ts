import type { BodyHandle, PhysicsWorld } from '../../physics/PhysicsWorld';
import {
  regionById,
  regionContains,
  regionContainsY,
  spawnById,
  type MountainDefinition,
  type RegionDefinition,
} from './MountainDefinition';
import { LiftPath } from './LiftPath';
import { createTransportState, type TransportState } from '../state/TransportState';
import { DOWN } from '../config';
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
  position: Vec3;
  yaw: number;
}

const CHAIR_SPACING_M = 90;
/** Visual/boarding-wait floor: even a short lift shows a few chairs. */
const MIN_CHAIRS = 4;
const BOARDING_TICKS = 72; // ~1.2 s parando na estação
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
  path: LiftPath;
  chairCount: number;
  /** Integrated cable distance in meters (rate = speed * speedScale). */
  cableDistance: number;
  /** Chair the player occupies while ON_LIFT. */
  playerChair: number;
  boardingTicksLeft: number;
  rideStartTick: number;
  poses: ChairPose[];
  /** Scratch for seatPlayer (avoids per-tick allocation). */
  seatScratch: ChairPose;
  tangentScratch: Vec3;
}

/**
 * Chairlift state machine (P7 §15–22): RIDING → LIFT_BOARDING → ON_LIFT →
 * DISEMBARKING → RIDING. No cable mechanics — chairs are equally spaced
 * phases over the path, advanced by integrated cable distance. While not
 * RIDING, the Simulation skips snowboard physics and the player follows the
 * chair transform kinematically (setTranslation/setLinvel every tick).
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
      const path = new LiftPath(def.path);
      // Floor keeps a minimum chair presence (visual density / boarding wait).
      const chairCount = Math.max(MIN_CHAIRS, Math.floor(path.totalLength / CHAIR_SPACING_M));
      this.lifts.set(def.id, {
        spec: {
          id: def.id,
          speed: def.speedMetersPerSecond,
          boarding: region,
          seatDropM: def.seatDropM,
          exit: { position: exit.position, yawDeg: exit.yawDeg },
        },
        path,
        chairCount,
        cableDistance: 0,
        playerChair: 0,
        boardingTicksLeft: 0,
        rideStartTick: 0,
        poses: Array.from({ length: chairCount }, () => ({
          position: { x: 0, y: 0, z: 0 },
          yaw: 0,
        })),
        seatScratch: { position: { x: 0, y: 0, z: 0 }, yaw: 0 },
        tangentScratch: { x: 0, y: 0, z: 0 },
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

    switch (this.transport.status) {
      case 'RIDING': {
        if (input.interactPressed) {
          const lift = this.findBoardableLift(player);
          if (lift) this.beginBoarding(lift, tick);
        }
        break;
      }

      case 'LIFT_BOARDING': {
        const lift = this.activeLift();
        if (!lift) break;
        lift.boardingTicksLeft -= 1;
        this.holdPlayer(player);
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
        lift.cableDistance += lift.spec.speed * this.transport.speedScale * dt;
        this.transport.rideProgress = Math.min(1, this.playerPathS(lift) / lift.path.totalLength);
        this.seatPlayer(lift, player);
        if (this.playerPathS(lift) >= lift.path.totalLength - TOP_TRIGGER_M) {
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

  private beginBoarding(lift: LiftRuntime, tick: number): void {
    this.transport.status = 'LIFT_BOARDING';
    this.transport.liftId = lift.spec.id;
    this.transport.rideProgress = 0;
    lift.boardingTicksLeft = BOARDING_TICKS;
    lift.rideStartTick = tick;
    lift.playerChair = -1;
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
    const speed = lift.spec.speed * this.transport.speedScale;
    const vx = Math.sin(pose.yaw) * speed;
    const vz = -Math.cos(pose.yaw) * speed;
    this.physics.setTranslation(this.playerHandle, player.position);
    this.physics.setLinvel(this.playerHandle, { x: vx, y: 0, z: vz });
    player.velocity.x = vx;
    player.velocity.y = 0;
    player.velocity.z = vz;
  }

  /** Boarding hold: player stands still at the station. */
  private holdPlayer(player: PlayerState): void {
    this.physics.setLinvel(this.playerHandle, { x: 0, y: 0, z: 0 });
    player.velocity.x = 0;
    player.velocity.y = 0;
    player.velocity.z = 0;
  }

  private skipToTop(lift: LiftRuntime): void {
    // Para 1 m antes do gatilho de desembarque: o tick seguinte cruza o topo
    // e desembarca pelo caminho normal (mesma transição do embarque real).
    // The jump cannot overshoot into a broken disembark: remaining ≥ 0 keeps
    // the player's chair arc at exactly totalLength − 1 (< totalLength, still
    // ≥ totalLength − TOP_TRIGGER_M), and LiftPath clamps any query past the
    // end regardless — cableDistance beyond the path is harmless by design.
    const remaining = lift.path.totalLength - this.playerPathS(lift);
    lift.cableDistance += Math.max(0, remaining - 1);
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

  /** Arc position of chair k: equally spaced phases over the cable loop. */
  private chairS(lift: LiftRuntime, k: number): number {
    const len = lift.path.totalLength;
    return (lift.cableDistance + (k * len) / lift.chairCount) % len;
  }

  private playerPathS(lift: LiftRuntime): number {
    return this.chairS(lift, Math.max(0, lift.playerChair));
  }

  /** Writes the pose of chair k into `out` (no per-call allocation). */
  private chairPose(lift: LiftRuntime, k: number, out: ChairPose): ChairPose {
    const s = this.chairS(lift, k);
    lift.path.positionAt(s, out.position);
    out.position.y -= lift.spec.seatDropM;
    lift.path.tangentAt(s, lift.tangentScratch);
    out.yaw = Math.atan2(lift.tangentScratch.x, -lift.tangentScratch.z);
    return out;
  }

  private refreshPoses(lift: LiftRuntime): void {
    const tangent: Vec3 = { x: 0, y: 0, z: 0 };
    for (let k = 0; k < lift.poses.length; k++) {
      const s = this.chairS(lift, k);
      const pose = lift.poses[k]!;
      lift.path.positionAt(s, pose.position);
      pose.position.y -= lift.spec.seatDropM;
      lift.path.tangentAt(s, tangent);
      pose.yaw = Math.atan2(tangent.x, -tangent.z);
    }
  }
}
