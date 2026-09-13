import type { PisteTracking } from '../mountain/PisteTrackingSystem';

/**
 * The route the player ACTUALLY took (P7 §6): a run may be blue → off-piste →
 * red. Segments merge consecutive ticks with the same identity; identity
 * changes append. Deliberately lossy about wiggles inside one piste.
 */
export interface RunRouteSegment {
  type: 'piste' | 'off-piste';
  /** Present only when type === 'piste'. */
  pisteId?: string;
}

export class RunRouteTracker {
  private readonly segments: RunRouteSegment[] = [];

  reset(): void {
    this.segments.length = 0;
  }

  /** Feeds one tick of tracking; call only while the run is RUNNING. */
  push(tracking: Readonly<PisteTracking>): void {
    const next: RunRouteSegment = tracking.insideKnownPiste
      ? { type: 'piste', pisteId: tracking.currentPisteId! }
      : { type: 'off-piste' };
    const last = this.segments[this.segments.length - 1];
    if (last && sameSegment(last, next)) return;
    this.segments.push(next);
  }

  getRoute(): readonly RunRouteSegment[] {
    return this.segments;
  }

  /** Human-readable chain for the result overlay: BLUE A → OFF-PISTE → RED A. */
  describe(pisteName: (id: string) => string): string {
    return this.segments
      .map((segment) =>
        segment.type === 'piste' ? pisteName(segment.pisteId!).toUpperCase() : 'OFF-PISTE',
      )
      .join(' → ');
  }
}

function sameSegment(a: RunRouteSegment, b: RunRouteSegment): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'piste' && b.type === 'piste') return a.pisteId === b.pisteId;
  return true;
}
