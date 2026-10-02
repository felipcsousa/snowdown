import { clamp01 } from '../state/InputSnapshot';
import {
  ASSIST_LIMITS,
  assistEdgeHold,
  resolveControls,
  type AssistSettings,
  type ControlMode,
  type ResolvedControls,
  type SnowboardControlIntent,
} from './ControlTypes';

/**
 * Stateful wrapper around resolveControls(): owns the laggy auto-pressure
 * ramp of the Simple assist. One instance per run, stepped once per tick —
 * deterministic by construction (same inputs + same state → same outputs).
 *
 * Non-optimality (ADR-013): auto pressure is capped below full commitment and
 * ramps slowly, so a beginner gets accessible turns but pays for late/timid
 * input with skid — skill still matters.
 */
export class ControlIntentResolver {
  private assistPressure = 0;

  reset(): void {
    this.assistPressure = 0;
  }

  /**
   * Warm-starts the assist ramp without a hard reset — used on lift exit so
   * the first carve after disembarking already has the assist's base grip.
   */
  seedAssistPressure(pressure01: number): void {
    this.assistPressure = clamp01(pressure01);
  }

  resolve(
    intent: SnowboardControlIntent,
    mode: ControlMode,
    assist: AssistSettings,
    dtSec: number,
  ): ResolvedControls {
    const resolved = resolveControls(intent, { mode, assist });

    if (mode === 'simple' && assist.autoPressure) {
      const demand = Math.abs(intent.steering) * assistEdgeHold(intent.brake);
      const target =
        demand > 0.05
          ? Math.min(
              ASSIST_LIMITS.maxAutoPressure,
              ASSIST_LIMITS.autoPressureBase + ASSIST_LIMITS.autoPressurePerSteer * demand,
            )
          : 0;
      const rate =
        target > this.assistPressure
          ? ASSIST_LIMITS.autoPressureRate
          : ASSIST_LIMITS.autoPressureReleaseRate;
      const blend = Math.min(1, rate * dtSec);
      this.assistPressure += (target - this.assistPressure) * blend;
    } else {
      this.assistPressure = 0;
    }

    resolved.pressure01 = Math.max(resolved.pressure01, clamp01(this.assistPressure));
    return resolved;
  }
}
