import RAPIER from '@dimforge/rapier3d-compat';
import type {
  BodyDesc,
  BodyHandle,
  HeightfieldDesc,
  PhysicsWorld,
  RayHit,
  TrimeshDesc,
} from './PhysicsWorld';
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
  private readonly groundColliders = new Set<number>();

  constructor(private readonly gravity: Vec3) {}

  async init(): Promise<void> {
    await ensureRapierInitialized();
    this.world = new RAPIER.World(this.gravity);
    // Fast riders can hit a roof/wall seam more than once within a tick.
    // One CCD substep leaves visible penetration at these compound contacts.
    this.world.maxCcdSubsteps = 4;
    this.world.numSolverIterations = 8;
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
      .setLinearDamping(desc.linearDamping ?? 0)
      .setCcdEnabled(desc.ccd ?? false);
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

  /**
   * Grid terrain as a trimesh: one quad per grid cell split into two
   * +y-facing triangles. We build the buffers ourselves so the surface is
   * identical to terrainMeshHeightAt and the rendered surface — the native
   * heightfield collider's index conventions
   * proved unreliable to contract on (probed empirically, see ADR). Trimesh
   * is also what the future GLB terrain pipeline produces natively.
   */
  createTerrainCollider(desc: HeightfieldDesc): BodyHandle {
    const world = this.assertWorld();
    const { cols, rows, cellSize, originX, originZ, heights } = desc;

    const vertices = new Float32Array(cols * rows * 3);
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const i = (row * cols + col) * 3;
        vertices[i] = originX + col * cellSize;
        vertices[i + 1] = heights[row * cols + col]!;
        vertices[i + 2] = originZ + row * cellSize;
      }
    }

    const quads = (cols - 1) * (rows - 1);
    const indices = new Uint32Array(quads * 6);
    let k = 0;
    for (let row = 0; row < rows - 1; row++) {
      for (let col = 0; col < cols - 1; col++) {
        const a = row * cols + col;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        // +y-facing (CCW from above): (a,c,b) e (b,c,d).
        indices[k++] = a;
        indices[k++] = c;
        indices[k++] = b;
        indices[k++] = b;
        indices[k++] = c;
        indices[k++] = d;
      }
    }

    return this.addStaticTrimesh(world, { positions: vertices, indices });
  }

  /**
   * Mesh terrain (P9): the Blender TERRAIN_GAME geometry, verbatim. Visual
   * mesh and collider share the same buffers by construction (ADR-019).
   */
  createTrimeshCollider(desc: TrimeshDesc): BodyHandle {
    return this.addStaticTrimesh(this.assertWorld(), desc);
  }

  private addStaticTrimesh(world: RAPIER.World, desc: TrimeshDesc): BodyHandle {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const colliderDesc = RAPIER.ColliderDesc.trimesh(
      desc.positions,
      desc.indices,
      RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES,
    );
    colliderDesc.setFriction(0).setRestitution(0);
    const collider = world.createCollider(colliderDesc, body);

    if (desc.querySurface !== 'obstacle') this.groundColliders.add(collider.handle);
    const handle = this.nextHandle;
    this.nextHandle += 1;
    this.bodies.set(handle, { body, collider });
    return handle;
  }

  raycast(
    origin: Vec3,
    dir: Vec3,
    maxDist: number,
    exclude?: BodyHandle,
    surface?: 'ground',
  ): RayHit | null {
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
      surface === 'ground' ? (collider) => this.groundColliders.has(collider.handle) : undefined,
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
    this.groundColliders.clear();
  }
}
