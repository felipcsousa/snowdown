import type { PinePeakMountain } from '../../../simulation/mountain/pinepeak/pinepeakMountain';
import type { PisteProfile } from '../../../simulation/mountain/pinepeak/pinepeakTerrain';
import { SHOULDER_RUN, jumpTailM } from '../../../simulation/mountain/pinepeak/pinepeakFeatures';
import { PISTES, VILLAGE } from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import type {
  KickerDefinition,
  KickerSize,
  PisteDifficulty,
} from '../../../simulation/mountain/MountainDefinition';
import { jibStation } from '../../../simulation/mountain/parkGeometry';

/**
 * Mountain language (P21) — WHERE every readable prop goes, as pure data.
 * The rules make the world legible at 80 km/h:
 *
 *   jumps     a size sign ~¾ of the approach out, flag pairs lining the
 *             approach (colour = size: S green, M blue, L black), flags on
 *             the lip corners, a rope line between the jump lane and the
 *             through-line, shaped snowbanks at the ramp foot;
 *   jibs      entry flags, a type sign, banks at the entry;
 *   park      a TERRAIN PARK gate over the park lane of Village Descent;
 *   pistes    a start gate + info board (name, difficulty, length, drop,
 *             gold target, PB) + timing hut at every start, trail markers
 *             along the edges, finish gates/arches with corral chutes;
 *   lifts     boarding / unloading signs at the stations.
 *
 * Pure (no three.js): unit-tested; the mesh module instantiates it.
 */

export type PropKind =
  | 'sign'
  | 'startBoard'
  | 'startGate'
  | 'finishArch'
  | 'barrier'
  | 'timingHut'
  | 'fence'
  | 'flag'
  | 'marker'
  | 'snowbank';

/** What a canvas face shows (the renderer paints it). */
export type FaceContent =
  | { kind: 'kicker'; size: KickerSize; deckM: number; landingM: number; speedKmh: number }
  | { kind: 'jib'; label: string }
  | { kind: 'park' }
  | {
      kind: 'start';
      pisteId: string;
      name: string;
      difficulty: PisteDifficulty;
      lengthM: number;
      dropM: number;
      avgDeg: number;
      goldSec: number;
      features: number;
    }
  | { kind: 'startBanner'; name: string; difficulty: PisteDifficulty }
  | { kind: 'finish'; label: string }
  | { kind: 'barrier' }
  | { kind: 'marker'; pisteId: string; number: number; difficulty: PisteDifficulty }
  | { kind: 'lift'; name: string; action: 'board' | 'unload'; lengthM: number; minutes: number };

export interface PropPlacement {
  kind: PropKind;
  x: number;
  z: number;
  /** Yaw (rad) of the template's +Z (its face) — faces the riders. */
  yaw: number;
  scale?: number;
  /** Tint (flag cloth), hex. */
  color?: number;
  /** Snowbank variant. */
  variant?: number;
  face?: FaceContent;
  /** Extra height over the snow (m). */
  lift?: number;
}

/** Park size colours (the international terrain-park convention). */
export const SIZE_COLOR: Record<KickerSize, number> = {
  S: 0x2fae4e,
  M: 0x1f6fe0,
  L: 0x16181c,
};

/** Speed the jump is shaped for (km/h) — the sign's recommendation. */
export const SIZE_SPEED_KMH: Record<KickerSize, number> = { S: 40, M: 47, L: 54 };

const TRAIL_MARKER_SPACING_M = 140;

/** Heading (rad) that faces a template's +Z toward riders coming along
 *  (dirX, dirZ): the face looks back uphill. */
function faceUphill(dirX: number, dirZ: number): number {
  return Math.atan2(-dirX, -dirZ);
}

function hash(n: number): number {
  const s = Math.sin(n * 91.345 + 17.1) * 43758.5453;
  return s - Math.floor(s);
}

