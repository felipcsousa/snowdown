import { describe, expect, it } from 'vitest';
import { runScenario, constantInput } from './Scenario';
import type { ScenarioDefinition } from './Scenario';
import { constantSlopeScenario } from './definitions';
import { createBootstrapArena } from '../../src/simulation/systems/WorldSetup';
import { detectJTurns } from '../../src/simulation/analysis/JTurnDetector';
import { RapierPhysicsAdapter } from '../../src/physics/RapierPhysicsAdapter';
import { GRAVITY } from '../../src/simulation/config';
import {
  DEFAULT_TUNING,
  classifyEdgeState,
  SURFACES,
  type SnowboardTuning,
} from '../../src/simulation/tuning/SnowboardTuning';
import {
  TelemetryRecorder,
  type TelemetrySample,
} from '../../src/simulation/telemetry/TelemetryRecorder';
import type { WorldSetup } from '../../src/simulation/Simulation';
import { SIMPLE_ASSIST, type AssistSettings } from '../../src/simulation/controls/ControlTypes';

async function runWithRapier(
  definition: ScenarioDefinition,
  tuning?: SnowboardTuning,
  assist?: AssistSettings,
): Promise<TelemetryRecorder> {
  const physics = new RapierPhysicsAdapter(GRAVITY);
  await physics.init();
  try {
    const recorder = new TelemetryRecorder({ scenario: definition.name, seed: definition.seed });
    await runScenario(definition, { physics, recorder, tuning, assist });
    return recorder;
  } finally {
    physics.dispose();
  }
}

/** Flat arena with the player already gliding at `speed` m/s along −Z (yaw 0). */
function flatWithSpeed(speed: number): WorldSetup {
  return (physics) => {
    const arena = createBootstrapArena(physics, { playerSpawn: { x: 0, y: 0.85, z: 0 } });
    physics.setLinvel(arena.player, { x: 0, y: 0, z: -speed });
    return arena;
  };
}

function sampleAt(samples: readonly TelemetrySample[], tick: number): TelemetrySample {
  const s = samples.find((s) => s.tick === tick);
  if (!s) throw new Error(`sem amostra no tick ${tick}`);
  return s;
}

