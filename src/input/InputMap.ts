import type { RawActions } from './InputSource';
import { zeroActions } from './InputSource';
import { INPUT_TUNING } from './InputTuning';

/**
 * Pure, device-agnostic mapping helpers. One keyboard layout serves both
 * control modes: in Simple the assist modulates Q/E/W/S; in Pro they map
 * directly. DOM/network specifics stay in the InputSource implementations.
 */

export const keyBindings = {
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  nose: ['KeyW', 'ArrowUp'], // peso para a frente (nariz)
  tail: ['KeyS', 'ArrowDown'], // peso para trás (cauda)
  heel: ['KeyQ'],
  toe: ['KeyE'],
  jump: ['Space'],
  // P8: patinar no plano (propulsão em trechos planos).
  skate: ['KeyV'],
  brake: ['ShiftLeft', 'ShiftRight'],
  tuck: ['ControlLeft', 'KeyC'],
  // P7: embarque no lift e controles de desenvolvimento do cabo.
  interact: ['KeyF'],
  liftSpeed: ['KeyG'],
  liftSkip: ['KeyH'],
} as const satisfies Record<string, readonly string[]>;

export function keyboardActions(codes: ReadonlySet<string>): RawActions {
  const left = keyBindings.left.some((code) => codes.has(code));
  const right = keyBindings.right.some((code) => codes.has(code));
  const nose = keyBindings.nose.some((code) => codes.has(code));
  const tail = keyBindings.tail.some((code) => codes.has(code));
  const heel = keyBindings.heel.some((code) => codes.has(code));
  const toe = keyBindings.toe.some((code) => codes.has(code));
  return {
    moveRight: (right ? 1 : 0) - (left ? 1 : 0),
    moveForward: (tail ? 1 : 0) - (nose ? 1 : 0),
    heelPressure: heel ? 1 : 0,
    toePressure: toe ? 1 : 0,
    brake: keyBindings.brake.some((code) => codes.has(code)) ? 1 : 0,
    tuck: keyBindings.tuck.some((code) => codes.has(code)) ? 1 : 0,
    jump: keyBindings.jump.some((code) => codes.has(code)),
    skate: keyBindings.skate.some((code) => codes.has(code)),
    interact: keyBindings.interact.some((code) => codes.has(code)),
    liftSpeedToggle: keyBindings.liftSpeed.some((code) => codes.has(code)),
    liftSkipToTop: keyBindings.liftSkip.some((code) => codes.has(code)),
  };
}

/** Structural subset of DOM Gamepad, so this stays testable without a browser. */
export interface GamepadLike {
  axes: readonly number[];
  buttons: readonly { pressed: boolean; value?: number }[];
}

/** Rescales values beyond the deadzone into [0, 1]; returns 0 inside it. */
export function applyDeadzone(value: number, deadzone: number): number {
  const magnitude = Math.abs(value);
  if (magnitude <= deadzone) return 0;
  const sign = Math.sign(value);
  const rescaled = (magnitude - deadzone) / (1 - deadzone);
  return sign * Math.min(1, rescaled);
}

/**
 * Trigger response curve: values at/below the threshold read as zero; above
 * it the value is normalized into [0, 1] and raised to γ —
 * v ≤ t → 0, otherwise ((v − t) / (1 − t))^γ. γ > 1 softens the low end, so
 * light trigger touches stay precise just past the threshold.
 */
export function triggerCurve(value: number, threshold: number, gamma: number): number {
  if (value <= threshold) return 0;
  const normalized = (value - threshold) / (1 - threshold);
  return Math.min(1, Math.pow(normalized, gamma));
}

/**
 * Unified gamepad layout for both control modes:
 * LX steer/lean · LY front-back weight · A pop · B brake · X tuck ·
 * Y interact (board lift) · LT (6) heel pressure · RT (7) toe pressure.
 * Simple mode simply ignores heel/toe (the assist computes them).
 */
const GAMEPAD_BUTTONS = {
  jump: 0, // A / Cross
  brake: 1, // B / Circle
  tuck: 2, // X / Square
  interact: 3, // Y / Triangle (P7: embarque no lift)
  skate: 5, // RB / R1 (P8: patinar no plano)
} as const;

const TRIGGER_THRESHOLD = INPUT_TUNING.triggerThreshold;
const TRIGGER_GAMMA = INPUT_TUNING.triggerGamma;

/** Per-axis resting stick bias in raw axis units (gamepad calibration). */
export type AxisBias = readonly [number, number];
const ZERO_BIAS: AxisBias = [0, 0];

export function gamepadActions(
  pad: GamepadLike,
  deadzone: number,
  bias: AxisBias = ZERO_BIAS,
): RawActions {
  const actions = zeroActions();
  const ax = (pad.axes[0] ?? 0) - bias[0];
  const ay = (pad.axes[1] ?? 0) - bias[1];
  actions.moveRight = applyDeadzone(ax, deadzone);
  const forwardAxis = applyDeadzone(ay, deadzone);
  actions.moveForward = forwardAxis === 0 ? 0 : forwardAxis;
  actions.jump = pad.buttons[GAMEPAD_BUTTONS.jump]?.pressed ?? false;
  actions.skate = pad.buttons[GAMEPAD_BUTTONS.skate]?.pressed ?? false;
  actions.brake = pad.buttons[GAMEPAD_BUTTONS.brake]?.pressed === true ? 1 : 0;
  actions.tuck = pad.buttons[GAMEPAD_BUTTONS.tuck]?.pressed === true ? 1 : 0;
  actions.interact = pad.buttons[GAMEPAD_BUTTONS.interact]?.pressed ?? false;
  actions.heelPressure = triggerCurve(
    Math.max(0, pad.buttons[6]?.value ?? 0),
    TRIGGER_THRESHOLD,
    TRIGGER_GAMMA,
  );
  actions.toePressure = triggerCurve(
    Math.max(0, pad.buttons[7]?.value ?? 0),
    TRIGGER_THRESHOLD,
    TRIGGER_GAMMA,
  );
  return actions;
}
