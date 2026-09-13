import { describe, expect, it } from 'vitest';
import { LiftSystem } from './LiftSystem';
import { StubPhysicsWorld } from '../../../tests/helpers/StubPhysicsWorld';
import { createPlayerState } from '../../../tests/helpers/createPlayerState';
import { syntheticMountain } from '../../../tests/helpers/syntheticMountain';
import { FIXED_DT } from '../config';
import type { PlayerState } from '../state/PlayerState';
import type { RunState } from '../state/RunState';
import { createRunState } from '../state/RunState';
import type { LiftInput } from './LiftSystem';

const definition = syntheticMountain();

function makeSystem() {
  const physics = new StubPhysicsWorld();
  const handle = physics.createBody({
    bodyType: 'dynamic',
    shape: { kind: 'capsule', halfHeight: 0.5, radius: 0.3 },
    position: { x: 0, y: 62, z: 0 },
    lockRotations: true,
  });
  return { physics, handle, system: new LiftSystem(definition, physics, handle) };
}

const NO_INPUT: LiftInput = {
  interactPressed: false,
  liftSpeedToggle: false,
  liftSkipToTop: false,
};

function playerAtBoarding(): PlayerState {
  return createPlayerState({
    position: { x: 30, y: 62, z: 0 },
    velocity: { x: 0, y: 0, z: 1 },
    grounded: true,
  });
}

describe('LiftSystem', () => {
  it('embarque altera o estado: RIDING → LIFT_BOARDING → ON_LIFT', () => {
    const { system } = makeSystem();
    const player = playerAtBoarding();
    const run = createRunState();
    const tick = 100;

    system.update(tick, FIXED_DT, player, { ...NO_INPUT, interactPressed: true }, run);
    expect(system.transport.status).toBe('LIFT_BOARDING');
    expect(system.transport.liftId).toBe('lift-test');

    for (let i = 0; i < 71; i++) {
      system.update(tick + 1 + i, FIXED_DT, player, NO_INPUT, run);
    }
    expect(system.transport.status).toBe('LIFT_BOARDING'); // ainda segurando (~72 ticks)
    system.update(tick + 72, FIXED_DT, player, NO_INPUT, run);
    expect(system.transport.status).toBe('ON_LIFT');
    // preso à cadeira: acima do solo, alinhado ao path (cabo = terreno + 12, seat −4)
    expect(player.position.y).toBeGreaterThan(55);
    expect(player.position.z).toBeLessThanOrEqual(0);
  });

  it('chegar ao fim desembarca no exit spawn com velocidade baixa', () => {
    const { system } = makeSystem();
    const player = playerAtBoarding();
    const run = createRunState();
    let tick = 0;
    system.update(tick++, FIXED_DT, player, { ...NO_INPUT, interactPressed: true }, run);
    for (let i = 0; i < 72; i++) system.update(tick++, FIXED_DT, player, NO_INPUT, run);
    expect(system.transport.status).toBe('ON_LIFT');

    system.update(tick++, FIXED_DT, player, { ...NO_INPUT, liftSkipToTop: true }, run);
    expect(system.transport.status).toBe('DISEMBARKING'); // skip cruza o gatilho no mesmo tick
    system.update(tick++, FIXED_DT, player, NO_INPUT, run);
    expect(system.transport.status).toBe('RIDING');
    expect(system.transport.liftId).toBeNull();

    const exit = definition.spawnPoints.find((spawn) => spawn.id === 'lift-exit')!;
    expect(player.position.x).toBeCloseTo(exit.position.x, 3);
    expect(player.position.y).toBeCloseTo(exit.position.y, 3);
    expect(player.position.z).toBeCloseTo(exit.position.z, 3);
    const speed = Math.hypot(player.velocity.x, player.velocity.y, player.velocity.z);
    expect(speed).toBeGreaterThan(0.5);
    expect(speed).toBeLessThan(4);
    expect(system.completedRides).toHaveLength(1);
    expect(system.completedRides[0]!.liftId).toBe('lift-test');
  });

  it('a subida move o player pelo path e as cadeiras avançam', () => {
    const { system } = makeSystem();
    const player = playerAtBoarding();
    const run = createRunState();
    let tick = 0;
    system.update(tick++, FIXED_DT, player, { ...NO_INPUT, interactPressed: true }, run);
    for (let i = 0; i < 72; i++) system.update(tick++, FIXED_DT, player, NO_INPUT, run);
    expect(system.transport.status).toBe('ON_LIFT');

    const s0 = { x: player.position.x, y: player.position.y, z: player.position.z };
    const chairs0 = system.chairPoses('lift-test').map((pose) => pose.position.z);
    for (let i = 0; i < 30; i++) system.update(tick++, FIXED_DT, player, NO_INPUT, run);
    const s1 = { x: player.position.x, y: player.position.y, z: player.position.z };
    const chairs1 = system.chairPoses('lift-test').map((pose) => pose.position.z);

    // avançou ao longo do path (em direção ao topo, z negativo) à 3 m/s × 0.5 s ≈ 1.5 m
    expect(s1.z).toBeLessThan(s0.z);
    expect(Math.hypot(s1.x - s0.x, s1.y - s0.y, s1.z - s0.z)).toBeGreaterThan(1);
    expect(Math.hypot(s1.x - s0.x, s1.y - s0.y, s1.z - s0.z)).toBeLessThan(2.5);
    expect(chairs0).not.toEqual(chairs1); // cadeiras se moveram
  });

  it('G alterna velocidade 1x ↔ 4x; embarque exige zona + devagar + no chão', () => {
    const { system } = makeSystem();
    const player = playerAtBoarding();
    const run = createRunState();
    let tick = 0;

    system.update(tick++, FIXED_DT, player, { ...NO_INPUT, liftSpeedToggle: true }, run);
    expect(system.transport.speedScale).toBe(4);
    system.update(tick++, FIXED_DT, player, { ...NO_INPUT, liftSpeedToggle: true }, run);
    expect(system.transport.speedScale).toBe(1);

    // fora da zona: interact não embarca
    const far = createPlayerState({ position: { x: 100, y: 62, z: 0 }, grounded: true });
    system.update(tick++, FIXED_DT, far, { ...NO_INPUT, interactPressed: true }, run);
    expect(system.transport.status).toBe('RIDING');

    // na zona mas rápido demais: não embarca
    const fast = createPlayerState({
      position: { x: 0, y: 62, z: 0 },
      velocity: { x: 0, y: 0, z: 10 },
      grounded: true,
    });
    system.update(tick++, FIXED_DT, fast, { ...NO_INPUT, interactPressed: true }, run);
    expect(system.transport.status).toBe('RIDING');

    // no ar: não embarca
    const airborne = createPlayerState({
      position: { x: 0, y: 62, z: 0 },
      grounded: false,
    });
    system.update(tick++, FIXED_DT, airborne, { ...NO_INPUT, interactPressed: true }, run);
    expect(system.transport.status).toBe('RIDING');
  });

  it('embarcar no meio de uma run RUNNING cancela a run (lift não é descida)', () => {
    const { system } = makeSystem();
    const player = playerAtBoarding();
    const run: RunState = {
      ...createRunState(),
      status: 'RUNNING',
      index: 1,
      startTick: 5,
      elapsedTicks: 60,
    };
    system.update(65, FIXED_DT, player, { ...NO_INPUT, interactPressed: true }, run);
    expect(run.status).toBe('IDLE');
    expect(system.transport.status).toBe('LIFT_BOARDING');
  });
});
