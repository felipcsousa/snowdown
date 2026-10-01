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
