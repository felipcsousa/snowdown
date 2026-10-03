import { applyDistanceShrink } from '../../distanceHaze';
import { applyAssetSurface } from './assetSurfaces';
import * as THREE from 'three';
import type { PinePeakTerrain } from '../../../simulation/mountain/pinepeak/pinepeakTerrain';
import { fbm, hash01, smoothstep } from '../../../simulation/mountain/pinepeak/noise';
import { CORE_BOUNDS } from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import { gridSlopeDeg } from './pinepeakForest';

/**
 * Low-poly boulders and outcrops: faceted grey rock in the terrain's own
 * palette with snow only on the truly up-facing faces, seated INTO the slope
 * (highest base vertex at ground level, never a floating belly) and tilted
 * part-way to the ground normal. Placed on steep ground, along rocky crests
 * and as scattered boulders off-piste; all collidable — the collider reuses
 * `rockMatrix`, so what you see is what you hit.
 */

export interface RockInstance {
  x: number;
  y: number;
  z: number;
  scale: number;
  /** Orientação completa (tilt para a normal do terreno × yaw), a MESMA
   *  matriz que o visual usa — números puros sobrevivem ao structured clone
   *  do bake worker. */
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  variant: number;
}

// Mesma paleta de rocha do terreno (pinepeakTerrainMesh): as pedras leem
// como parte da montanha, não como recorte colado nela.
const ROCK = new THREE.Color(0x767a86);
const ROCK_WARM = new THREE.Color(0x857c7a);
const SNOW = new THREE.Color(0xf0f5fb);
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Detail 1 (80 faces) só nas rochas maiores, onde a forma aparece de perto;
 * as pequenas usam detail 0 (20 faces) bem deformado. Com a distribuição
 * real do placement (~91% das rochas são crag ≥ 2.5), o corte em 6.5 mantém
 * o orçamento de ≤ 1.6× os 74.780 triângulos originais nos mesmos 4 draw
 * calls — verificado no teste.
 */
const DETAIL1_MIN_SCALE = 6.5;
const ROCK_VARIANTS_PER_SIZE = 2;

