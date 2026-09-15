import { describe, expect, it } from 'vitest';
import { InputManager } from './InputManager';
import type { InputSource, RawActions } from './InputSource';
import { zeroActions } from './InputSource';
import type { InputSnapshot } from '../simulation/state/InputSnapshot';

class StubSource implements InputSource {
  readonly name: string;
  constructor(public actions: RawActions) {
    this.name = `stub-${Math.random().toString(36).slice(2, 7)}`;
  }
  sample(): RawActions {
    return this.actions;
  }
}

describe('InputManager', () => {
  it('produz snapshot zerado quando nenhuma fonte está ativa', () => {
    const manager = new InputManager([new StubSource(zeroActions())]);
    const snapshot = manager.sample();
    expect(snapshot.moveForward).toBe(0);
    expect(snapshot.jump).toBe(false);
    expect(snapshot.jumpPressed).toBe(false);
  });

  it('snapshot é serializável em JSON', () => {
    const manager = new InputManager([new StubSource(zeroActions())]);
    const snapshot = manager.sample();
    const roundTrip = JSON.parse(JSON.stringify(snapshot)) as InputSnapshot;
    expect(roundTrip.seq).toBe(snapshot.seq);
    expect(Object.keys(roundTrip).sort()).toEqual(
      [
        'brake',
        'heelPressure',
        'interact',
        'interactPressed',
        'jump',
        'jumpPressed',
        'skate',
        'skatePressed',
        'liftSkipToTop',
        'liftSpeedToggle',
        'moveForward',
        'moveRight',
        'seq',
        'toePressure',
        'tuck',
      ].sort(),
    );
  });

  it('skatePressed só é true na transição para pressionado', () => {
    const source = new StubSource(zeroActions());
    const manager = new InputManager([source]);

    expect(manager.sample().skatePressed).toBe(false);

    source.actions = { ...zeroActions(), skate: true };
    expect(manager.sample().skatePressed).toBe(true); // press
    expect(manager.sample().skatePressed).toBe(false); // hold
    expect(manager.sample().skatePressed).toBe(false);

    source.actions = zeroActions();
    expect(manager.sample().skatePressed).toBe(false); // release
  });

  it('jumpPressed só é true na transição para pressionado', () => {
    const source = new StubSource(zeroActions());
    const manager = new InputManager([source]);

    expect(manager.sample().jumpPressed).toBe(false);

    source.actions = { ...zeroActions(), jump: true };
    expect(manager.sample().jumpPressed).toBe(true); // press
    expect(manager.sample().jumpPressed).toBe(false); // hold
    expect(manager.sample().jumpPressed).toBe(false);

    source.actions = zeroActions();
    expect(manager.sample().jumpPressed).toBe(false); // release
  });

  it('teclado tem prioridade sobre gamepad (primeira fonte ativa vence)', () => {
    const keyboard = new StubSource({ ...zeroActions(), moveRight: 1 });
    const gamepad = new StubSource({ ...zeroActions(), moveRight: -1, jump: true });
    const manager = new InputManager([keyboard, gamepad]);

    const snapshot = manager.sample();
    expect(snapshot.moveRight).toBe(1);
    expect(snapshot.jump).toBe(false);

    keyboard.actions = zeroActions();
    const fromPad = manager.sample();
    expect(fromPad.moveRight).toBe(-1);
    expect(fromPad.jump).toBe(true);
  });

  it('seq incrementa a cada amostra', () => {
    const manager = new InputManager([new StubSource(zeroActions())]);
    const a = manager.sample();
    const b = manager.sample();
    expect(b.seq).toBe(a.seq + 1);
  });
});
