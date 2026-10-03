import { cutPenFence, gatePortalGeometry } from './stationGate';
import { collectTemplateParts, meshTemplate, type MeshTemplate } from './meshTemplates';
export { meshTemplate, type MeshTemplate } from './meshTemplates';
import { SnowgunAssets } from './snowgunAssets';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TemplatePart, VillageModels } from './pinepeakVillage';
import { VILLAGE_MODEL_SIZE, type VillageModel } from './villageCollisionTemplates';
import type { BuildingType } from './pinepeakVillageTypes';
import type { ParkLibrary } from './parkLibrary';
import { AMBIENT_KINDS, type AmbientKind } from './pinepeakAmbientProps';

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

/**
 * The LOAD/UNLOAD board of a terminal, kept OUT of the body's draw calls: one
 * geometry per piece, each tagged with the index of the body material it
 * belongs to. The board needs its own matrix (a mirrored station counter-mirrors
 * it about the plate's pivot), but once baked it merges back into the body's own
 * material groups, so a station costs exactly the draw calls it cost before the
 * board became a node of its own. The materials are the body's own INSTANCES, so
 * the merge is exact; a material the body lacks falls back to its closest colour.
 */
export interface StationSign {
  /** `body.materials` index for each geometry. */
  slots: number[];
  geometries: THREE.BufferGeometry[];
}

/**
 * Chairlift terminal (tools/blender/lift_station.py): one static body (volume,
 * piers, apron, hut, roof snow — merged, one group per material) and the
 * bullwheel, whose origin is its hub so the runtime can spin it in place. The
 * LOAD/UNLOAD board ships as a third node (its origin is the centre of the
 * plate, so a mirrored station can counter-mirror it on its own) but rides in
 * the body's draw calls as `sign`. The body's origin is on the ground at the
 * footprint centre; the hub sits at (0, 2.8, +4.3) from it and the board's
 * pivot at (0, 6.3, −5.77) (see pinepeakStations.ts).
 */
export interface StationTemplate {
  body: MeshTemplate;
  wheel: MeshTemplate;
  /** The LOAD/UNLOAD board (null with an older library GLB, which merges it
   *  into the body — that board is then mirrored along with everything else). */
  sign: StationSign | null;
  /** The player's side gate into the pen (BASE only; see stationGate.ts):
   *  extra pieces in the body's own material groups. */
  gate: StationSign | null;
}

/**
 * The two terminal variants: `base` (LIFT_STATION_BASE, loading side) at the
 * bottom of a lift and `top` (LIFT_STATION_TOP, unloading side) at the top.
 * Same origin/hub contract; an older GLB with only LIFT_STATION serves both.
 */
export interface StationVariants {
  base: StationTemplate;
  top: StationTemplate;
}

/**
 * Ambient set dressing (tools/blender/import_ai_props.py → ambient-props.glb):
 * one flat-coloured geometry per prop, origin on the ground at the footprint
 * centre, front toward glTF +Z. Shipped as its own GLB (optional: an older
 * checkout has none), so the placements in pinepeakAmbientProps.ts simply do
 * not mount without it.
 */
export type AmbientPropTemplates = Partial<Record<AmbientKind, THREE.BufferGeometry>>;

export interface PinePeakLibrary {
  /** Near-LOD conifer variants (vertex-coloured, share the forest material),
   *  from the least to the most snow-laden. */
  pines: THREE.BufferGeometry[];
  /** The young tree of the piste sides (null: the procedural sapling). */
  pineSapling: THREE.BufferGeometry | null;
  /** Their lighter twins, one per variant (null: the forest decimates its own). */
  pineLite: THREE.BufferGeometry[] | null;
  snowguns: SnowgunAssets;
  pineFar: THREE.BufferGeometry;
  /** Mid-distance conifers: one per variant, or a single one for all of
   *  them (empty with an older library GLB). */
  pineMid: THREE.BufferGeometry[];
  chair: MeshTemplate;
  /** The chair's restraint bar, modelled down (null: it is part of `chair`
   *  and does not move). The lifts turn it about CHAIR_BAR_PIVOT. */
  chairBar: MeshTemplate | null;
  towerHead: MeshTemplate;
  terminal: MeshTemplate;
  bullwheel: MeshTemplate;
  /** Authored lift terminals (null with an older library GLB: `terminal`). */
  station: StationVariants | null;
  /** Parked piste groomer (null with an older library GLB). */
  snowcat: MeshTemplate | null;
  /** Village building types (repainted per building by material name). */
  buildings: Map<BuildingType, TemplatePart[]>;
  /** The generated buildings on their atlas (null without buildings.glb:
   *  the library's own types stand in). */
  villageModels: VillageModels | null;
  /** Snowboard rack (null with an older library GLB). */
  boardRack: BoardRackTemplate | null;
  /** Mountain-language props (P21); null when the park GLB is absent. */
  park: ParkLibrary | null;
  /** AI-generated ambient props (null when ambient-props.glb is absent). */
  ambient: AmbientPropTemplates | null;
  dispose(): void;
}

