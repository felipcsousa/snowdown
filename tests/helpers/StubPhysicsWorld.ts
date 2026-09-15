import type {
  BodyDesc,
  BodyHandle,
  HeightfieldDesc,
  PhysicsWorld,
  RayHit,
  TrimeshDesc,
} from '../../src/physics/PhysicsWorld';
import { terrainHeightAt, terrainNormalAt } from '../../src/simulation/mountain/TerrainGrid';
import type { Vec3 } from '../../src/simulation/state/Vec3';

interface Body {
  desc: BodyDesc;
  position: Vec3;
  velocity: Vec3;
}

/** Möller–Trumbore ray/triangle; returns hit distance or null. */
function rayTriangle(
  origin: Vec3,
  dir: Vec3,
  positions: Float32Array,
  ia: number,
  ib: number,
  ic: number,
): number | null {
  const e1x = positions[ib]! - positions[ia]!;
  const e1y = positions[ib + 1]! - positions[ia + 1]!;
  const e1z = positions[ib + 2]! - positions[ia + 2]!;
  const e2x = positions[ic]! - positions[ia]!;
  const e2y = positions[ic + 1]! - positions[ia + 1]!;
  const e2z = positions[ic + 2]! - positions[ia + 2]!;
  const px = dir.y * e2z - dir.z * e2y;
  const py = dir.z * e2x - dir.x * e2z;
  const pz = dir.x * e2y - dir.y * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-10) return null;
  const inv = 1 / det;
  const tx = origin.x - positions[ia]!;
  const ty = origin.y - positions[ia + 1]!;
  const tz = origin.z - positions[ia + 2]!;
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (u < 0 || u > 1) return null;
  const qx = ty * e1z - tz * e1y;
  const qy = tz * e1x - tx * e1z;
  const qz = tx * e1y - ty * e1x;
  const v = (dir.x * qx + dir.y * qy + dir.z * qz) * inv;
  if (v < 0 || u + v > 1) return null;
  return (e2x * qx + e2y * qy + e2z * qz) * inv;
}

function triangleNormal(
  positions: Float32Array,
  ia: number,
  ib: number,
  ic: number,
): Vec3 {
  const e1x = positions[ib]! - positions[ia]!;
  const e1y = positions[ib + 1]! - positions[ia + 1]!;
  const e1z = positions[ib + 2]! - positions[ia + 2]!;
  const e2x = positions[ic]! - positions[ia]!;
  const e2y = positions[ic + 1]! - positions[ia + 1]!;
  const e2z = positions[ic + 2]! - positions[ia + 2]!;
  const nx = e1y * e2z - e1z * e2y;
  const ny = e1z * e2x - e1x * e2z;
  const nz = e1x * e2y - e1y * e2x;
  const len = Math.hypot(nx, ny, nz) || 1;
  return { x: nx / len, y: ny / len, z: nz / len };
}

/**
 * Minimal deterministic PhysicsWorld for tests: Euler integration plus a floor
 * clamp against fixed cuboids and an optional baked heightfield. Not physically
 * plausible on purpose — it exists so Simulation tests run fast, offline and
 * fully deterministic.
 *
 * Limitations: body rotation (BodyDesc.rotation) is accepted but ignored —
 * rotated cuboids behave as axis-aligned; the heightfield is sampled
 * analytically (bilinear) instead of exact triangle hits. Slope scenarios that
 * need contact realism must run against RapierPhysicsAdapter.
 */
export class StubPhysicsWorld implements PhysicsWorld {
  readonly name = 'stub';

  private readonly bodies = new Map<BodyHandle, Body>();
  private heightfield: HeightfieldDesc | null = null;
  private trimesh: TrimeshDesc | null = null;
  private nextHandle = 1;

  async init(): Promise<void> {}

  dispose(): void {
    this.bodies.clear();
    this.heightfield = null;
    this.trimesh = null;
  }

  createTerrainCollider(desc: HeightfieldDesc): BodyHandle {
    this.heightfield = desc;
    const handle = this.nextHandle;
    this.nextHandle += 1;
    return handle;
  }

  /**
   * Mesh terrain (P9). Sampled by brute-force ray/triangle intersection —
   * exact, and fast enough for tests (tick-heavy tests use teleport scripts
   * that never raycast the terrain).
   */
  createTrimeshCollider(desc: TrimeshDesc): BodyHandle {
    this.trimesh = desc;
    const handle = this.nextHandle;
    this.nextHandle += 1;
    return handle;
  }

  /** Highest intersection of a downward ray with the stored trimesh. */
  private trimeshHit(origin: Vec3, maxDist: number): RayHit | null {
    const mesh = this.trimesh;
    if (!mesh) return null;
    const { positions, indices } = mesh;
    const d = { x: 0, y: -1, z: 0 };
    let best: RayHit | null = null;
    for (let i = 0; i < indices.length; i += 3) {
      const ia = indices[i]! * 3;
      const ib = indices[i + 1]! * 3;
      const ic = indices[i + 2]! * 3;
      const hit = rayTriangle(origin, d, positions, ia, ib, ic);
      if (hit !== null && hit >= 0 && hit <= maxDist && (!best || hit < best.distance)) {
        best = { distance: hit, normal: triangleNormal(positions, ia, ib, ic) };
      }
    }
    return best;
  }

