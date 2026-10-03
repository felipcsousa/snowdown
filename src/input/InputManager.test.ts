import { describe, expect, it } from 'vitest';
import { InputManager } from './InputManager';
import type { InputSource, RawActions } from './InputSource';
import { zeroActions } from './InputSource';
import type { InputSnapshot } from '../simulation/state/InputSnapshot';

class StubSource implements InputSource {
  readonly name: string;
  /** Last dtSec the manager forwarded (the keyboard ramp keys off it). */
  lastDtSec: number | null = null;
  constructor(public actions: RawActions) {
    this.name = `stub-${Math.random().toString(36).slice(2, 7)}`;
  }
  sample(dtSec: number): RawActions {
    this.lastDtSec = dtSec;
    return this.actions;
  }
}

describe('InputManager', () => {
  it('produz snapshot zerado quando nenhuma fonte está ativa', () => {
    const source = new StubSource(zeroActions());
    const manager = new InputManager([source]);
    const snapshot = manager.sample();
    expect(snapshot.moveForward).toBe(0);
    expect(snapshot.jump).toBe(false);
    expect(snapshot.jumpPressed).toBe(false);
  });

  it('passa o dt real da amostra para a fonte (rampa independe do frame rate)', () => {
    const source = new StubSource(zeroActions());
    const manager = new InputManager([source]);
    manager.sample(1 / 144);
    expect(source.lastDtSec).toBeCloseTo(1 / 144, 9);
    manager.sample();
    expect(source.lastDtSec).toBeCloseTo(1 / 60, 9);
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
        'liftSkipPressed',
        'liftSpeedPressed',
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

  it('dono persiste através de idle breve (< hold) e transfere só após o hold expirar', () => {
    const keyboard = new StubSource({ ...zeroActions(), moveRight: 1 });
    const gamepad = new StubSource({ ...zeroActions(), moveRight: -1, jump: true });
    const manager = new InputManager([keyboard, gamepad]);

    // Teclado ativo: assume a propriedade (ordem da lista decide empates).
    const owned = manager.sample(1 / 60);
    expect(owned.moveRight).toBeGreaterThan(0.3); // EMA attack subindo
    expect(owned.jump).toBe(false); // gamepad não é mesclado

    // Teclado solto: durante o hold o gamepad continua de fora.
    keyboard.actions = zeroActions();
    const withinHold1 = manager.sample(0.1); // 100 ms de idle < 250 ms
    expect(withinHold1.jump).toBe(false);
    const withinHold2 = manager.sample(0.1); // 200 ms < 250 ms
    expect(withinHold2.jump).toBe(false);
    expect(Math.abs(withinHold2.moveRight)).toBeLessThan(Math.abs(withinHold1.moveRight)); // decai

    // Hold expira (300 ms): a próxima fonte ativa assume.
    const transferred = manager.sample(0.1);
    expect(transferred.jump).toBe(true);
    expect(transferred.moveRight).toBeLessThan(-0.9);
  });

  it('sem descontinuidade na troca: EMA decai o dono a ~0 antes de transferir', () => {
    const keyboard = new StubSource({ ...zeroActions(), moveRight: 1 });
    const gamepad = new StubSource({ ...zeroActions(), moveRight: -1 });
    const manager = new InputManager([keyboard, gamepad]);

    const values: number[] = [];
    for (let i = 0; i < 60; i++) values.push(manager.sample(1 / 60).moveRight); // converge em ~1
    keyboard.actions = zeroActions();
    for (let i = 0; i < 20; i++) values.push(manager.sample(1 / 60).moveRight); // idle > hold
    values.push(manager.sample(1 / 60).moveRight); // gamepad assume e converge
    for (let i = 0; i < 60; i++) values.push(manager.sample(1 / 60).moveRight);

    // O valor do dono antigo já decayu a ~0 antes da transferência…
    const lastOwned = values.filter((v) => v > 0).at(-1)!;
    expect(lastOwned).toBeLessThan(0.02);
    // …nenhum salto brusco (o comportamento antigo ia de +1 para −1 numa amostra).
    for (let i = 1; i < values.length; i++) {
      expect(Math.abs(values[i]! - values[i - 1]!)).toBeLessThan(0.45);
    }
    // E o gamepad termina no seu valor (rampa de ataque suave até lá).
    expect(values.at(-1)!).toBeLessThan(-0.99);
  });

  it('seq incrementa a cada amostra', () => {
    const manager = new InputManager([new StubSource(zeroActions())]);
    const a = manager.sample();
    const b = manager.sample();
    expect(b.seq).toBe(a.seq + 1);
  });
});
