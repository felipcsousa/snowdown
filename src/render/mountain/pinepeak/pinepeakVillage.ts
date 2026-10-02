import * as THREE from 'three';
import { roofSnow } from './roofSnow';
import {
  VILLAGE_COLLISION_TEMPLATES,
  VILLAGE_MODEL_SIZE,
  type VillageModel,
} from './villageCollisionTemplates';
import { SceneryRegions, type SceneryRegion } from './sceneryRegions';
import { surfaceCoordinates, applyVillageSurfaces } from './villageSurfaces';
import { PROP_SCALE } from './pinepeakScale';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash01 } from '../../../simulation/mountain/pinepeak/noise';
import { LAKE, VILLAGE } from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import {
  BUILDING_PALETTE,
  BUILDING_TYPES,
  buildingTypeFor,
  type BuildingType,
} from './pinepeakVillageTypes';

/**
 * Base Village: alpine chalets (stone plinth, timber walls, balconies, deep
 * snow-loaded gable roofs, warm lit windows), the big central lodge and the
 * clock-tower chapel. The plaza's north half stays open — every piste
 * finishes there and the Summit Express loads at its north-east corner.
 * One merged mesh per material; each building also yields a collider box.
 */

export interface BuildingFootprint {
  x: number;
  z: number;
  /** Ground height under the footprint (lowest corner). */
  y: number;
  width: number;
  depth: number;
  height: number;
  yaw: number;
}

interface ChaletSpec {
  x: number;
  z: number;
  width: number;
  depth: number;
  floors: number;
  yaw: number;
  wood: number;
  kind?: 'chalet' | 'lodge' | 'chapel';
  /** Blender building type (regular buildings; lodge/chapel stay procedural). */
  type?: BuildingType;
}

/** The generated model a building is drawn (and collided) as: its type, or
 *  the lodge and the chapel by kind. Null for a plain procedural chalet. */
export function villageModelOf(spec: Pick<ChaletSpec, 'type' | 'kind'>): VillageModel | null {
  if (spec.type) return spec.type;
  if (spec.kind === 'lodge') return 'LODGE';
  if (spec.kind === 'chapel') return 'CHAPEL';
  return null;
}

/** A model scaled to a building's footprint: walls to the footprint, heights
 *  by the mean of the two (the art is stretched as little as possible). */
export function villageModelScale(
  spec: Pick<ChaletSpec, 'width' | 'depth'>,
  model: VillageModel,
): THREE.Vector3 {
  const n = VILLAGE_MODEL_SIZE[model];
  const sx = spec.width / n.width;
  const sz = spec.depth / n.depth;
  return new THREE.Vector3(sx, (sx + sz) / 2, sz);
}

const WOODS = [0x7b4a2b, 0x8c5a35, 0x6a3f27, 0x94643d];
const STONE = new THREE.Color(0x8d8f96);
const SNOW = new THREE.Color(0xf3f7fc);
const FASCIA = new THREE.Color(0x553a2a);
const TRIM = new THREE.Color(0xe9dcc6);
const SHUTTER = new THREE.Color(0x2f6b3f);
/** Joinery, not a hole: a leaf in its own canopy's shade crushes FASCIA to
 *  black, and a black rectangle is not a door. */
const DOOR = new THREE.Color(0x4a3020);
/** Raised panels of a door leaf: lighter timber, not white card. */
const DOOR_PANEL = new THREE.Color(0x7a5236);
/** Lime render on a lodge's masonry floor, and its painted house sign. */
const PLASTER = new THREE.Color(0xe6dccb);
const SIGN = new THREE.Color(0x9c2f25);

/** Glass, then the dark reveal around it. At forty metres the frame is what
 *  makes a window read as a window; bare glass is just a bright rectangle. */
const WIN_W = 1.1;
const WIN_H = 1.3;
const FRAME_T = 0.07; // rail section
const FRAME_D = 0.14; // how far the frame stands proud of the render
const GLASS_IN = 0.05; // how far the glass sits back behind the frame face

/**
 * Unlit glass, in daylight. A flat dark tone reads as a hole punched in the
 * wall; a pane catches the sky along its top and stays dark at the sill, so
 * the gradient is painted per vertex (no texture) and the pane reads as glass.
 * pinepeakAmbience warms the whole thing with duskFactor().
 */
export const WINDOW_DAY_COLOR = new THREE.Color(0xffffff);
export const WINDOW_DUSK_COLOR = new THREE.Color(0xffd79a);
/** Bottom of a pane (sill shadow) and top of a pane (the sky it reflects). */
export const GLASS_LOW = new THREE.Color(0x31465c);
export const GLASS_HIGH = new THREE.Color(0xa8c8e8);

/**
 * The sky gradient, painted into COLOR_0.
 *
 * One GLB primitive holds EVERY pane of a building, so the panes are split
 * back out first: a single ramp over the whole facade would leave the top
 * storey reading as glass and the ground floor as a hole. Panes are never
 * within `tol` of each other, so a greedy pass over triangle centroids is
 * enough — and on the procedural path, where a geometry is already a single
 * pane, it finds one cluster and does the obvious thing.
 *
 * Expects world-space vertices: `buildTyped` bakes a building before calling
 * this, and a building only ever yaws, so world height is pane height.
 */
