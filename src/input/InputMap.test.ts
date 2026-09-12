import { describe, expect, it } from 'vitest';
import { applyDeadzone, gamepadActions, keyboardActions } from './InputMap';

describe('InputMap', () => {
  it('mapeia teclas para direções', () => {
    const actions = keyboardActions(new Set(['KeyW', 'KeyD']));
    expect(actions.moveForward).toBe(1);
    expect(actions.moveRight).toBe(1);
    expect(actions.moveForward).not.toBe(-1);
  });

  it('setas e WASD são equivalentes', () => {
    const wasd = keyboardActions(new Set(['KeyA']));
    const arrows = keyboardActions(new Set(['ArrowLeft']));
    expect(wasd.moveRight).toBe(arrows.moveRight);
  });

  it('jump/brake/tuck mapeiam para flags', () => {
    const actions = keyboardActions(new Set(['Space', 'ShiftLeft']));
    expect(actions.jump).toBe(true);
    expect(actions.brake).toBe(true);
    expect(actions.tuck).toBe(false);
  });

  it('applyDeadzone zera dentro da zona morta e rescale fora', () => {
    expect(applyDeadzone(0.1, 0.15)).toBe(0);
    expect(applyDeadzone(0.15, 0.15)).toBe(0);
    expect(applyDeadzone(1, 0.15)).toBeCloseTo(1, 5);
    expect(applyDeadzone(0.575, 0.15)).toBeCloseTo(0.5, 5);
    expect(applyDeadzone(-0.575, 0.15)).toBeCloseTo(-0.5, 5);
  });

  it('gamepadActions mapeia stick e botões', () => {
    const actions = gamepadActions(
      {
        axes: [0.5, -1],
        buttons: [{ pressed: true }, { pressed: false }, { pressed: false }, { pressed: false }],
      },
      0.15,
    );
    expect(actions.moveRight).toBeGreaterThan(0.3);
    expect(actions.moveForward).toBe(1);
    expect(actions.jump).toBe(true);
  });

  it('gamepadActions tolera arrays curtos', () => {
    const actions = gamepadActions({ axes: [], buttons: [] }, 0.15);
    expect(actions.moveForward).toBe(0);
    expect(actions.moveRight).toBe(0);
    expect(actions.jump).toBe(false);
  });
});
