import { describe, expect, it } from 'vitest';
import {
  ASSIST_LIMITS,
  ASSIST_BY_MODE,
  PRO_ASSIST,
  SIMPLE_ASSIST,
  resolveControls,
} from './ControlTypes';
import { ControlIntentResolver } from './ControlIntentResolver';
import { DEFAULT_TUNING, edgeGripFactor } from '../tuning/SnowboardTuning';
import type { SnowboardControlIntent } from './ControlTypes';

const DT = 1 / 60;

function intent(partial: Partial<SnowboardControlIntent> = {}): SnowboardControlIntent {
  return {
    steering: 0,
    heelEdge: 0,
    toeEdge: 0,
    frontBackWeight: 0,
    pressure: 0,
    tuck: 0,
    brake: 0,
    pop: false,
    popScale: 1,
    skate: false,
    ...partial,
  };
}

describe('ControlTypes — resolveControls puro', () => {
  it('presets: Simple liga tudo; Pro reduz (stabilization baixo, autos off)', () => {
    expect(SIMPLE_ASSIST.autoEdgeSelection).toBe(true);
    expect(SIMPLE_ASSIST.autoPressure).toBe(true);
    expect(SIMPLE_ASSIST.autoBalance).toBe(true);
    expect(SIMPLE_ASSIST.turnStabilization).toBeGreaterThan(0.5);

    expect(PRO_ASSIST.autoEdgeSelection).toBe(false);
    expect(PRO_ASSIST.autoPressure).toBe(false);
    expect(PRO_ASSIST.autoBalance).toBe(false);
    expect(PRO_ASSIST.turnStabilization).toBeLessThan(0.3);
    expect(ASSIST_BY_MODE.simple).toBe(SIMPLE_ASSIST);
    expect(ASSIST_BY_MODE.pro).toBe(PRO_ASSIST);
  });

  it('Simple: assist escolhe edge pelo steering; brake libera o edge', () => {
    const right = resolveControls(intent({ steering: 0.5 }), {
      mode: 'simple',
      assist: SIMPLE_ASSIST,
    });
    // 0.5 × 46°: the assist's edge tops out where the bite is best.
    expect(right.edgeTargetDeg).toBeCloseTo(23, 6);
    expect(right.steerYaw).toBeCloseTo(0.5, 6);
    expect(right.yawGripLimit01).toBe(1);

    const braking = resolveControls(intent({ steering: 0.5, brake: 1 }), {
      mode: 'simple',
      assist: SIMPLE_ASSIST,
    });
    expect(braking.edgeTargetDeg).toBe(0); // frear solta o edge
    expect(braking.yawGripLimit01).toBe(0); // e devolve a derrapada ao jogador
  });

  it('Simple: full stick never asks for an edge past its best bite', () => {
    const full = resolveControls(intent({ steering: 1 }), {
      mode: 'simple',
      assist: SIMPLE_ASSIST,
    });
    expect(full.edgeTargetDeg).toBeCloseTo(DEFAULT_TUNING.excessiveEdgeStartDeg, 6);
    expect(edgeGripFactor(full.edgeTargetDeg)).toBeCloseTo(1, 6);
  });

  it('Simple: left and right turns are mirror images', () => {
    const turn = (steering: number) =>
      resolveControls(intent({ steering }), { mode: 'simple', assist: SIMPLE_ASSIST });
    const left = turn(-0.8);
    const right = turn(0.8);
    expect(left.edgeTargetDeg).toBeCloseTo(-right.edgeTargetDeg, 6);
    expect(left.steerYaw).toBeCloseTo(-right.steerYaw, 6);
    // Nose weight on both sides (it used to be the tail on right turns).
    expect(left.frontBackWeight).toBeCloseTo(right.frontBackWeight, 6);
    expect(right.frontBackWeight).toBeLessThan(0);
  });

  it('Simple: the brake eases the edge off instead of dropping it', () => {
    const edgeAt = (brake: number): number =>
      resolveControls(intent({ steering: 1, brake }), { mode: 'simple', assist: SIMPLE_ASSIST })
        .edgeTargetDeg;
    const curve = [0, 0.3, 0.45, 0.6, 0.75, 0.9, 1].map(edgeAt);
    expect(curve[0]).toBeCloseTo(curve[1]!, 6);
    for (let i = 1; i < curve.length; i++) expect(curve[i]!).toBeLessThanOrEqual(curve[i - 1]!);
    // No step: neighbouring brake values never differ by a third of the edge.
    for (let b = 0; b < 1; b += 0.05) {
      expect(Math.abs(edgeAt(b + 0.05) - edgeAt(b))).toBeLessThan(curve[0]! / 3);
    }
    expect(curve[curve.length - 2]).toBe(0);
  });

  it('Pro: LT/RT mandam no edge; lean tem yaw reduzido; peso direto', () => {
    const resolved = resolveControls(intent({ heelEdge: 0.8, frontBackWeight: 0.5, steering: 1 }), {
      mode: 'pro',
      assist: PRO_ASSIST,
    });
    expect(resolved.edgeTargetDeg).toBeCloseTo(-48, 6); // (0 − 0.8) × 60
    expect(resolved.pressure01).toBeCloseTo(0.8, 6);
    expect(resolved.frontBackWeight).toBeCloseTo(0.5, 6);
    expect(resolved.steerYaw).toBeCloseTo(ASSIST_LIMITS.proLeanYawFactor, 6); // lean ≠ steering
    expect(resolved.stabilization).toBeCloseTo(PRO_ASSIST.turnStabilization, 6);
    expect(resolved.yawGripLimit01).toBe(0); // Pro is raw: nothing limits the lean
  });

  it('toe vence heel quando maiores: edge positivo', () => {
    const resolved = resolveControls(intent({ toeEdge: 0.6, heelEdge: 0.2 }), {
      mode: 'pro',
      assist: PRO_ASSIST,
    });
    expect(resolved.edgeTargetDeg).toBeCloseTo((0.6 - 0.2) * 60, 6);
  });
});

