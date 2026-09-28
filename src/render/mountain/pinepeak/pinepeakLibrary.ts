import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TemplatePart } from './pinepeakVillage';
import type { BuildingType } from './pinepeakVillageTypes';
import type { ParkLibrary } from './parkLibrary';

const BUILDINGS: readonly BuildingType[] = [
  'CHALET',
  'LCHALET',
  'HOTEL',
  'SHOP',
  'AFRAME',
  'STONEHOUSE',
];

/**
 * Blender-authored PinePeak templates (tools/blender/build_pinepeak_library.py
 * → pinepeak-library.glb). The world starts on its procedural fallbacks and
 * swaps these in once the GLB lands; nothing here is load-bearing for
 * gameplay (colliders are built from placement data, not from meshes).
 */

/** One template = one draw-call-friendly geometry + a material per group. */
export interface MeshTemplate {
  geometry: THREE.BufferGeometry;
  materials: THREE.Material[];
}

/**
 * Snowboard rack (tools/blender/board_rack.py): the timber/steel frame is a
 * normal multi-material template, but the five boards carry their topsheet art
 * in COLOR_0 — `meshTemplate` strips that, so they travel as their own
 * geometry and keep the colour attribute.
 */
export interface BoardRackTemplate {
  frame: MeshTemplate;
  boards: THREE.BufferGeometry;
}

export interface PinePeakLibrary {
  /** Near-LOD conifer variants (vertex-coloured, share the forest material). */
  pines: THREE.BufferGeometry[];
  pineFar: THREE.BufferGeometry;
  /** Mid-distance conifer (null with an older library GLB). */
  pineMid: THREE.BufferGeometry | null;
  chair: MeshTemplate;
  towerHead: MeshTemplate;
  terminal: MeshTemplate;
  bullwheel: MeshTemplate;
  /** Village building types (repainted per building by material name). */
  buildings: Map<BuildingType, TemplatePart[]>;
  /** Snowboard rack (null with an older library GLB). */
  boardRack: BoardRackTemplate | null;
  /** Mountain-language props (P21); null when the park GLB is absent. */
  park: ParkLibrary | null;
  dispose(): void;
}

function collect(
  root: THREE.Object3D,
  name: string,
): Array<{ geometry: THREE.BufferGeometry; material: THREE.Material }> {
  const node = root.getObjectByName(name);
  if (!node) throw new Error(`pinepeakLibrary: template ${name} ausente do GLB`);
  node.updateWorldMatrix(true, true);
  const inverse = node.matrixWorld.clone().invert();
  const out: Array<{ geometry: THREE.BufferGeometry; material: THREE.Material }> = [];
  node.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const local = new THREE.Matrix4().multiplyMatrices(inverse, child.matrixWorld);
    const geometry = (child.geometry as THREE.BufferGeometry).clone().applyMatrix4(local);
    out.push({ geometry, material: child.material as THREE.Material });
  });
  return out;
}

/** Vertex-coloured, non-indexed, UV-less: mergeable with the procedural pines. */
function vertexColorGeometry(root: THREE.Object3D, name: string): THREE.BufferGeometry {
  const parts = collect(root, name).map(({ geometry }) => {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    if (g !== geometry) geometry.dispose();
    g.deleteAttribute('uv');
    return g;
  });
  const merged = parts.length === 1 ? parts[0]! : mergeGeometries(parts)!;
  if (merged !== parts[0]) for (const p of parts) p.dispose();
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  return merged;
}

/** Multi-material template → one geometry with groups (InstancedMesh-ready). */
function meshTemplate(root: THREE.Object3D, name: string): MeshTemplate {
  const parts = collect(root, name);
  const materials = parts.map(({ material }) => {
    const m = material.clone();
    if (m instanceof THREE.MeshStandardMaterial) m.flatShading = true;
    return m;
  });
  const geometries = parts.map(({ geometry }) => {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    if (g !== geometry) geometry.dispose();
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal') g.deleteAttribute(key);
    }
    return g;
  });
  const geometry = mergeGeometries(geometries, true)!;
  for (const g of geometries) g.dispose();
  geometry.computeBoundingSphere();
  return { geometry, materials };
}

