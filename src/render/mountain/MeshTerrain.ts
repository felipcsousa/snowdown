import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TrimeshDesc } from '../../physics/PhysicsWorld';
import type {
  MountainDefinition,
  PisteDifficulty,
} from '../../simulation/mountain/MountainDefinition';
import { makeSnowMaterial } from './SnowMaterial';
import { makeHorizonMaterial, type HorizonLayerParams } from './HorizonMaterial';

/**
 * GLB terrain source (P9): extracts TERRAIN_GAME from the Blender-exported
 * scene and produces the THREE visual (vertex-colored) AND the physics
 * collider input from the SAME buffers — visual and physical terrain cannot
 * diverge (docs/EL_COLORADO_BLOCKOUT.md, ADR-019).
 *
 * Fidelity pass: high-key snow ramp, warm rock tone, instanced rock
 * outcrops scattered on steep shoulders, and snow-capped building roofs.
 */

// Both ramp ends sit high-key (target look): the shading contrast must come
// from sun/sky lighting, not from an altitude albedo ramp — a strong ramp
// banding shows as contour lines across the slopes.
const SNOW_HIGH = new THREE.Color(0xfefeff);
const SNOW_LOW = new THREE.Color(0xe9f0f7);
const ROCK = new THREE.Color(0x6e6055);

const DIFFICULTY_TINT: Record<PisteDifficulty, THREE.Color> = {
  green: new THREE.Color(0x74c988),
  blue: new THREE.Color(0x6f9fd8),
  red: new THREE.Color(0xd88a76),
  black: new THREE.Color(0x55565e),
};

const TINT_STRENGTH = 0.3;
const TINT_FADE_M = 14;

export interface TerrainBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface MeshTerrain {
  /** Visual mesh (vertex colors, receiveShadow). */
  mesh: THREE.Mesh;
  /** Non-collidable horizon placeholder meshes (skirt), visual only. */
  horizon: THREE.Group;
  /** Authored resort props from the GLB (DRESS and BLD meshes), visual only. */
  props: THREE.Group;
  /** Horizon materials (distance haze) that need per-frame camera sync. */
  horizonMaterials: readonly THREE.ShaderMaterial[];
  /** World-space collider input — the SAME buffers as the visual mesh. */
  collider: TrimeshDesc;
  bounds: TerrainBounds;
  /** Load-time surface query (lift towers, signs). Not for per-tick use. */
  groundYAt(x: number, z: number): number;
  /** P9.5 §38: difficulty tint only in debug view (F2); snow stays clean. */
  setDebugTint(enabled: boolean): void;
  dispose(): void;
}

function findMeshByName(root: THREE.Object3D, name: string): THREE.Mesh | null {
  let found: THREE.Mesh | null = null;
  root.traverse((object) => {
    if (!found && object.name === name && (object as THREE.Mesh).isMesh) {
      found = object as THREE.Mesh;
    }
  });
  return found;
}

interface ExtractedGeometry {
  positions: Float32Array;
  indices: Uint32Array;
  bounds: TerrainBounds;
}

/**
 * Extracts world-space positions/indices from a mesh, applying the node's
 * world transform (transforms are baked so physics and visual agree).
 */
function extractGeometry(mesh: THREE.Mesh): ExtractedGeometry {
  mesh.updateWorldMatrix(true, false);
  const source = mesh.geometry;
  const attribute = source.getAttribute('position');
  const count = attribute.count;
  const positions = new Float32Array(count * 3);
  const vector = new THREE.Vector3();
  const bounds: TerrainBounds = {
    minX: Infinity,
    maxX: -Infinity,
    minY: Infinity,
    maxY: -Infinity,
    minZ: Infinity,
    maxZ: -Infinity,
  };
  for (let i = 0; i < count; i++) {
    vector.fromBufferAttribute(attribute, i).applyMatrix4(mesh.matrixWorld);
    positions[i * 3] = vector.x;
    positions[i * 3 + 1] = vector.y;
    positions[i * 3 + 2] = vector.z;
    bounds.minX = Math.min(bounds.minX, vector.x);
    bounds.maxX = Math.max(bounds.maxX, vector.x);
    bounds.minY = Math.min(bounds.minY, vector.y);
    bounds.maxY = Math.max(bounds.maxY, vector.y);
    bounds.minZ = Math.min(bounds.minZ, vector.z);
    bounds.maxZ = Math.max(bounds.maxZ, vector.z);
  }

  let indices: Uint32Array;
  const indexAttribute = source.getIndex();
  if (indexAttribute) {
    indices = new Uint32Array(indexAttribute.count);
    for (let i = 0; i < indexAttribute.count; i++) {
      indices[i] = indexAttribute.getX(i);
    }
  } else {
    indices = new Uint32Array(count);
    for (let i = 0; i < count; i++) indices[i] = i;
  }
  return { positions, indices, bounds };
}