function nearestSample(profile: PisteProfile, x: number, z: number): number {
  let best = 0;
  let bestD = Infinity;
  profile.samples.forEach((p, i) => {
    const d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

function frameAt(profile: PisteProfile, i: number) {
  const s = profile.samples;
  const a = s[Math.max(0, i - 2)]!;
  const b = s[Math.min(s.length - 1, i + 2)]!;
  const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const dirX = (b.x - a.x) / len;
  const dirZ = (b.z - a.z) / len;
  return { p: s[i]!, dirX, dirZ, nx: -dirZ, nz: dirX };
}

function kickerProps(
  k: KickerDefinition,
  profile: PisteProfile | undefined,
  out: PropPlacement[],
  id: number,
): void {
  const nx = -k.dirZ;
  const nz = k.dirX;
  const half = k.width / 2;
  const at = (along: number, across: number) => ({
    x: k.origin.x + k.dirX * along + nx * across,
    z: k.origin.z + k.dirZ * along + nz * across,
  });
  // Which side is the through-line (the piste centreline)?
  let inner = 1;
  if (profile) {
    const c = profile.samples[nearestSample(profile, k.origin.x, k.origin.z)]!;
    inner = Math.sign((c.x - k.origin.x) * nx + (c.z - k.origin.z) * nz) || 1;
  }
  const shoulder = Math.max(k.height, k.deckHeight) * SHOULDER_RUN;
  const color = SIZE_COLOR[k.size];
  const yaw = faceUphill(k.dirX, k.dirZ);
  // Size sign on the OUTER side, far enough out to read and set speed.
  const sign = at(-k.approachM * 0.75, -inner * (half + 5));
  out.push({
    kind: 'sign',
    ...sign,
    yaw,
    face: {
      kind: 'kicker',
      size: k.size,
      deckM: Math.round(k.deckLength),
      landingM: Math.round(k.landingLength),
      speedKmh: SIZE_SPEED_KMH[k.size],
    },
  });
  // Approach flags: pairs every 9 m, more of them the bigger the jump.
  const pairs = k.size === 'L' ? 4 : k.size === 'M' ? 3 : 2;
  for (let i = 0; i < pairs; i++) {
    const along = -6 - i * 9;
    for (const side of [-1, 1]) {
      out.push({ kind: 'flag', ...at(along, side * (half + 0.8)), yaw: yaw + side * 0.3, color });
    }
  }
  // Lip corners: flags where the shoulders meet the snow.
  for (const side of [-1, 1]) {
    out.push({ kind: 'flag', ...at(k.length - 0.5, side * (half + shoulder + 0.4)), yaw, color });
  }
  // Rope line between the jump lane and the through-line.
  const ropeOff = inner * (half * 1.15 + shoulder + 1.4);
  const ropeFrom = -Math.min(30, k.approachM * 0.4);
  const ropeTo = k.length + jumpTailM(k) + 4;
  for (let along = ropeFrom; along < ropeTo; along += 4) {
    out.push({
      kind: 'fence',
      ...at(along + 2, ropeOff),
      yaw: Math.atan2(k.dirX, k.dirZ) + Math.PI / 2,
    });
  }
  // Shaped snowbanks flanking the ramp foot and closing the landing.
  for (const side of [-1, 1]) {
    out.push({
      kind: 'snowbank',
      ...at(-1.5, side * (half + 2.2)),
      yaw: Math.atan2(k.dirX, k.dirZ) + Math.PI / 2 + hash(id * 7 + side) * 0.6,
      variant: Math.floor(hash(id * 3 + side) * 3),
      scale: 0.9 + hash(id + side) * 0.4,
    });
  }
  const end = at(k.length + jumpTailM(k) + 2, -inner * (half + 3));
  out.push({
    kind: 'snowbank',
    ...end,
    yaw: Math.atan2(k.dirX, k.dirZ),
    variant: 2,
    scale: 1.1,
  });
}

/** Every language prop for PinePeak (deterministic). */
export function placeMountainLanguage(mountain: PinePeakMountain): PropPlacement[] {
  const out: PropPlacement[] = [];
  const { definition, terrain } = mountain;
  const profiles = new Map(terrain.pisteProfiles.map((p) => [p.id, p] as const));
  const kickers = definition.kickers ?? [];
  const jibs = definition.jibs ?? [];

  kickers.forEach((k, i) => kickerProps(k, profiles.get(k.pisteId), out, i));

  // --- jibs ---------------------------------------------------------------
  jibs.forEach((j, i) => {
    const st = jibStation(j, j.a.x, j.a.z);
    const nx = -st.uz;
    const nz = st.ux;
    const yaw = faceUphill(st.ux, st.uz);
    const at = (along: number, across: number) => ({
      x: j.a.x + st.ux * along + nx * across,
      z: j.a.z + st.uz * along + nz * across,
    });
    for (const side of [-1, 1]) {
      out.push({ kind: 'flag', ...at(-4, side * 1.6), yaw, color: 0xf06a1f });
      out.push({
        kind: 'snowbank',
        ...at(-2.2, side * 2),
        yaw: Math.atan2(st.ux, st.uz) + Math.PI / 2,
        variant: (i + (side > 0 ? 1 : 0)) % 3,
        scale: 0.6,
      });
    }
    out.push({
      kind: 'sign',
      ...at(-22, 4.5),
      yaw,
      scale: 0.8,
      face: { kind: 'jib', label: j.kind === 'down' ? 'DOWN BOX' : 'BOX' },
    });
  });

  // --- terrain park gate ---------------------------------------------------
  const parkPiste = profiles.get('village-descent');
  const parkFeatures = [
    ...kickers.filter((k) => k.pisteId === 'village-descent').map((k) => k.origin),
    ...jibs.map((j) => j.a),
  ];
  if (parkPiste && parkFeatures.length > 0) {
    const first = Math.min(
      ...parkFeatures.map((f) => parkPiste.samples[nearestSample(parkPiste, f.x, f.z)]!.s),
    );
    const i = parkPiste.samples.findIndex((p) => p.s >= first - 55);
    const f = frameAt(parkPiste, Math.max(2, i));
    out.push({
      kind: 'startGate',
      x: f.p.x,
      z: f.p.z,
      yaw: faceUphill(f.dirX, f.dirZ),
      face: { kind: 'park' },
    });
  }

  // --- piste starts, trail markers ----------------------------------------
  PISTES.forEach((layout, index) => {
    const profile = profiles.get(layout.id);
    const piste = definition.pistes.find((p) => p.id === layout.id);
    if (!profile || !piste) return;
    const region = definition.regions.find((r) => r.id === piste.startRegionId);
    const samples = profile.samples;
    const first = samples[0]!;
    const last = samples[samples.length - 1]!;
    if (region) {
      const f = frameAt(profile, nearestSample(profile, region.position.x, region.position.z));
      const yaw = faceUphill(f.dirX, f.dirZ);
      out.push({
        kind: 'startGate',
        x: f.p.x,
        z: f.p.z,
        yaw,
        face: { kind: 'startBanner', name: layout.name, difficulty: layout.difficulty },
      });
      // The info board stands just before the gate, to the side.
      const side = profile.halfWidth * 0.55;
      const bx = f.p.x - f.dirX * 12 + f.nx * side;
      const bz = f.p.z - f.dirZ * 12 + f.nz * side;
      out.push({
        kind: 'startBoard',
        x: bx,
        z: bz,
        yaw,
        face: {
          kind: 'start',
          pisteId: layout.id,
          name: layout.name,
          difficulty: layout.difficulty,
          lengthM: last.s,
          dropM: first.y - last.y,
          avgDeg: (Math.atan((first.y - last.y) / Math.max(1, last.s)) * 180) / Math.PI,
          goldSec: layout.medals[0],
          features:
            kickers.filter((k) => k.pisteId === layout.id).length +
            (layout.id === 'village-descent' ? jibs.length : 0),
        },
      });
      const hx = f.p.x - f.dirX * 3 - f.nx * (side + 1);
      const hz = f.p.z - f.dirZ * 3 - f.nz * (side + 1);
      out.push({ kind: 'timingHut', x: hx, z: hz, yaw: yaw + Math.PI / 2 });
      // Corral: two short barrier runs funnel into the gate.
      for (const sgn of [-1, 1]) {
        for (let k = 0; k < 3; k++) {
          const along = -4 - k * 3.1;
          out.push({
            kind: 'barrier',
            x: f.p.x + f.dirX * along + f.nx * sgn * 6,
            z: f.p.z + f.dirZ * along + f.nz * sgn * 6,
            // Banner faces into the lane.
            yaw: Math.atan2(f.dirX, f.dirZ) + (Math.PI / 2) * sgn,
            face: { kind: 'barrier' },
          });
        }
      }
    }
    // Trail markers: alternating edges, numbered, facing uphill.
    let side = 1;
    for (let s = 90; s < last.s - 60; s += TRAIL_MARKER_SPACING_M) {
      const i = samples.findIndex((p) => p.s >= s);
      const f = frameAt(profile, i);
      const off = profile.halfWidth + 2.4;
      out.push({
        kind: 'marker',
        x: f.p.x + f.nx * off * side,
        z: f.p.z + f.nz * off * side,
        yaw: faceUphill(f.dirX, f.dirZ),
        face: {
          kind: 'marker',
          pisteId: layout.id,
          number: index + 1,
          difficulty: layout.difficulty,
        },
      });
      side = -side;
    }
  });

  // --- finishes ------------------------------------------------------------
  // Village: the big arch at the end of the chute, lined with a corral.
  const fx = VILLAGE.x;
  const fz = VILLAGE.z + VILLAGE.radius * 0.72;
  const archYaw = faceUphill(0, -1);
  out.push({
    kind: 'finishArch',
    x: fx,
    z: fz,
    yaw: archYaw,
    face: { kind: 'finish', label: 'CHEGADA · BASE VILLAGE' },
  });
  out.push({ kind: 'timingHut', x: fx + 10.5, z: fz - 3, yaw: archYaw - Math.PI / 2 });
  for (const sgn of [-1, 1]) {
    for (let k = 0; k < 9; k++) {
      out.push({
        kind: 'barrier',
        x: fx + sgn * 9,
        z: fz + 6 + k * 3.1,
        // Faces into the chute (template +Z → −sgn·x).
        yaw: (-sgn * Math.PI) / 2,
        face: { kind: 'barrier' },
      });
    }
    out.push({
      kind: 'snowbank',
      x: fx + sgn * 12,
      z: fz - 2,
      yaw: 0.4 * sgn,
      variant: 1,
      scale: 1.2,
    });
    out.push({ kind: 'flag', x: fx + sgn * 8.2, z: fz + 36, yaw: archYaw, color: 0xf06a1f });
  }
  // Lift-base finishes: a timing gate reading CHEGADA.
  for (const [regionId, label] of [
    ['finish-pine-base', 'CHEGADA · PINE BASE'],
    ['finish-ridge-base', 'CHEGADA · RIDGE BASE'],
  ] as const) {
    const region = definition.regions.find((r) => r.id === regionId);
    if (!region) continue;
    const endsHere = terrain.pisteProfiles
      .map((p) => ({
        p,
        d: Math.hypot(
          p.samples.at(-1)!.x - region.position.x,
          p.samples.at(-1)!.z - region.position.z,
        ),
      }))
      .sort((a, b) => a.d - b.d)[0];
    if (!endsHere) continue;
    const prof = endsHere.p;
    const f = frameAt(prof, Math.max(2, prof.samples.length - 8));
    out.push({
      kind: 'startGate',
      x: f.p.x,
      z: f.p.z,
      yaw: faceUphill(f.dirX, f.dirZ),
      face: { kind: 'finish', label },
    });
  }

  // --- lift signs ----------------------------------------------------------
  for (const lift of definition.lifts) {
    const a = lift.path[0]!;
    const b = lift.path[lift.path.length - 1]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const ux = (b.x - a.x) / len;
    const uz = (b.z - a.z) / len;
    let lengthM = 0;
    for (let i = 1; i < lift.path.length; i++) {
      const p = lift.path[i - 1]!;
      const q = lift.path[i]!;
      lengthM += Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
    }
    const minutes = lengthM / lift.speedMetersPerSecond / 60;
    // Beside the loading lane, facing the queue (downhill of the station).
    out.push({
      kind: 'sign',
      x: a.x - ux * 16 - uz * 9,
      z: a.z - uz * 16 + ux * 9,
      yaw: Math.atan2(-ux, -uz),
      face: { kind: 'lift', name: lift.name, action: 'board', lengthM, minutes },
    });
    out.push({
      kind: 'sign',
      x: b.x + ux * 14 + uz * 8,
      z: b.z + uz * 14 - ux * 8,
      yaw: Math.atan2(-ux, -uz) + Math.PI,
      face: { kind: 'lift', name: lift.name, action: 'unload', lengthM, minutes },
    });
  }
  return out;
}
