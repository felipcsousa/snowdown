import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { roofSnow } from './roofSnow';
import { surfaceCoordinates } from './villageSurfaces';
import { paintGeometry } from './geometryPaint';
import { hash01 } from '../../../simulation/mountain/pinepeak/noise';
import { chaletFloorH, type ChaletSpec } from './villageLayout';
import { skyGlass } from './villageGlass';

/**
 * Village CHALET GEOMETRY: the procedural buildings' art — stone plinth,
 * timber walls, balconies, deep snow-loaded gable roofs, warm lit windows,
 * the lodge's masonry ground floor and the chapel's clock tower — plus the
 * simplified contact solids a plain chalet collides through. The typed
 * buildings' authored models are painted and batched in villageBatch.
 */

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
  return paintGeometry(g, color);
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
  return paintGeometry(g, color);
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
  const parts: THREE.BufferGeometry[] = [paintGeometry(roofSnow(w, rise, d, y, overhang), SNOW)];
  for (const side of [-1, 1]) {
    for (const [thick, color, lift] of [[0.25, FASCIA, -0.2]] as const) {
      const slab = new THREE.BoxGeometry(slabLen, thick, d + overhang * 2);
      slab.translate((side * slabLen) / 2, 0, 0);
      slab.rotateZ(side * -angle);
      slab.translate(0, y + rise + lift, 0);
      parts.push(paintGeometry(slab, color));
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

export function buildChalet(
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
    parts.push(paintGeometry(cap, SNOW));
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
    parts.push(paintGeometry(spire, new THREE.Color(0x4a3a30)));
    const spireSnow = new THREE.ConeGeometry(1.4, 3.2, 4);
    spireSnow.rotateY(Math.PI / 4);
    spireSnow.translate(0, towerH + 5.4, -d / 2 - 1.2);
    parts.push(paintGeometry(spireSnow, SNOW));
    const clock = new THREE.CylinderGeometry(0.9, 0.9, 0.15, 12);
    clock.rotateX(Math.PI / 2);
    clock.translate(0, towerH - 2, -d / 2 - 1.2 + 1.85);
    parts.push(paintGeometry(clock, new THREE.Color(0xf6f1e4)));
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

/** A plain procedural chalet: no generated model of its own (typed buildings
 *  and the lodge/chapel collide through their templates' solids instead). */
type PlainChaletSpec = Omit<ChaletSpec, 'type' | 'kind'>;

/** Contact solids for a plain procedural chalet: the same walls, roof
 *  planes, gable, deck and chimney the art draws — a dozen primitives,
 *  never the full artistic body (whose sculpted snow alone is thousands of
 *  triangles). Mirrors buildChalet's numbers. */
export function chaletContactParts(spec: PlainChaletSpec): THREE.BufferGeometry[] {
  const { width: w, depth: d } = spec;
  const floorH = chaletFloorH(spec);
  const wallH = spec.floors * floorH;
  const rise = w * 0.42;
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
    parts.push(paintGeometry(slab, STONE));
  }
  if (spec.floors >= 2) {
    parts.push(box(w * 0.9, 0.25, 1.4, 0, 1 + floorH * (spec.floors - 1), d / 2 + 0.7, STONE));
  }
  return parts;
}
