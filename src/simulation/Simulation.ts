import type { BodyHandle, PhysicsWorld } from '../physics/PhysicsWorld';
import { createInputSnapshot, type InputSnapshot } from './state/InputSnapshot';
import type { SimulationState } from './state/SimulationState';
import type { Vec3 } from './state/Vec3';
import { DOWN, FIXED_DT, MOVEMENT_DEFAULTS, PLAYER_CAPSULE, PLAYER_HALF_EXTENT } from './config';
import { Rng } from './Rng';
import { PlayerMovementSystem } from './systems/PlayerMovementSystem';
import { createBootstrapArena } from './systems/WorldSetup';

export interface SimulationOptions {
  physics: PhysicsWorld;
  /** Seed for the deterministic RNG (replay/multiplayer requirement). */
  seed?: number;
  fixedDt?: number;
}

/**
 * Deterministic, serializable gameplay simulation. Owns the authoritative game
 * state and depends only on the PhysicsWorld port — never on the DOM or on
 * Three.js (docs/ARCHITECTURE.md).
 */
export class Simulation {
  readonly fixedDt: number;

  private readonly physics: PhysicsWorld;
  private readonly playerHandle: BodyHandle;
  private readonly movement: PlayerMovementSystem;
  private readonly rng: Rng;
  /** Current authoritative state; mutated in place by step(). */
  private readonly curr: SimulationState;
  /** Snapshot of the previous tick, kept for render interpolation. */
  private readonly prev: SimulationState;
  private currentInput: InputSnapshot = createInputSnapshot(-1);

  constructor(options: SimulationOptions) {
    this.fixedDt = options.fixedDt ?? FIXED_DT;
    this.physics = options.physics;
    this.rng = new Rng(options.seed ?? 0);

    const arena = createBootstrapArena(this.physics);
    this.playerHandle = arena.player;
    this.movement = new PlayerMovementSystem(this.physics, arena.player);

    this.curr = this.makeInitialState();
    this.prev = this.makeInitialState();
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

  /**
   * Supplies the input for the upcoming steps. Called once per rendered frame
   * before the step loop; the ordered snapshot stream is the replay record.
   */
  applyInput(input: InputSnapshot): void {
    this.currentInput = input;
  }

  /** Advances exactly one fixed tick. */
  step(): void {
    const { curr, prev } = this;
    copyState(prev, curr);

    this.movement.update(this.currentInput, this.fixedDt, curr.player.grounded);
    this.physics.step(this.fixedDt);

    const pos = this.physics.getTranslation(this.playerHandle);
    const vel = this.physics.getLinvel(this.playerHandle);
    curr.player.position.x = pos.x;
    curr.player.position.y = pos.y;
    curr.player.position.z = pos.z;
    curr.player.velocity.x = vel.x;
    curr.player.velocity.y = vel.y;
    curr.player.velocity.z = vel.z;
    curr.player.grounded = this.checkGrounded(pos);

    curr.tick = prev.tick + 1;
    curr.run.elapsedSec = prev.run.elapsedSec + this.fixedDt;
    curr.run.started = true;
  }

  private checkGrounded(position: Vec3): boolean {
    const hit = this.physics.raycast(
      position,
      DOWN,
      PLAYER_HALF_EXTENT + MOVEMENT_DEFAULTS.groundCheckMargin,
      this.playerHandle,
    );
    return hit !== null;
  }

  private makeInitialState(): SimulationState {
    return {
      tick: 0,
      player: {
        position: { ...PLAYER_CAPSULE.spawn },
        velocity: { x: 0, y: 0, z: 0 },
        yaw: 0,
        grounded: false,
        board: { edge: 'none', edgeAngleDeg: 0 },
      },
      run: { elapsedSec: 0, started: false },
    };
  }
}

/** Copies src into dst, reusing dst's allocations (hot path: once per tick). */
function copyState(dst: SimulationState, src: SimulationState): void {
  dst.tick = src.tick;
  dst.player.position.x = src.player.position.x;
  dst.player.position.y = src.player.position.y;
  dst.player.position.z = src.player.position.z;
  dst.player.velocity.x = src.player.velocity.x;
  dst.player.velocity.y = src.player.velocity.y;
  dst.player.velocity.z = src.player.velocity.z;
  dst.player.yaw = src.player.yaw;
  dst.player.grounded = src.player.grounded;
  dst.player.board.edge = src.player.board.edge;
  dst.player.board.edgeAngleDeg = src.player.board.edgeAngleDeg;
  dst.run.elapsedSec = src.run.elapsedSec;
  dst.run.started = src.run.started;
}