function skyGlass(geo: THREE.BufferGeometry, tol = 1.0): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const pos = g.attributes.position!;
  const tris = pos.count / 3;
  const cluster = new Int32Array(tris);
  const centers: THREE.Vector3[] = [];
  const lo: number[] = [];
  const hi: number[] = [];
  const c = new THREE.Vector3();
  for (let t = 0; t < tris; t++) {
    c.set(
      (pos.getX(t * 3) + pos.getX(t * 3 + 1) + pos.getX(t * 3 + 2)) / 3,
      (pos.getY(t * 3) + pos.getY(t * 3 + 1) + pos.getY(t * 3 + 2)) / 3,
      (pos.getZ(t * 3) + pos.getZ(t * 3 + 1) + pos.getZ(t * 3 + 2)) / 3,
    );
    let k = -1;
    for (let j = 0; j < centers.length; j++) {
      if (centers[j]!.distanceTo(c) < tol) {
        k = j;
        break;
      }
    }
    if (k < 0) {
      k = centers.length;
      centers.push(c.clone());
      lo.push(Number.POSITIVE_INFINITY);
      hi.push(Number.NEGATIVE_INFINITY);
    }
    cluster[t] = k;
    for (let v = 0; v < 3; v++) {
      const y = pos.getY(t * 3 + v);
      if (y < lo[k]!) lo[k] = y;
      if (y > hi[k]!) hi[k] = y;
    }
  }
  const colors = new Float32Array(pos.count * 3);
  for (let t = 0; t < tris; t++) {
    const k = cluster[t]!;
    const span = Math.max(1e-6, hi[k]! - lo[k]!);
    for (let v = 0; v < 3; v++) {
      const i = t * 3 + v;
      const u = THREE.MathUtils.clamp((pos.getY(i) - lo[k]!) / span, 0, 1);
      colors[i * 3] = GLASS_LOW.r + (GLASS_HIGH.r - GLASS_LOW.r) * u;
      colors[i * 3 + 1] = GLASS_LOW.g + (GLASS_HIGH.g - GLASS_LOW.g) * u;
      colors[i * 3 + 2] = GLASS_LOW.b + (GLASS_HIGH.b - GLASS_LOW.b) * u;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

function colored(geo: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const n = g.attributes.position!.count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

function box(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  color: THREE.Color,
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return colored(g, color);
}

/** Gable prism (ridge along local Z) filling the wall's triangle. */
function gable(
  w: number,
  rise: number,
  d: number,
  y: number,
  color: THREE.Color,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, 0);
  shape.lineTo(w / 2, 0);
  shape.lineTo(0, rise);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false });
  g.translate(0, y, -d / 2);
  return colored(g, color);
}

/** Timber roof planes under one settled, rounded snow cap. */
function roof(
  w: number,
  rise: number,
  d: number,
  y: number,
  overhang: number,
): THREE.BufferGeometry[] {
  const half = w / 2 + overhang;
  const angle = Math.atan2(rise, w / 2);
  const slabLen = half / Math.cos(angle);
  const parts: THREE.BufferGeometry[] = [colored(roofSnow(w, rise, d, y, overhang), SNOW)];
  for (const side of [-1, 1]) {
    for (const [thick, color, lift] of [[0.25, FASCIA, -0.2]] as const) {
      const slab = new THREE.BoxGeometry(slabLen, thick, d + overhang * 2);
      slab.translate((side * slabLen) / 2, 0, 0);
      slab.rotateZ(side * -angle);
      slab.translate(0, y + rise + lift, 0);
      parts.push(colored(slab, color));
    }
  }
  return parts;
}

/**
 * A window on a wall facing ±Z: glass set back inside the wall, a dark frame
 * standing proud of it, a cross mullion and (on the types that want them)
 * timber shutters either side. Mirrors of village_buildings.window() in the
 * Blender types, so a procedural building and an authored one read alike.
 */