export function extractPinePeakLibrary(
  root: THREE.Object3D,
  park: ParkLibrary | null = null,
): PinePeakLibrary {
  const pines = [vertexColorGeometry(root, 'PINE_A'), vertexColorGeometry(root, 'PINE_B')];
  const pineFar = vertexColorGeometry(root, 'PINE_FAR');
  const pineMid = root.getObjectByName('PINE_MID') ? vertexColorGeometry(root, 'PINE_MID') : null;
  const chair = meshTemplate(root, 'LIFT_CHAIR');
  const towerHead = meshTemplate(root, 'LIFT_TOWER_HEAD');
  const terminal = meshTemplate(root, 'LIFT_TERMINAL');
  const bullwheel = meshTemplate(root, 'LIFT_BULLWHEEL');
  const boardRack = root.getObjectByName('BOARD_RACK_frame')
    ? {
        frame: meshTemplate(root, 'BOARD_RACK_frame'),
        boards: vertexColorGeometry(root, 'BOARD_RACK_boards'),
      }
    : null;
  const buildings = new Map<BuildingType, TemplatePart[]>();
  for (const type of BUILDINGS) {
    if (!root.getObjectByName(`BLD_${type}`)) continue; // older library GLB
    buildings.set(
      type,
      collect(root, `BLD_${type}`).map(({ geometry, material }) => {
        for (const key of Object.keys(geometry.attributes)) {
          if (key !== 'position' && key !== 'normal') geometry.deleteAttribute(key);
        }
        const std = material as THREE.MeshStandardMaterial;
        return {
          geometry,
          material: material.name,
          color: std.color?.clone() ?? new THREE.Color(0xffffff),
        };
      }),
    );
  }
  return {
    pines,
    pineFar,
    pineMid,
    chair,
    towerHead,
    terminal,
    bullwheel,
    buildings,
    boardRack,
    park,
    dispose() {
      park?.dispose();
      for (const parts of buildings.values()) for (const p of parts) p.geometry.dispose();
      for (const g of [...pines, pineFar]) g.dispose();
      pineMid?.dispose();
      for (const t of [chair, towerHead, terminal, bullwheel]) {
        t.geometry.dispose();
        for (const m of t.materials) m.dispose();
      }
      if (boardRack) {
        boardRack.frame.geometry.dispose();
        for (const m of boardRack.frame.materials) m.dispose();
        boardRack.boards.dispose();
      }
    },
  };
}

/**
 * Bakes one multi-material template at many transforms into one static mesh
 * per material (towers along a line: a handful of draw calls per lift).
 */
export function bakeTemplate(
  template: MeshTemplate,
  matrices: readonly THREE.Matrix4[],
): THREE.Mesh[] {
  const { geometry, materials } = template;
  const out: THREE.Mesh[] = [];
  if (matrices.length === 0) return out;
  const groups =
    geometry.groups.length > 0
      ? geometry.groups
      : [{ start: 0, count: geometry.attributes.position!.count, materialIndex: 0 }];
  for (const group of groups) {
    const pieces: THREE.BufferGeometry[] = [];
    const slice = new THREE.BufferGeometry();
    for (const key of ['position', 'normal'] as const) {
      const attr = geometry.getAttribute(key) as THREE.BufferAttribute;
      const arr = attr.array.slice(group.start * 3, (group.start + group.count) * 3);
      slice.setAttribute(key, new THREE.BufferAttribute(arr, 3));
    }
    for (const m of matrices) pieces.push(slice.clone().applyMatrix4(m));
    slice.dispose();
    const merged = mergeGeometries(pieces)!;
    for (const p of pieces) p.dispose();
    const mesh = new THREE.Mesh(merged, materials[group.materialIndex ?? 0]!);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    out.push(mesh);
  }
  return out;
}
