import RAPIER from '@dimforge/rapier3d-compat';
import type { BodyDesc, BodyHandle, PhysicsWorld, RayHit } from './PhysicsWorld';
import type { Vec3 } from '../simulation/state/Vec3';

let initPromise: Promise<void> | null = null;

async function ensureRapierInitialized(): Promise<void> {
  initPromise ??= RAPIER.init().then(() => undefined);
  return initPromise;
}

interface InternalBody {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
}

/**
 * Rapier 3D (compat build, WASM inlined as base64) implementation of the
 * PhysicsWorld port. The only module allowed to know about Rapier.
 */
export class RapierPhysicsAdapter implements PhysicsWorld {
  readonly name = 'rapier3d-compat';

  private world: RAPIER.World | null = null;
  private readonly bodies = new Map<BodyHandle, InternalBody>();
  private nextHandle = 1;

  constructor(private readonly gravity: Vec3) {}

  async init(): Promise<void> {
    await ensureRapierInitialized();
    this.world = new RAPIER.World(this.gravity);
  }

  private assertWorld(): RAPIER.World {
    if (!this.world) {
      throw new Error('RapierPhysicsAdapter: init() must be awaited before use');
    }
    return this.world;
  }

  private assertBody(handle: BodyHandle): InternalBody {
    const body = this.bodies.get(handle);
    if (!body) throw new Error(`RapierPhysicsAdapter: unknown body handle ${handle}`);
    return body;
  }

  step(dtSec: number): void {
    const world = this.assertWorld();
    world.timestep = dtSec;
    world.step();
  }

  createBody(desc: BodyDesc): BodyHandle {
    const world = this.assertWorld();
    const bodyDesc =
      desc.bodyType === 'dynamic' ? RAPIER.RigidBodyDesc.dynamic() : RAPIER.RigidBodyDesc.fixed();
    bodyDesc
      .setTranslation(desc.position.x, desc.position.y, desc.position.z)
      .setLinearDamping(desc.linearDamping ?? 0);
    if (desc.lockRotations) bodyDesc.lockRotations();
    if (desc.rotation) {
      const q = desc.rotation;
      bodyDesc.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
    }

    const body = world.createRigidBody(bodyDesc);

    let colliderDesc: RAPIER.ColliderDesc;
    switch (desc.shape.kind) {
      case 'capsule':
        colliderDesc = RAPIER.ColliderDesc.capsule(desc.shape.halfHeight, desc.shape.radius);
        break;
      case 'cuboid':
        colliderDesc = RAPIER.ColliderDesc.cuboid(
          desc.shape.halfExtents.x,
          desc.shape.halfExtents.y,
          desc.shape.halfExtents.z,
        );
        break;
      case 'ball':
        colliderDesc = RAPIER.ColliderDesc.ball(desc.shape.radius);
        break;
    }
    colliderDesc.setFriction(desc.friction ?? 0.5).setRestitution(desc.restitution ?? 0);
    const collider = world.createCollider(colliderDesc, body);

    const handle = this.nextHandle;
    this.nextHandle += 1;
    this.bodies.set(handle, { body, collider });
    return handle;
  }

  setTranslation(handle: BodyHandle, position: Vec3): void {
    this.assertBody(handle).body.setTranslation(position, true);
  }

  getTranslation(handle: BodyHandle): Vec3 {
    const t = this.assertBody(handle).body.translation();
    return { x: t.x, y: t.y, z: t.z };
  }

  setLinvel(handle: BodyHandle, velocity: Vec3): void {
    this.assertBody(handle).body.setLinvel(velocity, true);
  }

  getLinvel(handle: BodyHandle): Vec3 {
    const v = this.assertBody(handle).body.linvel();
    return { x: v.x, y: v.y, z: v.z };
  }

  applyImpulse(handle: BodyHandle, impulse: Vec3): void {
    this.assertBody(handle).body.applyImpulse(impulse, true);
  }

  raycast(origin: Vec3, dir: Vec3, maxDist: number, exclude?: BodyHandle): RayHit | null {
    const world = this.assertWorld();
    const ray = new RAPIER.Ray(origin, dir);
    const excluded = exclude !== undefined ? this.bodies.get(exclude)?.collider : undefined;
    const hit = world.castRayAndGetNormal(
      ray,
      maxDist,
      true,
      undefined,
      undefined,
      excluded,
      undefined,
      undefined,
    );
    if (!hit) return null;
    return {
      distance: hit.timeOfImpact,
      normal: { x: hit.normal.x, y: hit.normal.y, z: hit.normal.z },
    };
  }

  dispose(): void {
    this.world?.free();
    this.world = null;
    this.bodies.clear();
  }
}
