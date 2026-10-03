import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash01 } from '../../../simulation/mountain/pinepeak/noise';
import { VILLAGE } from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import { SceneryRegions, type SceneryRegion } from './sceneryRegions';
import { applyVillageSurfaces, surfaceCoordinates } from './villageSurfaces';
import {
  VILLAGE_COLLISION_TEMPLATES,
  type VillageModel,
} from './villageCollisionTemplates';
import {
  BUILDING_PALETTE,
  BUILDING_TYPES,
  type BuildingType,
} from './pinepeakVillageTypes';
import { paintGeometry } from './geometryPaint';
import {
  villageModelOf,
  villageModelScale,
  type ChaletSpec,
  type VillageBuilding,
} from './villageLayout';
import {
  buildChalet,
  chaletContactParts,
} from './villageChaletGeometry';
import { skyGlass, WINDOW_DAY_COLOR } from './villageGlass';

/**
 * Village BATCHING: turns layout lots into meshes. With the Blender library
 * (templates) typed buildings use their authored models; without it — or for
 * the lodge and the chapel — the procedural chalet stands in. The batch is
 * REGIONAL: buildings merge per sector around the plaza (the lakeside hamlet
 * is its own region), so a camera looking away — or the shadow pass around a
 * rider high above — submits only the regions that matter. The spatial
 * policy itself lives in sceneryRegions; this is the adapter that decides
 * what a region IS.
 */

export interface VillageVisuals {
  group: THREE.Group;
  /** The lit-window material (pinepeakAmbience raises its glow toward dusk). */
  windowMaterial: THREE.MeshStandardMaterial;
  /** The generated buildings' material: its emissive map is their lit panes
   *  (null until buildings.glb has loaded). */
  glowMaterial: THREE.MeshStandardMaterial | null;
  /** Regional visibility + shadow eligibility (update with the camera). */
  regions: SceneryRegions;
  dispose(): void;
}

/** Village batching regions: sectors around the plaza (the rings all face
 *  inward, so a sector is a natural all-or-nothing strip), plus the
 *  lakeside hamlet as its own far region. */
const VILLAGE_SECTORS = 6;
/** Everything past this radius from the plaza is the hamlet's region. */
const VILLAGE_HAMLET_RADIUS_M = 170;

function villageSector(b: VillageBuilding): number {
  const dx = b.spec.x - VILLAGE.x;
  const dz = b.spec.z - VILLAGE.z;
  if (Math.hypot(dx, dz) > VILLAGE_HAMLET_RADIUS_M) return VILLAGE_SECTORS;
  const a = Math.atan2(dz, dx) + Math.PI;
  return Math.min(VILLAGE_SECTORS - 1, Math.floor((a / (Math.PI * 2)) * VILLAGE_SECTORS));
}

/** The authored contact mesh of one building: the Blender template's
 *  rider-scale solids for every generated model — the typed buildings and
 *  the lodge/chapel alike — what you can hit, not everything you can see. */
export function villageCollisionGeometry(building: VillageBuilding): THREE.BufferGeometry {
  const { spec, baseY } = building;
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(spec.x, baseY, spec.z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, spec.yaw, 0)),
    new THREE.Vector3(1, 1, 1),
  );
  const model = villageModelOf(spec);
  if (!model) {
    const parts = chaletContactParts(spec);
    const merged = mergeGeometries(parts)!;
    for (const g of parts) g.dispose();
    merged.applyMatrix4(m);
    return merged;
  }
  const template = VILLAGE_COLLISION_TEMPLATES[model];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(template.positions, 3));
  g.setIndex(template.indices);
  const scale = villageModelScale(spec, model);
  g.scale(scale.x, scale.y, scale.z);
  g.applyMatrix4(m);
  return g;
}

/**
 * A typed building from its Blender template: scaled to the footprint,
 * turned to face the plaza and repainted from the palette by material name
 * (lit glass goes to the emissive windows mesh).
 */