function paneZ(
  parts: THREE.BufferGeometry[],
  win: THREE.BufferGeometry[],
  x: number,
  zFace: number,
  y: number,
  side: 1 | -1,
  shutters: boolean,
): void {
  const g = new THREE.BoxGeometry(WIN_W, WIN_H, 0.1);
  g.translate(x, y, zFace - side * (FRAME_D / 2 - GLASS_IN));
  win.push(skyGlass(g));
  const zf = zFace + side * (FRAME_D / 2 - 0.02);
  parts.push(
    box(WIN_W + FRAME_T * 2, FRAME_T, FRAME_D, x, y + WIN_H / 2 + FRAME_T / 2, zf, FASCIA),
  );
  parts.push(
    box(WIN_W + FRAME_T * 2, FRAME_T, FRAME_D, x, y - WIN_H / 2 - FRAME_T / 2, zf, FASCIA),
  );
  for (const s of [-1, 1]) {
    parts.push(box(FRAME_T, WIN_H, FRAME_D, x + s * (WIN_W / 2 + FRAME_T / 2), y, zf, FASCIA));
  }
  parts.push(box(0.06, WIN_H, FRAME_D * 0.8, x, y, zf + side * 0.02, TRIM));
  parts.push(box(WIN_W, 0.06, FRAME_D * 0.8, x, y, zf + side * 0.02, TRIM));
  // A sill, and the snow that settled on it.
  parts.push(box(WIN_W + 0.3, 0.07, 0.24, x, y - WIN_H / 2 - 0.1, zFace + side * 0.12, FASCIA));
  parts.push(box(WIN_W + 0.26, 0.06, 0.2, x, y - WIN_H / 2 - 0.035, zFace + side * 0.12, SNOW));
  if (shutters) {
    for (const s of [-1, 1]) {
      parts.push(
        box(0.58, WIN_H + 0.14, 0.09, x + s * (WIN_W / 2 + 0.36), y, zFace + side * 0.05, SHUTTER),
      );
      parts.push(box(0.5, 0.06, 0.05, x + s * (WIN_W / 2 + 0.36), y, zFace + side * 0.08, TRIM));
    }
  }
}

/** The same reveal on a wall facing ±X. */
function paneX(
  parts: THREE.BufferGeometry[],
  win: THREE.BufferGeometry[],
  xFace: number,
  z: number,
  y: number,
  side: 1 | -1,
): void {
  const g = new THREE.BoxGeometry(0.1, WIN_H, WIN_W);
  g.translate(xFace - side * (FRAME_D / 2 - GLASS_IN), y, z);
  win.push(skyGlass(g));
  const xf = xFace + side * (FRAME_D / 2 - 0.02);
  parts.push(
    box(FRAME_D, FRAME_T, WIN_W + FRAME_T * 2, xf, y + WIN_H / 2 + FRAME_T / 2, z, FASCIA),
  );
  parts.push(
    box(FRAME_D, FRAME_T, WIN_W + FRAME_T * 2, xf, y - WIN_H / 2 - FRAME_T / 2, z, FASCIA),
  );
  for (const s of [-1, 1]) {
    parts.push(box(FRAME_D, WIN_H, FRAME_T, xf, y, z + s * (WIN_W / 2 + FRAME_T / 2), FASCIA));
  }
  parts.push(box(FRAME_D * 0.8, WIN_H, 0.06, xf + side * 0.02, y, z, TRIM));
  parts.push(box(FRAME_D * 0.8, 0.06, WIN_W, xf + side * 0.02, y, z, TRIM));
}

/**
 * A front door: dark leaf, a low stone stoop and a small timber canopy. The
 * stoop stays inside the building's own footprint (a collider edge) so it
 * reads as a step out of the snow, not a wall you walk through; the canopy is
 * above head height and may overhang.
 */
function doorZ(
  parts: THREE.BufferGeometry[],
  x: number,
  zFace: number,
  y0: number,
  w = 1.3,
  h = 2.1,
  canopy = true,
): void {
  const zf = zFace + 0.03;
  parts.push(box(w, h, 0.1, x, y0 + h / 2, zf, DOOR));
  for (const f of [0.28, 0.68]) {
    parts.push(box(w * 0.66, h * 0.28, 0.06, x, y0 + h * f, zf + 0.04, DOOR_PANEL));
  }
  parts.push(box(0.09, 0.09, 0.07, x + w * 0.34, y0 + h * 0.46, zf + 0.06, TRIM));
  parts.push(box(w * 0.86, 0.09, 0.06, x, y0 + h * 0.88, zf + 0.04, TRIM));
  parts.push(box(w + 0.5, 0.16, 0.3, x, y0 + 0.08, zFace + 0.15, STONE));
  if (!canopy) return;
  parts.push(box(w + 0.9, 0.13, 0.9, x, y0 + h + 0.2, zFace + 0.45, DOOR));
  parts.push(box(w + 0.9, 0.09, 0.9, x, y0 + h + 0.31, zFace + 0.45, SNOW));
  for (const s of [-1, 1]) {
    parts.push(box(0.09, 0.44, 0.09, x + s * (w / 2 + 0.32), y0 + h + 0.02, zFace + 0.82, FASCIA));
  }
}

/** One home for the storey height (buildChalet geometry + collider height). */
export function chaletFloorH(spec: Pick<ChaletSpec, 'kind'>): number {
  return spec.kind === 'lodge' ? 3.4 : 3.1;
}

