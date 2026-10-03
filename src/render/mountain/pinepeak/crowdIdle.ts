import type { StanderRole } from './pinepeakNodes';

/**
 * What the people standing around do with themselves (presentation only):
 * which idle loop plays next and for how long, by what they came to do. Pure —
 * pinepeakCrowd owns the mixers and feeds the random numbers.
 */

/** Idle loops authored for the crowd (tools/blender/animate_rider.py). */
export const IDLE_CLIPS = [
  'stand',
  'chat_a',
  'chat_b',
  'warm',
  'spot',
  'teach_beckon',
  'teach_demo',
  'teach_point',
] as const;
export type IdleClip = (typeof IDLE_CLIPS)[number];

/** How often each role falls into each idle (relative shares). The staff
 *  have clips nobody else plays: an instructor calls you over, shows a turn
 *  with their hands, points out the line. */
const IDLE_MIX: Record<StanderRole, Partial<Record<IdleClip, number>>> = {
  fire: { warm: 0.55, stand: 0.2, chat_a: 0.15, chat_b: 0.1 },
  terrace: { chat_a: 0.3, chat_b: 0.3, stand: 0.28, spot: 0.12 },
  watch: { spot: 0.5, stand: 0.3, chat_b: 0.2 },
  teach: { teach_demo: 0.35, teach_beckon: 0.25, teach_point: 0.2, stand: 0.2 },
  guide: { spot: 0.35, teach_beckon: 0.3, stand: 0.35 },
};

/** The idles someone of `role` ever plays (a figure only loads these). */
export function idlesOf(role: StanderRole): IdleClip[] {
  const mix = IDLE_MIX[role];
  // Everyone can stand: it is what a gesture is layered over.
  return IDLE_CLIPS.filter((clip) => clip === 'stand' || (mix[clip] ?? 0) > 0);
}

/** A beat is long enough to read, short enough that nobody looks frozen (s). */
const HOLD_MIN_S = 5;
const HOLD_MAX_S = 12;

/**
 * The next idle for someone of `role`, from two uniform randoms in [0, 1).
 * Never repeats `current`: a change of activity is the whole point.
 */
export function nextIdle(
  role: StanderRole,
  current: IdleClip | null,
  pick: number,
  hold: number,
): { clip: IdleClip; holdSec: number } {
  const mix = IDLE_MIX[role];
  let total = 0;
  for (const clip of IDLE_CLIPS) if (clip !== current) total += mix[clip] ?? 0;
  let left = pick * total;
  let chosen: IdleClip = 'stand';
  for (const clip of IDLE_CLIPS) {
    const share = mix[clip] ?? 0;
    if (clip === current || share <= 0) continue;
    chosen = clip;
    left -= share;
    if (left < 0) break;
  }
  return { clip: chosen, holdSec: HOLD_MIN_S + hold * (HOLD_MAX_S - HOLD_MIN_S) };
}

/** Furthest a head turns to follow someone (rad), and the nod that goes with it. */
export const LOOK_MAX_YAW = 1.15;

/** Past the neck's reach, a glance still catches this much more (rad). */
const SIGHT_MARGIN = 0.9;

/** Bearing of (toX, toZ) from a figure at (x, z) facing `yaw` (rad, ±π, + = left). */
function bearing(x: number, z: number, yaw: number, toX: number, toZ: number): number {
  const a = Math.atan2(toX - x, toZ - z) - yaw;
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/** Can a figure at (x, z) facing `yaw` see (toX, toZ) without turning round? */
export function inSight(x: number, z: number, yaw: number, toX: number, toZ: number): boolean {
  return Math.abs(bearing(x, z, yaw, toX, toZ)) <= LOOK_MAX_YAW + SIGHT_MARGIN;
}

/**
 * Head yaw (rad, + = toward the figure's left) that looks from a figure at
 * (x, z) facing `yaw` toward (toX, toZ), clamped to what a neck can do.
 * Returns 0 for a target behind the shoulders: nobody cranes that far.
 */
export function lookYaw(x: number, z: number, yaw: number, toX: number, toZ: number): number {
  if (!inSight(x, z, yaw, toX, toZ)) return 0;
  const a = bearing(x, z, yaw, toX, toZ);
  return Math.max(-LOOK_MAX_YAW, Math.min(LOOK_MAX_YAW, a));
}

/** Heads follow someone inside this radius (m), fully a few metres closer. */
const LOOK_RADIUS_M = 15;

/** 0..1: how much someone at (x, z) attends to whoever is at (toX, toZ). */
export function attention(x: number, z: number, toX: number, toZ: number): number {
  const t = Math.max(0, Math.min(1, (LOOK_RADIUS_M - Math.hypot(toX - x, toZ - z)) / 5));
  return t * t * (3 - 2 * t);
}

/** Head yaw toward (toX, toZ), eased in by distance (0 when out of reach). */
export function regard(x: number, z: number, yaw: number, toX: number, toZ: number): number {
  const w = attention(x, z, toX, toZ);
  return w > 0 ? lookYaw(x, z, yaw, toX, toZ) * w : 0;
}

/**
 * Does a crowd member react to a trick landed `distM` away? Bigger tricks
 * carry further and move more people; `roll` is a uniform random in [0, 1).
 */
export function cheers(sizeNorm: number, distM: number, roll: number): boolean {
  const size = Math.max(0, Math.min(1, sizeNorm));
  const reach = 45 + 75 * size;
  if (distM > reach) return false;
  return roll < (0.3 + 0.6 * size) * (1 - 0.5 * (distM / reach));
}