  step(dtSec: number): void {
    for (const body of this.bodies.values()) {
      if (body.desc.bodyType !== 'dynamic') continue;
      body.velocity.y += -9.81 * dtSec;
      body.position.x += body.velocity.x * dtSec;
      body.position.y += body.velocity.y * dtSec;
      body.position.z += body.velocity.z * dtSec;

      const floorY = this.floorYFor(body);
      if (floorY !== null && body.position.y < floorY) {
        body.position.y = floorY;
        if (body.velocity.y < 0) body.velocity.y = 0;
      }
    }
  }

  createBody(desc: BodyDesc): BodyHandle {
    const handle = this.nextHandle;
    this.nextHandle += 1;
    this.bodies.set(handle, {
      desc,
      position: { ...desc.position },
      velocity: { x: 0, y: 0, z: 0 },
    });
    return handle;
  }

  setTranslation(handle: BodyHandle, position: Vec3): void {
    const body = this.body(handle);
    body.position = { ...position };
  }

  getTranslation(handle: BodyHandle): Vec3 {
    return { ...this.body(handle).position };
  }

  setLinvel(handle: BodyHandle, velocity: Vec3): void {
    this.body(handle).velocity = { ...velocity };
  }

  getLinvel(handle: BodyHandle): Vec3 {
    return { ...this.body(handle).velocity };
  }

  applyImpulse(handle: BodyHandle, impulse: Vec3): void {
    const velocity = this.body(handle).velocity;
    velocity.x += impulse.x;
    velocity.y += impulse.y;
    velocity.z += impulse.z;
  }

  raycast(origin: Vec3, dir: Vec3, maxDist: number, _exclude?: BodyHandle): RayHit | null {
    if (dir.y >= 0) return null;
    let best: RayHit | null = null;    for (const body of this.bodies.values()) {
      if (body.desc.bodyType !== 'fixed' || body.desc.shape.kind !== 'cuboid') continue;
      const topY = body.desc.position.y + body.desc.shape.halfExtents.y;
      if (origin.y <= topY) continue;
      const dist = origin.y - topY;
      if (dist > maxDist) continue;
      const shape = body.desc.shape;
      if (
        Math.abs(origin.x - body.desc.position.x) > shape.halfExtents.x ||
        Math.abs(origin.z - body.desc.position.z) > shape.halfExtents.z
      ) {
        continue;
      }
      if (!best || dist < best.distance) {
        best = { distance: dist, normal: { x: 0, y: 1, z: 0 } };
      }
    }

    const hf = this.heightfield;
    if (hf) {
      const groundY = terrainHeightAt(hf, origin.x, origin.z);
      const dist = origin.y - groundY;
      if (dist >= 0 && dist <= maxDist && (!best || dist < best.distance)) {
        best = { distance: dist, normal: { ...terrainNormalAt(hf, origin.x, origin.z) } };
      }
    }

    const meshHit = this.trimeshHit(origin, maxDist);
    if (meshHit && (!best || meshHit.distance < best.distance)) {
      best = meshHit;
    }
    return best;
  }

  private body(handle: BodyHandle): Body {
    const body = this.bodies.get(handle);
    if (!body) throw new Error(`StubPhysicsWorld: unknown body handle ${handle}`);
    return body;
  }

  /** Highest resting height over any fixed cuboid / heightfield this body overlaps. */
  private floorYFor(body: Body): number | null {
    let floorY: number | null = null;
    const halfExtent =
      body.desc.shape.kind === 'capsule'
        ? body.desc.shape.halfHeight + body.desc.shape.radius
        : body.desc.shape.kind === 'ball'
          ? body.desc.shape.radius
          : body.desc.shape.halfExtents.y;
    for (const other of this.bodies.values()) {
      if (other.desc.bodyType !== 'fixed' || other.desc.shape.kind !== 'cuboid') continue;
      const shape = other.desc.shape;
      if (
        Math.abs(body.position.x - other.desc.position.x) > shape.halfExtents.x ||
        Math.abs(body.position.z - other.desc.position.z) > shape.halfExtents.z
      ) {
        continue;
      }
      const candidate = other.desc.position.y + shape.halfExtents.y + halfExtent;
      if (floorY === null || candidate > floorY) floorY = candidate;
    }
    if (this.heightfield) {
      const candidate =
        terrainHeightAt(this.heightfield, body.position.x, body.position.z) + halfExtent;
      if (floorY === null || candidate > floorY) floorY = candidate;
    }
    return floorY;
  }
}