describe('ControlIntentResolver — autoPressure com teto e lag (não-ótimo, ADR-013)', () => {
  it('nunca passa do teto de autoPressure (commitment total é do jogador)', () => {
    const resolver = new ControlIntentResolver();
    let maxSeen = 0;
    for (let tick = 0; tick < 600; tick++) {
      const resolved = resolver.resolve(intent({ steering: 1 }), 'simple', SIMPLE_ASSIST, DT);
      maxSeen = Math.max(maxSeen, resolved.pressure01);
    }
    expect(maxSeen).toBeCloseTo(ASSIST_LIMITS.maxAutoPressure, 3);
    expect(maxSeen).toBeLessThan(1); // o assist não é ótimo
  });

  it('tem lag: leva ~0,5 s para atingir o teto (timing importa)', () => {
    const resolver = new ControlIntentResolver();
    const early = resolver.resolve(intent({ steering: 1 }), 'simple', SIMPLE_ASSIST, DT);
    expect(early.pressure01).toBeLessThan(ASSIST_LIMITS.maxAutoPressure / 2); // 1 tick: pouco

    // t = 0,25 s (15 ticks) ainda abaixo do teto
    let resolved;
    for (let tick = 1; tick < 15; tick++) {
      resolved = resolver.resolve(intent({ steering: 1 }), 'simple', SIMPLE_ASSIST, DT);
    }
    expect(resolved!.pressure01).toBeLessThan(ASSIST_LIMITS.maxAutoPressure);
  });

  it('solta a pressão mais rápido do que constrói', () => {
    const resolver = new ControlIntentResolver();
    for (let tick = 0; tick < 300; tick++) {
      resolver.resolve(intent({ steering: 1 }), 'simple', SIMPLE_ASSIST, DT);
    }
    let afterRelease = 0;
    for (let tick = 0; tick < 40; tick++) {
      afterRelease = resolver.resolve(
        intent({ steering: 0 }),
        'simple',
        SIMPLE_ASSIST,
        DT,
      ).pressure01;
    }
    expect(afterRelease).toBeLessThan(0.05); // release decai bem mais rápido que o build
  });

  it('Pro ignora o auto pressure (estado não acumula)', () => {
    const resolver = new ControlIntentResolver();
    for (let tick = 0; tick < 300; tick++) {
      const resolved = resolver.resolve(intent({ steering: 1 }), 'pro', PRO_ASSIST, DT);
      expect(resolved.pressure01).toBe(0);
    }
  });

  it('reset zera o estado (nova corrida, mesma instância)', () => {
    const resolver = new ControlIntentResolver();
    for (let tick = 0; tick < 300; tick++) {
      resolver.resolve(intent({ steering: 1 }), 'simple', SIMPLE_ASSIST, DT);
    }
    resolver.reset();
    const resolved = resolver.resolve(intent({ steering: 1 }), 'simple', SIMPLE_ASSIST, DT);
    expect(resolved.pressure01).toBeLessThan(0.1);
  });

  it('seedAssistPressure aquece o início (saída de lift): seeded ≠ 0 no primeiro tick', () => {
    const resolver = new ControlIntentResolver();
    // Sem seed, um tick neutro no plano não tem pressão nenhuma…
    expect(resolver.resolve(intent(), 'simple', SIMPLE_ASSIST, DT).pressure01).toBe(0);

    // …com o warm-start do lift exit, o primeiro carve já carrega a base.
    resolver.seedAssistPressure(ASSIST_LIMITS.autoPressureBase);
    const warmed = resolver.resolve(intent({ steering: 0.5 }), 'simple', SIMPLE_ASSIST, DT);
    expect(warmed.pressure01).toBeGreaterThan(ASSIST_LIMITS.autoPressureBase * 0.9);

    // O seed decai como pressão de assist normal (não é um piso eterno).
    let resolved = warmed;
    for (let tick = 0; tick < 120; tick++) {
      resolved = resolver.resolve(intent(), 'simple', SIMPLE_ASSIST, DT);
    }
    expect(resolved.pressure01).toBeLessThan(0.05);
  });

  it('seed é preso a [0,1] e o reset continua zerando por cima do seed', () => {
    const resolver = new ControlIntentResolver();
    resolver.seedAssistPressure(5);
    expect(resolver.resolve(intent(), 'simple', SIMPLE_ASSIST, DT).pressure01).toBeLessThanOrEqual(
      1,
    );
    resolver.reset();
    expect(resolver.resolve(intent(), 'simple', SIMPLE_ASSIST, DT).pressure01).toBe(0);
  });
});
