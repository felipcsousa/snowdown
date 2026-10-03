import * as THREE from 'three';
import { HORIZON_COLOR, MID_COLOR, SUN_DIR, ZENITH_COLOR } from './SkyDome';
import type { GradeTone } from './PostFX';

/**
 * Time of day (presentation only): one preset recolours the sky dome, the
 * sun (direction, colour, strength), the hemisphere fill, the fog and the
 * exposure together, so every layer agrees on where the light comes from.
 * `day` is the audited look; `golden` / `morning` are the key-art variants.
 * Pick with the URL hash (#golden, #morning) or cycle in game with `T`.
 */

export type TimeOfDayId = 'day' | 'golden' | 'morning';

export interface TimeOfDay {
  id: TimeOfDayId;
  label: string;
  sunDir: THREE.Vector3;
  sunColor: number;
  /** × the mountain profile's sun intensity. */
  sunScale: number;
  zenith: number;
  mid: number;
  horizon: number;
  hemiSky: number;
  hemiGround: number;
  /** × the profile's hemisphere intensity. */
  hemiScale: number;
  /** × the profile's exposure. */
  exposureScale: number;
  /** 0..1: how much of the sun's disc and glow shows through the sky. */
  sunGlow: number;
  /** Split toning of the graded image (PostFX): shade and light multipliers. */
  grade: GradeTone;
}

export const TIMES_OF_DAY: readonly TimeOfDay[] = [
  {
    id: 'day',
    label: 'Dia',
    sunDir: SUN_DIR.clone(),
    sunColor: 0xfffaf2,
    sunScale: 1,
    zenith: ZENITH_COLOR.getHex(),
    mid: MID_COLOR.getHex(),
    horizon: HORIZON_COLOR.getHex(),
    hemiSky: 0xc4ddff,
    hemiGround: 0xa9c6ea,
    hemiScale: 1,
    exposureScale: 1,
    sunGlow: 1,
    // Clean alpine noon: a breath of blue in the shade, barely warm light.
    grade: { shadow: [0.95, 0.99, 1.06], highlight: [1.03, 1.01, 0.97] },
  },
  {
    // Low western sun: long raking shadows, warm light, rose horizon, the
    // shade side goes deep blue — the classic resort poster.
    id: 'golden',
    label: 'Fim de tarde',
    sunDir: new THREE.Vector3(-0.78, 0.2, -0.59).normalize(),
    sunColor: 0xffc58a,
    sunScale: 0.95,
    zenith: 0x2f5fb8,
    mid: 0x7d9fd8,
    horizon: 0xf2c1a4,
    hemiSky: 0x9fb7ea,
    // Bounce stays cool: a warm ground term multiplied by the snow's blue
    // shade tint turned every shadow magenta.
    hemiGround: 0xa3a6c6,
    hemiScale: 0.8,
    exposureScale: 1.05,
    sunGlow: 1,
    // The poster: deep blue shade against amber light.
    grade: { shadow: [0.88, 0.95, 1.14], highlight: [1.1, 1.0, 0.86] },
  },
  {
    // Crisp early morning from the east: cool fill, pale lemon sun.
    id: 'morning',
    label: 'Manhã',
    sunDir: new THREE.Vector3(0.7, 0.3, -0.65).normalize(),
    sunColor: 0xfff0d2,
    sunScale: 0.9,
    zenith: 0x3a7fd9,
    mid: 0x86b4ee,
    horizon: 0xd8e6f5,
    hemiSky: 0xbcd6ff,
    hemiGround: 0xa6bfe0,
    hemiScale: 0.95,
    exposureScale: 1.02,
    sunGlow: 1,
    // Cold and crisp, a lemon edge on the light.
    grade: { shadow: [0.93, 0.99, 1.08], highlight: [1.03, 1.03, 0.95] },
  },
];

/**
 * Shared sun-direction uniform: materials that need the sun (snow glints)
 * hold THIS object, so a time-of-day switch reaches them without a rebuild.
 */
export const SUN_UNIFORM = { value: SUN_DIR.clone() };

/**
 * Multiplier for sun-facing snow: the preset's sun colour leaning warm, with
 * a gain that grows as the sun drops (grazing light lands weaker on the
 * terrain, so a low sun must be pushed to keep the lit facets readable).
 */
export const SUN_TINT_UNIFORM = { value: new THREE.Color(1.0, 0.95, 0.88) };
const WARM = new THREE.Color(1.0, 0.88, 0.72);

/** Recomputes the shared snow sun tint for a preset (Renderer.setTimeOfDay). */
export function applySunTint(tod: TimeOfDay): void {
  const gain = 1 + 0.9 * THREE.MathUtils.smoothstep(0.52 - tod.sunDir.y, 0, 0.32);
  SUN_TINT_UNIFORM.value.setHex(tod.sunColor).lerp(WARM, 0.55).multiplyScalar(gain);
}

export function timeOfDayById(id: string | null | undefined): TimeOfDay {
  return TIMES_OF_DAY.find((t) => t.id === id) ?? TIMES_OF_DAY[0]!;
}

/** `#golden` / `#morning` anywhere in the hash; default day. */
export function timeOfDayFromHash(hash: string): TimeOfDay {
  for (const t of TIMES_OF_DAY) if (hash.includes(t.id)) return t;
  return TIMES_OF_DAY[0]!;
}