function makeRockVariant(seed: number, detail: 0 | 1): THREE.BufferGeometry {
  const base = new THREE.IcosahedronGeometry(1, detail);
  const pos = base.attributes.position!;
  const flat = 0.55 + 0.2 * hash01(seed, 7, 3);
  // Cantos compartilhados recebem o MESMO deslocamento (hash da posição
  // arredondada), mantendo a malha estanque: o fbm largo dá as lajes de
  // pedra, o hash fino quebra a regularidade das facetas.
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const lump = fbm(x * 1.2 + seed * 13.7, z * 1.2 - y * 0.9 + seed * 5.1, 2, 29 + seed);
    const fine = hash01(
      Math.round(x * 24) + seed * 7,
      Math.round(z * 24) + Math.round(y * 24) * 3,
      seed,
    );
    const k = 1 + lump * 0.18 + (fine - 0.5) * 0.16;
    pos.setXYZ(i, x * k, y * k * flat, z * k);
  }
  base.computeVertexNormals();
  const normals = base.attributes.normal!;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  // Cap de neve APENAS nas faces realmente para cima (normal.y > ~0.75
  // depois da deformação), com borda irregular por face; a lateral fica na
  // paleta de rocha — sem "rocha branca".
  for (let f = 0; f < pos.count; f += 3) {
    const ny = (normals.getY(f) + normals.getY(f + 1) + normals.getY(f + 2)) / 3;
    const warm = hash01(f, seed, 3) > 0.5;
    c.copy(warm ? ROCK_WARM : ROCK);
    const line = 0.72 + 0.1 * hash01(f * 3 + seed, seed, 5);
    if (ny > line) c.copy(SNOW);
    else if (ny > line - 0.08) c.lerp(SNOW, 0.35);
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
/** Variantes 0–1: detail 1 (rochas grandes); 2–3: detail 0 (pequenas). */
export function rockVariants(): THREE.BufferGeometry[] {
  if (!variantCache)
    variantCache = [
      makeRockVariant(1, 1),
      makeRockVariant(2, 1),
      makeRockVariant(3, 0),
      makeRockVariant(4, 0),
    ];
  return variantCache;
}

interface VariantBase {
  /** Altura local da variante (escala 1). */
  height: number;
  /** Vértices da base (quarto inferior), em espaço local. */
  vertices: Array<[number, number, number]>;
}

let baseCache: VariantBase[] | null = null;
function variantBases(): VariantBase[] {
  if (!baseCache)
    baseCache = rockVariants().map((geo) => {
      geo.computeBoundingBox();
      const bb = geo.boundingBox!;
      const height = bb.max.y - bb.min.y;
      const cut = bb.min.y + 0.25 * height;
      const pos = geo.attributes.position!;
      const vertices: Array<[number, number, number]> = [];
      for (let i = 0; i < pos.count; i++) {
        if (pos.getY(i) <= cut) vertices.push([pos.getX(i), pos.getY(i), pos.getZ(i)]);
      }
      return { height, vertices };
    });
  return baseCache;
}

/** Altura do terreno por raio vertical na diagonal única do mesh core
 *  (a,d,b / b,d,e) — a MESMA convenção do collider de física e do teste de
 *  aceite, para o assentamento bater com a medição. */
function groundY(grid: PinePeakTerrain['grid'], x: number, z: number): number {
  const { cols, rows, cellSize, originX, originZ, heights } = grid;
  const c = Math.min(cols - 2, Math.max(0, Math.floor((x - originX) / cellSize)));
  const r = Math.min(rows - 2, Math.max(0, Math.floor((z - originZ) / cellSize)));
  const p = (cc: number, rr: number): THREE.Vector3 =>
    new THREE.Vector3(
      grid.originX + cc * cellSize,
      heights[rr * cols + cc]!,
      grid.originZ + rr * cellSize,
    );
  const a = p(c, r);
  const b = p(c + 1, r);
  const d = p(c, r + 1);
  const e = p(c + 1, r + 1);
  const ray = new THREE.Ray(new THREE.Vector3(x, 1e4, z), new THREE.Vector3(0, -1, 0));
  const hit = new THREE.Vector3();
  let best = -Infinity;
  for (const tri of [[a, d, b] as const, [b, d, e] as const]) {
    if (ray.intersectTriangle(tri[0], tri[1], tri[2], false, hit)) best = Math.max(best, hit.y);
  }
  return best;
}

export function placeRocks(
  terrain: PinePeakTerrain,
  keepOutSegments: ReadonlyArray<readonly [number, number, number, number]> = [],
): RockInstance[] {
  const { grid } = terrain;
  const candidates: RockInstance[] = [];
  const altitude: number[] = [];
  const slope: number[] = [];
  const bases = variantBases();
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
      const slopeDeg = gridSlopeDeg(hx, hz, grid.cellSize);
      const crag =
        smoothstep(26, 40, slopeDeg) + smoothstep(470, 600, terrain.heightAt(px, pz)) * 0.6;
      // Loose boulders gather in fields with clean snow between them: an even
      // sprinkle over every open face read as polka dots from across a valley.
      const field = smoothstep(0.12, 0.42, fbm(px / 95, pz / 95, 2, 61));
      const scatter =
        0.012 + field * (0.16 + 0.1 * smoothstep(0.2, 0.6, fbm(px / 200, pz / 200, 2, 47)));
      if (hash01(ix, iz, 45) > Math.min(0.85, crag * 0.7 + scatter)) continue;
      const big = crag > 0.5 ? 2.5 + hash01(ix, iz, 49) * 5 : 1 + hash01(ix, iz, 49) * 2.2;
      const pick = hash01(ix, iz, 53);
      const variant =
        big >= DETAIL1_MIN_SCALE
          ? Math.floor(pick * ROCK_VARIANTS_PER_SIZE)
          : 2 + Math.floor(pick * ROCK_VARIANTS_PER_SIZE);
      // Inclina 50–70% do caminho até a normal do terreno; o alinhamento vem
      // ANTES do yaw (o giro é em torno do próprio eixo da rocha).
      const foot = 0.8 * big;
      const hE = terrain.heightAt(px + foot, pz);
      const hW = terrain.heightAt(px - foot, pz);
      const hS = terrain.heightAt(px, pz + foot);
      const hN = terrain.heightAt(px, pz - foot);
      const normal = new THREE.Vector3(
        -(hE - hW) / (2 * foot),
        1,
        -(hS - hN) / (2 * foot),
      ).normalize();
      const q = new THREE.Quaternion().slerp(
        new THREE.Quaternion().setFromUnitVectors(UP, normal),
        0.5 + 0.2 * hash01(ix, iz, 57),
      );
      q.multiply(
        new THREE.Quaternion().setFromEuler(
          new THREE.Euler(0, hash01(ix, iz, 51) * Math.PI * 2, 0),
        ),
      );
      // Assentamento: desce a rocha até o vértice da base mais ALTO ficar a
      // +2..6% da altura acima do chão (nunca uma barriga no ar, nunca
      // 3/4 enterrado — a rocha ASSENTA na encosta). Como mudar y desloca
      // todas as folgas 1:1, uma correção fecha o sistema.
      const info = bases[variant]!;
      const height = info.height * big;
      const target = (0.02 + 0.04 * hash01(ix, iz, 59)) * height;
      let y = terrain.heightAt(px, pz) - 0.15 * big;
      const v = new THREE.Vector3();
      for (let iter = 0; iter < 2; iter++) {
        let gmax = -Infinity;
        for (const [lx, ly, lz] of info.vertices) {
          v.set(lx, ly, lz).applyQuaternion(q).multiplyScalar(big);
          gmax = Math.max(gmax, y + v.y - groundY(grid, px + v.x, pz + v.z));
        }
        y -= gmax - target;
      }
      candidates.push({
        x: px,
        y,
        z: pz,
        scale: big,
        qx: q.x,
        qy: q.y,
        qz: q.z,
        qw: q.w,
        variant,
      });
      altitude.push(terrain.heightAt(px, pz));
      slope.push(slopeDeg);
    }
  }
  // Densidade (04c): acima de 470 m as pequenas viravam "pipoca" — pedrinhas
  // isoladas espalhadas com igualdade sobre a neve. Pedras de verdade
  // agrupam-se em cristas e afloramentos: uma máscara de baixa frequência
  // abre manchas de neve limpa e, dentro dela, ficam as de declive íngreme
  // ou com vizinhas por perto. Hero (detail 1) e rochas abaixo de 470 m
  // nunca passam por aqui.
  const rocks: RockInstance[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const r = candidates[i]!;
    if (altitude[i]! > 470 && r.scale < DETAIL1_MIN_SCALE) {
      let near = 0;
      for (let j = 0; j < candidates.length; j++) {
        if (j === i) continue;
        const dx = candidates[j]!.x - r.x;
        const dz = candidates[j]!.z - r.z;
        if (dx * dx + dz * dz < 784) near++;
      }
      const steep = smoothstep(24, 34, slope[i]!);
      const clustered = smoothstep(0.5, 2.5, near);
      const patch = 0.12 + 0.88 * smoothstep(-0.2, 0.35, fbm(r.x / 170, r.z / 170, 2, 91));
      if (hash01(Math.round(r.x), Math.round(r.z), 93) > Math.max(steep, clustered) * patch) {
        continue;
      }
    }
    rocks.push(r);
  }
  return rocks;
}