/** The generated buildings: every BLD_<MODEL> mesh of buildings.glb, and the
 *  atlas they all share. Null when the file holds none. */
function extractVillageModels(root: THREE.Object3D): VillageModels | null {
  const geometries = new Map<VillageModel, THREE.BufferGeometry>();
  let material: THREE.MeshStandardMaterial | null = null;
  for (const model of Object.keys(VILLAGE_MODEL_SIZE) as VillageModel[]) {
    const mesh = root.getObjectByName(`BLD_${model}`);
    if (!(mesh instanceof THREE.Mesh)) continue;
    const g = mesh.geometry as THREE.BufferGeometry;
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'uv') g.deleteAttribute(key);
    }
    geometries.set(model, g);
    material ??= mesh.material as THREE.MeshStandardMaterial;
  }
  if (!material?.map || geometries.size === 0) return null;
  return { geometries, map: material.map, glow: material.emissiveMap };
}

/** Vertex-coloured, non-indexed, UV-less: mergeable with the procedural pines. */
function vertexColorGeometry(root: THREE.Object3D, name: string): THREE.BufferGeometry {
  const parts = collectTemplateParts(root, name).map(({ geometry }) => {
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

/** The conifers of pines.glb, from the least to the most snow-laden. */
const PINE_NAMES = ['PINE_FIR', 'PINE_SPRUCE'];

/** The generated conifers stand on a little mound of snow; sunk this far
 *  (m) it beds into a slope instead of sitting on it like a plinth. */
const PINE_SINK_M = 0.35;
function seated(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  geometry.translate(0, -PINE_SINK_M, 0);
  return geometry;
}

/** A GLB's vertex colours (RGBA, often normalised bytes) as float RGB: what
 *  the procedural geometry carries, so the two merge and decimate alike. */
function rgbColours(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const color = geometry.getAttribute('color');
  if (color && color.itemSize !== 3) {
    const rgb = new Float32Array(color.count * 3);
    for (let i = 0; i < color.count; i++) {
      rgb[i * 3] = color.getX(i);
      rgb[i * 3 + 1] = color.getY(i);
      rgb[i * 3 + 2] = color.getZ(i);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  }
  return geometry;
}

/**
 * The ambient props' flat colours as float RGB, so every kind merges with the
 * others (the GLB stores them as normalised bytes). Faces own their vertices:
 * `computeVertexNormals` then gives flat normals.
 */
export function extractAmbientProps(root: THREE.Object3D): AmbientPropTemplates {
  const out: AmbientPropTemplates = {};
  for (const kind of AMBIENT_KINDS) {
    const name = `AMB_${kind.toUpperCase()}`;
    if (!root.getObjectByName(name)) continue;
    out[kind] = rgbColours(vertexColorGeometry(root, name));
  }
  return out;
}

export function extractPinePeakLibrary(
  root: THREE.Object3D,
  park: ParkLibrary | null = null,
  ambientRoot: THREE.Object3D | null = null,
  /** pines.glb (tools/blender/build_pines.py): the forest's conifers with
   *  their own distance versions; without it the library's pines stand in. */
  pinesRoot: THREE.Object3D | null = null,
  /** buildings.glb (tools/blender/build_buildings.py). */
  buildingsRoot: THREE.Object3D | null = null,
  /** lift-chair.glb (tools/blender/lift_chair.py -- split): the chair with
   *  its front open and a restraint bar that lifts. Without it the library's
   *  chair stands in, bar fixed in the mesh. */
  chairRoot: THREE.Object3D | null = null,
): PinePeakLibrary {
  const fresh = pinesRoot && PINE_NAMES.every((name) => pinesRoot.getObjectByName(name));
  const pines = fresh
    ? PINE_NAMES.map((name) => seated(rgbColours(vertexColorGeometry(pinesRoot, name))))
    : [vertexColorGeometry(root, 'PINE_A'), vertexColorGeometry(root, 'PINE_B')];
  const versions = (suffix: string): THREE.BufferGeometry[] | null =>
    fresh && PINE_NAMES.every((name) => pinesRoot.getObjectByName(name + suffix))
      ? PINE_NAMES.map((name) => seated(rgbColours(vertexColorGeometry(pinesRoot, name + suffix))))
      : null;
  const pineLite = versions('_LITE');
  const pineSapling =
    fresh && pinesRoot.getObjectByName('PINE_SAPLING')
      ? rgbColours(vertexColorGeometry(pinesRoot, 'PINE_SAPLING'))
      : null;
  const pineFar =
    fresh && pinesRoot.getObjectByName('PINE_FAR')
      ? rgbColours(vertexColorGeometry(pinesRoot, 'PINE_FAR'))
      : vertexColorGeometry(root, 'PINE_FAR');
  const pineMid =
    versions('_MID') ??
    (root.getObjectByName('PINE_MID') ? [vertexColorGeometry(root, 'PINE_MID')] : []);
  const split =
    chairRoot?.getObjectByName('LIFT_CHAIR') && chairRoot.getObjectByName('LIFT_CHAIR_BAR')
      ? chairRoot
      : null;
  const chair = meshTemplate(split ?? root, 'LIFT_CHAIR');
  const chairBar = split ? meshTemplate(split, 'LIFT_CHAIR_BAR') : null;
  const towerHead = meshTemplate(root, 'LIFT_TOWER_HEAD');
  const terminal = meshTemplate(root, 'LIFT_TERMINAL');
  const bullwheel = meshTemplate(root, 'LIFT_BULLWHEEL');
  // Terminal and groomer are groups of meshes under a root empty; the station
  // wheel stays a template of its own (its origin is the hub) and the sign stays
  // a node of its own (its origin is the centre of the plate) but rides in the
  // body's material groups, so it costs no draw call of its own.
  /**
   * The body material a sign piece joins: the same material by name, or — if the
   * body has none — the closest colour it does have. Returns −1 when the body
   * carries no material at all, which cannot happen for a terminal.
   */
  const signSlot = (body: MeshTemplate, material: THREE.Material): number => {
    const byName = body.materials.findIndex((m) => m.name === material.name);
    if (byName >= 0) return byName;
    const from = (material as THREE.MeshStandardMaterial).color;
    if (!from) return -1;
    let best = -1;
    let bestD = Number.POSITIVE_INFINITY;
    body.materials.forEach((m, i) => {
      const to = (m as THREE.MeshStandardMaterial).color;
      if (!to) return;
      const d = (from.r - to.r) ** 2 + (from.g - to.g) ** 2 + (from.b - to.b) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  };
  const stationOf = (prefix: string): StationTemplate | null => {
    if (!root.getObjectByName(`${prefix}_shell`)) return null;
    // The base station's pen opens on its outer side for the player's lane:
    // the fence run is cut out of the model before it is merged.
    const ground = root.getObjectByName(`${prefix}_ground`);
    const gateCut = prefix === 'LIFT_STATION_BASE' && ground ? cutPenFence(ground) > 0 : false;
    const body = meshTemplate(
      root,
      `${prefix}_shell`,
      `${prefix}_ground`,
      `${prefix}_hut`,
      `${prefix}_snow`,
    );
    let sign: StationSign | null = null;
    if (root.getObjectByName(`${prefix}_sign`)) {
      sign = { slots: [], geometries: [] };
      for (const { material, geometry } of collectTemplateParts(root, `${prefix}_sign`)) {
        const slot = signSlot(body, material);
        if (slot < 0) {
          geometry.dispose();
          continue;
        }
        const g = geometry.index ? geometry.toNonIndexed() : geometry;
        if (g !== geometry) geometry.dispose();
        for (const key of Object.keys(g.attributes)) {
          if (key !== 'position' && key !== 'normal') g.deleteAttribute(key);
        }
        sign.slots.push(slot);
        sign.geometries.push(g);
      }
    }
    let gate: StationSign | null = null;
    if (gateCut) {
      const portal = gatePortalGeometry();
      gate = { slots: [], geometries: [] };
      for (const [name, geometry] of [
        ['LIFT_STEEL', portal.steel],
        ['LIFT_ORANGE', portal.board],
      ] as const) {
        const slot = body.materials.findIndex((m) => m.name === name);
        if (slot < 0) {
          geometry.dispose();
          continue;
        }
        gate.slots.push(slot);
        gate.geometries.push(geometry);
      }
    }
    return { body, wheel: meshTemplate(root, `${prefix}_wheel`), sign, gate };
  };
  const stationBase = stationOf('LIFT_STATION_BASE');
  const stationTop = stationOf('LIFT_STATION_TOP');
  // Older GLBs: one shared LIFT_STATION (built once, shared by both ends).
  const stationAny = stationBase ?? stationTop ?? stationOf('LIFT_STATION');
  const station: StationVariants | null = stationAny
    ? { base: stationBase ?? stationAny, top: stationTop ?? stationAny }
    : null;
  const snowcat = root.getObjectByName('SNOWCAT_body')
    ? meshTemplate(root, 'SNOWCAT_body', 'SNOWCAT_tracks', 'SNOWCAT_implements')
    : null;
  const boardRack = root.getObjectByName('BOARD_RACK_frame')
    ? {
        frame: meshTemplate(root, 'BOARD_RACK_frame'),
        boards: vertexColorGeometry(root, 'BOARD_RACK_boards'),
      }
    : null;
  const ambient = ambientRoot ? extractAmbientProps(ambientRoot) : null;
  const buildings = new Map<BuildingType, TemplatePart[]>();
  for (const type of BUILDINGS) {
    if (!root.getObjectByName(`BLD_${type}`)) continue; // older library GLB
    buildings.set(
      type,
      collectTemplateParts(root, `BLD_${type}`).map(({ geometry, material }) => {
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
  const villageModels = buildingsRoot ? extractVillageModels(buildingsRoot) : null;
  const snowguns = new SnowgunAssets();
  return {
    pines,
    pineLite,
    pineSapling,
    snowguns,
    pineFar,
    pineMid,
    chair,
    chairBar,
    towerHead,
    terminal,
    bullwheel,
    station,
    snowcat,
    buildings,
    villageModels,
    boardRack,
    park,
    ambient,
    dispose() {
      park?.dispose();
      for (const g of Object.values(ambient ?? {})) g.dispose();
      for (const parts of buildings.values()) for (const p of parts) p.geometry.dispose();
      for (const g of [...pines, ...(pineLite ?? []), ...pineMid, pineFar]) g.dispose();
      pineSapling?.dispose();
      const templates = [chair, towerHead, terminal, bullwheel];
      if (chairBar) templates.push(chairBar);
      if (station) {
        // base/top may be the same shared template: dispose each once.
        for (const st of new Set([station.base, station.top])) {
          templates.push(st.body, st.wheel);
          // the sign shares the body's materials, so only its geometry is ours
          for (const g of st.sign?.geometries ?? []) g.dispose();
          for (const g of st.gate?.geometries ?? []) g.dispose();
        }
      }
      if (snowcat) templates.push(snowcat);
      snowguns.dispose();
      for (const t of templates) {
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

/** Reverses the triangle winding of a non-indexed geometry (position + normal). */
function flipWinding(geometry: THREE.BufferGeometry): void {
  for (const key of ['position', 'normal'] as const) {
    const attr = geometry.getAttribute(key) as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    for (let v = 0; v + 8 < arr.length; v += 9) {
      for (let c = 0; c < 3; c++) {
        const tmp = arr[v + 3 + c]!;
        arr[v + 3 + c] = arr[v + 6 + c]!;
        arr[v + 6 + c] = tmp;
      }
    }
    attr.needsUpdate = true;
  }
}

/**
 * A piece of geometry that joins a template's material groups at bake time
 * rather than living in the template: the station's LOAD/UNLOAD board, which
 * needs its own matrix (a mirrored station counter-mirrors it about the
 * plate's pivot) but must not cost a draw call of its own.
 */
export interface TemplateExtra {
  /** Index into `template.materials` — i.e. the group it merges into. */
  materialIndex: number;
  /** Non-indexed, position + normal only, so it merges with the baked slices. */
  geometry: THREE.BufferGeometry;
  matrix: THREE.Matrix4;
}

/**
 * Bakes one multi-material template at many transforms into one static mesh
 * per material (towers along a line: a handful of draw calls per lift).
 *
 * `extras` ride along in the groups they name, each at its own matrix: the
 * mesh count stays one per material, so folding a piece in here is free where
 * baking it as a template of its own would have cost a draw call.
 */
export function bakeTemplate(
  template: MeshTemplate,
  matrices: readonly THREE.Matrix4[],
  extras: readonly TemplateExtra[] = [],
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
    // Colour rides along where a template carries it (the generated props
    // are vertex-coloured; the Blender library's are coloured by material).
    for (const key of ['position', 'normal', 'color'] as const) {
      const attr = geometry.attributes[key] as THREE.BufferAttribute | undefined;
      if (!attr) continue;
      const arr = attr.array.slice(group.start * 3, (group.start + group.count) * 3);
      slice.setAttribute(key, new THREE.BufferAttribute(arr, 3));
    }
    for (const m of matrices) {
      const piece = slice.clone().applyMatrix4(m);
      // A mirrored transform flips the winding: swap two vertices of every
      // triangle (the geometry is non-indexed) to keep the faces outward.
      if (m.determinant() < 0) flipWinding(piece);
      pieces.push(piece);
    }
    slice.dispose();
    for (const extra of extras) {
      if (extra.materialIndex !== (group.materialIndex ?? 0)) continue;
      const piece = extra.geometry.clone().applyMatrix4(extra.matrix);
      if (extra.matrix.determinant() < 0) flipWinding(piece);
      pieces.push(piece);
    }
    const merged = mergeGeometries(pieces)!;
    for (const p of pieces) p.dispose();
    const mesh = new THREE.Mesh(merged, materials[group.materialIndex ?? 0]!);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    out.push(mesh);
  }
  return out;
}
