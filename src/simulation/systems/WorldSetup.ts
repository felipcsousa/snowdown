import type { BodyHandle, PhysicsWorld, Quat } from '../../physics/PhysicsWorld';
import { GROUND, PLAYER_CAPSULE } from '../config';
import type { Vec3 } from '../state/Vec3';

export interface ArenaHandles {
  /** null when the arena has no ground (e.g. free-fall scenario). */
  ground: BodyHandle | null;
  player: BodyHandle;
  /** Actual spawn used for the player's initial state. */
  spawn: Vec3;
  /** Initial board heading (rad, 0 = −Z). Absent = 0. */
  spawnYaw?: number;
}

export interface ArenaOptions {
  playerSpawn?: Vec3;
  /** null = arena without ground. rotation tilts the ground (e.g. slopes). */
  ground?: { rotation?: Quat } | null;
}

/** Flat bootstrap arena: a large static ground and a capsule player. */
export function createBootstrapArena(
  physics: PhysicsWorld,
  options: ArenaOptions = {},
): ArenaHandles {
  let ground: BodyHandle | null = null;
  if (options.ground !== null) {
    ground = physics.createBody({
      bodyType: 'fixed',
      shape: { kind: 'cuboid', halfExtents: GROUND.halfExtents },
      position: GROUND.position,
      rotation: options.ground?.rotation,
      // Friction belongs to our snowboard layer, not to Rapier materials
      // (docs/PHYSICS.md). Rapier's default combine rule is Average, so any
      // nonzero value here would secretly create grip and hold slopes.
      friction: 0,
    });
  }

  const player = physics.createBody({
    bodyType: 'dynamic',
    shape: {
      kind: 'capsule',
      halfHeight: PLAYER_CAPSULE.halfHeight,
      radius: PLAYER_CAPSULE.radius,
    },
    position: options.playerSpawn ?? PLAYER_CAPSULE.spawn,
    lockRotations: true,
    linearDamping: 0,
    friction: 0,
    restitution: 0,
    // CCD: a fall at terminal speed moves >0.6 m per tick — enough to tunnel
    // through a thin collider between integration steps.
    ccd: true,
  });

  return { ground, player, spawn: options.playerSpawn ?? PLAYER_CAPSULE.spawn };
}
