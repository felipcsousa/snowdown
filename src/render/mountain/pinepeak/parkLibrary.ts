import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { MeshTemplate } from './pinepeakLibrary';

/**
 * Mountain-language templates (P21: tools/blender/build_park_library.py →
 * park-library.glb): signs, start/finish gates, corral barriers, rope lines,
 * park flags, trail markers and shaped snowbanks. Every template splits into
 * its FRAME (flat-shaded multi-material geometry, instancing/bake-ready) and
 * an optional FACE — the UV'd panel the runtime paints with a canvas
 * (piste name, jump size, lift info…). Faces point +Z in template space;
 * origins sit on the ground.
 */

export interface PropTemplate {
  frame: MeshTemplate;
  /** Canvas panel (position/normal/uv), or null for faceless props. */
  face: THREE.BufferGeometry | null;
  /** Face panel size (m) — the canvas aspect. */
  faceSize: { w: number; h: number } | null;
}

/** LOD0 (near) / LOD1 (far) pair of one instanced prop. */
export interface LodPair {
  near: PropTemplate;
  far: PropTemplate;
}

export interface ParkLibrary {
  sign: PropTemplate;
  startBoard: PropTemplate;
  startGate: PropTemplate;
  finishArch: PropTemplate;
  barrier: PropTemplate;
  timingHut: PropTemplate;
  fence: LodPair;
  flag: LodPair;
  marker: LodPair;
  /** Vertex-coloured snow mounds (LOD0 / LOD1 geometry each). */
  snowbanks: Array<{ near: THREE.BufferGeometry; far: THREE.BufferGeometry }>;
  dispose(): void;
}

/** Material that the runtime tints per instance (the park flag cloth). */
export const TINT_MATERIAL = 'FLAG';
const FACE_MATERIAL = 'FACE';
// (Not the flag cloth: it is tinted per instance, and emissive ignores the
// instance colour — a black L flag would glow grey.)
const SIGNAL_MATERIALS = new Set(['PARK_ORANGE', 'PARK_BLUE']);

interface Piece {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

function pieces(root: THREE.Object3D, name: string): Piece[] {
  const node = root.getObjectByName(name);
  if (!node) throw new Error(`parkLibrary: template ${name} ausente do GLB`);
  node.updateWorldMatrix(true, true);
  const inverse = node.matrixWorld.clone().invert();
  const out: Piece[] = [];
  node.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const local = new THREE.Matrix4().multiplyMatrices(inverse, child.matrixWorld);
    const geometry = (child.geometry as THREE.BufferGeometry).clone().applyMatrix4(local);
    out.push({ geometry, material: child.material as THREE.Material });
  });
  return out;
}

function strip(g: THREE.BufferGeometry, keep: readonly string[]): THREE.BufferGeometry {
  const flat = g.index ? g.toNonIndexed() : g;
  if (flat !== g) g.dispose();
  for (const key of Object.keys(flat.attributes))
    if (!keep.includes(key)) flat.deleteAttribute(key);
  return flat;
}

function propTemplate(root: THREE.Object3D, name: string): PropTemplate {
  const all = pieces(root, name);
  const faces = all.filter((p) => p.material.name === FACE_MATERIAL);
  const frameParts = all.filter((p) => p.material.name !== FACE_MATERIAL);
  const materials = frameParts.map(({ material }) => {
    const m = material.clone();
    if (m instanceof THREE.MeshStandardMaterial) {
      m.flatShading = true;
      if (m.name === TINT_MATERIAL) m.side = THREE.DoubleSide;
      // Signal colours glow a little: thin tape, flags and orange steel keep
      // their hue at grazing angles and in the shade side of the mountain.
      if (SIGNAL_MATERIALS.has(m.name)) {
        m.emissive.copy(m.color).multiplyScalar(0.35);
        m.side = THREE.DoubleSide;
      }
    }
    return m;
  });
  const geometries = frameParts.map(({ geometry }) => strip(geometry, ['position', 'normal']));
  const geometry = mergeGeometries(geometries, true)!;
  for (const g of geometries) g.dispose();
  geometry.computeBoundingSphere();
  let face: THREE.BufferGeometry | null = null;
  let faceSize: PropTemplate['faceSize'] = null;
  if (faces.length > 0) {
    face = strip(faces[0]!.geometry, ['position', 'normal', 'uv']);
    for (const extra of faces.slice(1)) extra.geometry.dispose();
    face.computeBoundingBox();
    const size = new THREE.Vector3();
    face.boundingBox!.getSize(size);
    faceSize = { w: size.x, h: size.y };
  }
  return { frame: { geometry, materials }, face, faceSize };
}

function snowGeometry(root: THREE.Object3D, name: string): THREE.BufferGeometry {
  const parts = pieces(root, name).map(({ geometry }) => strip(geometry, ['position', 'color']));
  const merged = parts.length === 1 ? parts[0]! : mergeGeometries(parts)!;
  if (merged !== parts[0]) for (const p of parts) p.dispose();
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  return merged;
}

export function extractParkLibrary(root: THREE.Object3D): ParkLibrary {
  const lod = (name: string): LodPair => ({
    near: propTemplate(root, name),
    far: propTemplate(root, `${name}_LOD1`),
  });
  const lib: Omit<ParkLibrary, 'dispose'> = {
    sign: propTemplate(root, 'PARK_SIGN'),
    startBoard: propTemplate(root, 'START_BOARD'),
    startGate: propTemplate(root, 'START_GATE'),
    finishArch: propTemplate(root, 'FINISH_ARCH'),
    barrier: propTemplate(root, 'BARRIER'),
    timingHut: propTemplate(root, 'TIMING_HUT'),
    fence: lod('FENCE'),
    flag: lod('FLAG'),
    marker: lod('MARKER'),
    snowbanks: ['A', 'B', 'C'].map((v) => ({
      near: snowGeometry(root, `SNOWBANK_${v}`),
      far: snowGeometry(root, `SNOWBANK_${v}_LOD1`),
    })),
  };
  const templates = [
    lib.sign,
    lib.startBoard,
    lib.startGate,
    lib.finishArch,
    lib.barrier,
    lib.timingHut,
    lib.fence.near,
    lib.fence.far,
    lib.flag.near,
    lib.flag.far,
    lib.marker.near,
    lib.marker.far,
  ];
  return {
    ...lib,
    dispose() {
      for (const t of templates) {
        t.frame.geometry.dispose();
        for (const m of t.frame.materials) m.dispose();
        t.face?.dispose();
      }
      for (const s of lib.snowbanks) {
        s.near.dispose();
        s.far.dispose();
      }
    },
  };
}