function buildChalet(
  spec: ChaletSpec,
  groundY: number,
): { body: THREE.BufferGeometry; windows: THREE.BufferGeometry; height: number } {
  const wood = new THREE.Color(spec.wood);
  const { width: w, depth: d } = spec;
  const floorH = chaletFloorH(spec);
  const wallH = spec.floors * floorH;
  const rise = w * (spec.kind === 'lodge' ? 0.36 : 0.42);
  const parts: THREE.BufferGeometry[] = [];
  const win: THREE.BufferGeometry[] = [];
  parts.push(box(w + 0.4, 1.4, d + 0.4, 0, 0.3, 0, STONE));
  if (spec.kind === 'lodge') {
    // An alpine lodge is not one timber box: a rendered masonry ground floor
    // carries the timber storeys, with a heavy beam where they meet.
    parts.push(box(w, floorH, d, 0, 1 + floorH / 2, 0, PLASTER));
    parts.push(box(w, wallH - floorH, d, 0, 1 + floorH + (wallH - floorH) / 2, 0, wood));
    parts.push(box(w + 0.3, 0.34, d + 0.3, 0, 1 + floorH, 0, FASCIA));
    for (let f = 2; f < spec.floors; f++) {
      parts.push(box(w + 0.16, 0.16, d + 0.16, 0, 1 + floorH * f, 0, FASCIA));
    }
    // Corner posts: the frame the boards are hung on.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        parts.push(
          box(
            0.34,
            wallH - floorH,
            0.34,
            (sx * w) / 2,
            1 + floorH + (wallH - floorH) / 2,
            (sz * d) / 2,
            FASCIA,
          ),
        );
      }
    }
  } else {
    parts.push(box(w, wallH, d, 0, 1 + wallH / 2, 0, wood));
  }
  parts.push(gable(w, rise, d - 0.1, 1 + wallH, wood));
  parts.push(...roof(w, rise, d, 1 + wallH, 1.3));
  // Balcony across the front at the top floor. The lodge gets balcony bays
  // instead (below), so a full-width deck there would fight them.
  if (spec.floors >= 2 && spec.kind !== 'lodge') {
    const by = 1 + floorH * (spec.floors - 1);
    parts.push(box(w * 0.9, 0.25, 1.4, 0, by, d / 2 + 0.7, FASCIA));
    parts.push(box(w * 0.9, 0.9, 0.12, 0, by + 0.55, d / 2 + 1.35, FASCIA));
  }
  // Chimney.
  parts.push(box(0.9, 2.4, 0.9, w * 0.22, 1 + wallH + rise * 0.7, -d * 0.2, STONE));
  // Lit windows: front + back rows per floor, side pairs. The lodge is wide
  // enough that a plain grid reads as a spreadsheet, so its upper floors take
  // balcony bays on a rhythm and drop a few lights — the rhythm is what makes
  // it read as a building rather than a block.
  const lodge = spec.kind === 'lodge';
  const cols = Math.max(2, Math.round(w / 3));
  const salt = Math.round(spec.x) * 3 + Math.round(spec.z);
  for (let f = 0; f < spec.floors; f++) {
    const wy = 1 + floorH * f + floorH * 0.55;
    for (let c = 0; c < cols; c++) {
      const wx = -w / 2 + (w / cols) * (c + 0.5);
      const bay = lodge && f > 0 && c % 3 === 1 && !(f === 1 && Math.abs(wx) < 4.7);
      const skip = lodge && f > 0 && !bay && hash01(salt, f * 31 + c, 7) < 0.15;
      for (const side of [-1, 1] as const) {
        if (skip) continue;
        // The entrance occupies these ground-floor bays. Do not leave
        // a second set of frames/glass behind its projecting wall.
        if (lodge && f === 0 && side === 1 && Math.abs(wx) < 4.2) continue;
        paneZ(parts, win, wx, (side * d) / 2, wy, side, lodge && f > 0);
      }
      if (bay) {
        const bw = (w / cols) * 0.84;
        const by = 1 + floorH * f;
        parts.push(box(bw, 0.22, 1.3, wx, by, d / 2 + 0.65, FASCIA));
        parts.push(box(bw, 0.12, 0.1, wx, by + 0.55, d / 2 + 1.25, FASCIA));
        for (let k = 0; k < 3; k++) {
          parts.push(
            box(0.1, 0.9, 0.12, wx - bw / 2 + (bw * (k + 0.5)) / 3, by + 0.5, d / 2 + 1.25, FASCIA),
          );
        }
        parts.push(box(0.18, 0.34, 0.9, wx - bw / 2 + 0.2, by - 0.28, d / 2 + 0.45, FASCIA));
        parts.push(box(0.18, 0.34, 0.9, wx + bw / 2 - 0.2, by - 0.28, d / 2 + 0.45, FASCIA));
        // Snow lying on the rail and the deck: it has been snowing here.
        parts.push(box(bw + 0.06, 0.1, 0.2, wx, by + 0.66, d / 2 + 1.25, SNOW));
        parts.push(box(bw * 0.92, 0.07, 0.5, wx, by + 0.15, d / 2 + 0.95, SNOW));
      }
    }
    for (const side of [-1, 1] as const) {
      for (const oz of [-d * 0.22, d * 0.22]) {
        paneX(parts, win, (side * w) / 2, oz, wy, side);
      }
    }
  }
  // Gable window.
  paneZ(parts, win, 0, d / 2, 1 + wallH + rise * 0.35, 1, false);

  if (lodge) {
    // One recessed doorway and one supported entrance roof. The old solid
    // bay + leaf + small canopy + upper cap read as overlapping entrances.
    const face = d / 2 + 1.1;
    const opening = 1.95;
    const pierWidth = (7.2 - opening) / 2;
    for (const side of [-1, 1]) {
      parts.push(
        box(pierWidth, 4.2, 1.1, side * (opening / 2 + pierWidth / 2), 3.1, d / 2 + 0.55, wood),
      );
      parts.push(box(0.7, 4.2, 0.5, side * 3.75, 3.1, face - 0.15, STONE));
      parts.push(box(0.14, 2.45, 0.18, side * (opening / 2 - 0.07), 2.225, face + 0.015, FASCIA));
      paneZ(parts, win, side * 2.6, face, 3.2, 1, false);
    }
    parts.push(box(7.2, 1.75, 1.1, 0, 4.325, d / 2 + 0.55, wood));
    parts.push(box(opening, 0.16, 0.18, 0, 3.37, face + 0.015, FASCIA));
    doorZ(parts, 0, face - 0.12, 1, 1.65, 2.25, false);
    parts.push(box(7.8, 0.18, 1.7, 0, 5.25, face - 0.35, FASCIA));
    const cap = roofSnow(7.8, 0, 1.7, 5.34, 0, 0.18);
    cap.translate(0, 0, face - 0.35);
    parts.push(colored(cap, SNOW));
    // Sign lives on the entrance header, clear of upstairs windows.
    parts.push(box(4.6, 0.65, 0.12, 0, 4.28, face + 0.075, SIGN));
    for (const y of [3.92, 4.64]) {
      parts.push(box(4.8, 0.09, 0.16, 0, y, face + 0.075, FASCIA));
    }
  } else {
    doorZ(parts, 0, d / 2, 1, 1.3, 2.2);
  }

  if (spec.kind === 'chapel') {
    const towerH = wallH + rise + 11;
    parts.push(box(3.6, towerH, 3.6, 0, towerH / 2, -d / 2 - 1.2, new THREE.Color(0xe8e2d6)));
    parts.push(box(3.9, 0.4, 3.9, 0, towerH - 3.5, -d / 2 - 1.2, FASCIA));
    const spire = new THREE.ConeGeometry(2.8, 7, 4);
    spire.rotateY(Math.PI / 4);
    spire.translate(0, towerH + 3.5, -d / 2 - 1.2);
    parts.push(colored(spire, new THREE.Color(0x4a3a30)));
    const spireSnow = new THREE.ConeGeometry(1.4, 3.2, 4);
    spireSnow.rotateY(Math.PI / 4);
    spireSnow.translate(0, towerH + 5.4, -d / 2 - 1.2);
    parts.push(colored(spireSnow, SNOW));
    const clock = new THREE.CylinderGeometry(0.9, 0.9, 0.15, 12);
    clock.rotateX(Math.PI / 2);
    clock.translate(0, towerH - 2, -d / 2 - 1.2 + 1.85);
    parts.push(colored(clock, new THREE.Color(0xf6f1e4)));
  }

  for (const part of parts) {
    const color = part.getAttribute('color');
    const tint = new THREE.Color().setRGB(color.getX(0), color.getY(0), color.getZ(0));
    const hex = tint.getHex();
    const material =
      hex === STONE.getHex()
        ? 'V_STONE'
        : hex === SNOW.getHex()
          ? 'V_SNOW'
          : hex === DOOR.getHex() || hex === DOOR_PANEL.getHex()
            ? 'V_DOOR'
            : hex === FASCIA.getHex() || hex === TRIM.getHex()
              ? 'V_FASCIA'
              : hex === SHUTTER.getHex()
                ? 'V_SHUTTER'
                : tint.r > 0.65 && tint.g > 0.6
                  ? 'V_PLASTER'
                  : 'V_WOOD';
    surfaceCoordinates(part, material);
  }
  const body = mergeGeometries(parts)!;
  // The panes keep the sky gradient skyGlass() painted: repainting them
  // white here is what made the lodge's windows read as sheets of paper.
  const windows = mergeGeometries(win)!;
  for (const g of [...parts, ...win]) g.dispose();
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(spec.x, groundY, spec.z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, spec.yaw, 0)),
    new THREE.Vector3(1, 1, 1),
  );
  body.applyMatrix4(m);
  windows.applyMatrix4(m);
  return { body, windows, height: 1 + wallH + rise };
}

