import type { TelemetrySample } from '../telemetry/TelemetryRecorder';

export interface JTurnEvent {
  startTick: number;
  endTick: number;
  /** Signed total heading change over the event (deg; + = right). */
  headingChangeDeg: number;
  groundedRatio: number;
  speedStart: number;
  speedEnd: number;
}

export interface JTurnOptions {
  /** Minimum sustained same-sign heading change to qualify (deg). */
  minHeadingChangeDeg?: number;
  /** Maximum event duration in ticks. */
  maxDurationTicks?: number;
  /** Minimum fraction of grounded samples inside the event. */
  minGroundedRatio?: number;
  /** Heading delta noise below this is ignored (deg/tick). */
  noiseDegPerTick?: number;
  /** Ticks of no rotation allowed before a run is considered finished. */
  graceTicks?: number;
}

/**
 * Offline pattern detector: finds J-turns in a telemetry series. A J-turn is
 * a sustained same-sign heading rotation of at least minHeadingChangeDeg,
 * (mostly) grounded, ending when the rotation stops. Physics executes the
 * maneuver; this only recognizes it (no performJTurn() exists — by design).
 */
export function detectJTurns(
  samples: readonly TelemetrySample[],
  options: JTurnOptions = {},
): JTurnEvent[] {
  const minChange = options.minHeadingChangeDeg ?? 70;
  const maxDuration = options.maxDurationTicks ?? 600;
  const minGrounded = options.minGroundedRatio ?? 0.85;
  const noise = options.noiseDegPerTick ?? 0.05;
  const grace = options.graceTicks ?? 12;

  const events: JTurnEvent[] = [];
  let runStart = 0;
  let accumulated = 0;
  let previousHeading: number | null = null;
  let lastRotatingTick = 0;

  const flush = (endIndex: number): void => {
    const span = endIndex - runStart + 1;
    if (span <= 0) return;
    let groundedCount = 0;
    for (let k = runStart; k <= endIndex; k++) {
      if (samples[k]!.grounded) groundedCount += 1;
    }
    const duration = samples[endIndex]!.tick - samples[runStart]!.tick;
    if (
      Math.abs(accumulated) >= minChange &&
      duration <= maxDuration &&
      groundedCount / span >= minGrounded
    ) {
      events.push({
        startTick: samples[runStart]!.tick,
        endTick: samples[endIndex]!.tick,
        headingChangeDeg: accumulated,
        groundedRatio: groundedCount / span,
        speedStart: samples[runStart]!.speed,
        speedEnd: samples[endIndex]!.speed,
      });
    }
  };

  const resetRun = (index: number): void => {
    runStart = index;
    accumulated = 0;
  };

  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i]!;
    if (previousHeading === null) {
      previousHeading = sample.boardHeading;
      runStart = i;
      accumulated = 0;
      lastRotatingTick = i;
      continue;
    }

    let delta = sample.boardHeading - previousHeading;
    delta = ((delta + 540) % 360) - 180;
    previousHeading = sample.boardHeading;

    const rotating = Math.abs(delta) > noise;
    const runSign = Math.sign(accumulated);

    if (runSign === 0) {
      if (rotating) {
        runStart = Math.max(0, i - 1);
        accumulated = delta;
        lastRotatingTick = i;
      }
      continue;
    }

    if (!rotating) {
      // Rotação parou: se o silêncio passa da carência, a corrida acabou.
      if (i - lastRotatingTick > grace) {
        flush(i - grace);
        resetRun(i);
      }
      continue;
    }

    if (Math.sign(delta) === runSign) {
      accumulated += delta;
      lastRotatingTick = i;
    } else {
      flush(i - 1);
      accumulated = delta;
      runStart = Math.max(0, i - 1);
      lastRotatingTick = i;
    }
  }
  if (samples.length > 0) flush(samples.length - 1);

  return events;
}
