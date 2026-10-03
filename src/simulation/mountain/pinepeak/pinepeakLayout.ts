import type { PisteDifficulty } from '../MountainDefinition';
import {
  LIFT_CABLE_GAP_M,
  LIFT_HUB_AHEAD_M,
  LIFT_STATION_HUB_BACK_M,
  liftFrame,
  type ReturnSide,
} from '../LiftLoop';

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
/** Higher starting shoulder, clear of the Summit Express unloading apron. */
export const SUMMIT_LAUNCH_POINTS: XZ[] = [
  { x: -24, z: 870 },
  { x: -28, z: 850 },
  { x: -21.8, z: 822.2 },
];
export const VILLAGE: XZ & { radius: number } = { x: 30, z: -950, radius: 185 };
/** Z of the finish arch on the village chute — the one anchor the arch, the
 *  corral, the beacon avenue and the crowd routes all line up on. */
export const VILLAGE_ARCH_Z = VILLAGE.z + VILLAGE.radius * 0.72;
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
  /**
   * Medal targets (s): gold / silver / bronze, from the two autopilots of
   * tools/pinepeak/flow.ts (rerun it after any change to a piste or to the
   * board): bronze = the cautious bot + 8% (a clean run with one mistake),
   * silver = halfway between the two bots, gold = the fast bot (RIDE_FAST=1,
   * tucked, 1.5× cruise) − 3%.
   */
  medals: [number, number, number];
  /**
   * Trick points in one run for the style stamp (blank = no style stamp on
   * this piste): the park line asks for a real session, the others for one
   * good jump.
   */
  styleTarget?: number;
}

