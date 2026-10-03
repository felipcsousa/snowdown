import { applyAssetSurface, surfaceForMaterial } from './assetSurfaces';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { collectTemplateParts, type MeshTemplate } from './meshTemplates';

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
  /** The generated timing cabin (position / normal / colour, front on +Z,
   *  origin on the ground), worn with `generatedMaterial`; null without
   *  park-props.glb — the box-built cabins stay. */
  timingCabin: THREE.BufferGeometry | null;
  dispose(): void;
}

/** Material that the runtime tints per instance (the park flag cloth). */
export const TINT_MATERIAL = 'FLAG';
const FACE_MATERIAL = 'FACE';
// (Not the flag cloth: it is tinted per instance, and emissive ignores the
// instance colour — a black L flag would glow grey.)
const SIGNAL_MATERIALS = new Set(['PARK_ORANGE', 'PARK_BLUE']);

function strip(g: THREE.BufferGeometry, keep: readonly string[]): THREE.BufferGeometry {
  const flat = g.index ? g.toNonIndexed() : g;
  if (flat !== g) g.dispose();
  for (const key of Object.keys(flat.attributes))
    if (!keep.includes(key)) flat.deleteAttribute(key);
  return flat;
}

function propTemplate(root: THREE.Object3D, name: string): PropTemplate {
  const all = collectTemplateParts(root, name);
  const faces = all.filter((p) => p.material.name === FACE_MATERIAL);
  const frameParts = all.filter((p) => p.material.name !== FACE_MATERIAL);
  const materials = frameParts.map(({ material }) => {
    const m = material.clone();
    if (m instanceof THREE.MeshStandardMaterial) {
      m.flatShading = true;
      const surface =
        m.name === TINT_MATERIAL
          ? 'fabric'
          : /bamboo/i.test(m.name)
            ? 'wood'
            : surfaceForMaterial(m.name);
      if (surface && !name.endsWith('_LOD1'))
        applyAssetSurface(m, surface, surface === 'wood' ? 0.7 : 2);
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
  const parts = collectTemplateParts(root, name).map(({ geometry }) =>
    strip(geometry, ['position', 'color']),
  );
  const merged = parts.length === 1 ? parts[0]! : mergeGeometries(parts)!;
  if (merged !== parts[0]) for (const p of parts) p.dispose();
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * A generated prop of park-props.glb (tools/blender/build_park_props.py):
 * one flat-coloured mesh, its colour in the vertices. Non-indexed, with
 * float RGB, so it bakes and merges like every other template.
 */
function generatedGeometry(root: THREE.Object3D, name: string): THREE.BufferGeometry | null {
  const parts = collectTemplateParts(root, name);
  if (parts.length === 0) return null;
  const geometries = parts.map(({ geometry }) => {
    const flat = strip(geometry, ['position', 'color']);
    const color = flat.getAttribute('color');
    if (color && color.itemSize !== 3) {
      const rgb = new Float32Array(color.count * 3);
      for (let i = 0; i < color.count; i++) {
        rgb[i * 3] = color.getX(i);
        rgb[i * 3 + 1] = color.getY(i);
        rgb[i * 3 + 2] = color.getZ(i);
      }
      flat.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    }
    return flat;
  });
  const merged = geometries.length === 1 ? geometries[0]! : mergeGeometries(geometries)!;
  if (merged !== geometries[0]) for (const g of geometries) g.dispose();
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  return merged;
}

/** What every generated prop wears: its vertex colours, faceted. */
export function generatedMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.86 });
}

/** A generated frame with the banner the game writes on (`<name>_FACE`). */
function generatedTemplate(root: THREE.Object3D, name: string): PropTemplate | null {
  const geometry = generatedGeometry(root, name);
  const faces = collectTemplateParts(root, `${name}_FACE`);
  if (!geometry || faces.length === 0) {
    geometry?.dispose();
    return null;
  }
  const face = strip(faces[0]!.geometry, ['position', 'normal', 'uv']);
  face.computeVertexNormals();
  face.computeBoundingBox();
  const size = new THREE.Vector3();
  face.boundingBox!.getSize(size);
  return {
    frame: { geometry, materials: [generatedMaterial()] },
    face,
    faceSize: { w: size.x, h: size.y },
  };
}

function disposeTemplate(t: PropTemplate): void {
  t.frame.geometry.dispose();
  for (const m of t.frame.materials) m.dispose();
  t.face?.dispose();
}

/**
 * `generated`: park-props.glb, when it loaded. Its start gate and finish
 * arch replace the library's (same placements, same canvas faces) and its
 * timing cabin is handed on for the cabins.
 */
export function extractParkLibrary(
  root: THREE.Object3D,
  generated: THREE.Object3D | null = null,
): ParkLibrary {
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
    timingCabin: generated ? generatedGeometry(generated, 'PARKX_HUT') : null,
  };
  if (generated) {
    const gate = generatedTemplate(generated, 'PARKX_GATE');
    if (gate) {
      disposeTemplate(lib.startGate);
      lib.startGate = gate;
    }
    const arch = generatedTemplate(generated, 'PARKX_ARCH');
    if (arch) {
      disposeTemplate(lib.finishArch);
      lib.finishArch = arch;
    }
  }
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
      for (const t of templates) disposeTemplate(t);
      lib.timingCabin?.dispose();
      for (const s of lib.snowbanks) {
        s.near.dispose();
        s.far.dispose();
      }
    },
  };
}
