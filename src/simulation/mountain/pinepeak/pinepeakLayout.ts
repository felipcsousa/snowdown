import type { PisteDifficulty } from '../MountainDefinition';

/**
 * PinePeak Mountain Resort — authored layout, traced from the trail-map
 * reference (1448×1086 px illustration). Every point is written in MAP
 * pixels and converted by `px()`, so the data stays comparable to the map:
 *
 *   world x = (px − 730) · 2.4 m      (east → +X)
 *   world z = (450 − py) · 2.4 m      (north / uphill → +Z)
 *
 * Downhill is −Z (project convention): summit north, Base Village south.
 */
export const MAP_SCALE_M = 2.4;

export interface XZ {
  x: number;
  z: number;
}

export function px(mapX: number, mapY: number): XZ {
  return { x: (mapX - 730) * MAP_SCALE_M, z: (450 - mapY) * MAP_SCALE_M };
}

/** Playable heightfield extents (m). Walls rise before the edges. */
export const CORE_BOUNDS = { minX: -1500, maxX: 1500, minZ: -1300, maxZ: 1150 } as const;

export const SUMMIT_Y = 640;
export const VILLAGE_Y = 2;
export const LAKE_Y = 30;

export const SUMMIT_PLAZA: XZ & { radius: number } = { x: 4, z: 864, radius: 20 };
export const VILLAGE: XZ & { radius: number } = { x: 30, z: -950, radius: 185 };
export const LAKE: XZ & { rx: number; rz: number } = { x: -1010, z: -720, rx: 225, rz: 160 };

export type AnchorId =
  'summit' | 'village' | 'pine-base' | 'pine-top' | 'ridge-base' | 'ridge-top' | 'express-base';

/** Flat pads (stations, plazas). Height null = derived from the base terrain. */
export interface AnchorLayout extends XZ {
  id: AnchorId;
  radius: number;
  fixedY: number | null;
  /** Blend width back to the natural terrain (m). */
  falloff?: number;
}

export const ANCHORS: AnchorLayout[] = [
  { id: 'summit', ...SUMMIT_PLAZA, fixedY: SUMMIT_Y, falloff: 28 },
  { id: 'village', x: VILLAGE.x, z: VILLAGE.z, radius: VILLAGE.radius, fixedY: VILLAGE_Y },
  { id: 'pine-base', ...px(352, 566), radius: 34, fixedY: null },
  { id: 'pine-top', ...px(512, 190), radius: 26, fixedY: null },
  { id: 'ridge-base', ...px(1128, 548), radius: 34, fixedY: null },
  { id: 'ridge-top', ...px(900, 178), radius: 26, fixedY: null },
  { id: 'express-base', x: 150, z: -790, radius: 30, fixedY: VILLAGE_Y },
];

export interface PisteLayout {
  id: string;
  name: string;
  difficulty: PisteDifficulty;
  /** Groomed corridor full width (m). */
  width: number;
  /** Control points (world XZ), top → bottom. */
  points: XZ[];
  /** Anchor the piste starts / ends on (pins the groomed profile height). */
  from: AnchorId;
  to: AnchorId;
  /** Medal targets (s): gold / silver / bronze. */
  medals: [number, number, number];
}