function buildTyped(
  spec: ChaletSpec,
  groundY: number,
  parts: readonly TemplatePart[],
): { body: THREE.BufferGeometry; windows: THREE.BufferGeometry | null } {
  const n = BUILDING_TYPES[spec.type!];
  const sx = spec.width / n.width;
  const sz = spec.depth / n.depth;
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(spec.x, groundY, spec.z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, spec.yaw, 0)),
    new THREE.Vector3(sx, (sx + sz) / 2, sz),
  );
  const pick = (name: string, salt: number): THREE.Color | null => {
    const list = BUILDING_PALETTE[name];
    if (!list) return null;
    const h = hash01(Math.round(spec.x * 3), Math.round(spec.z * 3), salt);
    return new THREE.Color(list[Math.floor(h * list.length) % list.length]!);
  };
  const body: THREE.BufferGeometry[] = [];
  const glass: THREE.BufferGeometry[] = [];
  parts.forEach((part, i) => {
    const g = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone();
    if (part.material === 'V_GLASS') {
      g.applyMatrix4(m);
      // in world space now, and a building only yaws: world Y is pane height
      glass.push(skyGlass(g));
      return;
    }
    surfaceCoordinates(g, part.material);
    g.applyMatrix4(m);
    const color = pick(part.material, 31 + i) ?? part.color;
    // keepUv: the projected uvs ride along (the surface atlas reads them).
    body.push(paintGeometry(g, color, { keepUv: true }));
  });
  const merged = mergeGeometries(body)!;
  const windows = glass.length ? mergeGeometries(glass)! : null;
  for (const g of [...body, ...glass]) g.dispose();
  return { body: merged, windows };
}

/** Face of the blank board over the generated lodge's doors (model frame). */
const LODGE_SIGN_BOARD = new THREE.Vector3(0, 5.15, 7.5);

/** Slight per-building washes over the shared atlas: neighbours of the same
 *  model do not come out as copies. */
const MODEL_TINTS = [0xffffff, 0xfff4e6, 0xf1f5ff, 0xf7efe4, 0xeef4ee, 0xfffaf0];

/** A generated model stood on its building: scaled to the footprint, turned
 *  to face the plaza, washed with the building's own tint. */
