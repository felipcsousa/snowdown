import * as THREE from 'three';
import type { PinePeakTerrain } from '../../../simulation/mountain/pinepeak/pinepeakTerrain';
import { fbm, hash01, smoothstep } from '../../../simulation/mountain/pinepeak/noise';
import { CORE_BOUNDS } from '../../../simulation/mountain/pinepeak/pinepeakLayout';

/**
 * Low-poly boulders and outcrops: faceted grey-brown rock with snow settled
 * on the upward faces. Placed on steep ground, along rocky crests and as
 * scattered boulders off-piste; all collidable.
 */

export interface RockInstance {
  x: number;
  y: number;
  z: number;
  scale: number;
  yaw: number;
  variant: number;
}

const ROCK_DARK = new THREE.Color(0x6f6a6c);
const ROCK_WARM = new THREE.Color(0x857469);
const SNOW = new THREE.Color(0xf0f5fb);

function makeRockVariant(seed: number): THREE.BufferGeometry {
  // Icosahedron is already non-indexed: faces own their vertices (flat).
  const base = new THREE.IcosahedronGeometry(1, 0);
  const pos = base.attributes.position!;
  // Deform shared corners identically (hash on the rounded vertex position).
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const h = hash01(
      Math.round(x * 100) + seed * 7,
      Math.round(z * 100) + Math.round(y * 100) * 3,
      seed,
    );
    const k = 0.75 + h * 0.5;
    pos.setXYZ(i, x * k * 1.25, Math.max(-0.35, y * k * 0.8), z * k);
  }
  base.computeVertexNormals();
  const normals = base.attributes.normal!;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  // Per-face color: snow on faces pointing up.
  for (let f = 0; f < pos.count; f += 3) {
    const ny = (normals.getY(f) + normals.getY(f + 1) + normals.getY(f + 2)) / 3;
    const warm = hash01(f, seed, 3) > 0.5;
    c.copy(warm ? ROCK_WARM : ROCK_DARK);
    if (ny > 0.62) c.copy(SNOW);
    else if (ny > 0.45) c.lerp(SNOW, 0.35);
    for (let v = 0; v < 3; v++) {
      colors[(f + v) * 3] = c.r;
      colors[(f + v) * 3 + 1] = c.g;
      colors[(f + v) * 3 + 2] = c.b;
    }
  }
  base.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  base.deleteAttribute('uv');
  return base;
}

export const ROCK_VARIANTS = 4;
let variantCache: THREE.BufferGeometry[] | null = null;
export function rockVariants(): THREE.BufferGeometry[] {
  if (!variantCache)
    variantCache = Array.from({ length: ROCK_VARIANTS }, (_, i) => makeRockVariant(i + 1));
  return variantCache;
}

export function placeRocks(
  terrain: PinePeakTerrain,
  keepOutSegments: ReadonlyArray<readonly [number, number, number, number]> = [],
): RockInstance[] {
  const { grid } = terrain;
  const rocks: RockInstance[] = [];
  const nearSegment = (x: number, z: number): boolean =>
    keepOutSegments.some(([ax, az, bx, bz]) => {
      const dx = bx - ax;
      const dz = bz - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
      return Math.hypot(x - (ax + dx * t), z - (az + dz * t)) < 22;
    });
  const STEP = 22;
  for (let z = CORE_BOUNDS.minZ + 40; z < CORE_BOUNDS.maxZ - 40; z += STEP) {
    for (let x = CORE_BOUNDS.minX + 40; x < CORE_BOUNDS.maxX - 40; x += STEP) {
      const ix = Math.round(x);
      const iz = Math.round(z);
      const px = x + (hash01(ix, iz, 41) - 0.5) * STEP;
      const pz = z + (hash01(ix, iz, 43) - 0.5) * STEP;
      const gc = Math.round((px - grid.originX) / grid.cellSize);
      const gr = Math.round((pz - grid.originZ) / grid.cellSize);
      if (gc < 1 || gr < 1 || gc >= grid.cols - 1 || gr >= grid.rows - 1) continue;
      const k = gr * grid.cols + gc;
      if (terrain.clearing[k]! > 0.25 || nearSegment(px, pz)) continue;
      const hx = grid.heights[k + 1]! - grid.heights[k - 1]!;
      const hz = grid.heights[k + grid.cols]! - grid.heights[k - grid.cols]!;
      const slopeDeg = Math.atan(Math.hypot(hx, hz) / (2 * grid.cellSize)) * 57.2958;
      const y = terrain.heightAt(px, pz);
      const crag = smoothstep(26, 40, slopeDeg) + smoothstep(470, 600, y) * 0.6;
      const scatter = 0.05 + 0.06 * smoothstep(0.2, 0.6, fbm(px / 200, pz / 200, 2, 47));
      if (hash01(ix, iz, 45) > Math.min(0.85, crag * 0.7 + scatter)) continue;
      const big = crag > 0.5 ? 2.5 + hash01(ix, iz, 49) * 5 : 1 + hash01(ix, iz, 49) * 2.2;
      rocks.push({
        x: px,
        y: y - big * 0.25,
        z: pz,
        scale: big,
        yaw: hash01(ix, iz, 51) * Math.PI * 2,
        variant: Math.floor(hash01(ix, iz, 53) * ROCK_VARIANTS),
      });
    }
  }
  return rocks;
}

export function rockMatrix(rock: RockInstance, out: THREE.Matrix4): THREE.Matrix4 {
  return out.compose(
    new THREE.Vector3(rock.x, rock.y, rock.z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rock.yaw, 0)),
    new THREE.Vector3(rock.scale, rock.scale, rock.scale),
  );
}

export function buildRocks(rocks: readonly RockInstance[]): {
  group: THREE.Group;
  dispose(): void;
} {
  const group = new THREE.Group();
  group.name = 'pinepeak-rocks';
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.95,
  });
  const meshes: THREE.InstancedMesh[] = [];
  const m = new THREE.Matrix4();
  rockVariants().forEach((geo, variant) => {
    const list = rocks.filter((r) => r.variant === variant);
    if (list.length === 0) return;
    const mesh = new THREE.InstancedMesh(geo, material, list.length);
    list.forEach((r, i) => mesh.setMatrixAt(i, rockMatrix(r, m)));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
    meshes.push(mesh);
  });
  return {
    group,
    dispose() {
      material.dispose();
      for (const mesh of meshes) mesh.dispose();
      group.removeFromParent();
    },
  };
}
