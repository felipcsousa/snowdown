import * as THREE from 'three';
import type { TrimeshDesc } from '../../../physics/PhysicsWorld';
import type { LiftDefinition } from '../../../simulation/mountain/MountainDefinition';
import { towerIndicesAlong } from '../../../simulation/mountain/LiftPath';
import { liftFrame } from '../../../simulation/mountain/LiftLoop';
import type { TreeInstance } from './pinepeakForest';
import { rockMatrix, rockVariants, type RockInstance } from './pinepeakRocks';

/**
 * Static obstacle collider for PinePeak: ONE trimesh with every solid prop
 * (tree trunks as prisms, boulders from their render geometry, buildings and
 * lift towers as boxes/prisms). Built from the same placement data the
 * visuals use, so what you see is what you hit.
 */
export class ObstacleColliderBuilder {
  private readonly positions: number[] = [];
  private readonly indices: number[] = [];

  /** Vertical n-gon prism (no caps) — trunks, poles, tower columns. */
  addPrism(x: number, y: number, z: number, radius: number, height: number, sides = 6): void {
    const base = this.positions.length / 3;
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const px = x + Math.cos(a) * radius;
      const pz = z + Math.sin(a) * radius;
      this.positions.push(px, y, pz, px, y + height, pz);
    }
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      const b0 = base + i * 2;
      const t0 = b0 + 1;
      const b1 = base + j * 2;
      const t1 = b1 + 1;
      this.indices.push(b0, t0, b1, b1, t0, t1);
    }
  }

  /** Oriented box (yaw about Y) with its base at y. */
  addBox(x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw = 0): void {
    const geo = new THREE.BoxGeometry(sx, sy, sz);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y + sy / 2, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)),
      new THREE.Vector3(1, 1, 1),
    );
    this.addGeometry(geo, m);
    geo.dispose();
  }

  addGeometry(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4): void {
    const pos = geometry.attributes.position!;
    const base = this.positions.length / 3;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(matrix);
      this.positions.push(v.x, v.y, v.z);
    }
    if (geometry.index) {
      const idx = geometry.index;
      for (let i = 0; i < idx.count; i++) this.indices.push(base + idx.getX(i));
    } else {
      for (let i = 0; i < pos.count; i++) this.indices.push(base + i);
    }
  }

  addTrimesh(desc: TrimeshDesc): void {
    const base = this.positions.length / 3;
    for (const v of desc.positions) this.positions.push(v);
    for (const i of desc.indices) this.indices.push(base + i);
  }

  build(): TrimeshDesc {
    return {
      positions: new Float32Array(this.positions),
      indices: new Uint32Array(this.indices),
      querySurface: 'obstacle',
    };
  }
}

export function addTreeColliders(
  builder: ObstacleColliderBuilder,
  trees: readonly TreeInstance[],
): void {
  // Pentagonal trunks: 5 sides cut the collider trimesh ~17% vs hexagons
  // (31k trees) for a negligible change in the hit shape.
  for (const t of trees) builder.addPrism(t.x, t.y - 0.5, t.z, 0.95 * t.scale, 7 * t.scale, 5);
}

export function addRockColliders(
  builder: ObstacleColliderBuilder,
  rocks: readonly RockInstance[],
): void {
  const variants = rockVariants();
  const m = new THREE.Matrix4();
  for (const rock of rocks) builder.addGeometry(variants[rock.variant]!, rockMatrix(rock, m));
}

/** Tower columns stand between the up and return cables (see pinepeakLifts). */
export function addLiftTowerColliders(
  builder: ObstacleColliderBuilder,
  lifts: readonly LiftDefinition[],
  groundY: (x: number, z: number) => number,
  cableGapM: number,
): void {
  for (const lift of lifts) {
    const a = lift.path[0]!;
    const b = lift.path[lift.path.length - 1]!;
    const frame = liftFrame(a, b, lift.returnSide ?? 1);
    const lx = frame.lx * cableGapM * 0.5;
    const lz = frame.lz * cableGapM * 0.5;
    for (const idx of towerIndicesAlong(lift.path.length)) {
      const p = lift.path[idx]!;
      const x = p.x + lx;
      const z = p.z + lz;
      const g = groundY(x, z);
      builder.addPrism(x, g - 0.5, z, 0.7, p.y - g + 0.5, 8);
    }
  }
}