function buildModel(
  spec: ChaletSpec,
  groundY: number,
  model: VillageModel,
  source: THREE.BufferGeometry,
): THREE.BufferGeometry {
  const g = source.clone();
  g.applyMatrix4(
    new THREE.Matrix4().compose(
      new THREE.Vector3(spec.x, groundY, spec.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, spec.yaw, 0)),
      villageModelScale(spec, model),
    ),
  );
  const h = hash01(Math.round(spec.x * 3), Math.round(spec.z * 3), 47);
  const tint = new THREE.Color(MODEL_TINTS[Math.floor(h * MODEL_TINTS.length)]!);
  const count = g.attributes.position!.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) tint.toArray(colors, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

/** One Blender template primitive: geometry + its material name/colour. */
export interface TemplatePart {
  geometry: THREE.BufferGeometry;
  material: string;
  color: THREE.Color;
}

/**
 * The generated buildings (buildings.glb, tools/blender/build_buildings.py):
 * one textured mesh per model, all of them on the same atlas.
 */
export interface VillageModels {
  /** position / uv, indexed, in the model's own frame (front toward +Z). */
  geometries: ReadonlyMap<VillageModel, THREE.BufferGeometry>;
  map: THREE.Texture;
  /** Only the lit window panes (null: no glow at dusk). */
  glow: THREE.Texture | null;
}

export function buildVillage(
  village: readonly VillageBuilding[],
  templates?: ReadonlyMap<BuildingType, readonly TemplatePart[]>,
  models?: VillageModels | null,
): VillageVisuals {
  const group = new THREE.Group();
  group.name = 'pinepeak-village';
  const regions: SceneryRegion[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const bySector = new Map<number, VillageBuilding[]>();
  for (const b of village) {
    const sector = villageSector(b);
    const list = bySector.get(sector);
    if (list) list.push(b);
    else bySector.set(sector, [b]);
  }
  const bodyMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: false,
    roughness: 0.85,
  });
  const surfaceAtlas = applyVillageSurfaces(bodyMat);
  const windowMat = new THREE.MeshStandardMaterial({
    // The pane's own sky gradient lives in COLOR_0; this tint rides on top and
    // pinepeakAmbience warms it as the sun drops. Unlit glass is smooth, so it
    // holds a little sky; lit glass is softer.
    vertexColors: true,
    color: WINDOW_DAY_COLOR,
    emissive: 0xffa640,
    emissiveIntensity: 0,
    roughness: 0.16,
  });
  // The generated models share one atlas: one more material for the whole
  // village, whatever the batching.
  // Walls are seen at a grazing angle from the street: without anisotropic
  // filtering their boards smear along the facade.
  if (models) models.map.anisotropy = 8;
  const modelMat = models
    ? new THREE.MeshStandardMaterial({
        map: models.map,
        vertexColors: true,
        // Faceted, like the characters; the models ship without normals.
        flatShading: true,
        roughness: 0.85,
        emissive: models.glow ? 0xffb45e : 0x000000,
        emissiveMap: models.glow,
        emissiveIntensity: 0,
      })
    : null;
  for (const list of bySector.values()) {
    const bodies: THREE.BufferGeometry[] = [];
    const windows: THREE.BufferGeometry[] = [];
    const modelled: THREE.BufferGeometry[] = [];
    for (const b of list) {
      const model = villageModelOf(b.spec);
      const source = model ? models?.geometries.get(model) : undefined;
      if (model && source) {
        modelled.push(buildModel(b.spec, b.baseY, model, source));
        continue;
      }
      const parts = b.spec.type ? templates?.get(b.spec.type) : undefined;
      if (parts) {
        const built = buildTyped(b.spec, b.baseY, parts);
        bodies.push(built.body);
        if (built.windows) windows.push(built.windows);
        continue;
      }
      const built = buildChalet(b.spec, b.baseY);
      bodies.push(built.body);
      windows.push(built.windows);
    }
    const root = new THREE.Group();
    const solids: THREE.BufferGeometry[] = [];
    const mount = (parts: THREE.BufferGeometry[], material: THREE.Material): void => {
      if (!parts.length) return;
      const geo = mergeGeometries(parts)!;
      geometries.push(geo);
      solids.push(geo);
      const mesh = new THREE.Mesh(geo, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      root.add(mesh);
    };
    mount(bodies, bodyMat);
    if (modelMat) mount(modelled, modelMat);
    if (windows.length) {
      const windowGeo = mergeGeometries(windows)!;
      geometries.push(windowGeo);
      root.add(new THREE.Mesh(windowGeo, windowMat));
    }
    for (const g of [...bodies, ...windows, ...modelled]) g.dispose();
    const bounds = new THREE.Box3();
    for (const geo of solids) {
      geo.computeBoundingSphere();
      geo.computeBoundingBox();
      bounds.union(geo.boundingBox!);
    }
    regions.push({ root, bounds: bounds.getBoundingSphere(new THREE.Sphere()) });
    group.add(root);
  }
  const signs: Array<{ dispose(): void }> = [];
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#f3ead6';
      ctx.font = 'bold 76px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('PINEPEAK LODGE', 512, 68);
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      const material = new THREE.MeshStandardMaterial({
        map: texture,
        transparent: true,
        alphaTest: 0.1,
        roughness: 0.8,
      });
      signs.push(texture, material);
      for (const building of village) {
        if (building.spec.kind !== 'lodge') continue;
        const geometry = new THREE.PlaneGeometry(4.4, 0.55);
        const sign = new THREE.Mesh(geometry, material);
        const yaw = building.spec.yaw;
        // On the generated lodge the name goes on the board over its doors;
        // on the procedural one, on the header of its porch.
        const board = models?.geometries.has('LODGE')
          ? LODGE_SIGN_BOARD.clone().multiply(villageModelScale(building.spec, 'LODGE'))
          : new THREE.Vector3(0, 4.28, building.spec.depth / 2 + 1.24);
        sign.position.set(
          building.spec.x + Math.sin(yaw) * board.z + Math.cos(yaw) * board.x,
          building.baseY + board.y,
          building.spec.z + Math.cos(yaw) * board.z - Math.sin(yaw) * board.x,
        );
        sign.rotation.y = yaw;
        group.add(sign);
        signs.push(geometry);
      }
    }
  }
  const scenery = new SceneryRegions(regions);
  return {
    group,
    windowMaterial: windowMat,
    glowMaterial: modelMat,
    regions: scenery,
    dispose() {
      for (const g of geometries) g.dispose();
      bodyMat.dispose();
      modelMat?.dispose();
      surfaceAtlas.dispose();
      for (const sign of signs) sign.dispose();
      windowMat.dispose();
      group.removeFromParent();
    },
  };
}
