import type { RawActions } from './InputSource';
import { zeroActions } from './InputSource';

/**
 * Pure, device-agnostic mapping helpers. DOM/network specifics stay in the
 * InputSource implementations so this file is unit-testable in isolation.
 */

export const keyBindings = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  jump: ['Space'],
  brake: ['ShiftLeft', 'ShiftRight'],
  tuck: ['ControlLeft', 'KeyC'],
} as const satisfies Record<string, readonly string[]>;

export function keyboardActions(codes: ReadonlySet<string>): RawActions {
  const forward = keyBindings.forward.some((code) => codes.has(code));
  const back = keyBindings.back.some((code) => codes.has(code));
  const left = keyBindings.left.some((code) => codes.has(code));
  const right = keyBindings.right.some((code) => codes.has(code));
  return {
    moveForward: (forward ? 1 : 0) - (back ? 1 : 0),
    moveRight: (right ? 1 : 0) - (left ? 1 : 0),
    jump: keyBindings.jump.some((code) => codes.has(code)),
    brake: keyBindings.brake.some((code) => codes.has(code)),
    tuck: keyBindings.tuck.some((code) => codes.has(code)),
  };
}

/** Structural subset of DOM Gamepad, so this stays testable without a browser. */
export interface GamepadLike {
  axes: readonly number[];
  buttons: readonly { pressed: boolean }[];
}

/** Rescales values beyond the deadzone into [0, 1]; returns 0 inside it. */
export function applyDeadzone(value: number, deadzone: number): number {
  const magnitude = Math.abs(value);
  if (magnitude <= deadzone) return 0;
  const sign = Math.sign(value);
  const rescaled = (magnitude - deadzone) / (1 - deadzone);
  return sign * Math.min(1, rescaled);
}

const GAMEPAD_BUTTONS = {
  jump: 0, // A / Cross
  brake: 2, // X / Square
  tuck: 3, // Y / Triangle
} as const;

export function gamepadActions(pad: GamepadLike, deadzone: number): RawActions {
  const actions = zeroActions();
  const ax = pad.axes[0] ?? 0;
  const ay = pad.axes[1] ?? 0;
  actions.moveRight = applyDeadzone(ax, deadzone);
  const forward = applyDeadzone(ay, deadzone);
  actions.moveForward = forward === 0 ? 0 : -forward;
  actions.jump = pad.buttons[GAMEPAD_BUTTONS.jump]?.pressed ?? false;
  actions.brake = pad.buttons[GAMEPAD_BUTTONS.brake]?.pressed ?? false;
  actions.tuck = pad.buttons[GAMEPAD_BUTTONS.tuck]?.pressed ?? false;
  return actions;
}
