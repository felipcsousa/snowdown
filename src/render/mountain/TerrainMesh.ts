import * as THREE from 'three';
import type { TerrainGrid } from '../../simulation/mountain/TerrainGrid';
import type { PisteDifficulty } from '../../simulation/mountain/MountainDefinition';

/**
 * Render view of the baked TerrainGrid (P7). Pure presentation: same grid the
 * physics trimesh was built from, colored by altitude, slope and groomed
 * corridor. No gameplay rules — piste tinting is a navigation aid.
 */

const SNOW_HIGH = new THREE.Color(0xf4f8ff);
const SNOW_LOW = new THREE.Color(0xd9e4ef);
const ROCK = new THREE.Color(0x6d6f78);

/** Desaturated piste tints over snow (navigation, not decoration). */
const DIFFICULTY_TINT: Record<PisteDifficulty, THREE.Color> = {
  green: new THREE.Color(0x74c988),
  blue: new THREE.Color(0x6f9fd8),
  red: new THREE.Color(0xd88a76),
  black: new THREE.Color(0x55565e),
  orange: new THREE.Color(0xf0a45a),
};

const TINT_STRENGTH = 0.34;

export function buildTerrainMesh(
  grid: TerrainGrid,
  difficulties: readonly PisteDifficulty[],
): THREE.Mesh {
  const { cols, rows, cellSize, originX, originZ, heights, groomed } = grid;

  const positions = new Float32Array(cols * rows * 3);
  const colors = new Float32Array(cols * rows * 3);
  const color = new THREE.Color();

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const i = row * cols + col;
      const y = heights[i]!;
      positions[i * 3] = originX + col * cellSize;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = originZ + row * cellSize;

      // Altitude banding: summit brighter, base a touch darker.
      const altitudeT = THREE.MathUtils.clamp((y - 40) / 520, 0, 1);
      color.copy(SNOW_LOW).lerp(SNOW_HIGH, altitudeT);

      // Groomed corridor tint by piste difficulty.
      const g = groomed[i]!;
      if (g > 0) {
        const difficulty = difficulties[g - 1] ?? 'blue';
        color.lerp(DIFFICULTY_TINT[difficulty], TINT_STRENGTH);
      }

      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }
  }

  const indices = new Uint32Array((cols - 1) * (rows - 1) * 6);
  let k = 0;
  for (let row = 0; row < rows - 1; row++) {
    for (let col = 0; col < cols - 1; col++) {
      const a = row * cols + col;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      // Mesma triangulação do collider (diagonal b–c) para sombras fiéis.
      indices[k++] = a;
      indices[k++] = c;
      indices[k++] = b;
      indices[k++] = b;
      indices[k++] = c;
      indices[k++] = d;
    }
  }

  const colorAttribute = new THREE.BufferAttribute(colors, 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', colorAttribute);
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();

  // Slope darkening: steep faces read as rock without extra textures.
  const normals = geometry.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < cols * rows; i++) {
    const ny = normals.getY(i);
    const steep = THREE.MathUtils.clamp((0.84 - ny) / 0.22, 0, 1);
    colors[i * 3] = THREE.MathUtils.lerp(colors[i * 3]!, ROCK.r, steep * 0.75);
    colors[i * 3 + 1] = THREE.MathUtils.lerp(colors[i * 3 + 1]!, ROCK.g, steep * 0.75);
    colors[i * 3 + 2] = THREE.MathUtils.lerp(colors[i * 3 + 2]!, ROCK.b, steep * 0.75);
  }
  colorAttribute.needsUpdate = true;

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.96,
    metalness: 0,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'mountain-terrain';
  mesh.receiveShadow = true;
  return mesh;
}