export const PISTES: PisteLayout[] = [
  {
    id: 'summit-line',
    name: 'Summit Line',
    difficulty: 'red',
    width: 46,
    from: 'summit',
    to: 'village',
    medals: [66, 78, 98],
    points: [
      { x: -6, z: 845 },
      { x: -24, z: 812 },
      px(722, 150),
      px(700, 205),
      px(668, 262),
      px(662, 320),
      px(690, 372),
      px(718, 425),
      px(716, 480),
      px(688, 540),
      px(676, 600),
      px(700, 660),
      px(722, 715),
      { x: 10, z: -790 },
      { x: 12, z: -850 },
    ],
  },
  {
    id: 'pine-traverse',
    name: 'Pine Traverse',
    difficulty: 'blue',
    width: 50,
    from: 'summit',
    to: 'pine-base',
    medals: [76, 88, 108],
    points: [
      { x: -16, z: 855 },
      { x: -66, z: 832 },
      px(652, 118),
      px(610, 150),
      px(572, 200),
      px(558, 256),
      px(561, 310),
      px(555, 362),
      px(522, 415),
      px(468, 462),
      px(428, 510),
      px(398, 548),
      px(368, 562),
    ],
  },
  {
    id: 'ridge-run',
    name: 'Ridge Run',
    difficulty: 'black',
    width: 38,
    from: 'summit',
    to: 'ridge-base',
    medals: [58, 70, 90],
    points: [
      { x: 19, z: 848 },
      { x: 44, z: 822 },
      px(790, 118),
      px(830, 150),
      px(852, 198),
      px(872, 248),
      px(918, 292),
      px(950, 340),
      px(948, 390),
      px(972, 430),
      px(1020, 462),
      px(1076, 500),
      px(1108, 536),
    ],
  },
  {
    id: 'lake-route',
    name: 'Lake Route',
    difficulty: 'green',
    width: 42,
    from: 'pine-base',
    to: 'village',
    medals: [63, 72, 90],
    points: [
      px(372, 582),
      px(420, 612),
      px(470, 640),
      px(520, 672),
      px(566, 710),
      px(600, 752),
      px(632, 792),
      { x: -150, z: -880 },
    ],
  },
  {
    id: 'village-descent',
    name: 'Village Descent',
    difficulty: 'orange',
    width: 44,
    from: 'ridge-base',
    to: 'village',
    medals: [56, 66, 86],
    points: [
      px(1118, 568),
      px(1102, 612),
      px(1076, 656),
      px(1036, 700),
      px(986, 740),
      px(930, 772),
      px(872, 800),
      { x: 210, z: -890 },
    ],
  },
];

export interface LiftLayout {
  id: string;
  name: string;
  bottom: AnchorId;
  top: AnchorId | 'summit-station';
  /** Top station XZ (the cable's upper end). */
  topStation: XZ;
  /** Boarding pad XZ (the cable's lower end). */
  bottomStation: XZ;
  /** Where the rider is released after the ride; faces `toward`. */
  exit: XZ & { toward: XZ };
  speedMs: number;
}

const PINE_BASE = ANCHORS.find((a) => a.id === 'pine-base')!;
const PINE_TOP = ANCHORS.find((a) => a.id === 'pine-top')!;
const RIDGE_BASE = ANCHORS.find((a) => a.id === 'ridge-base')!;
const RIDGE_TOP = ANCHORS.find((a) => a.id === 'ridge-top')!;
const EXPRESS_BASE = ANCHORS.find((a) => a.id === 'express-base')!;

export const LIFTS: LiftLayout[] = [
  {
    id: 'summit-express',
    name: 'Summit Express',
    bottom: 'express-base',
    top: 'summit-station',
    bottomStation: { x: EXPRESS_BASE.x, z: EXPRESS_BASE.z },
    topStation: { x: 8, z: 848 },
    // Released at the plaza lip: every summit piste is downhill from here.
    exit: { x: -15, z: 828, toward: { x: -22, z: 812 } },
    // P17: real detachable-quad line speed (was 12 — chairs read as rockets);
    // G (4×) and H (skip) stay for players who want to be up faster.
    speedMs: 6,
  },
  {
    id: 'pine-lift',
    name: 'Pine Lift',
    bottom: 'pine-base',
    top: 'pine-top',
    bottomStation: { x: PINE_BASE.x - 10, z: PINE_BASE.z - 6 },
    topStation: { x: PINE_TOP.x, z: PINE_TOP.z },
    // On the cat-track, past the flat pad: gravity takes the rider.
    exit: { ...px(537, 206), toward: px(556, 222) },
    speedMs: 5,
  },
  {
    id: 'ridge-lift',
    name: 'Ridge Lift',
    bottom: 'ridge-base',
    top: 'ridge-top',
    bottomStation: { x: RIDGE_BASE.x + 12, z: RIDGE_BASE.z - 4 },
    topStation: { x: RIDGE_TOP.x, z: RIDGE_TOP.z },
    exit: { ...px(879, 199), toward: px(866, 216) },
    speedMs: 5,
  },
];

/** Groomed cat-tracks (not semantic pistes): lift exits → piste, plazas. */
export interface ConnectorLayout {
  from: AnchorId;
  width: number;
  points: XZ[];
}

export const CONNECTORS: ConnectorLayout[] = [
  { from: 'pine-top', width: 26, points: [px(512, 190), px(536, 205), px(560, 225)] },
  { from: 'ridge-top', width: 26, points: [px(900, 178), px(880, 198), px(862, 222)] },
];