export function rockMatrix(rock: RockInstance, out: THREE.Matrix4): THREE.Matrix4 {
  return out.compose(
    new THREE.Vector3(rock.x, rock.y, rock.z),
    new THREE.Quaternion(rock.qx, rock.qy, rock.qz, rock.qw),
    new THREE.Vector3(rock.scale, rock.scale, rock.scale),
  );
}

export function buildRocks(rocks: readonly RockInstance[]): {
  group: THREE.Group;
  update(camera: THREE.Camera): void;
  dispose(): void;
} {
  const group = new THREE.Group();
  group.name = 'pinepeak-rocks';
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.95,
  });
  applyAssetSurface(material, 'stone', 0.75);
  applyDistanceShrink(material, 650, 1150);
  const meshes: THREE.InstancedMesh[] = [];
  const lods: Array<{
    low: THREE.InstancedMesh;
    near: THREE.InstancedMesh;
    rocks: RockInstance[];
    geometry: THREE.BufferGeometry;
  }> = [];

  const m = new THREE.Matrix4();
  const tint = new THREE.Color();
  rockVariants().forEach((geo, variant) => {
    const list = rocks.filter((r) => r.variant === variant);
    if (list.length === 0) return;
    const mesh = new THREE.InstancedMesh(geo, material, list.length);
    list.forEach((r, i) => {
      mesh.setMatrixAt(i, rockMatrix(r, m));
      // Variação por instância: brilho levemente quente/frio por rocha (o
      // material multiplica o instanceColor pelo vertex color).
      const g = 0.9 + 0.2 * hash01(Math.round(r.x * 4), Math.round(r.z * 4), 71);
      const w = (hash01(Math.round(r.x * 4), Math.round(r.z * 4), 73) - 0.5) * 0.06;
      mesh.setColorAt(i, tint.setRGB(g + w, g, g - w));
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
    meshes.push(mesh);
    if (variant < 2 && list.length) {
      const detailed = fracturedNearRock(geo);
      const near = new THREE.InstancedMesh(detailed, material, list.length);
      list.forEach((r, i) => {
        near.setMatrixAt(i, rockMatrix(r, m));
        mesh.getColorAt(i, tint);
        near.setColorAt(i, tint);
      });
      near.computeBoundingSphere();
      near.count = 0;
      near.castShadow = true;
      near.receiveShadow = true;
      group.add(near);
      lods.push({ low: mesh, near, rocks: list, geometry: detailed });
    }
  });
  let lastLod = -1;
  return {
    group,
    update(camera) {
      const now = performance.now() / 1000;
      if (now - lastLod < 0.25) return;
      lastLod = now;
      for (const lod of lods) {
        let low = 0,
          near = 0;
        for (const r of lod.rocks) {
          const target =
            Math.hypot(r.x - camera.position.x, r.z - camera.position.z) < 130 + r.scale
              ? lod.near
              : lod.low;
          const index = target === lod.near ? near++ : low++;
          target.setMatrixAt(index, rockMatrix(r, m));
          const g = 0.9 + 0.2 * hash01(Math.round(r.x * 4), Math.round(r.z * 4), 71);
          const w = (hash01(Math.round(r.x * 4), Math.round(r.z * 4), 73) - 0.5) * 0.06;
          target.setColorAt(index, tint.setRGB(g + w, g, g - w));
        }
        lod.low.count = low;
        lod.near.count = near;
        for (const mesh of [lod.low, lod.near]) {
          mesh.instanceMatrix.needsUpdate = true;
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        }
      }
    },
    dispose() {
      material.dispose();
      for (const lod of lods) {
        lod.near.dispose();
        lod.geometry.dispose();
      }
      for (const mesh of meshes) mesh.dispose();
      group.removeFromParent();
    },
  };
}

/** Near-only fractured faces: 80 -> 240 triangles, without moving the silhouette vertices. */
export function fracturedNearRock(base: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = base.getAttribute('position'),
    colors = base.getAttribute('color');
  const vertices: number[] = [],
    painted: number[] = [];
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    c = new THREE.Vector3(),
    center = new THREE.Vector3(),
    normal = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    normal.copy(b).sub(a).cross(new THREE.Vector3().copy(c).sub(a)).normalize();
    center
      .copy(a)
      .add(b)
      .add(c)
      .multiplyScalar(1 / 3);
    // Keep the lower quarter intact so the seating contract is unchanged.
    if (center.y > -0.2) center.addScaledVector(normal, (hash01(i, 7, 97) - 0.5) * 0.012);
    for (const face of [
      [a, b, center],
      [b, c, center],
      [c, a, center],
    ]) {
      const shade = 0.96 + hash01(i, vertices.length, 101) * 0.08;
      for (const v of face) {
        vertices.push(v.x, v.y, v.z);
        painted.push(colors.getX(i) * shade, colors.getY(i) * shade, colors.getZ(i) * shade);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(painted, 3));
  geometry.computeVertexNormals();
  return geometry;
}
