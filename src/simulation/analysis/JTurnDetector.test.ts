import { describe, expect, it } from 'vitest';
import { detectJTurns } from './JTurnDetector';
import type { TelemetrySample } from '../telemetry/TelemetryRecorder';

function sample(tick: number, overrides: Partial<TelemetrySample> = {}): TelemetrySample {
  return {
    tick,
    speed: 8,
    edgeAngle: 30,
    skidRatio: 0.1,
    slopeAngle: 18,
    grounded: true,
    slipAngle: 3,
    grip: 0.9,
    boardHeading: 0,
    x: 0,
    z: 0,
    ...overrides,
  };
}

describe('JTurnDetector', () => {
  it('não encontra nada em linha reta', () => {
    const samples = Array.from({ length: 300 }, (_, i) => sample(i + 1, { boardHeading: 0 }));
    expect(detectJTurns(samples)).toHaveLength(0);
  });

  it('detecta rotação sustentada de mesmo sinal acima do limiar', () => {
    // 1°/tick por 100 ticks = +100°: J-turn qualificado.
    const samples = Array.from({ length: 120 }, (_, i) =>
      sample(i + 1, { boardHeading: i < 100 ? i : 100 }),
    );
    const events = detectJTurns(samples, { minHeadingChangeDeg: 70 });
    expect(events).toHaveLength(1);
    expect(events[0]!.headingChangeDeg).toBeGreaterThanOrEqual(70);
    expect(events[0]!.speedStart).toBe(8);
  });

  it('exige predominantly grounded e respeita duração máxima', () => {
    // rotação suficiente mas metade no ar → não qualifica
    const airborne = Array.from({ length: 120 }, (_, i) =>
      sample(i + 1, { boardHeading: i, grounded: i % 2 === 0 }),
    );
    expect(detectJTurns(airborne, { minHeadingChangeDeg: 70 })).toHaveLength(0);

    // rotação espalhada por mais ticks do que a janela máxima → não qualifica
    const spread = Array.from({ length: 500 }, (_, i) => sample(i + 1, { boardHeading: i * 0.5 }));
    expect(detectJTurns(spread, { minHeadingChangeDeg: 70, maxDurationTicks: 360 })).toHaveLength(
      0,
    );
  });

  it('wrap de ±180° não quebra o acumulador', () => {
    // cruza de +170° para −170° (giro +20° pelo caminho curto)
    const samples = [
      sample(1, { boardHeading: 0 }),
      sample(2, { boardHeading: 85 }),
      sample(3, { boardHeading: 170 }),
      sample(4, { boardHeading: -175 }),
      sample(5, { boardHeading: -170 }),
    ];
    const events = detectJTurns(samples, { minHeadingChangeDeg: 15 });
    expect(events).toHaveLength(1);
    // 85 + 85 + 15 (wrap) + 5 = 190° acumulados através do ±180°
    expect(events[0]!.headingChangeDeg).toBeCloseTo(190, 0);
  });

  it('mudança de sinal encerra a corrida e inicia outra', () => {
    // +100° e depois −100°: dois eventos separados
    const samples = [
      ...Array.from({ length: 50 }, (_, i) => sample(i + 1, { boardHeading: i * 2 })),
      ...Array.from({ length: 50 }, (_, i) => sample(52 + i, { boardHeading: 100 - i * 2 })),
    ];
    const events = detectJTurns(samples, { minHeadingChangeDeg: 70 });
    expect(events.length).toBeGreaterThanOrEqual(2);
  });
});