export const PISTES: PisteLayout[] = [
  {
    id: 'summit-line',
    name: 'Summit Line',
    difficulty: 'red',
    width: 46,
    from: 'summit',
    to: 'village',
    medals: [68, 81, 100],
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
    medals: [75, 89, 109],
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
    medals: [58, 70, 87],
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
    medals: [52, 62, 76],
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
    medals: [54, 67, 83],
    styleTarget: 3000,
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

export interface LiftExitChoiceLayout {
  pisteId: string;
  /** Points passed between the chute's mouth and the release point. */
  via?: XZ[];
  release: XZ;
  toward: XZ;
}

export interface LiftLayout {
  id: string;
  name: string;
  bottom: AnchorId;
  top: AnchorId | 'summit-station';
  /** Top station XZ (the cable's upper end). */
  topStation: XZ;
  /** Boarding pad XZ (the cable's lower end). */
  bottomStation: XZ;
  /**
   * Side of the line the return rope runs (+1 left of travel, −1 right). The
   * rider loads and unloads on the OTHER side, so it is authored where the
   * cat-track / queue lie (see liftUnloadPlan).
   */
  returnSide: ReturnSide;
  /** Where the unload ramp leads (the cat-track); the exit itself is derived
   *  from the top station (liftUnloadPlan). */
  exit: {
    toward: XZ;
    /** Pistes a rider may pick while getting off, by the side they lie on:
     *  where they are released (clear of the station and of any rise in the
     *  way) and the point they are sent toward. */
    choices?: { left?: LiftExitChoiceLayout; right?: LiftExitChoiceLayout };
  };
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
    returnSide: -1,
    // Released beside the plaza lip: every summit piste is downhill from here.
    // Straight ahead is the Summit Line; the other two summit pistes open to
    // either side and are picked by leaning that way while getting off.
    exit: {
      toward: { x: -22, z: 812 },
      choices: {
        // West: the Pine Traverse leaves from the plaza itself, a metre
        // above the chute (below it, the Summit Line's roll-off is a trough
        // with a bank to climb). Released past the summit launch lane's
        // shoulder (SUMMIT_LAUNCH_POINTS), which rises across the way: from
        // there it is the piste's own first metres, all downhill.
        left: {
          pisteId: 'pine-traverse',
          release: { x: -33, z: 845 },
          toward: { x: -55, z: 836.5 },
        },
        // East: south of the station, then under the line to the Ridge Run.
        // Out past the chute's rail and the operator's hut first.
        right: {
          pisteId: 'ridge-run',
          via: [
            { x: -2.5, z: 848.8 },
            { x: -1.9, z: 841.8 },
          ],
          release: { x: 5, z: 837 },
          toward: { x: 45, z: 826 },
        },
      },
    },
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
    returnSide: 1,
    // Down the unload ramp onto the cat-track: gravity takes the rider.
    exit: { toward: px(524, 214) },
    speedMs: 5,
  },
  {
    id: 'ridge-lift',
    name: 'Ridge Lift',
    bottom: 'ridge-base',
    top: 'ridge-top',
    bottomStation: { x: RIDGE_BASE.x + 12, z: RIDGE_BASE.z - 4 },
    topStation: { x: RIDGE_TOP.x, z: RIDGE_TOP.z },
    returnSide: -1,
    exit: { toward: px(866, 216) },
    speedMs: 5,
  },
];

/**
 * Where a lift terminal stands (tools/blender/lift_station.py): its footprint
 * centre sits this far from the loading point, behind it, on the centre line
 * between the two cables — DERIVED from the placement contract in LiftLoop
 * (hub ahead of the loading point, hub beyond the footprint centre), never a
 * literal. The terrain bake flattens a pad under it and the render side
 * (pinepeakStations.ts) places the template on the same spot.
 */
export const STATION_CENTRE_BEHIND_LOAD_M = LIFT_HUB_AHEAD_M - LIFT_STATION_HUB_BACK_M;

/**
 * The compacted pad under a terminal, template frame (Blender: x across, y
 * toward the line): x0..x1 × y0..y1 with rounded corners of radius `r`
 * (lift_station.pad_bounds). The terrain is flat inside it and blends back
 * outside; the model's pad lip and snowbanks fade to nothing at its edge.
 */
export interface StationPadBounds {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  r: number;
}
export const STATION_PAD_BOUNDS: Record<'base' | 'top', StationPadBounds> = {
  base: { x0: -10.5, x1: 7.0, y0: -12.4, y1: 11.3, r: 5.5 },
  top: { x0: -8.0, x1: 10.5, y0: -12.4, y1: 10.7, r: 3.0 },
};

/** Template frame of a station in the world: origin (footprint centre), and
 *  the world XZ directions of template +X (across) and +Y (toward the line).
 *  A return rope on the right (returnSide −1) mirrors +X. */
export interface StationFrame {
  origin: XZ;
  ax: XZ;
  ay: XZ;
  /** Nose direction is the line direction reversed at the top. */
  isTop: boolean;
}

export function liftStationFrame(lift: LiftLayout, isTop: boolean): StationFrame {
  const { ux, uz } = liftFrame(lift.bottomStation, lift.topStation, lift.returnSide);
  // faceYaw = yaw (top) / yaw + π (bottom): sin, cos of it.
  const s = isTop ? ux : -ux;
  const c = isTop ? uz : -uz;
  const m = lift.returnSide;
  const centres = liftStationCentres(lift);
  return {
    origin: isTop ? centres.top : centres.bottom,
    ax: { x: m * c, z: -m * s },
    ay: { x: -s, z: -c },
    isTop,
  };
}

/** Template-frame point → world XZ. */
export function stationToWorld(f: StationFrame, bx: number, by: number): XZ {
  return { x: f.origin.x + f.ax.x * bx + f.ay.x * by, z: f.origin.z + f.ax.z * bx + f.ay.z * by };
}

/** The player's way into a lift's base station, in world XZ. */
export function liftPriorityLane(lift: LiftLayout): { zone: XZ; radius: number; via: XZ[] } {
  const frame = liftStationFrame(lift, false);
  return {
    zone: stationToWorld(frame, PRIORITY_LANE.zone[0], PRIORITY_LANE.zone[1]),
    radius: PRIORITY_LANE.radiusM,
    via: PRIORITY_LANE.via.map(([bx, by]) => stationToWorld(frame, bx, by)),
  };
}

/** The way from a lift's unloading point out through its chute (world XZ),
 *  short of the exit itself. */
export function liftUnloadVia(lift: LiftLayout): XZ[] {
  const frame = liftStationFrame(lift, true);
  return UNLOAD_CHUTE.slice(1, -1).map(([bx, by]) => stationToWorld(frame, bx, by));
}

/** World XZ → template frame (x across, y toward the line). */
export function worldToStation(f: StationFrame, x: number, z: number): { x: number; y: number } {
  const dx = x - f.origin.x;
  const dz = z - f.origin.z;
  return { x: dx * f.ax.x + dz * f.ax.z, y: dx * f.ay.x + dz * f.ay.z };
}

/** Signed distance (m, < 0 inside) from a template-frame point to a pad. */
export function padSignedDistance(pad: StationPadBounds, bx: number, by: number): number {
  const hx = (pad.x1 - pad.x0) / 2;
  const hy = (pad.y1 - pad.y0) / 2;
  const qx = Math.abs(bx - (pad.x0 + pad.x1) / 2) - (hx - pad.r);
  const qy = Math.abs(by - (pad.y0 + pad.y1) / 2) - (hy - pad.r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - pad.r;
}

/**
 * Footprint centre (XZ) of ONE terminal: half a cable gap toward the return
 * rope — the centre line between both cables — and
 * `STATION_CENTRE_BEHIND_LOAD_M` beyond the loading point at the top /
 * behind it at the bottom. The canonical placement primitive: the terrain
 * bake pads (liftStationCentres below) and the render placement
 * (pinepeakStations.liftStationPlacements) both build on it.
 */
export function liftStationCentre(
  bottom: XZ,
  top: XZ,
  side: ReturnSide,
  isTop: boolean,
  cableGapM = LIFT_CABLE_GAP_M,
): XZ {
  const { ux, uz, lx, lz } = liftFrame(bottom, top, side);
  const load = isTop ? top : bottom;
  const k = isTop ? STATION_CENTRE_BEHIND_LOAD_M : -STATION_CENTRE_BEHIND_LOAD_M;
  return {
    x: load.x + lx * cableGapM * 0.5 + ux * k,
    z: load.z + lz * cableGapM * 0.5 + uz * k,
  };
}

export function liftStationCentres(
  lift: LiftLayout,
  cableGapM = LIFT_CABLE_GAP_M,
): { bottom: XZ; top: XZ } {
  return {
    bottom: liftStationCentre(
      lift.bottomStation,
      lift.topStation,
      lift.returnSide,
      false,
      cableGapM,
    ),
    top: liftStationCentre(lift.bottomStation, lift.topStation, lift.returnSide, true, cableGapM),
  };
}

/** A lift of the authored layout by id — throws on a typo instead of
 *  returning undefined (a mistyped id is a layout bug, not a missing lift). */
export function liftById(id: string): LiftLayout {
  const lift = LIFTS.find((l) => l.id === id);
  if (!lift) throw new Error(`pinepeakLayout: lift desconhecida "${id}"`);
  return lift;
}

/** Boarding gate: a small zone on the up lane just before the loading point
 *  (the loading carpet of the base station is 5 m long, lane-wide). */
export const LOADING_GATE = { length: 4, width: 3 } as const;
/**
 * Unload chute (lift_station TOP): rubber ramp beside the arriving lane, then
 * guide rails leaving toward the unload side, mouth centred 4.7 m past the
 * unloading point toward the station and 7.4 m out from the up lane.
 * `RAMP_START` is the chute mouth (the terrain grade starts there); the
 * exit lies a little way down the ramp.
 */
export const UNLOAD_RAMP_START_OUT_M = 7.4;
export const UNLOAD_EXIT_OUT_M = 8.9;
export const UNLOAD_CHUTE_ALONG_M = 4.7;

/**
 * The BASE station's queue fences, template frame (x across, +y toward the
 * line). This mirrors the authored template — tools/blender/lift_station.py,
 * ground(): CX0/CX1, CY0/CY1, `ent` and the pen runs — and is the ONE source
 * for everything built on that geometry: the fence colliders
 * (pinepeakStations.QUEUE_FENCES), the pen-gate cut out of the station GLB
 * (stationGate), the crowd keep-out and the crowd's way through the maze
 * (pinepeakWorld, pinepeakNodes) and the loop tests. The player's gate span
 * is a runtime cut, not template geometry, so it lives next door:
 * PRIORITY_LANE.gate.
 */
export const STATION_QUEUE_FENCES = {
  /** The queue maze: the switchback box between the outer (queue-side) wall
   *  x0 and the lane-side wall x1, from the entry edge y0 up to the
   *  turnstile row y1 (the pen's fence carries on from there). */
  maze: { x0: -10.2, x1: -4.9, y0: -7.6, y1: 3.4 },
  /** The maze's bottom wall runs from this x to maze.x1: the entry portal
   *  opens between maze.x0 and it (lift_station.py `ent`). */
  entryWallX: -8.6,
  /** The pen's outer fence stands on the maze's outer wall (maze.x0) and
   *  climbs from the turnstile row up to the hut rail at this y, with the
   *  player's gate cut in (PRIORITY_LANE.gate). */
  penTopY: 8.0,
  /** Rails along the pen's head (y = penTopY): the hut-side rail ends at
   *  the operator's cabin; the short rail closes the loading side. */
  hutRailX1: -8.3,
  penHeadRail: { x0: -5.7, x1: -3.95 },
  /** The fence between the queue and the lane (on maze.x1) tops out here:
   *  the lane is entered only past its end. */
  laneFenceTopY: 5.2,
  /** Outside wall of the player's lane: nobody stands between this x and
   *  the pen's outer fence (maze.x0). */
  laneWallX: -12.6,
} as const;

/**
 * The rider's way into a base station, template frame (x across, +y toward
 * the line; tools/blender/lift_station.py): the queue maze is the crowd's —
 * the player takes the side gate. They stop in `zone`, beside the maze's
 * outer wall, and are carried up the outside of it, through the gate in the
 * pen's fence, across the pen and onto the loading carpet.
 */
export const PRIORITY_LANE = {
  zone: [-12.4, -3.2],
  radiusM: 2.1,
  /** Where the gate is cut in the pen's outer fence: its x IS the fence
   *  (STATION_QUEUE_FENCES.maze.x0), plus the open y span. */
  gate: { x: STATION_QUEUE_FENCES.maze.x0, y0: 4.0, y1: 5.6 },
  via: [
    [-11.1, -3.0],
    [-11.1, 4.6],
    [-10.2, 4.8],
    [-7.6, 5.1],
    [-5.3, 7.0],
    [-3.7, 7.5],
  ],
} as const;

/**
 * Off the chair and out of a top station, template frame (lift_station.py,
 * TOP variant): from the unloading point along the arriving lane, out between
 * the chute rails (the +X column at y = 1.8 is left out for it) to the exit.
 */
export const UNLOAD_CHUTE: ReadonlyArray<readonly [number, number]> = [
  [2.6, 7.7],
  [3.0, 5.0],
  [5.4, 3.7],
  [10.0, 3.0],
  [11.5, 3.0],
];

export interface LiftLoadingPlan {
  /** Loading point of the up rope (the cable's lower end). */
  load: XZ;
  /** Gate centre and axes (`along` = toward the line, `out` = queue side). */
  gate: XZ;
  along: XZ;
  out: XZ;
}

/**
 * Where riders board: the up lane's loading point, entered from the queue
 * side (away from the return rope). The gate stretches `LOADING_GATE.length`
 * metres back from the loading point, under the terminal's lane.
 */
export function liftLoadingPlan(lift: LiftLayout): LiftLoadingPlan {
  const { ux, uz, lx, lz } = liftFrame(lift.bottomStation, lift.topStation, lift.returnSide);
  const half = LOADING_GATE.length / 2;
  return {
    load: { x: lift.bottomStation.x, z: lift.bottomStation.z },
    gate: { x: lift.bottomStation.x - ux * half, z: lift.bottomStation.z - uz * half },
    along: { x: ux, z: uz },
    out: { x: -lx, z: -lz },
  };
}

export interface LiftUnloadPlan {
  /** Unloading point of the arriving lane (the cable's upper end). */
  unload: XZ;
  /** Unit vector away from the return rope (the unload side). */
  outward: XZ;
  /** Where the ramp starts (on the apron, beside the lane). */
  rampStart: XZ;
  /** Where the rider is released, a little way down the ramp. */
  exit: XZ;
  /** Unit heading of the ramp / the push: toward the cat-track, never back
   *  at the station or the return rope. */
  heading: XZ;
}

/** Minimum share of the heading that points away from the return rope. */
export const UNLOAD_MIN_OUTWARD = 0.5;

export function liftUnloadPlan(lift: LiftLayout): LiftUnloadPlan {
  const { ux, uz, lx, lz } = liftFrame(lift.bottomStation, lift.topStation, lift.returnSide);
  const outward = { x: -lx, z: -lz };
  const unload = { x: lift.topStation.x, z: lift.topStation.z };
  // Out from the arriving lane, and along the line toward the station (the
  // chute mouth is level with the middle of the unloading carpet, not the
  // unloading line).
  const at = (m: number): XZ => ({
    x: unload.x + outward.x * m + ux * UNLOAD_CHUTE_ALONG_M,
    z: unload.z + outward.z * m + uz * UNLOAD_CHUTE_ALONG_M,
  });
  const exit = at(UNLOAD_EXIT_OUT_M);
  let hx = lift.exit.toward.x - exit.x;
  let hz = lift.exit.toward.z - exit.z;
  const hl = Math.hypot(hx, hz) || 1;
  hx /= hl;
  hz /= hl;
  if (hx * outward.x + hz * outward.z < UNLOAD_MIN_OUTWARD) {
    hx = outward.x;
    hz = outward.z;
  }
  return {
    unload,
    outward,
    rampStart: at(UNLOAD_RAMP_START_OUT_M),
    exit,
    heading: { x: hx, z: hz },
  };
}

/** Groomed cat-tracks (not semantic pistes): lift exits → piste, plazas. */
export interface ConnectorLayout {
  from: AnchorId;
  width: number;
  points: XZ[];
}

export const CONNECTORS: ConnectorLayout[] = [
  // The Pine Traverse passes ABOVE this station (the pad sits some 20 m
  // under the piste beside it), so the track cannot cut straight across: it
  // runs down the valley west of the piste, clear of its shoulder, and
  // merges where the piste has come down to meet it. It ends ON THE EDGE of
  // the piste, not on its centre line: a track that crosses the corridor
  // diagonally enters it well uphill of its last point, below the piste's
  // own surface there.
  {
    from: 'pine-top',
    width: 26,
    points: [px(512, 190), px(524, 214), px(526, 240), px(530, 262), px(538, 280), px(548, 294)],
  },
  { from: 'ridge-top', width: 26, points: [px(900, 178), px(880, 198), px(862, 222)] },
];
