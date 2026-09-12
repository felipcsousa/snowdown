/**
 * Rolling frame statistics for the HUD and debug overlay. Measurement only —
 * it never mutates gameplay state.
 */
export class PerformanceMonitor {
  private frameTimes: number[] = [];
  private fpsWindowStart = 0;
  private fpsFrames = 0;

  fps = 0;
  frameMsAvg = 0;
  frameMsMax = 0;
  lastSimMs = 0;
  lastSimSteps = 0;
  lastRenderMs = 0;

  private readonly maxSamples = 120;

  beginFrame(nowMs: number): void {
    if (this.fpsWindowStart === 0) this.fpsWindowStart = nowMs;
    this.fpsFrames += 1;
    if (nowMs - this.fpsWindowStart >= 1000) {
      this.fps = Math.round((this.fpsFrames * 1000) / (nowMs - this.fpsWindowStart));
      this.fpsWindowStart = nowMs;
      this.fpsFrames = 0;
    }
  }

  endFrame(frameDeltaMs: number): void {
    this.frameTimes.push(frameDeltaMs);
    if (this.frameTimes.length > this.maxSamples) this.frameTimes.shift();
    let sum = 0;
    let max = 0;
    for (const t of this.frameTimes) {
      sum += t;
      if (t > max) max = t;
    }
    this.frameMsAvg = sum / this.frameTimes.length;
    this.frameMsMax = max;
  }

  reportSim(ms: number, steps: number): void {
    this.lastSimMs = ms;
    this.lastSimSteps = steps;
  }

  reportRender(ms: number): void {
    this.lastRenderMs = ms;
  }
}
