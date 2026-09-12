import { describe, expect, it } from 'vitest';
import { applyDeadzone, gamepadActions, keyboardActions } from './InputMap';

describe('InputMap — teclado (layout unificado dos dois modos)', () => {
  it('A/D → steering; W/S → peso nariz/cauda', () => {
    const steer = keyboardActions(new Set(['KeyD']));
    expect(steer.moveRight).toBe(1);

    const weight = keyboardActions(new Set(['KeyW']));
    expect(weight.moveForward).toBe(-1); // nariz

    const tail = keyboardActions(new Set(['KeyS']));
    expect(tail.moveForward).toBe(1); // cauda
  });

  it('Q/E → heel/toe pressure digital', () => {
    const heel = keyboardActions(new Set(['KeyQ']));
    expect(heel.heelPressure).toBe(1);
    expect(heel.toePressure).toBe(0);

    const toe = keyboardActions(new Set(['KeyE']));
    expect(toe.toePressure).toBe(1);
  });

  it('Shift/C são analógicos digitais (0..1)', () => {
    const pressed = keyboardActions(new Set(['ShiftLeft', 'KeyC']));
    expect(pressed.brake).toBe(1);
    expect(pressed.tuck).toBe(1);
    expect(pressed.jump).toBe(false);

    const none = keyboardActions(new Set());
    expect(none.brake).toBe(0);
    expect(none.tuck).toBe(0);
  });
});

describe('InputMap — gamepad (layout unificado)', () => {
  const pad = {
    axes: [0.5, -1],
    buttons: [
      { pressed: true }, // 0 A pop
      { pressed: true }, // 1 B brake
      { pressed: false }, // 2 X tuck
      { pressed: false }, // 3 Y
      { pressed: false },
      { pressed: false },
      { pressed: true, value: 0.7 }, // 6 LT heel
      { pressed: true, value: 0.25 }, // 7 RT toe
    ],
  };

  it('mapeia stick, botões e gatilhos analógicos', () => {
    const actions = gamepadActions(pad, 0.15);
    expect(actions.moveRight).toBeGreaterThan(0.3);
    expect(actions.moveForward).toBe(-1); // stick up = nariz
    expect(actions.jump).toBe(true);
    expect(actions.brake).toBe(1);
    expect(actions.tuck).toBe(0);
    expect(actions.heelPressure).toBeCloseTo(0.7, 5);
    expect(actions.toePressure).toBeCloseTo(0.25, 5);
  });

  it('gatilhos abaixo do limiar são zero', () => {
    const actions = gamepadActions({ axes: [], buttons: [{ pressed: false, value: 0.05 }] }, 0.15);
    expect(actions.heelPressure).toBe(0);
  });

  it('arrays curtos não quebram e deadzone zera stick', () => {
    const actions = gamepadActions({ axes: [], buttons: [] }, 0.15);
    expect(actions.moveForward).toBe(0);
    expect(actions.moveRight).toBe(0);
    expect(actions.heelPressure).toBe(0);
    expect(applyDeadzone(0.1, 0.15)).toBe(0);
  });
});
