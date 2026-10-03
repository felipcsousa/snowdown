import { describe, expect, it } from 'vitest';
import { KeyboardInput } from './KeyboardInput';
import { INPUT_TUNING } from './InputTuning';

/** Minimal Window stand-alone: stores the handlers KeyboardInput registers. */
class FakeTarget {
  private readonly listeners = new Map<string, (e: KeyboardEvent) => void>();

  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null): void {
    if (typeof listener === 'function') {
      this.listeners.set(type, listener as (e: KeyboardEvent) => void);
    }
  }

  removeEventListener(type: string): void {
    this.listeners.delete(type);
  }

  press(code: string, repeat = false): void {
    this.listeners.get('keydown')!({ code, repeat } as KeyboardEvent);
  }

  release(code: string): void {
    this.listeners.get('keyup')!({ code } as KeyboardEvent);
  }

  blur(): void {
    this.listeners.get('blur')!({} as KeyboardEvent);
  }
}

function makeInput(): { input: KeyboardInput; target: FakeTarget } {
  const target = new FakeTarget();
  return { input: new KeyboardInput(target as unknown as Window), target };
}

describe('KeyboardInput — latch de borda (tap entre samples nunca se perde)', () => {
  it('tap keydown→keyup totalmente entre dois samples reporta um press', () => {
    const { input, target } = makeInput();
    target.press('Space');
    target.release('Space'); // soltou antes do próximo sample
    expect(input.sample(1 / 60).jump).toBe(true); // borda consumida aqui
    expect(input.sample(1 / 60).jump).toBe(false); // uma vez só
  });

  it('latch é por ação (jump/skate/interact independentes)', () => {
    const { input, target } = makeInput();
    target.press('KeyV');
    target.release('KeyV');
    target.press('KeyF');
    target.release('KeyF');
    const first = input.sample(1 / 60);
    expect(first.skate).toBe(true);
    expect(first.interact).toBe(true);
    expect(first.jump).toBe(false);
    const second = input.sample(1 / 60);
    expect(second.skate).toBe(false);
    expect(second.interact).toBe(false);
  });

  it('tap de G/H (controles de lift) entre samples também reporta um press (P12.1 A)', () => {
    // Encontrado no smoke browser: keydown→keyup no mesmo task da página
    // (entre duas amostras rAF) sumia por completo — o latch só cobria
    // jump/skate/interact.
    const { input, target } = makeInput();
    target.press('KeyG');
    target.release('KeyG');
    target.press('KeyH');
    target.release('KeyH');
    const first = input.sample(1 / 60);
    expect(first.liftSpeedToggle).toBe(true);
    expect(first.liftSkipToTop).toBe(true);
    const second = input.sample(1 / 60);
    expect(second.liftSpeedToggle).toBe(false); // uma vez só
    expect(second.liftSkipToTop).toBe(false);
  });

  it('keydown com e.repeat (auto-repeat do SO) não relança a borda', () => {
    const { input, target } = makeInput();
    target.press('Space');
    expect(input.sample(1 / 60).jump).toBe(true); // press real
    target.release('Space');
    target.press('Space', true); // auto-repeat: não é borda
    target.release('Space');
    expect(input.sample(1 / 60).jump).toBe(false);
  });

  it('tecla segurada reporta press contínuo sem depender do latch', () => {
    const { input, target } = makeInput();
    target.press('Space');
    expect(input.sample(1 / 60).jump).toBe(true);
    expect(input.sample(1 / 60).jump).toBe(true); // ainda segurando
  });
});

describe('KeyboardInput — rampa analógica (ataque/release)', () => {
  it('press rampa 0→1 em ~keyboardAttackMs; release 1→0 em ~keyboardReleaseMs', () => {
    const { input, target } = makeInput();
    const dt = 1 / 60;
    target.press('KeyD');

    const first = input.sample(dt).moveRight;
    const expectedStep = dt / (INPUT_TUNING.keyboardAttackMs / 1000);
    expect(first).toBeCloseTo(expectedStep, 5); // ~0.14 no primeiro frame

    let previous = first;
    let value = first;
    for (let i = 0; i < 10; i++) {
      value = input.sample(dt).moveRight;
      expect(value).toBeGreaterThanOrEqual(previous); // monotônico
      previous = value;
    }
    expect(value).toBe(1); // 11 frames ≈ 183 ms > 120 ms de ataque

    target.release('KeyD');
    const releasing = input.sample(dt).moveRight;
    expect(releasing).toBeCloseTo(1 - dt / (INPUT_TUNING.keyboardReleaseMs / 1000), 5);
    for (let i = 0; i < 10; i++) value = input.sample(dt).moveRight;
    expect(value).toBe(0); // 11 frames ≈ 183 ms > 160 ms de release
  });

  it('pressures rampam igual (Q/E analógicos aproximados)', () => {
    const { input, target } = makeInput();
    target.press('KeyQ');
    expect(input.sample(1 / 60).heelPressure).toBeGreaterThan(0);
    expect(input.sample(1 / 60).heelPressure).toBeGreaterThan(0); // ainda subindo
    for (let i = 0; i < 10; i++) input.sample(1 / 60);
    expect(input.sample(1 / 60).heelPressure).toBe(1);
  });

  it('inverter o eixo (D → A) passa por zero sem salto', () => {
    const { input, target } = makeInput();
    target.press('KeyD');
    for (let i = 0; i < 10; i++) input.sample(1 / 60);
    target.release('KeyD');
    target.press('KeyA');
    const flipped = input.sample(1 / 60).moveRight;
    expect(Math.abs(flipped)).toBeLessThan(1); // soltando pelo zero, não teleporta
    for (let i = 0; i < 30; i++) input.sample(1 / 60);
    expect(input.sample(1 / 60).moveRight).toBe(-1); // converge no novo alvo
  });

  it('blur zera as teclas e a rampa decai', () => {
    const { input, target } = makeInput();
    target.press('KeyD');
    for (let i = 0; i < 10; i++) input.sample(1 / 60);
    target.blur();
    for (let i = 0; i < 12; i++) input.sample(1 / 60); // 200 ms > release
    expect(input.sample(1 / 60).moveRight).toBe(0);
  });
});

describe('KeyboardInput — menu boundaries', () => {
  it('drops held keys, latched jumps and smoothed movement when pausing', () => {
    const { input, target } = makeInput();
    target.press('KeyD');
    input.sample(1);
    target.press('Space');
    input.reset();
    const resumed = input.sample(1 / 60);
    expect(resumed.moveRight).toBe(0);
    expect(resumed.jump).toBe(false);
    target.press('KeyD');
    expect(input.sample(1).moveRight).toBe(1);
  });
});
