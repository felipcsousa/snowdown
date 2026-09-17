import { describe, expect, it } from 'vitest';
import { SimulationClock } from './SimulationClock';

describe('SimulationClock', () => {
  it('acumula um frame de 60 Hz em um único passo', () => {
    const clock = new SimulationClock();
    clock.accumulate(1 / 60);
    expect(clock.hasPendingSteps()).toBe(true);
    clock.consumeStep();
    expect(clock.hasPendingSteps()).toBe(false);
    expect(clock.alpha).toBeCloseTo(0, 5);
  });

  it('dois frames de 120 Hz produzem um tick (mesma cadência da simulação)', () => {
    const clock = new SimulationClock();
    let ticks = 0;

    clock.accumulate(1 / 120);
    expect(clock.hasPendingSteps()).toBe(false); // meio passo ainda
    expect(clock.alpha).toBeCloseTo(0.5, 5);

    for (let i = 0; i < 240; i++) {
      clock.accumulate(1 / 120);
      while (clock.hasPendingSteps()) {
        clock.consumeStep();
        ticks += 1;
      }
    }
    expect(ticks).toBe(120); // 240 frames @120 Hz ≙ 120 ticks @60 Hz
  });

  it('240 frames de 60 Hz produzem 240 ticks', () => {
    const clock = new SimulationClock();
    let ticks = 0;
    for (let i = 0; i < 240; i++) {
      clock.accumulate(1 / 60);
      while (clock.hasPendingSteps()) {
        clock.consumeStep();
        ticks += 1;
      }
    }
    expect(ticks).toBe(240);
  });

  it('limita frame delta gigante ao máximo de substeps (proteção contra spiral of death)', () => {
    const clock = new SimulationClock();
    clock.accumulate(5); // 5 segundos de hitch
    let steps = 0;
    while (clock.hasPendingSteps() && steps < 1000) {
      clock.consumeStep();
      steps += 1;
    }
    expect(steps).toBe(clock.maxSubSteps);
    expect(clock.accumulatorSec).toBeCloseTo(0, 5);
    expect(clock.alpha).toBeCloseTo(0, 5);
  });

  it('stall (aba em segundo plano) acumula no máximo maxSubSteps*fixedDt; reset() descarta', () => {
    const clock = new SimulationClock();
    clock.accumulate(10); // 10 s congelado: acumulador satura, não explode
    expect(clock.accumulatorSec).toBeCloseTo(clock.maxSubSteps * clock.fixedDt, 6);
    let steps = 0;
    while (clock.hasPendingSteps()) {
      clock.consumeStep();
      steps += 1;
    }
    expect(steps).toBe(clock.maxSubSteps); // ≤300 ticks/s agregados em sobrecarga

    clock.accumulate(1 / 60);
    clock.reset(); // foco perdido/perda de visibilidade: descarta o passado
    expect(clock.hasPendingSteps()).toBe(false);
    expect(clock.accumulatorSec).toBe(0);
    expect(clock.alpha).toBe(0);
  });

  it('mantém alpha em [0, 1) para deltas parciais', () => {
    const clock = new SimulationClock();
    clock.accumulate(0.01);
    expect(clock.alpha).toBeGreaterThan(0);
    expect(clock.alpha).toBeLessThan(1);
    expect(clock.alpha).toBeCloseTo(0.01 / (1 / 60), 5);
  });

  it('ignora deltas negativos e zera com reset()', () => {
    const clock = new SimulationClock();
    clock.accumulate(-5);
    expect(clock.hasPendingSteps()).toBe(false);
    clock.accumulate(0.02);
    clock.reset();
    expect(clock.hasPendingSteps()).toBe(false);
    expect(clock.accumulatorSec).toBe(0);
  });
});