/** Village layout: chalets ring the southern half of the plaza. */
/** Rejects a building footprint (center + radius) — piste corridors. */
export type BuildingFilter = (x: number, z: number, radius: number) => boolean;

function villageSpecs(blocked: BuildingFilter): ChaletSpec[] {
  const specs: ChaletSpec[] = [];
  const cx = VILLAGE.x;
  const cz = VILLAGE.z;
  // Central lodge facing the plaza (north), tight on the square's south edge.
  specs.push({
    x: cx,
    z: cz - 60,
    width: VILLAGE_MODEL_SIZE.LODGE.width,
    depth: VILLAGE_MODEL_SIZE.LODGE.depth,
    floors: 3,
    yaw: 0,
    wood: 0x7b4a2b,
    kind: 'lodge',
  });
  // Clock-tower chapel on the plaza's west side: the tower is the village's
  // silhouette from the piste.
  specs.push({
    x: cx - 58,
    z: cz - 26,
    width: VILLAGE_MODEL_SIZE.CHAPEL.width,
    depth: VILLAGE_MODEL_SIZE.CHAPEL.depth,
    floors: 2,
    yaw: Math.atan2(58, 26) - 0.15,
    wood: 0xe0d6c4,
    kind: 'chapel',
  });
  // Rings of chalets packed tight around a small square (~55-60 % of the old
  // spacing: radius 40-112 m instead of 78-198 m). The north half stays open:
  // every piste finishes there and the Summit Express loads north-east.
  // Sectors are in degrees (0 = +x/east, 90 = +z/north).
  const rings: Array<{ radius: number; sectors: Array<[number, number]>; gap: number }> = [
    { radius: 44, sectors: [[205, 335]], gap: 15 },
    { radius: 61, sectors: [[196, 344]], gap: 16 },
    {
      radius: 79,
      sectors: [
        [182, 358],
        [-10, 6],
      ],
      gap: 17,
    },
    { radius: 97, sectors: [[178, 362]], gap: 18 },
    { radius: 113, sectors: [[176, 364]], gap: 19 },
  ];
  const taken: Array<{ x: number; z: number; r: number }> = specs.map((sp) => ({
    x: sp.x,
    z: sp.z,
    r: Math.hypot(sp.width, sp.depth) / 2,
  }));
  let seed = 1;
  rings.forEach((ring, ringIndex) => {
    for (const [a0, a1] of ring.sectors) {
      const arc = (((a1 - a0) * Math.PI) / 180) * ring.radius;
      const count = Math.max(1, Math.floor(arc / ring.gap));
      for (let i = 0; i < count; i++) {
        seed++;
        const deg = a0 + ((a1 - a0) * (i + 0.5)) / count + (hash01(seed, 3, 11) - 0.5) * 5;
        const a = (deg * Math.PI) / 180;
        const r = ring.radius + (hash01(seed, 5, 11) - 0.5) * 8;
        const x = cx + Math.cos(a) * r;
        const z = cz + Math.sin(a) * r;
        const type = buildingTypeFor(Math.min(3, ringIndex), hash01(seed, 23, 11));
        const nominal = BUILDING_TYPES[type];
        // ±10% on the authored size, the same on every axis: variety without
        // stretching the model.
        const size = 0.92 + hash01(seed, 9, 11) * 0.18;
        const width = nominal.width * size;
        const depth = nominal.depth * size;
        const radius = Math.hypot(width, depth) / 2;
        if (taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + radius + 1.5)) continue;
        if (blocked(x, z, radius)) continue;
        taken.push({ x, z, r: radius });
        specs.push({
          x,
          z,
          width,
          depth,
          floors: 2 + Math.floor(hash01(seed, 17, 11) * 2),
          yaw: Math.atan2(cx - x, cz - z) + (hash01(seed, 7, 11) - 0.5) * 0.25,
          wood: WOODS[Math.floor(hash01(seed, 19, 11) * WOODS.length)]!,
          type,
        });
      }
    }
  });
  // Hamlet by Crystal Lake.
  const hamlet: BuildingType[] = ['AFRAME', 'STONEHOUSE', 'CHALET', 'AFRAME'];
  for (let i = 0; i < 4; i++) {
    const a = 0.2 + i * 0.35;
    const type = hamlet[i]!;
    specs.push({
      x: LAKE.x + Math.cos(a) * (LAKE.rx + 40) + 30,
      z: LAKE.z - Math.sin(a) * (LAKE.rz + 35) - 20,
      width: BUILDING_TYPES[type].width,
      depth: BUILDING_TYPES[type].depth,
      floors: 2,
      yaw: a + Math.PI,
      wood: WOODS[i % WOODS.length]!,
      type,
    });
  }
  return specs.filter((sp) => !blocked(sp.x, sp.z, Math.hypot(sp.width, sp.depth) / 2));
}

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

