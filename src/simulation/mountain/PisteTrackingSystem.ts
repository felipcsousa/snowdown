import type { MountainDefinition } from './MountainDefinition';

/**
 * Continuous answer to "where is the player relative to the pistes?" (P7).
 * Pure semantics over the MountainDefinition; no geometry enforcement —
 * the player is free to come and go.
 */
export interface PisteTracking {
  /** Piste the player is currently inside (hysteresis), or null. */
  currentPisteId: string | null;
  /** Piste with the closest centerline right now, or null. */
  nearestPisteId: string | null;
  /** Distance in meters to the nearest centerline (XZ plane). */
  distanceFromCenterline: number;
  insideKnownPiste: boolean;
  offPiste: boolean;
}

export function createPisteTracking(): PisteTracking {
  return {
    currentPisteId: null,
    nearestPisteId: null,
    // JSON-safe "infinito": o estado é serializável por contrato (ADR) e
    // Infinity viraria null num round-trip.
    distanceFromCenterline: Number.MAX_VALUE,
    insideKnownPiste: false,
    offPiste: true,
  };
}

interface PisteSegments {
  id: string;
  halfWidth: number;
  /** Exit hysteresis: current piste holds until this distance. */
  exitWidth: number;
  ax: Float32Array;
  az: Float32Array;
  bx: Float32Array;
  bz: Float32Array;
}

const EXIT_MARGIN_M = 4;

function segmentsOf(
  id: string,
  centerline: ReadonlyArray<{ x: number; z: number }>,
  width: number,
): PisteSegments | null {
  const n = centerline.length - 1;
  if (n < 1) return null;
  const segments: PisteSegments = {
    id,
    halfWidth: width / 2,
    exitWidth: width / 2 + EXIT_MARGIN_M,
    ax: new Float32Array(n),
    az: new Float32Array(n),
    bx: new Float32Array(n),
    bz: new Float32Array(n),
  };
  for (let i = 0; i < n; i++) {
    const a = centerline[i]!;
    const b = centerline[i + 1]!;
    segments.ax[i] = a.x;
    segments.az[i] = a.z;
    segments.bx[i] = b.x;
    segments.bz[i] = b.z;
  }
  return segments;
}

/**
 * Point→segment distance over the centerlines. Per piste we first probe a
 * window around the last matched segment (riders move continuously, so the
 * nearest segment rarely jumps) and fall back to a full scan when the player
 * is far from everything. A spatial index can replace the scan without
 * touching callers — `update` is the only seam.
 */
export class PisteTrackingSystem {
  private readonly pistes: PisteSegments[] = [];
  private readonly catTracks: PisteSegments[] = [];
  /** Hysteresis on a cat-track's edge, as for the pistes. */
  private wasOnCatTrack = false;
  private readonly lastSegment = new Map<string, number>();
  private readonly lastDistance = new Map<string, number>();
  private currentId: string | null = null;
  private readonly output: PisteTracking = createPisteTracking();

  constructor(definition: MountainDefinition) {
    for (const piste of definition.pistes) {
      const segments = segmentsOf(piste.id, piste.centerline, piste.width);
      if (segments) this.pistes.push(segments);
    }
    (definition.catTracks ?? []).forEach((track, i) => {
      const segments = segmentsOf(`cat-track-${i}`, track.centerline, track.width);
      if (segments) this.catTracks.push(segments);
    });
  }

  update(x: number, z: number, out: PisteTracking = this.output): Readonly<PisteTracking> {
    let nearestId: string | null = null;
    let nearestDist = Number.POSITIVE_INFINITY;

    for (const piste of this.pistes) {
      const dist = this.distanceToPiste(piste, x, z);
      this.lastDistance.set(piste.id, dist);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearestId = piste.id;
      }
    }

    // Hysteresis: keep the current piste until beyond halfWidth + margin.
    if (this.currentId !== null) {
      const held = this.lastDistance.get(this.currentId) ?? Number.POSITIVE_INFINITY;
      if (held > this.exitWidthOf(this.currentId)) this.currentId = null;
    }
    if (this.currentId === null) {
      let enterBest: string | null = null;
      let enterDist = Number.POSITIVE_INFINITY;
      for (const piste of this.pistes) {
        const dist = this.lastDistance.get(piste.id)!;
        if (dist <= piste.halfWidth && dist < enterDist) {
          enterDist = dist;
          enterBest = piste.id;
        }
      }
      this.currentId = enterBest;
    }

    out.currentPisteId = this.currentId;
    out.nearestPisteId = nearestId;
    out.distanceFromCenterline = nearestDist;
    out.insideKnownPiste = this.currentId !== null;
    // Off every piste, a groomed cat-track is still not off-piste: it is
    // the way from a lift onto one (no piste is credited for it).
    out.offPiste = this.currentId === null && !this.onCatTrack(x, z);
    return out;
  }

  private onCatTrack(x: number, z: number): boolean {
    for (const track of this.catTracks) {
      const limit = this.wasOnCatTrack ? track.exitWidth : track.halfWidth;
      if (this.distanceToPiste(track, x, z) <= limit) return (this.wasOnCatTrack = true);
    }
    return (this.wasOnCatTrack = false);
  }

  private distanceToPiste(piste: PisteSegments, x: number, z: number): number {
    const n = piste.ax.length;
    const cached = this.lastSegment.get(piste.id);
    let best = Number.POSITIVE_INFINITY;
    let bestIdx = -1;

    if (cached !== undefined) {
      const window = 6;
      const from = Math.max(0, cached - window);
      const to = Math.min(n - 1, cached + window);
      for (let i = from; i <= to; i++) {
        const d = segmentDistance(x, z, piste.ax[i]!, piste.az[i]!, piste.bx[i]!, piste.bz[i]!);
        if (d < best) {
          best = d;
          bestIdx = i;
        }
      }
      // Rider left the window's reach (teleport, shortcut): full rescan.
      if (best > piste.exitWidth + 30) {
        best = Number.POSITIVE_INFINITY;
      }
    }

    if (!Number.isFinite(best)) {
      for (let i = 0; i < n; i++) {
        const d = segmentDistance(x, z, piste.ax[i]!, piste.az[i]!, piste.bx[i]!, piste.bz[i]!);
        if (d < best) {
          best = d;
          bestIdx = i;
        }
      }
    }
    if (bestIdx >= 0) this.lastSegment.set(piste.id, bestIdx);
    return best;
  }

  private exitWidthOf(id: string): number {
    return this.pistes.find((piste) => piste.id === id)?.exitWidth ?? EXIT_MARGIN_M;
  }
}

/** Squared-then-rooted point→segment distance in the XZ plane. */
export function segmentDistance(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const apx = px - ax;
  const apz = pz - az;
  const len2 = abx * abx + abz * abz;
  const t = len2 > 1e-9 ? Math.min(1, Math.max(0, (apx * abx + apz * abz) / len2)) : 0;
  const cx = ax + abx * t;
  const cz = az + abz * t;
  return Math.hypot(px - cx, pz - cz);
}