/** Spatial bucket of piste samples for cheap nearest-distance tinting. */
class PisteSampleGrid {
  private readonly cells = new Map<
    string,
    Array<{ x: number; z: number; difficulty: PisteDifficulty; halfWidth: number }>
  >();

  constructor(definition: MountainDefinition, stepM = 12) {
    for (const piste of definition.pistes) {
      const halfWidth = piste.width / 2;
      for (let i = 0; i < piste.centerline.length - 1; i++) {
        const a = piste.centerline[i]!;
        const b = piste.centerline[i + 1]!;
        const length = Math.hypot(b.x - a.x, b.z - a.z);
        const steps = Math.max(1, Math.round(length / stepM));
        for (let k = 0; k <= steps; k++) {
          const t = k / steps;
          this.add(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, piste.difficulty, halfWidth);
        }
      }
    }
  }

  private add(x: number, z: number, difficulty: PisteDifficulty, halfWidth: number): void {
    const key = `${Math.floor(x / 32)},${Math.floor(z / 32)}`;
    const bucket = this.cells.get(key);
    const sample = { x, z, difficulty, halfWidth };
    if (bucket) bucket.push(sample);
    else this.cells.set(key, [sample]);
  }

  /** Nearest piste sample within ~48 m, or null. */
  nearest(
    x: number,
    z: number,
  ): { distance: number; difficulty: PisteDifficulty; halfWidth: number } | null {
    const cx = Math.floor(x / 32);
    const cz = Math.floor(z / 32);
    let best: { distance: number; difficulty: PisteDifficulty; halfWidth: number } | null = null;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const bucket = this.cells.get(`${cx + dx},${cz + dz}`);
        if (!bucket) continue;
        for (const sample of bucket) {
          const distance = Math.hypot(x - sample.x, z - sample.z);
          if (!best || distance < best.distance) {
            best = { distance, difficulty: sample.difficulty, halfWidth: sample.halfWidth };
          }
        }
      }
    }
    return best;
  }
}

/**
 * Extracts the mesh terrain from a loaded GLB scene. Throws when
 * TERRAIN_GAME is missing (the playable world must exist exactly once).
 */