/** One chalet as ONE datum: geometry spec + collider box, computed together
 *  so what you see is what you hit (no second generation pass to diverge). */
export interface VillageBuilding {
  spec: ChaletSpec;
  /** Ground under the lowest corner — the body's base. */
  baseY: number;
  /** Collider box (slightly wider, sunk 0.4 m into the snow). */
  footprint: BuildingFootprint;
}

export function villageBuildings(
  groundY: (x: number, z: number) => number,
  blocked: BuildingFilter,
): VillageBuilding[] {
  return villageSpecs(blocked).map((spec) => {
    const baseY = minCornerY(spec, groundY);
    return {
      spec,
      baseY,
      footprint: {
        x: spec.x,
        z: spec.z,
        y: baseY - 0.4,
        width: spec.width + 0.4,
        depth: spec.depth + 0.4,
        height: modelHeight(spec) ?? 1 + spec.floors * chaletFloorH(spec),
        yaw: spec.yaw,
      },
    };
  });
}

function modelHeight(spec: ChaletSpec): number | null {
  const model = villageModelOf(spec);
  return model ? VILLAGE_MODEL_SIZE[model].height * villageModelScale(spec, model).y : null;
}

/** Contact solids for the procedural chalet/lodge/chapel: the same walls,
 * roof planes, gable, decks, entrance and tower the art draws — a dozen
 * primitives, never the full artistic body (whose sculpted snow alone is
 * thousands of triangles). Mirrors buildChalet's numbers. */
