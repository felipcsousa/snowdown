import type { BodyHandle, PhysicsWorld } from '../../physics/PhysicsWorld';
import { GROUND, PLAYER_CAPSULE } from '../config';

export interface ArenaHandles {
  ground: BodyHandle;
  player: BodyHandle;
}

/** Flat bootstrap arena: a large static ground and a capsule player. */
export function createBootstrapArena(physics: PhysicsWorld): ArenaHandles {
  const ground = physics.createBody({
    bodyType: 'fixed',
    shape: { kind: 'cuboid', halfExtents: GROUND.halfExtents },
    position: GROUND.position,
    friction: 1,
  });

  const player = physics.createBody({
    bodyType: 'dynamic',
    shape: {
      kind: 'capsule',
      halfHeight: PLAYER_CAPSULE.halfHeight,
      radius: PLAYER_CAPSULE.radius,
    },
    position: PLAYER_CAPSULE.spawn,
    lockRotations: true,
    linearDamping: 0,
    friction: 0,
    restitution: 0,
  });

  return { ground, player };
}