export function nextTimeOfDay(current: TimeOfDayId): TimeOfDay {
  const i = TIMES_OF_DAY.findIndex((t) => t.id === current);
  return TIMES_OF_DAY[(i + 1) % TIMES_OF_DAY.length]!;
}

const scratchA = new THREE.Color();
const scratchB = new THREE.Color();

function mixHex(a: number, b: number, t: number): number {
  return scratchA.setHex(a).lerp(scratchB.setHex(b), t).getHex();
}

function mixNumber(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mixTriple(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number,
): [number, number, number] {
  return [mixNumber(a[0], b[0], t), mixNumber(a[1], b[1], t), mixNumber(a[2], b[2], t)];
}

/** The light `t` (0..1) of the way from preset `a` to preset `b`. */
export function blendTimeOfDay(a: TimeOfDay, b: TimeOfDay, t: number): TimeOfDay {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const near = t < 0.5 ? a : b;
  return {
    id: near.id,
    label: near.label,
    sunDir: a.sunDir.clone().lerp(b.sunDir, t).normalize(),
    sunColor: mixHex(a.sunColor, b.sunColor, t),
    sunScale: mixNumber(a.sunScale, b.sunScale, t),
    zenith: mixHex(a.zenith, b.zenith, t),
    mid: mixHex(a.mid, b.mid, t),
    horizon: mixHex(a.horizon, b.horizon, t),
    hemiSky: mixHex(a.hemiSky, b.hemiSky, t),
    hemiGround: mixHex(a.hemiGround, b.hemiGround, t),
    hemiScale: mixNumber(a.hemiScale, b.hemiScale, t),
    exposureScale: mixNumber(a.exposureScale, b.exposureScale, t),
    sunGlow: mixNumber(a.sunGlow, b.sunGlow, t),
    grade: {
      shadow: mixTriple(a.grade.shadow, b.grade.shadow, t),
      highlight: mixTriple(a.grade.highlight, b.grade.highlight, t),
    },
  };
}

/** Share of the day (0..1) spent leaving the morning / reaching golden hour. */
const MORNING_UNTIL = 0.4;
const GOLDEN_FROM = 0.6;

/**
 * The light at a point of the vacation day: 0 = first chair of the morning,
 * 1 = last chair of the afternoon. Morning opens into the audited noon look,
 * which holds through the middle of the day and then leans into golden hour.
 */
export function timeOfDayAt(dayFraction: number): TimeOfDay {
  const f = Math.max(0, Math.min(1, dayFraction));
  const morning = timeOfDayById('morning');
  const day = timeOfDayById('day');
  const golden = timeOfDayById('golden');
  if (f < MORNING_UNTIL) return blendTimeOfDay(morning, day, f / MORNING_UNTIL);
  if (f <= GOLDEN_FROM) return day;
  return blendTimeOfDay(day, golden, (f - GOLDEN_FROM) / (1 - GOLDEN_FROM));
}

/** True when the URL pins the light (#golden / #morning): captures and tests. */
export function timeOfDayPinned(hash: string): boolean {
  return TIMES_OF_DAY.some((t) => t.id !== 'day' && hash.includes(t.id));
}

/** A closed sky: flat grey above, pale at the horizon. */
const OVERCAST_SKY = 0x8fa0b0;
const OVERCAST_HORIZON = 0xc9d2d8;
const NEUTRAL_GRADE: readonly [number, number, number] = [1, 1, 1];

/**
 * The same hour under cloud: the sky closes toward grey, the sun dims and
 * the fill light takes over (soft shadows, flat snow). `amount` 0 returns
 * the light untouched; 1 is a snowing sky.
 */
export function overcastTimeOfDay(tod: TimeOfDay, amount: number): TimeOfDay {
  if (amount <= 0) return tod;
  const a = Math.min(1, amount);
  return {
    ...tod,
    sunDir: tod.sunDir,
    sunColor: mixHex(tod.sunColor, 0xe6ebf0, a * 0.8),
    sunScale: tod.sunScale * (1 - 0.6 * a),
    zenith: mixHex(tod.zenith, OVERCAST_SKY, a * 0.85),
    mid: mixHex(tod.mid, OVERCAST_SKY, a * 0.8),
    horizon: mixHex(tod.horizon, OVERCAST_HORIZON, a * 0.8),
    hemiSky: mixHex(tod.hemiSky, 0xd5dde4, a * 0.7),
    hemiScale: tod.hemiScale * (1 + 0.3 * a),
    exposureScale: tod.exposureScale * (1 - 0.06 * a),
    // The disc goes first: a thin veil already hides it, long before the
    // light itself is gone.
    sunGlow: tod.sunGlow * (1 - a) * (1 - a),
    grade: {
      shadow: mixTriple(tod.grade.shadow, NEUTRAL_GRADE, a * 0.7),
      highlight: mixTriple(tod.grade.highlight, NEUTRAL_GRADE, a * 0.7),
    },
  };
}

/**
 * The same light through thick air (falling snow, mist): the sky above sinks
 * into the colour of the fog, so the dome, the clouds and the far slopes all
 * end in one white. `amount` 0 returns the light untouched.
 */
export function hazedTimeOfDay(tod: TimeOfDay, amount: number): TimeOfDay {
  if (amount <= 0) return tod;
  const a = Math.min(1, amount);
  return {
    ...tod,
    zenith: mixHex(tod.zenith, tod.horizon, a * 0.8),
    mid: mixHex(tod.mid, tod.horizon, a * 0.9),
    sunGlow: tod.sunGlow * (1 - a),
  };
}
