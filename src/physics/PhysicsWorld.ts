import type { Vec3 } from '../simulation/state/Vec3';

export type BodyHandle = number;

export type BodyShape =
  | { kind: 'capsule'; halfHeight: number; radius: number }
  | { kind: 'cuboid'; halfExtents: Vec3 }
  | { kind: 'ball'; radius: number };

export interface BodyDesc {
  bodyType: 'dynamic' | 'fixed';
  shape: BodyShape;
  position: Vec3;
  lockRotations?: boolean;
  linearDamping?: number;
  friction?: number;
  restitution?: number;
}

export interface RayHit {
  distance: number;
  normal: Vec3;
}

/**
 * Port for the physics engine. The simulation depends on this interface only:
 * Rapier stays swappable and tests can run against a stub. Rapier owns
 * gravity, integration, collisions and spatial queries; our layer owns
 * snowboard-specific forces (docs/PHYSICS.md).
 */
export interface PhysicsWorld {
  readonly name: string;
  init(): Promise<void>;
  step(dtSec: number): void;
  createBody(desc: BodyDesc): BodyHandle;
  setTranslation(handle: BodyHandle, position: Vec3): void;
  getTranslation(handle: BodyHandle): Vec3;
  setLinvel(handle: BodyHandle, velocity: Vec3): void;
  getLinvel(handle: BodyHandle): Vec3;
  applyImpulse(handle: BodyHandle, impulse: Vec3): void;
  /** Casts a ray; `exclude` skips a body (e.g. the caster itself). */
  raycast(origin: Vec3, dir: Vec3, maxDist: number, exclude?: BodyHandle): RayHit | null;
  dispose(): void;
}
