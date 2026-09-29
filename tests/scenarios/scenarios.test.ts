import { describe, expect, it } from 'vitest';
import { runScenario, randomInput, constantInput } from './Scenario';
import {
  flatGroundScenario,
  constantSlopeScenario,
  freeFallScenario,
  landingScenario,
} from './definitions';
import { StubPhysicsWorld } from '../helpers/StubPhysicsWorld';
import { RapierPhysicsAdapter } from '../../src/physics/RapierPhysicsAdapter';
import { GRAVITY } from '../../src/simulation/config';
import { TelemetryRecorder } from '../../src/simulation/telemetry/TelemetryRecorder';

describe('Cenários headless (sem navegador/DOM/Three.js)', () => {
  it('flat-ground: timestep fixo — tick e tempo avançam em passos exatos', () => {
    const result = runScenario(flatGroundScenario({ ticks: 240 }), {
      physics: new StubPhysicsWorld(),
    });

    expect(result.name).toBe('flat-ground');
    expect(result.finalState.tick).toBe(240);
    expect(result.finalState.run.status).toBe('IDLE'); // cenário não cruza regiões
  });

  it('free-fall: integração gravitacional + drag quadrático e airtime crescem', () => {
    const ticks = 120;
    const spawnY = 10;
    const recorder = new TelemetryRecorder({ scenario: 'free-fall', seed: 3 });
    const result = runScenario(freeFallScenario({ ticks, spawnHeight: spawnY }), {
      physics: new StubPhysicsWorld(),
      recorder,
    });

    const p = result.finalState.player;
    expect(p.grounded).toBe(false);
    // Solução analítica de dv/dt = −g + k·v²: v(t) = −vt·tanh(g·t/vt),
    // vt = sqrt(g/k). Valida gravidade E drag de uma vez.
    const g = 9.81;
    const k = 0.006;
    const vt = Math.sqrt(g / k);
    expect(p.velocity.y).toBeCloseTo(-vt * Math.tanh((g * 2) / vt), 1);
    expect(p.position.y).toBeLessThan(0); // caiu ~18 m em 2 s
    expect(p.airtimeSec).toBeCloseTo(2, 2);

    for (const sample of recorder.getSamples()) {
      expect(sample.grounded).toBe(false);
      expect(sample.slopeAngle).toBe(0); // normal inicial (0,1,0), sem contato
    }
  });

  it('landing: queda alta termina em contato, repouso e airtime zerado', () => {
    const recorder = new TelemetryRecorder({ scenario: 'landing', seed: 4 });
    const result = runScenario(landingScenario({ fallHeight: 8, ticks: 180 }), {
      physics: new StubPhysicsWorld(),
      recorder,
    });

    const p = result.finalState.player;
    expect(p.grounded).toBe(true);
    expect(p.position.y).toBeCloseTo(0.8, 2); // repousado sobre o chão
    expect(Math.abs(p.velocity.y)).toBeLessThan(1e-6);
    expect(p.airtimeSec).toBe(0);
    expect(p.groundNormal.y).toBeCloseTo(1, 5);

    const samples = recorder.getSamples();
    const firstGrounded = samples.findIndex((s) => s.grounded);
    expect(firstGrounded).toBeGreaterThan(0); // houve queda antes do contato
    expect(samples[firstGrounded]!.tick).toBeLessThan(180);
  });

  it('constant-slope: Rapier detecta inclinação e o jogador desce a encosta', async () => {
    const physics = new RapierPhysicsAdapter(GRAVITY);
    await physics.init();
    try {
      const recorder = new TelemetryRecorder({ scenario: 'constant-slope-15', seed: 2 });
      // −15°: downhill em direção a −Z = forward do board (yaw 0) → slip ~0.
      const result = runScenario(constantSlopeScenario({ angleDeg: -15, ticks: 240 }), {
        physics,
        recorder,
      });

      const p = result.finalState.player;
      expect(p.grounded).toBe(true);
      expect(p.slopeAngleDeg).toBeGreaterThan(13.5);
      expect(p.slopeAngleDeg).toBeLessThan(16.5);
      expect(p.groundNormal.y).toBeCloseTo(Math.cos((15 * Math.PI) / 180), 2);
      expect(p.groundNormal.z).toBeCloseTo(-Math.sin((15 * Math.PI) / 180), 2);
      // downhill = −Z: acelera na direção do board (slip baixo, carve em linha reta)
      expect(p.velocity.z).toBeLessThan(-0.5);
      expect(p.position.z).toBeLessThan(-0.5);
      expect(Math.abs(p.board.slipAngleDeg)).toBeLessThan(5);
    } finally {
      physics.dispose();
    }
  });

  it('determinismo: mesmo cenário + mesma seed → estado e telemetria idênticos', () => {
    const makeDef = () => ({
      ...flatGroundScenario({ ticks: 300, seed: 1234 }),
      // Gerador NOVO por execução: mesma seed → mesmo stream de inputs.
      input: randomInput(1234),
    });

    const recorderA = new TelemetryRecorder({ scenario: 'det', seed: 1234 });
    const recorderB = new TelemetryRecorder({ scenario: 'det', seed: 1234 });

    const a = runScenario(makeDef(), { physics: new StubPhysicsWorld(), recorder: recorderA });
    const b = runScenario(makeDef(), { physics: new StubPhysicsWorld(), recorder: recorderB });

    expect(JSON.stringify(a.finalState)).toBe(JSON.stringify(b.finalState));
    expect(recorderA.toJSON()).toBe(recorderB.toJSON());
  });

  it('constantInput produz snapshot neutro serializável', () => {
    const input = constantInput()(0);
    expect(input.moveForward).toBe(0);
    expect(input.moveRight).toBe(0);
    expect(input.jumpPressed).toBe(false);
    expect(JSON.stringify(input)).toBeTypeOf('string');
  });
});
