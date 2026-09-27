/**
 * Detachable chairlift timing: at each terminal the grip releases the haul
 * rope and the chair crawls through the station (loading / unloading) at a
 * fraction of line speed, then re-attaches. Chairs stay evenly spaced in
 * TIME, so they bunch up in the stations exactly like the real thing.
 *
 * "Phase" is distance at line speed (m); "arc" is distance along the path.
 * Within `zone` metres of either end, arc advances `ratio` × phase.
 */
export interface DetachProfile {
  length: number;
  zone: number;
  ratio: number;
  /** Total phase length of one pass (the loop the chairs are spaced on). */
  phaseLength: number;
}

/** Station zone (m) and speed ratio of a detachable terminal. */
export const DETACH_ZONE_M = 18;
export const DETACH_RATIO = 0.3;

export function detachProfile(
  length: number,
  zone = DETACH_ZONE_M,
  ratio = DETACH_RATIO,
): DetachProfile {
  const z = Math.min(zone, length * 0.2);
  return { length, zone: z, ratio, phaseLength: (2 * z) / ratio + (length - 2 * z) };
}

export function phaseToArc(p: number, prof: DetachProfile): number {
  const { length: L, zone: z, ratio: r } = prof;
  const inStation = z / r;
  if (p <= inStation) return p * r;
  const line = L - 2 * z;
  if (p <= inStation + line) return z + (p - inStation);
  return Math.min(L, L - z + (p - inStation - line) * r);
}

export function arcToPhase(s: number, prof: DetachProfile): number {
  const { length: L, zone: z, ratio: r } = prof;
  if (s <= z) return s / r;
  if (s <= L - z) return z / r + (s - z);
  return z / r + (L - 2 * z) + (s - (L - z)) / r;
}

/** Chair speed factor at arc s (1 on the line, ratio in the stations). */
export function detachSpeedFactor(s: number, prof: DetachProfile): number {
  return s <= prof.zone || s >= prof.length - prof.zone ? prof.ratio : 1;
}
