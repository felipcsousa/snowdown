export interface SimulationClockOptions {
  /** Fixed simulation step in seconds. */
  fixedDt?: number;
  /** Maximum simulation steps executed per rendered frame. */
  maxSubSteps?: number;
  /** Maximum frame delta accepted before clamping, in seconds. */
  maxFrameDelta?: number;
}

/**
 * Accumulator-based fixed-timestep clock.
 *
 * frameDelta → accumulate() → pending steps → simulation.step() per step
 * → alpha = remainder / fixedDt for render interpolation.
 *
 * Spiral-of-death protection: frame deltas are clamped to maxFrameDelta and
 * the accumulator is capped at maxSubSteps * fixedDt. Under sustained
 * overload the sim runs at most maxSubSteps ticks per frame (5 → ≤300 ticks/s
 * aggregate) — i.e. slow-motion, never catch-up: the game world lags behind
 * wall time instead of demanding an unbounded number of steps.
 */
export class SimulationClock {
  readonly fixedDt: number;
  readonly maxSubSteps: number;
  readonly maxFrameDelta: number;

  private accumulator = 0;
  private pendingSteps = 0;

  constructor(options: SimulationClockOptions = {}) {
    this.fixedDt = options.fixedDt ?? 1 / 60;
    this.maxSubSteps = options.maxSubSteps ?? 5;
    this.maxFrameDelta = options.maxFrameDelta ?? 0.25;
  }

  /** Feeds a rendered frame's delta into the accumulator. */
  accumulate(frameDeltaSec: number): void {
    const delta = Math.min(Math.max(frameDeltaSec, 0), this.maxFrameDelta);
    const maxAccumulator = this.maxSubSteps * this.fixedDt;
    this.accumulator = Math.min(this.accumulator + delta, maxAccumulator);
    this.pendingSteps = Math.floor(this.accumulator / this.fixedDt);
  }

  hasPendingSteps(): boolean {
    return this.pendingSteps > 0;
  }

  /** Consumes one pending step: call once per simulation.step(). */
  consumeStep(): void {
    if (this.pendingSteps <= 0) return;
    this.accumulator -= this.fixedDt;
    this.pendingSteps -= 1;
  }

  /** Render interpolation factor in [0, 1): progress towards the next sim tick. */
  get alpha(): number {
    return this.accumulator / this.fixedDt;
  }

  get accumulatorSec(): number {
    return this.accumulator;
  }

  /** Discards pending time (e.g. on focus loss or teleport). */
  reset(): void {
    this.accumulator = 0;
    this.pendingSteps = 0;
  }
}
