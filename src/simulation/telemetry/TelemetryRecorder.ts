import type { SimulationState } from '../state/SimulationState';

/**
 * One telemetry sample — the investigation contract. v3 (P3): added x/z for
 * line analysis. v2 had added slipAngle/grip/boardHeading (ADR-012).
 */
export interface TelemetrySample {
  tick: number;
  /** |velocity| in m/s. */
  speed: number;
  /** |edge angle| in degrees. */
  edgeAngle: number;
  /** 0 = pure carve, 1 = full slide. */
  skidRatio: number;
  /** Angle between ground normal and world up, degrees. */
  slopeAngle: number;
  grounded: boolean;
  /** velocityHeading − boardHeading, wrapped (deg). */
  slipAngle: number;
  /** Available lateral grip normalized to base (0..1). */
  grip: number;
  /** Board heading (deg, 0 = −Z, + = right). */
  boardHeading: number;
  /** Lateral position (m) — line analysis (drift, turn shape). */
  x: number;
  /** Downhill position (m). */
  z: number;
}

export interface TelemetryRecorderOptions {
  /** Label stored in the export (e.g. 'live', 'constant-slope-15'). */
  scenario?: string;
  seed?: number;
  hz?: number;
  /** Sample once every N ticks (default: every tick). */
  everyNTicks?: number;
  /** Ring-buffer cap; drops the oldest half when exceeded. */
  maxSamples?: number;
}

export interface TelemetryExport {
  format: 'snowdown-telemetry';
  version: 3;
  scenario: string;
  seed: number;
  hz: number;
  sampleCount: number;
  samples: TelemetrySample[];
}

/**
 * Records time series from simulation states. Pure data: works headless in
 * tests and in the live game alike; browser export lives in
 * src/diagnostics/telemetryDownload.ts.
 */
export class TelemetryRecorder {
  private samples: TelemetrySample[] = [];

  readonly scenario: string;
  readonly seed: number;
  readonly hz: number;
  private readonly everyNTicks: number;
  private readonly maxSamples: number;
  private nextTickToRecord = 0;

  constructor(options: TelemetryRecorderOptions = {}) {
    this.scenario = options.scenario ?? 'unnamed';
    this.seed = options.seed ?? 0;
    this.hz = options.hz ?? 60;
    this.everyNTicks = Math.max(1, options.everyNTicks ?? 1);
    this.maxSamples = Math.max(1, options.maxSamples ?? 36000); // 10 min @ 60 Hz
  }

  get length(): number {
    return this.samples.length;
  }

  getSamples(): readonly TelemetrySample[] {
    return this.samples;
  }

  record(state: Readonly<SimulationState>): void {
    if (state.tick < this.nextTickToRecord) return;
    this.nextTickToRecord = state.tick + this.everyNTicks;

    const v = state.player.velocity;
    this.samples.push({
      tick: state.tick,
      speed: Math.hypot(v.x, v.y, v.z),
      edgeAngle: Math.abs(state.player.board.edgeAngleDeg),
      skidRatio: state.player.board.skidRatio,
      slopeAngle: state.player.slopeAngleDeg,
      grounded: state.player.grounded,
      slipAngle: state.player.board.slipAngleDeg,
      grip: state.player.board.grip,
      boardHeading: state.player.board.boardHeadingDeg,
      x: state.player.position.x,
      z: state.player.position.z,
    });

    if (this.samples.length >= this.maxSamples) {
      // Drop the oldest half in one splice instead of shifting every tick.
      this.samples.splice(0, Math.floor(this.maxSamples / 2));
    }
  }

  clear(): void {
    this.samples = [];
    this.nextTickToRecord = 0;
  }

  toJSON(pretty = false): string {
    const exporter: TelemetryExport = {
      format: 'snowdown-telemetry',
      version: 3,
      scenario: this.scenario,
      seed: this.seed,
      hz: this.hz,
      sampleCount: this.samples.length,
      samples: this.samples,
    };
    return JSON.stringify(exporter, null, pretty ? 2 : undefined);
  }
}