export function extractMeshTerrain(
  gltfScene: THREE.Group,
  definition: MountainDefinition,
): MeshTerrain {
  const terrainNode = findMeshByName(gltfScene, 'TERRAIN_GAME');
  if (!terrainNode) {
    throw new Error('MeshTerrain: TERRAIN_GAME ausente do terrain.glb');
  }
  const { positions, indices, bounds } = extractGeometry(terrainNode);

  // --- visual mesh: same buffers + computed normals + vertex colors ---
  const geometry = new THREE.BufferGeometry();
  const positionAttribute = new THREE.BufferAttribute(positions, 3);
  geometry.setAttribute('position', positionAttribute);
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();

  const samples = new PisteSampleGrid(definition);
  const vertexCount = positions.length / 3;
  const colors = new Float32Array(vertexCount * 3);
  const debugColors = new Float32Array(vertexCount * 3);
  const color = new THREE.Color();
  const normal = geometry.getAttribute('normal') as THREE.BufferAttribute;
  const altitudeSpan = Math.max(1, bounds.maxY - bounds.minY);
  for (let i = 0; i < vertexCount; i++) {
    const x = positions[i * 3]!;
    const y = positions[i * 3 + 1]!;
    const z = positions[i * 3 + 2]!;
    const altitude = (y - bounds.minY) / altitudeSpan;
    color.copy(SNOW_LOW).lerp(SNOW_HIGH, altitude);

    // Slope darkening: only genuinely steep faces read as rock (both
    // variants) — 33°+ bowls must stay snow; walls at ~45°+ go rock.
    const steep = THREE.MathUtils.clamp((0.7 - normal.getY(i)) / 0.18, 0, 1) * 0.6;
    colors[i * 3] = THREE.MathUtils.lerp(color.r, ROCK.r, steep);
    colors[i * 3 + 1] = THREE.MathUtils.lerp(color.g, ROCK.g, steep);
    colors[i * 3 + 2] = THREE.MathUtils.lerp(color.b, ROCK.b, steep);

    // Debug variant: difficulty tint near centerlines (P9.5 §38 — F2 only).
    const tinted = new THREE.Color(colors[i * 3]!, colors[i * 3 + 1]!, colors[i * 3 + 2]!);
    const sample = samples.nearest(x, z);
    if (sample) {
      const weight =
        (1 -
          THREE.MathUtils.smoothstep(
            sample.distance,
            sample.halfWidth,
            sample.halfWidth + TINT_FADE_M,
          )) *
        TINT_STRENGTH;
      tinted.lerp(DIFFICULTY_TINT[sample.difficulty], weight);
    }
    debugColors[i * 3] = tinted.r;
    debugColors[i * 3 + 1] = tinted.g;
    debugColors[i * 3 + 2] = tinted.b;
  }
  const cleanAttribute = new THREE.BufferAttribute(colors, 3);
  const debugAttribute = new THREE.BufferAttribute(debugColors, 3);
  geometry.setAttribute('color', cleanAttribute);

  // Groom footprint weight (authored in Blender, exported in TEXCOORD_0.u).
  const groomW = new Float32Array(vertexCount);
  const uvAttribute = terrainNode.geometry.getAttribute('uv');
  if (uvAttribute) {
    for (let i = 0; i < vertexCount; i++) {
      groomW[i] = uvAttribute.getX(i);
    }
  }
  geometry.setAttribute('groomW', new THREE.BufferAttribute(groomW, 1));

  const material = makeSnowMaterial();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'mountain-terrain';
  mesh.receiveShadow = true;

  // --- horizon placeholders (visual only, never collide) ---
  // The authored rings are coarse silhouettes; the horizon shader displaces
  // and shades them into snowy massifs (amp/freq per layer — the skirt must
  // keep its authored shape so it never separates from the playable terrain).
  const horizon = new THREE.Group();
  horizon.name = 'mountain-horizon';
  const horizonMaterials: THREE.ShaderMaterial[] = [];
  const LAYER_TUNING: Record<string, { hazeMax: number; layer: HorizonLayerParams }> = {
    TERRAIN_SKIRT: {
      hazeMax: 0.8,
      layer: { amp: 0, freq: 1 / 1200, seed: [0, 0], hazeDist: 3800 },
    },
    ANDES_NEAR: {
      hazeMax: 0.58,
      layer: { amp: 190, freq: 1 / 1450, seed: [3.7, 11.2], hazeDist: 5400 },
    },
    ANDES_FAR: {
      hazeMax: 0.72,
      layer: { amp: 320, freq: 1 / 2100, seed: [17.9, 5.4], hazeDist: 6800 },
    },
  };
  for (const horizonName of ['TERRAIN_SKIRT', 'ANDES_NEAR', 'ANDES_FAR']) {
    const horizonNode = findMeshByName(gltfScene, horizonName);
    if (!horizonNode) continue;
    const tuning = LAYER_TUNING[horizonName] ?? {
      hazeMax: 0.8,
      layer: { amp: 0, freq: 1 / 1200, seed: [0, 0], hazeDist: 4200 },
    };
    const skirtMaterial = makeHorizonMaterial(tuning.hazeMax, tuning.layer);
    const skirt = new THREE.Mesh(
      horizonNode.geometry.clone().applyMatrix4(horizonNode.matrixWorld),
      skirtMaterial,
    );
    skirt.name = horizonName.toLowerCase();
    skirt.receiveShadow = false;
    skirt.frustumCulled = false;
    horizon.add(skirt);
    horizonMaterials.push(skirtMaterial);
  }

  // --- authored resort props (dressing curves + blockout buildings) ---
  // Visual-only (ADR-019: the collider is TERRAIN_GAME exclusively).
  const props = new THREE.Group();
  props.name = 'mountain-props';
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0xf4f8fc,
    roughness: 0.85,
  });
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0x7d6450,
    roughness: 0.8,
  });
  const netMat = new THREE.MeshStandardMaterial({
    color: 0xf2601a,
    roughness: 0.7,
  });
  const poleMat = new THREE.MeshStandardMaterial({
    color: 0xb8bcc4,
    roughness: 0.6,
  });
  const woodMat = new THREE.MeshStandardMaterial({
    color: 0x6e4f34,
    roughness: 0.85,
  });
  gltfScene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    if (!/^(DRESS_|BLD_|Cube)/.test(object.name)) return;

    // Material override: the GLB blockout colors read flat; semantic swaps
    // give the legacy village cubes warm walls + snow roofs and the dressing
    // vivid tones. Authored meshes (multi-material or any other material)
    // keep their Blender colors — gabled roofs must not get a flat slab.
    const materials = Array.isArray(object.material)
      ? (object.material as THREE.MeshStandardMaterial[])
      : [object.material as THREE.MeshStandardMaterial];
    const original = materials.length === 1 ? materials[0]!.name : '';
    const isLegacyBlockout = original === 'BlockoutBuilding';
    let propMaterial: THREE.MeshStandardMaterial | THREE.MeshStandardMaterial[];
    if (original === 'MAT_DRESS_net') propMaterial = netMat;
    else if (original === 'MAT_DRESS_pole') propMaterial = poleMat;
    else if (original === 'MAT_DRESS_wood') propMaterial = woodMat;
    else if (isLegacyBlockout) propMaterial = wallMat;
    else propMaterial = materials.map((m) => m.clone() as THREE.MeshStandardMaterial);

    const propGeometry = object.geometry.clone().applyMatrix4(object.matrixWorld);
    // applyMatrix4 transforms a pre-existing bounding sphere only if one was
    // already computed — a stale sphere (local-space center) makes frustum
    // culling drop the mesh at any real distance. Recompute from baked verts.
    propGeometry.computeBoundingSphere();

    // Village read: the authored blockout cubes are true-to-scale and vanish
    // at 3 km. Scale LEGACY blockout buildings up from their base center
    // (visual-only props, never collide) so the base resort cluster reads
    // like the reference. Authored village buildings stay true-to-scale.
    if (isLegacyBlockout) {
      propGeometry.computeBoundingBox();
      const box = propGeometry.boundingBox!;
      const cx = (box.min.x + box.max.x) / 2;
      const cz = (box.min.z + box.max.z) / 2;
      const baseY = box.min.y;
      propGeometry.translate(-cx, -baseY, -cz);
      propGeometry.scale(1.7, 1.7, 1.7);
      propGeometry.translate(cx, baseY, cz);
    }

    const prop = new THREE.Mesh(propGeometry, propMaterial);
    prop.name = object.name;
    prop.castShadow = true;
    prop.receiveShadow = true;
    props.add(prop);

    // Snow-capped roofs: a white slab over each LEGACY building's world bbox
    // (the authored gabled chalets carry their own roof geometry + colors).
    if (isLegacyBlockout) {
      propGeometry.computeBoundingBox();
      const box = propGeometry.boundingBox!;
      const sx = box.max.x - box.min.x;
      const sz = box.max.z - box.min.z;
      if (sx > 0.5 && sz > 0.5 && sx < 80 && sz < 80) {
        const roof = new THREE.Mesh(new THREE.BoxGeometry(sx * 1.06, 0.7, sz * 1.06), roofMat);
        roof.position.set(
          (box.min.x + box.max.x) / 2,
          box.max.y + 0.2,
          (box.min.z + box.max.z) / 2,
        );
        roof.name = `${object.name}-snowroof`;
        roof.castShadow = true;
        roof.receiveShadow = true;
        props.add(roof);
      }
    }
  });

  // --- scattered rock outcrops on steep shoulders (visual only) ---
  const rockGeometry = new THREE.IcosahedronGeometry(1, 0);
  const rockMaterial = new THREE.MeshStandardMaterial({
    color: 0x554437,
    roughness: 0.95,
    flatShading: true,
  });
  const rocks = new THREE.InstancedMesh(rockGeometry, rockMaterial, 220);
  rocks.name = 'rock-outcrops';
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  rocks.frustumCulled = false;
  {
    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const scale = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const CELL = 16;
    const taken = new Set<string>();
    let count = 0;
    for (let i = 0; i < vertexCount && count < 220; i++) {
      const ny = normal.getY(i);
      // Steep-ish but not cliff: poking through snow, not floating walls.
      if (ny > 0.74 || ny < 0.38) continue;
      const x = positions[i * 3]!;
      const y = positions[i * 3 + 1]!;
      const z = positions[i * 3 + 2]!;
      if (y > bounds.maxY - 120 || y < bounds.minY + 60) continue;
      const sample = samples.nearest(x, z);
      if (sample && sample.distance < sample.halfWidth + 10) continue;
      const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
      if (taken.has(key)) continue;
      // Deterministic ~8% of eligible cells carry a cluster.
      const rnd = (((Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1) + 1) % 1;
      if (rnd > 0.08) continue;
      taken.add(key);

      const r2 = (((Math.sin(x * 3.7 + z * 9.1) * 23421.631) % 1) + 1) % 1;
      const s = 1.4 + r2 * 3.2;
      euler.set((r2 - 0.5) * 0.8, rnd * Math.PI * 2, (((rnd * 7.3) % 1) - 0.5) * 0.8);
      quaternion.setFromEuler(euler);
      scale.set(s * 1.1, s * 0.7, s);
      pos.set(x, y - s * 0.3, z);
      matrix.compose(pos, quaternion, scale);
      rocks.setMatrixAt(count++, matrix);
    }
    if (count > 0) {
      rocks.count = count;
      rocks.instanceMatrix.needsUpdate = true;
      props.add(rocks);
    } else {
      rockGeometry.dispose();
      rockMaterial.dispose();
    }
  }

  // --- instanced low-poly pines below the treeline (low-poly pivot) ---------
  // Off-piste (groomW < 0.1), gentle slopes, below the treeline altitude,
  // clear of pistes and lift paths. Deterministic placement; one draw call.
  {
    const paint = (geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry => {
      const c = new THREE.Color(hex);
      const n = geo.getAttribute('position').count;
      const arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        arr[i * 3] = c.r;
        arr[i * 3 + 1] = c.g;
        arr[i * 3 + 2] = c.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      return geo;
    };
    // trunk + 3 stacked cones (~60 tris), world height ~3.6 m at scale 1
    const parts = [
      paint(new THREE.CylinderGeometry(0.1, 0.16, 0.9, 5).translate(0, 0.45, 0), 0x6b4a30),
      paint(new THREE.ConeGeometry(1.15, 1.6, 6).translate(0, 1.45, 0), 0x2e6638),
      paint(new THREE.ConeGeometry(0.85, 1.4, 6).translate(0, 2.35, 0), 0x357040),
      paint(new THREE.ConeGeometry(0.55, 1.2, 6).translate(0, 3.15, 0), 0x3d7a48),
    ];
    const pineGeometry = mergeGeometries(parts);
    for (const part of parts) part.dispose();
    if (pineGeometry) {
      const PINE_BUDGET = 1100;
      const TREELINE = bounds.minY + (bounds.maxY - bounds.minY) * 0.66;
      const VALLEY = bounds.minY + (bounds.maxY - bounds.minY) * 0.04;
      const CELL = 20;
      const liftSegments: Array<{ ax: number; az: number; bx: number; bz: number }> = [];
      for (const lift of definition.lifts) {
        for (let k = 0; k < lift.path.length - 1; k++) {
          const a = lift.path[k]!;
          const b = lift.path[k + 1]!;
          liftSegments.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z });
        }
      }
      const distToLifts = (x: number, z: number): number => {
        let best = Infinity;
        for (const seg of liftSegments) {
          const dx = seg.bx - seg.ax;
          const dz = seg.bz - seg.az;
          const lenSq = dx * dx + dz * dz;
          const t =
            lenSq > 0
              ? THREE.MathUtils.clamp(((x - seg.ax) * dx + (z - seg.az) * dz) / lenSq, 0, 1)
              : 0;
          const d = Math.hypot(x - (seg.ax + dx * t), z - (seg.az + dz * t));
          if (d < best) best = d;
        }
        return best;
      };

      const pines = new THREE.InstancedMesh(
        pineGeometry,
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.92,
          metalness: 0,
          flatShading: true,
        }),
        PINE_BUDGET,
      );
      pines.name = 'pine-forest';
      pines.castShadow = true;
      pines.receiveShadow = true;
      pines.frustumCulled = false;

      const matrix = new THREE.Matrix4();
      const quaternion = new THREE.Quaternion();
      const euler = new THREE.Euler();
      const scale = new THREE.Vector3();
      const pos = new THREE.Vector3();
      const taken = new Set<string>();
      let count = 0;
      for (let i = 0; i < vertexCount && count < PINE_BUDGET; i++) {
        if ((groomW[i] ?? 1) >= 0.1) continue; // off-piste only
        const ny = normal.getY(i);
        if (ny < 0.72) continue; // gentle slopes only
        const x = positions[i * 3]!;
        const y = positions[i * 3 + 1]!;
        const z = positions[i * 3 + 2]!;
        if (y > TREELINE || y < VALLEY) continue;
        const sample = samples.nearest(x, z);
        if (sample && sample.distance < sample.halfWidth + 8) continue;
        if (distToLifts(x, z) < 14) continue;
        const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
        if (taken.has(key)) continue;
        const rnd = (((Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1) + 1) % 1;
        if (rnd > 0.3) continue; // deterministic ~30% of eligible cells
        taken.add(key);
        const r2 = (((Math.sin(x * 3.7 + z * 9.1) * 23421.631) % 1) + 1) % 1;
        const s = 0.9 + r2 * 0.8;
        euler.set(0, rnd * Math.PI * 2, 0);
        quaternion.setFromEuler(euler);
        scale.set(s * (0.9 + r2 * 0.25), s, s * (0.9 + r2 * 0.25));
        pos.set(x, y - 0.12, z);
        matrix.compose(pos, quaternion, scale);
        pines.setMatrixAt(count++, matrix);
      }
      if (count > 0) {
        pines.count = count;
        pines.instanceMatrix.needsUpdate = true;
        props.add(pines);
      } else {
        pineGeometry.dispose();
      }
    }
  }

  const raycaster = new THREE.Raycaster();
  const origin = new THREE.Vector3();
  const down = new THREE.Vector3(0, -1, 0);

  return {
    mesh,
    horizon,
    props,
    horizonMaterials,
    collider: { positions, indices },
    bounds,
    setDebugTint(enabled: boolean): void {
      geometry.setAttribute('color', enabled ? debugAttribute : cleanAttribute);
    },
    groundYAt(x: number, z: number): number {
      origin.set(x, bounds.maxY + 500, z);
      raycaster.set(origin, down);
      raycaster.far = bounds.maxY - bounds.minY + 1000;
      const hits = raycaster.intersectObject(mesh, false);
      return hits.length > 0 ? hits[0]!.point.y : Number.NaN;
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
      roofMat.dispose();
      wallMat.dispose();
      netMat.dispose();
      poleMat.dispose();
      woodMat.dispose();
      horizon.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          (object.material as THREE.Material).dispose();
        }
      });
      props.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          const material = object.material;
          for (const m of Array.isArray(material) ? material : [material]) m.dispose();
        }
      });
    },
  };
}