function chaletContactParts(spec: ChaletSpec): THREE.BufferGeometry[] {
  const { width: w, depth: d } = spec;
  const floorH = chaletFloorH(spec);
  const wallH = spec.floors * floorH;
  const rise = w * (spec.kind === 'lodge' ? 0.36 : 0.42);
  const parts = [
    box(w + 0.4, 1.4, d + 0.4, 0, 0.3, 0, STONE),
    box(w, wallH, d, 0, 1 + wallH / 2, 0, STONE),
    gable(w, rise, d - 0.1, 1 + wallH, STONE),
    box(0.9, 2.4, 0.9, w * 0.22, 1 + wallH + rise * 0.7, -d * 0.2, STONE),
  ];
  // Two sloped planes seated where the settled snow cap sits (the old
  // pre-refinement collider roof, kept because it played well).
  const half = w / 2 + 1.3;
  const angle = Math.atan2(rise, w / 2);
  const slabLen = half / Math.cos(angle);
  for (const side of [-1, 1]) {
    const slab = new THREE.BoxGeometry(slabLen, 0.7, d + 2.6);
    slab.translate((side * slabLen) / 2, 0, 0);
    slab.rotateZ(side * -angle);
    slab.translate(0, 1 + wallH + rise + 0.25, 0);
    parts.push(colored(slab, STONE));
  }
  if (spec.floors >= 2 && spec.kind !== 'lodge') {
    parts.push(box(w * 0.9, 0.25, 1.4, 0, 1 + floorH * (spec.floors - 1), d / 2 + 0.7, STONE));
  }
  if (spec.kind === 'lodge') {
    // The recessed entrance: header, snow cap, the painted sign on it and
    // the stone piers framing it.
    const face = d / 2 + 1.1;
    parts.push(
      box(7.2, 1.75, 1.1, 0, 4.325, d / 2 + 0.55, STONE),
      box(4.6, 0.65, 0.12, 0, 4.28, face + 0.075, STONE),
      box(7.8, 0.18, 1.7, 0, 5.25, face - 0.35, STONE),
      box(0.7, 4.2, 0.5, -3.75, 3.1, face - 0.15, STONE),
      box(0.7, 4.2, 0.5, 3.75, 3.1, face - 0.15, STONE),
    );
  }
  if (spec.kind === 'chapel') {
    const towerH = wallH + rise + 11;
    parts.push(box(3.6, towerH, 3.6, 0, towerH / 2, -d / 2 - 1.2, STONE));
  }
  return parts;
}

/** The authored contact mesh of one building: the Blender template's
 * rider-scale solids for typed buildings, the procedural primitives for the
 * lodge/chapel — what you can hit, not everything you can see. */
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
    const projectedUv = g.getAttribute('uv');
    const painted = colored(g, color);
    painted.setAttribute('uv', projectedUv);
    body.push(painted);
  });
  const merged = mergeGeometries(body)!;
  const windows = glass.length ? mergeGeometries(glass)! : null;
  for (const g of [...body, ...glass]) g.dispose();
  return { body: merged, windows };
}

