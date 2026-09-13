import { describe, expect, it } from 'vitest';
import { detectImpact } from './feedbackSettings';
import { Simulation } from '../../simulation/Simulation';
import { landingScenario } from '../../simulation/scenarios/definitions';
import { RapierPhysicsAdapter } from '../../physics/RapierPhysicsAdapter';
import { GRAVITY } from '../../simulation/config';
import { createPlayerState } from '../../../tests/helpers/createPlayerState';

describe('detectImpact', () => {
  it('detecta pouso forte: intensidade = |vy| pré-contato', () => {
    const previous = createPlayerState({
      grounded: false,
      airtimeSec: 0.5,
      velocity: { x: 0, y: -8, z: 0 },
    });
    const current = createPlayerState({
      grounded: true,
      airtimeSec: 0,
      velocity: { x: 0, y: 0, z: 0 },
    });
    const impact = detectImpact(previous, current);
    expect(impact).not.toBeNull();
    expect(impact!.verticalSpeedMs).toBeCloseTo(8, 6);
    expect(impact!.airtimeSec).toBeCloseTo(0.5, 6);
  });

  it('ignora pousos suaves', () => {
    const previous = createPlayerState({
      grounded: false,
      airtimeSec: 0.5,
      velocity: { x: 0, y: -2, z: 0 },
    });
    const current = createPlayerState({ grounded: true });
    expect(detectImpact(previous, current)).toBeNull();
  });

  it('ignora quicadas curtas demais para serem um pouso', () => {
    const previous = createPlayerState({
      grounded: false,
      airtimeSec: 0.05,
      velocity: { x: 0, y: -9, z: 0 },
    });
    const current = createPlayerState({ grounded: true });
    expect(detectImpact(previous, current)).toBeNull();
  });

  it('não gera impacto em contato contínuo (grounded→grounded)', () => {
    const previous = createPlayerState({ grounded: true, velocity: { x: 0, y: -10, z: 0 } });
    const current = createPlayerState({ grounded: true });
    expect(detectImpact(previous, current)).toBeNull();
  });

  it('cenário landing (Rapier headless) produz um impacto real ≥ 9 m/s', async () => {
    const physics = new RapierPhysicsAdapter(GRAVITY);
    await physics.init();
    try {
      const simulation = new Simulation({
        physics,
        seed: 4,
        worldSetup: landingScenario({ fallHeight: 8, ticks: 180 }).worldSetup,
      });
      const impacts = [];
      for (let tick = 0; tick < 180; tick++) {
        const previous = simulation.previousState.player;
        simulation.step();
        const current = simulation.state.player;
        const impact = detectImpact(previous, current);
        if (impact) impacts.push(impact);
      }
      expect(impacts.length).toBeGreaterThanOrEqual(1);
      // Queda de 8 m ⇒ v = √(2·g·h) ≈ 12.5 m/s (com drag, um pouco menos).
      expect(impacts[0]!.verticalSpeedMs).toBeGreaterThan(9);
    } finally {
      physics.dispose();
    }
  }, 30000);
});
