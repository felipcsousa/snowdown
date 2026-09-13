import type { BodyHandle, PhysicsWorld } from '../../physics/PhysicsWorld';
import { regionById, spawnById, type MountainDefinition } from './MountainDefinition';
import { LiftPath } from './LiftPath';
import { createTransportState, type TransportState } from '../state/TransportState';
import type { PlayerState } from '../state/PlayerState';
import type { RunState } from '../state/RunState';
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
const BOARDING_TICKS = 72; // ~1.2 s parando na estação
const BOARD_MAX_SPEED_MS = 4;
const TOP_TRIGGER_M = 2;
const EXIT_SPEED_MS = 2;

interface LiftRuntime {
  def: LiftDefinitionRuntime;
  path: LiftPath;
  chairCount: number;
  /** Integrated cable distance in meters (rate = speed * speedScale). */
  cableDistance: number;
  /** Chair the player occupies while ON_LIFT (phase = index * spacing). */
  playerChair: number;
  boardingTicksLeft: number;
  rideStartTick: number;
  poses: ChairPose[];
  scratchA: Vec3;
  scratchB: Vec3;
}

interface LiftDefinitionRuntime {
  id: string;
  speed: number;
  boardingX: number;
  boardingZ: number;
  boardingRadius: number;
  seatDropM: number;
  exit: { position: Vec3; yawDeg: number };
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
      const chairCount = Math.max(1, Math.floor(path.totalLength / CHAIR_SPACING_M));
      this.lifts.set(def.id, {
        def: {
          id: def.id,
          speed: def.speedMetersPerSecond,
          boardingX: region.position.x,
          boardingZ: region.position.z,
          boardingRadius: region.radius,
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
        scratchA: { x: 0, y: 0, z: 0 },
        scratchB: { x: 0, y: 0, z: 0 },
      });
    }
  }

  get hasLifts(): boolean {
    return this.lifts.size > 0;
  }

  /**
   * Steps the transport FSM one tick. `run` may be cancelled if the player
   * boards mid-run (a lift ride is not a descent).
   */
  update(tick: number, dt: number, player: PlayerState, input: LiftInput, run: RunState): void {
    const current = this.currentLift();
    if (input.liftSpeedToggle) {
      this.transport.speedScale = this.transport.speedScale === 1 ? 4 : 1;
    }

    switch (this.transport.status) {
      case 'RIDING':
        if (input.interactPressed && current && this.canBoard(current, player)) {
          this.beginBoarding(current, tick, run);
        }
        break;

      case 'LIFT_BOARDING': {
        if (!current) break;
        current.boardingTicksLeft -= 1;
        this.holdPlayer(player);
        if (current.boardingTicksLeft <= 0) {
          this.transport.status = 'ON_LIFT';
          this.attachToChair(current);
          this.seatPlayer(current, player);
        }
        break;
      }

      case 'ON_LIFT': {
        if (!current) break;
        if (input.liftSkipToTop) this.skipToTop(current);
        const rt = current.def;
        current.cableDistance += rt.speed * this.transport.speedScale * dt;
        this.seatPlayer(current, player);
        const s = this.playerPathS(current);
        if (s >= current.path.totalLength - TOP_TRIGGER_M) {
          this.disembark(current, player, tick);
        }
        break;
      }

      case 'DISEMBARKING':
        // Um tick de transição; física da prancha volta no próximo.
        this.transport.status = 'RIDING';
        this.transport.liftId = null;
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

  private currentLift(): LiftRuntime | null {
    const id = this.transport.liftId;
    if (id) return this.lifts.get(id) ?? null;
    // RIDING: qualquer lift serve para checar embarque (graybox tem 1).
    return this.lifts.size > 0 ? [...this.lifts.values()][0]! : null;
  }

  private canBoard(lift: LiftRuntime, player: Readonly<PlayerState>): boolean {
    const dx = player.position.x - lift.def.boardingX;
    const dz = player.position.z - lift.def.boardingZ;
    const inside = dx * dx + dz * dz < lift.def.boardingRadius * lift.def.boardingRadius;
    const speed = Math.hypot(player.velocity.x, player.velocity.z);
    return inside && player.grounded && speed < BOARD_MAX_SPEED_MS;
  }

  private beginBoarding(lift: LiftRuntime, tick: number, run: RunState): void {
    this.transport.status = 'LIFT_BOARDING';
    this.transport.liftId = lift.def.id;
    lift.boardingTicksLeft = BOARDING_TICKS;
    lift.rideStartTick = tick;
    lift.playerChair = -1;
    // Embarcar no meio de uma run abandona a run (lift não é descida).
    if (run.status === 'RUNNING') run.status = 'IDLE';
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
    const pose = this.chairPoseAt(lift, lift.playerChair, lift.scratchA, lift.scratchB);
    player.position.x = pose.position.x;
    player.position.y = pose.position.y;
    player.position.z = pose.position.z;
    player.yaw = pose.yaw;
    const speed = lift.def.speed * this.transport.speedScale;
    this.physics.setTranslation(this.playerHandle, player.position);
    this.physics.setLinvel(this.playerHandle, {
      x: Math.sin(pose.yaw) * speed,
      y: 0,
      z: -Math.cos(pose.yaw) * speed,
    });
    player.velocity.x = Math.sin(pose.yaw) * speed;
    player.velocity.y = 0;
    player.velocity.z = -Math.cos(pose.yaw) * speed;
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
    const remaining = lift.path.totalLength - this.playerPathS(lift);
    lift.cableDistance += Math.max(0, remaining - 1);
  }

  private disembark(lift: LiftRuntime, player: PlayerState, tick: number): void {
    const exit = lift.def.exit;
    const yaw = exit.yawDeg * (Math.PI / 180);
    player.position.x = exit.position.x;
    player.position.y = exit.position.y;
    player.position.z = exit.position.z;
    player.yaw = yaw;
    player.velocity.x = Math.sin(yaw) * EXIT_SPEED_MS;
    player.velocity.y = 0;
    player.velocity.z = -Math.cos(yaw) * EXIT_SPEED_MS;
    this.physics.setTranslation(this.playerHandle, player.position);
    this.physics.setLinvel(this.playerHandle, player.velocity);
    this.transport.status = 'DISEMBARKING';
    this.completedRides.push({
      liftId: lift.def.id,
      rideTicks: Math.max(0, tick - lift.rideStartTick),
    });
  }

  /** Arc position of chair k: equally spaced phases over the cable loop. */
  private chairS(lift: LiftRuntime, k: number): number {
    const len = lift.path.totalLength;
    const phase = (((k * (len / lift.chairCount)) % len) + len) % len;
    return (lift.cableDistance + phase) % len;
  }

  private playerPathS(lift: LiftRuntime): number {
    return this.chairS(lift, Math.max(0, lift.playerChair));
  }

  private chairPoseAt(lift: LiftRuntime, k: number, pos: Vec3, tan: Vec3): ChairPose {
    const s = this.chairS(lift, k);
    lift.path.positionAt(s, pos);
    pos.y -= lift.def.seatDropM;
    lift.path.tangentAt(s, tan);
    return { position: pos, yaw: Math.atan2(tan.x, -tan.z) };
  }

  private refreshPoses(lift: LiftRuntime): void {
    const pos: Vec3 = { x: 0, y: 0, z: 0 };
    const tan: Vec3 = { x: 0, y: 0, z: 0 };
    for (let k = 0; k < lift.poses.length; k++) {
      const pose = this.chairPoseAt(lift, k, pos, tan);
      const target = lift.poses[k]!;
      target.position.x = pose.position.x;
      target.position.y = pose.position.y;
      target.position.z = pose.position.z;
      target.yaw = pose.yaw;
    }
  }
}