function minCornerY(s: ChaletSpec, groundY: (x: number, z: number) => number): number {
  let y = Infinity;
  for (const [dx, dz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
    [0, 0],
  ] as const) {
    const lx = (dx * s.width) / 2;
    const lz = (dz * s.depth) / 2;
    const x = s.x + Math.cos(s.yaw) * lx + Math.sin(s.yaw) * lz;
    const z = s.z - Math.sin(s.yaw) * lx + Math.cos(s.yaw) * lz;
    y = Math.min(y, groundY(x, z));
  }
  return y - 0.4;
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
 * Builds the village. With `templates` (the Blender library), typed
 * buildings use their authored models; without it — or for the lodge and
 * the chapel — the procedural chalet stands in.
 *
 * The batch is REGIONAL: buildings merge per sector around the plaza (the
 * lakeside hamlet is its own region), so a camera looking away — or the
 * shadow pass around a rider high above — submits only the regions that
 * matter. The spatial policy itself lives in sceneryRegions; this is the
 * adapter that decides what a region IS.
 */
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

/**
 * Plaza street-lamp posts (world XZ): a tight ring of eight around the
 * southern half of the square (the northern half is where the pistes run
 * out). Shared with the string lights hung between them (pinepeakAmbience).
 */
export function plazaLampPositions(): Array<{ x: number; z: number; ring: 'inner' | 'outer' }> {
  const out: Array<{ x: number; z: number; ring: 'inner' | 'outer' }> = [];
  for (let deg = 200; deg <= 340; deg += 20) {
    const a = (deg * Math.PI) / 180;
    out.push({ x: VILLAGE.x + Math.cos(a) * 33, z: VILLAGE.z + Math.sin(a) * 33, ring: 'inner' });
  }
  return out;
}

const JACKETS = [0xe8412c, 0x2f6fe0, 0xf2b705, 0x2fae4e, 0x8e44ad, 0xff7a1a, 0x1abc9c, 0xf5f5f5];

/** Where a placeholder figure stands and which way it faces. */
export interface PlazaSpot {
  x: number;
  z: number;
  yaw: number;
}

/**
 * Plaza life: warm street lamps around the square and the people of the
 * arrival-area nodes (pinepeakNodes: fire pit, café terraces, lift queues) as
 * low-poly placeholder skiers until the rider crowd mounts. Two instanced
 * meshes for people (fixed-color body + tinted jacket).
 */
export function buildPlazaLife(
  groundY: (x: number, z: number) => number,
  /** Where the crowd stands at first (the rider clones take over from here). */
  spots: readonly PlazaSpot[],
): {
  group: THREE.Group;
  /** Hides the placeholder figures once the rider crowd is mounted. */
  hidePeople(): void;
  dispose(): void;
} {
  const group = new THREE.Group();
  group.name = 'pinepeak-plaza-life';
  const disposables: Array<{ dispose(): void }> = [];

  // --- lamps ---
  const lampParts: THREE.BufferGeometry[] = [];
  const bulbParts: THREE.BufferGeometry[] = [];
  const lampAt = (x: number, z: number): void => {
    const y = groundY(x, z);
    const post = new THREE.CylinderGeometry(0.09, 0.12, 4.2, 6);
    post.translate(x, y + 2.1, z);
    lampParts.push(colored(post, new THREE.Color(0x2a2d33)));
    const cap = new THREE.ConeGeometry(0.42, 0.35, 6);
    cap.translate(x, y + 4.55, z);
    lampParts.push(colored(cap, new THREE.Color(0x2a2d33)));
    const bulb = new THREE.BoxGeometry(0.4, 0.45, 0.4);
    bulb.translate(x, y + 4.15, z);
    bulbParts.push(colored(bulb, new THREE.Color(0xffffff)));
  };
  for (const lamp of plazaLampPositions()) lampAt(lamp.x, lamp.z);
  const lampGeo = mergeGeometries(lampParts)!;
  const bulbGeo = mergeGeometries(bulbParts)!;
  for (const g of [...lampParts, ...bulbParts]) g.dispose();
  const lampMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.6,
    flatShading: true,
  });
  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xffe2a8,
    emissive: 0xffb347,
    emissiveIntensity: 1.1,
  });
  const lamps = new THREE.Mesh(lampGeo, lampMat);
  lamps.castShadow = true;
  group.add(lamps, new THREE.Mesh(bulbGeo, bulbMat));
  disposables.push(lampGeo, bulbGeo, lampMat, bulbMat);

  // --- people ---
  const body: THREE.BufferGeometry[] = [];
  const legs = new THREE.BoxGeometry(0.34, 0.8, 0.22);
  legs.translate(0, 0.4, 0);
  body.push(colored(legs, new THREE.Color(0x2c3038)));
  const head = new THREE.IcosahedronGeometry(0.15, 0);
  head.translate(0, 1.55, 0);
  body.push(colored(head, new THREE.Color(0xc99169)));
  const helmet = new THREE.IcosahedronGeometry(0.17, 0);
  helmet.scale(1, 0.75, 1);
  helmet.translate(0, 1.64, 0);
  body.push(colored(helmet, new THREE.Color(0x1e2126)));
  const boots = new THREE.BoxGeometry(0.38, 0.14, 0.34);
  boots.translate(0, 0.07, 0.04);
  body.push(colored(boots, new THREE.Color(0x1e2126)));
  const bodyGeo = mergeGeometries(body)!;
  for (const g of body) g.dispose();
  const jacketGeo = new THREE.BoxGeometry(0.44, 0.62, 0.28);
  jacketGeo.translate(0, 1.1, 0);
  jacketGeo.deleteAttribute('uv');
  const people = spots.map((p, i) => ({ ...p, color: JACKETS[i % JACKETS.length]! }));
  const bodyMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.7,
    flatShading: true,
  });
  const jacketMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 });
  const bodies = new THREE.InstancedMesh(bodyGeo, bodyMat, people.length);
  const jackets = new THREE.InstancedMesh(jacketGeo, jacketMat, people.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const c = new THREE.Color();
  const personScale = new THREE.Vector3(PROP_SCALE, PROP_SCALE, PROP_SCALE);
  people.forEach((p, i) => {
    q.setFromEuler(new THREE.Euler(0, p.yaw, 0));
    m.compose(new THREE.Vector3(p.x, groundY(p.x, p.z) - 0.05, p.z), q, personScale);
    bodies.setMatrixAt(i, m);
    jackets.setMatrixAt(i, m);
    jackets.setColorAt(i, c.setHex(p.color));
  });
  for (const mesh of [bodies, jackets]) {
    mesh.castShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  disposables.push(bodyGeo, jacketGeo, bodyMat, jacketMat, bodies, jackets);

  return {
    group,
    hidePeople() {
      bodies.visible = false;
      jackets.visible = false;
    },
    dispose() {
      for (const d of disposables) d.dispose();
      group.removeFromParent();
    },
  };
}
