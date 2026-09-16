import * as THREE from 'three';
import type { TrimeshDesc } from '../../physics/PhysicsWorld';
import type {
  MountainDefinition,
  PisteDifficulty,
} from '../../simulation/mountain/MountainDefinition';
import { makeSnowMaterial } from './SnowMaterial';
import { makeHorizonMaterial } from './HorizonMaterial';

/**
 * GLB terrain source (P9): extracts TERRAIN_GAME from the Blender-exported
 * scene and produces the THREE visual (vertex-colored) AND the physics
 * collider input from the SAME buffers — visual and physical terrain cannot
 * diverge (docs/EL_COLORADO_BLOCKOUT.md, ADR-019).
 */

const SNOW_HIGH = new THREE.Color(0xf6f9ff);
const SNOW_LOW = new THREE.Color(0xc9d8e6);
const ROCK = new THREE.Color(0x6d6f78);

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
  private readonly cells = new Map<string, Array<{ x: number; z: number; difficulty: PisteDifficulty; halfWidth: number }>>();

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
  nearest(x: number, z: number): { distance: number; difficulty: PisteDifficulty; halfWidth: number } | null {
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
    const steep = THREE.MathUtils.clamp((0.70 - normal.getY(i)) / 0.18, 0, 1) * 0.6;
    colors[i * 3] = THREE.MathUtils.lerp(color.r, ROCK.r, steep);
    colors[i * 3 + 1] = THREE.MathUtils.lerp(color.g, ROCK.g, steep);
    colors[i * 3 + 2] = THREE.MathUtils.lerp(color.b, ROCK.b, steep);

    // Debug variant: difficulty tint near centerlines (P9.5 §38 — F2 only).
    const tinted = new THREE.Color(colors[i * 3]!, colors[i * 3 + 1]!, colors[i * 3 + 2]!);
    const sample = samples.nearest(x, z);
    if (sample) {
      const weight =
        (1 - THREE.MathUtils.smoothstep(sample.distance, sample.halfWidth, sample.halfWidth + TINT_FADE_M)) *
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
  const horizon = new THREE.Group();
  horizon.name = 'mountain-horizon';
  const horizonMaterials: THREE.ShaderMaterial[] = [];
  const HAZE_BY_LAYER: Record<string, number> = {
    TERRAIN_SKIRT: 0.8,
    ANDES_NEAR: 0.6,
    ANDES_FAR: 0.74,
  };
  for (const horizonName of ['TERRAIN_SKIRT', 'ANDES_NEAR', 'ANDES_FAR']) {
    const horizonNode = findMeshByName(gltfScene, horizonName);
    if (!horizonNode) continue;
    const skirtMaterial = makeHorizonMaterial(HAZE_BY_LAYER[horizonName] ?? 0.8);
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
  // Visual-only (ADR-019: the collider is TERRAIN_GAME exclusively). The GLB
  // materials are kept — they carry the semantic dressing colors.
  const props = new THREE.Group();
  props.name = 'mountain-props';
  gltfScene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    if (!/^(DRESS_|BLD_|Cube)/.test(object.name)) return;
    const propMaterial = (object.material as THREE.MeshStandardMaterial).clone();
    const prop = new THREE.Mesh(object.geometry.clone().applyMatrix4(object.matrixWorld), propMaterial);
    prop.name = object.name;
    prop.castShadow = true;
    prop.receiveShadow = true;
    props.add(prop);
  });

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
      horizon.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          (object.material as THREE.Material).dispose();
        }
      });
      props.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          (object.material as THREE.Material).dispose();
        }
      });
    },
  };
}
