import { describe, expect, it } from 'vitest';
import { DebugControls } from './DebugControls';
import { gizmoToggleKeys } from '../render/debug/DebugGizmos';

/** Minimal Window stand-alone — segundo adapter da seam (precedente do
 *  FakeTarget do KeyboardInput.test): a FSM de toggles de debug ganha
 *  testes diretos de interface, sem DOM de verdade. */
class FakeTarget {
  private readonly listeners = new Map<string, (e: KeyboardEvent) => void>();

  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null): void {
    if (typeof listener === 'function') this.listeners.set(type, listener);
  }

  removeEventListener(type: string): void {
    this.listeners.delete(type);
  }

  press(code: string, repeat = false): { prevented: boolean } {
    let prevented = false;
    this.listeners.get('keydown')!({
      code,
      repeat,
      preventDefault: () => {
        prevented = true;
      },
    } as unknown as KeyboardEvent);
    return { prevented };
  }
}

function makeControls(): { controls: DebugControls; target: FakeTarget } {
  const target = new FakeTarget();
  return { controls: new DebugControls(target as unknown as Window), target };
}

describe('DebugControls — toggles de teclado (P12.1 review C3)', () => {
  it('F2/F4/F5 alternam os flags e chamam preventDefault', () => {
    const { controls, target } = makeControls();
    expect(controls.mountainViewEnabled).toBe(false);
    expect(target.press('F2').prevented).toBe(true);
    expect(controls.mountainViewEnabled).toBe(true);

    expect(target.press('F4').prevented).toBe(true);
    expect(controls.gizmosEnabled).toBe(true);

    expect(target.press('F5').prevented).toBe(true);
    expect(controls.overviewEnabled).toBe(true);
    target.press('F5');
    expect(controls.overviewEnabled).toBe(false); // segundo press desliga
  });

  it('auto-repeat do SO (e.repeat) NÃO alterna — segurar F5 mantém o estado', () => {
    const { controls, target } = makeControls();
    target.press('F5');
    expect(controls.overviewEnabled).toBe(true);
    for (let i = 0; i < 30; i++) target.press('F5', true); // segurando a tecla
    expect(controls.overviewEnabled).toBe(true); // nenhum toggle fantasma
    target.press('F5'); // press real desliga
    expect(controls.overviewEnabled).toBe(false);
  });

  it('dígitos 1–8 alternam os gizmos individuais na ordem canônica', () => {
    const { controls, target } = makeControls();
    const keys = gizmoToggleKeys();
    target.press('Digit1');
    expect(controls.gizmoToggles[keys[0]!]).toBe(true);
    target.press('Digit1');
    expect(controls.gizmoToggles[keys[0]!]).toBe(false);
    target.press('Digit8');
    expect(controls.gizmoToggles[keys[7]!]).toBe(true);
  });

  it('F6–F10 alternam feedback e F9 dispara o export de telemetria', () => {
    const { controls, target } = makeControls();
    target.press('F6');
    target.press('F7');
    target.press('F8');
    target.press('F10');
    // DEFAULT_FEEDBACK liga tudo — os quatro toggles desligam
    expect(controls.feedback).toEqual({
      wind: false,
      shake: false,
      speedLines: false,
      landingImpulse: false,
    });

    let exports = 0;
    controls.onExportTelemetry = () => {
      exports += 1;
    };
    target.press('F9');
    expect(exports).toBe(1);
  });

  it('teclas fora do vocabulário não têm efeito nem preventDefault', () => {
    const { controls, target } = makeControls();
    const result = target.press('KeyZ');
    expect(result.prevented).toBe(false);
    expect(controls.overviewEnabled).toBe(false);
    expect(controls.gizmosEnabled).toBe(false);
  });
});
