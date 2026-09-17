/**
 * Centralized input-feel tuning (ADR-012). Every constant that shapes raw
 * device data — deadzone, bias calibration, trigger curve, smoothing rates,
 * keyboard ramps and device-ownership hysteresis — lives here; no magic
 * numbers in input code. Rates are per-second (frame-rate independent);
 * windows in milliseconds. Simulation-side constants live in SnowboardTuning.
 */
export interface InputTuning {
  /** Stick-axis radius inside which a value reads as zero (gamepad). */
  deadzone: number;
  /** Samples averaged on pad connect to measure the resting stick bias. */
  biasSampleCount: number;
  /** Trigger values at/below this gate read as zero (pre-curve). */
  triggerThreshold: number;
  /** Trigger exponent γ: ((v − t) / (1 − t))^γ (γ > 1 softens the low end). */
  triggerGamma: number;
  /** 1/s — EMA rate while an analog value rises toward its target. */
  emaAttackRate: number;
  /** 1/s — EMA rate while an analog value falls toward its target. */
  emaReleaseRate: number;
  /** Keyboard press ramp 0→1 window (ms) — approximates analog attack. */
  keyboardAttackMs: number;
  /** Keyboard release ramp 1→0 window (ms) — approximates analog release. */
  keyboardReleaseMs: number;
  /** Idle grace (ms) before an owner device loses ownership to another. */
  ownershipHoldMs: number;
}

export const INPUT_TUNING: InputTuning = {
  deadzone: 0.15,
  biasSampleCount: 30,
  triggerThreshold: 0.08,
  triggerGamma: 1.15,
  emaAttackRate: 30,
  emaReleaseRate: 20,
  keyboardAttackMs: 120,
  keyboardReleaseMs: 160,
  ownershipHoldMs: 250,
};