function avg(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

describe('Mecânica — straight / carve / skid / J-turn', () => {
  it('straight descent: velocidade previsível em t = 1, 5, 10 s', async () => {
    const recorder = await runWithRapier(constantSlopeScenario({ angleDeg: -15, ticks: 600 }));
    const samples = recorder.getSamples();
    const v1 = sampleAt(samples, 60).speed;
    const v5 = sampleAt(samples, 300).speed;
    const v10 = sampleAt(samples, 600).speed;

    // dv/dt = g·(sin15 − μ·cos15) − k·v² ⇒ v(1)≈2.1, v(5)≈9.9, v(10)≈15.5
    expect(v1).toBeGreaterThan(1.3);
    expect(v1).toBeLessThan(3.2);
    expect(v5).toBeGreaterThan(8);
    expect(v5).toBeLessThan(11.5);
    expect(v10).toBeGreaterThan(12.5);
    expect(v10).toBeLessThan(17.5);
    expect(v10).toBeGreaterThan(v5);
    expect(v5).toBeGreaterThan(v1);

    // Linha reta em neve compacta: quase sem slip, sem skid.
    const tail = samples.slice(300);
    expect(Math.max(...tail.map((s) => Math.abs(s.slipAngle)))).toBeLessThan(4);
    expect(Math.max(...tail.map((s) => s.skidRatio))).toBeLessThan(0.25);
  }, 30000);

  it('carve: raio estável, slip contido, pouca velocidade desperdiçada', async () => {
    const recorder = await runWithRapier({
      name: 'carve-flat',
      seed: 11,
      ticks: 360,
      worldSetup: flatWithSpeed(10),
      input: constantInput({ moveRight: 0.18 }),
    });
    const samples = recorder.getSamples();
    const settled = samples.slice(120); // edge/pressão já estabilizados

    expect(Math.max(...settled.map((s) => Math.abs(s.slipAngle)))).toBeLessThan(12);
    expect(avg(settled.map((s) => s.skidRatio))).toBeLessThan(0.25);
    expect(
      classifyEdgeState(
        true,
        10,
        10,
        settled[settled.length - 1]!.slipAngle,
        settled[settled.length - 1]!.skidRatio,
      ).label,
    ).toBe('CLEAN CARVE');

    // Raio de curva observável: v/ω com ω = yawRateMax·steer — faixa de carve real.
    const radiusAt = (s: TelemetrySample) => s.speed / (2.4 * 0.18);
    expect(radiusAt(sampleAt(samples, 300))).toBeGreaterThan(8);
    expect(radiusAt(sampleAt(samples, 300))).toBeLessThan(40);

    // Pouca velocidade desperdiçada: perda ≤ glide+drag (~0.95 m/s²) + folga.
    const loss = sampleAt(samples, 60).speed - sampleAt(samples, 360).speed;
    expect(loss).toBeGreaterThan(0);
    expect(loss).toBeLessThan(7);
  }, 30000);

  it('skid: gelo (perda de grip) derrapa e desacelera mais que neve compacta', async () => {
    const definition: ScenarioDefinition = {
      name: 'skid-grip-loss',
      seed: 12,
      ticks: 300,
      worldSetup: flatWithSpeed(12),
      input: constantInput({ moveRight: 0.3 }),
    };
    // The board model itself, without the assist's grip-limited yaw: asked
    // to turn the same, ice cannot pay for it.
    const raw = { ...SIMPLE_ASSIST, gripLimitedYaw: false };
    const packed = await runWithRapier(definition, undefined, raw);
    const ice = await runWithRapier(definition, { ...DEFAULT_TUNING, surface: SURFACES.ice }, raw);

    const p = packed.getSamples().slice(120);
    const i = ice.getSamples().slice(120);

    // No gelo o edge não segura: skid alto, slip cresce, energia vai embora.
    expect(avg(i.map((s) => s.skidRatio))).toBeGreaterThan(avg(p.map((s) => s.skidRatio)) + 0.15);
    expect(Math.max(...i.map((s) => Math.abs(s.slipAngle)))).toBeGreaterThan(
      Math.max(...p.map((s) => Math.abs(s.slipAngle))),
    );
    const speedLossIce = 12 - i[i.length - 1]!.speed;
    const speedLossPacked = 12 - p[p.length - 1]!.speed;
    expect(speedLossIce).toBeGreaterThan(speedLossPacked + 0.5);
  }, 60000);

  it('assist: on ice the same stick turns less instead of skidding', async () => {
    const definition: ScenarioDefinition = {
      name: 'assist-grip-loss',
      seed: 12,
      ticks: 180,
      worldSetup: flatWithSpeed(16),
      input: constantInput({ moveRight: 1 }),
    };
    const packed = (await runWithRapier(definition)).getSamples();
    const ice = (
      await runWithRapier(definition, { ...DEFAULT_TUNING, surface: SURFACES.ice })
    ).getSamples();
    for (const samples of [packed, ice]) {
      // Full stick at speed: the board never runs away from the travel.
      expect(Math.max(...samples.map((s) => Math.abs(s.slipAngle)))).toBeLessThan(10);
      expect(avg(samples.slice(60).map((s) => s.skidRatio))).toBeLessThan(0.2);
    }
    const turned = (samples: readonly TelemetrySample[]): number =>
      samples[samples.length - 1]!.boardHeading;
    expect(turned(packed)).toBeGreaterThan(60);
    expect(turned(ice)).toBeGreaterThan(15);
    expect(turned(ice)).toBeLessThan(turned(packed) * 0.7);
  }, 60000);

  it('skid: brake + steering = derrapada controlada com desaceleração forte', async () => {
    const recorder = await runWithRapier({
      name: 'skid-brake',
      seed: 13,
      ticks: 240,
      worldSetup: flatWithSpeed(12),
      input: constantInput({ brake: 1, moveRight: 0.5 }),
    });
    const samples = recorder.getSamples();
    const tail = samples.slice(60);

    // O board gira, a velocidade não acompanha: slip alto = skid, não um "freio mágico".
    expect(Math.max(...tail.map((s) => Math.abs(s.slipAngle)))).toBeGreaterThan(40);
    expect(avg(tail.map((s) => s.skidRatio))).toBeGreaterThan(0.5);

    // Desaceleração: de 12 m/s para quase parar em 4 s (plow + scrub cinético).
    const vEnd = samples[samples.length - 1]!.speed;
    expect(vEnd).toBeLessThan(4);
    expect((12 - vEnd) / 4).toBeGreaterThan(2); // ≥ 2 m/s²
  }, 30000);

  it('j-turn: input scriptado produz arco de ≥90° morro acima com perda de velocidade', async () => {
    const neutral = constantInput();
    const carveUp = constantInput({ moveRight: 0.45 });
    const definition: ScenarioDefinition = {
      name: 'j-turn',
      seed: 14,
      ticks: 700,
      worldSetup: (physics) =>
        constantSlopeScenario({ angleDeg: -18, ticks: 700 }).worldSetup(physics),
      input: (tick) => (tick < 90 ? neutral(tick) : tick < 480 ? carveUp(tick) : neutral(tick)),
    };

    const recorder = await runWithRapier(definition);
    const samples = recorder.getSamples();
    const events = detectJTurns(samples, { minHeadingChangeDeg: 90, minGroundedRatio: 0.7 });

    expect(events.length).toBeGreaterThanOrEqual(1);
    const turn = events[0]!;
    expect(Math.abs(turn.headingChangeDeg)).toBeGreaterThanOrEqual(90);

    // "Apontar morro acima perde velocidade naturalmente": o fim do arco é
    // mais lento que o pico de velocidade durante o arco.
    const inEvent = samples.filter((s) => s.tick >= turn.startTick && s.tick <= turn.endTick);
    const peak = Math.max(...inEvent.map((s) => s.speed));
    expect(turn.speedEnd).toBeLessThan(peak - 0.5);
  }, 60000);
});
