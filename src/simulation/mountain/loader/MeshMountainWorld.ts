import type { ArenaHandles } from '../../systems/WorldSetup';
import type { PhysicsWorld, TrimeshDesc } from '../../../physics/PhysicsWorld';
import type { WorldSetup } from '../../Simulation';
import { PLAYER_CAPSULE } from '../../config';
import type { Vec3 } from '../../state/Vec3';

/**
 * Physics world setup for GLB-authored mountains (P9): one static trimesh
 * collider built from the TERRAIN_GAME mesh + the player at a spawn. Pure
 * port usage — no Three.js (the render layer extracts the collider data from
 * the loaded GLB and hands it over as plain buffers).
 */
export function createMeshMountainWorld(
  collider: TrimeshDesc,
  spawn: Vec3,
): WorldSetup {
  return (physics: PhysicsWorld): ArenaHandles => {
    const ground = physics.createTrimeshCollider(collider);
    const player = physics.createBody({
      bodyType: 'dynamic',
      shape: {
        kind: 'capsule',
        halfHeight: PLAYER_CAPSULE.halfHeight,
        radius: PLAYER_CAPSULE.radius,
      },
      position: { ...spawn },
      lockRotations: true,
      linearDamping: 0,
      // ADR-010: atrito zero — grip é do modelo de snowboard.
      friction: 0,
      restitution: 0,
    });
    return { ground, player, spawn: { ...spawn } };
  };
}
