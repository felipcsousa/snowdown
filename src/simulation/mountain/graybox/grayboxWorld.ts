import type { ArenaHandles } from '../../systems/WorldSetup';
import type { PhysicsWorld } from '../../../physics/PhysicsWorld';
import type { WorldSetup } from '../../Simulation';
import { PLAYER_CAPSULE } from '../../config';
import type { GrayboxMountainRuntime } from './grayboxMountain';

/**
 * Physics world setup for the continuous graybox mountain (P7): one terrain
 * collider for the WHOLE world + the player body at the summit spawn.
 * Pure port usage — no Three.js. The mountain semantics travel separately
 * (SimulationOptions.mountain); swapping terrain = swapping this builder.
 */
export function createGrayboxMountainWorld(runtime: GrayboxMountainRuntime): WorldSetup {
  return (physics: PhysicsWorld): ArenaHandles => {
    const ground = physics.createTerrainCollider(runtime.terrain);
    const spawn = runtime.definition.spawnPoints[0]!.position;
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
      // CCD: queda rápida não pode atravessar o terreno num único tick.
      ccd: true,
    });
    return { ground, player, spawn: { ...spawn } };
  };
}
