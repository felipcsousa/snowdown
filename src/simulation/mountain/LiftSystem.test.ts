import { describe, expect, it } from 'vitest';
import { LiftSystem, rampToward } from './LiftSystem';
import { StubPhysicsWorld } from '../../../tests/helpers/StubPhysicsWorld';
import { testPlayerState } from '../../../tests/helpers/testPlayerState';
import { syntheticMountain } from '../../../tests/helpers/syntheticMountain';
import { FIXED_DT } from '../config';
import type { PlayerState } from '../state/PlayerState';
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
  return testPlayerState({
    position: { x: 30, y: 62, z: 0 },
    velocity: { x: 0, y: 0, z: 1 },
    grounded: true,
  });
}

describe('LiftSystem', () => {
  it('embarque altera o estado: RIDING → LIFT_BOARDING → ON_LIFT', () => {
    const { system } = makeSystem();
    const player = playerAtBoarding();
    const tick = 100;

    system.update(tick, FIXED_DT, player, { ...NO_INPUT, interactPressed: true });
    expect(system.transport.status).toBe('LIFT_BOARDING');
    expect(system.transport.liftId).toBe('lift-test');

    for (let i = 0; i < 71; i++) {
      system.update(tick + 1 + i, FIXED_DT, player, NO_INPUT);
    }
    expect(system.transport.status).toBe('LIFT_BOARDING'); // ainda segurando (~72 ticks)
    system.update(tick + 72, FIXED_DT, player, NO_INPUT);
    expect(system.transport.status).toBe('ON_LIFT');
    // preso à cadeira: acima do solo, alinhado ao path (cabo = terreno + 12, seat −4)
    expect(player.position.y).toBeGreaterThan(55);
    expect(player.position.z).toBeLessThanOrEqual(0);
  });

  it('chegar ao fim desembarca no exit spawn com velocidade baixa', () => {
    const { system } = makeSystem();
    const player = playerAtBoarding();
    let tick = 0;
    system.update(tick++, FIXED_DT, player, { ...NO_INPUT, interactPressed: true });
    for (let i = 0; i < 72; i++) system.update(tick++, FIXED_DT, player, NO_INPUT);
    expect(system.transport.status).toBe('ON_LIFT');

    system.update(tick++, FIXED_DT, player, { ...NO_INPUT, liftSkipToTop: true });
    expect(system.transport.status).toBe('DISEMBARKING'); // skip cruza o gatilho no mesmo tick
    // Desce da cadeira deslizando até o exit: nada de teleporte.
    const seat = { ...player.position };
    let slideTicks = 0;
    let maxStep = 0;
    while (system.transport.status === 'DISEMBARKING' && slideTicks < 200) {
      const before = { ...player.position };
      system.update(tick++, FIXED_DT, player, NO_INPUT);
      slideTicks++;
      maxStep = Math.max(
        maxStep,
        Math.hypot(
          player.position.x - before.x,
          player.position.y - before.y,
          player.position.z - before.z,
        ),
      );
    }
    expect(system.transport.status).toBe('RIDING');
    expect(system.transport.liftId).toBeNull();
    expect(slideTicks).toBeGreaterThanOrEqual(40);
    const exitSpawn = definition.spawnPoints.find((spawn) => spawn.id === 'lift-exit')!;
    const travel = Math.hypot(
      exitSpawn.position.x - seat.x,
      exitSpawn.position.y - seat.y,
      exitSpawn.position.z - seat.z,
    );
    // Smoothstep peaks at 1.5× the mean step: no single tick jumps the gap.
    expect(maxStep).toBeLessThan((travel / slideTicks) * 3 + 0.01);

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
    let tick = 0;
    system.update(tick++, FIXED_DT, player, { ...NO_INPUT, interactPressed: true });
    for (let i = 0; i < 72; i++) system.update(tick++, FIXED_DT, player, NO_INPUT);
    expect(system.transport.status).toBe('ON_LIFT');

    const s0 = { x: player.position.x, y: player.position.y, z: player.position.z };
    const chairs0 = system.chairPoses('lift-test').map((pose) => pose.position.z);
    for (let i = 0; i < 30; i++) system.update(tick++, FIXED_DT, player, NO_INPUT);
    const s1 = { x: player.position.x, y: player.position.y, z: player.position.z };
    const chairs1 = system.chairPoses('lift-test').map((pose) => pose.position.z);

    // Detachable terminal (P17): leaving the station the chair crawls at
    // 30% of line speed — 3 m/s × 0.3 × 0.5 s ≈ 0.45 m up the path.
    expect(s1.z).toBeLessThan(s0.z);
    const crawl = Math.hypot(s1.x - s0.x, s1.y - s0.y, s1.z - s0.z);
    expect(crawl).toBeGreaterThan(0.3);
    expect(crawl).toBeLessThan(0.6);
    expect(chairs0).not.toEqual(chairs1); // cadeiras se moveram
    // …then re-attaches: past the station zone it runs at line speed.
    for (let i = 0; i < 60 * 25 && system.transport.status === 'ON_LIFT'; i++) {
      system.update(tick++, FIXED_DT, player, NO_INPUT);
      if (Math.hypot(player.velocity.x, player.velocity.z) > 2.5) break;
    }
    expect(Math.hypot(player.velocity.x, player.velocity.z)).toBeGreaterThan(2.5);
  });

  it('G alterna o ALVO 1x ↔ 4x e o scale aplicado rampa suavemente', () => {
    const { system } = makeSystem();
    const player = playerAtBoarding();
    let tick = 0;

    system.update(tick++, FIXED_DT, player, { ...NO_INPUT, liftSpeedToggle: true });
    expect(system.transport.speedScaleTarget).toBe(4); // alvo flipa na hora
    expect(system.transport.speedScale).toBeGreaterThan(1); // aplicado rampa
    expect(system.transport.speedScale).toBeLessThan(4);
    for (let i = 0; i < 300; i++) system.update(tick++, FIXED_DT, player, NO_INPUT);
    expect(system.transport.speedScale).toBeCloseTo(4, 3); // converge no alvo

    system.update(tick++, FIXED_DT, player, { ...NO_INPUT, liftSpeedToggle: true });
    expect(system.transport.speedScaleTarget).toBe(1);
    for (let i = 0; i < 300; i++) system.update(tick++, FIXED_DT, player, NO_INPUT);
    expect(system.transport.speedScale).toBe(1);

    // fora da zona: interact não embarca
    const far = testPlayerState({ position: { x: 100, y: 62, z: 0 }, grounded: true });
    system.update(tick++, FIXED_DT, far, { ...NO_INPUT, interactPressed: true });
    expect(system.transport.status).toBe('RIDING');

    // na zona mas rápido demais: não embarca
    const fast = testPlayerState({
      position: { x: 0, y: 62, z: 0 },
      velocity: { x: 0, y: 0, z: 10 },
      grounded: true,
    });
    system.update(tick++, FIXED_DT, fast, { ...NO_INPUT, interactPressed: true });
    expect(system.transport.status).toBe('RIDING');

    // no ar: não embarca
    const airborne = testPlayerState({
      position: { x: 0, y: 62, z: 0 },
      grounded: false,
    });
    system.update(tick++, FIXED_DT, airborne, { ...NO_INPUT, interactPressed: true });
    expect(system.transport.status).toBe('RIDING');
  });

  it('rampToward: passo limitado pela taxa, convergência exata no alvo', () => {
    expect(rampToward(1, 4, 1.5, FIXED_DT)).toBeCloseTo(1 + 1.5 * FIXED_DT, 12);
    expect(rampToward(3.99, 4, 1.5, FIXED_DT)).toBe(4); // último passo não ultrapassa
    expect(rampToward(4, 1, 1.5, FIXED_DT)).toBeCloseTo(4 - 1.5 * FIXED_DT, 12);
    expect(rampToward(1.01, 1, 1.5, FIXED_DT)).toBe(1);
    expect(rampToward(2, 2, 1.5, FIXED_DT)).toBe(2);
  });

  it('embarcar muda o transporte; a interrupção da run é responsabilidade do RunSystem (P12.1 B)', () => {
    const { system } = makeSystem();
    const player = playerAtBoarding();
    system.update(65, FIXED_DT, player, { ...NO_INPUT, interactPressed: true });
    expect(system.transport.status).toBe('LIFT_BOARDING');
    // O LiftSystem nunca toca em RunState: quem interrompe a corrida é o
    // RunSystem ao ver o primeiro tick com riding=false (testado em
    // RunSystem.test.ts — "embarcar no lift INTERROMPE a run").
  });

  it('o cabo gira sempre: cadeiras sobem mesmo sem ninguém no lift', () => {
    const { system } = makeSystem();
    const far = testPlayerState({ position: { x: 100, y: 62, z: 0 }, grounded: true });
    const before = system.chairPoses('lift-test').map((p) => ({ ...p.position }));
    for (let i = 0; i < 60; i++) system.update(i, FIXED_DT, far, NO_INPUT);
    expect(system.transport.status).toBe('RIDING');
    const after = system.chairPoses('lift-test').map((p) => ({ ...p.position }));
    // 3 m/s × 1 s: every chair moved ≈3 m along the loop (none frozen)
    const moved = after.map((a, i) =>
      Math.hypot(a.x - before[i]!.x, a.y - before[i]!.y, a.z - before[i]!.z),
    );
    for (const d of moved) expect(d).toBeGreaterThan(0.5);
  });

  it('embarque sincroniza o cabo: a cadeira chega ao ponto de embarque no fim da espera', () => {
    for (const warmup of [0, 17, 44, 90]) {
      const { system } = makeSystem();
      const player = playerAtBoarding();
      let tick = 0;
      for (let i = 0; i < warmup; i++) system.update(tick++, FIXED_DT, player, NO_INPUT);
      system.update(tick++, FIXED_DT, player, { ...NO_INPUT, interactPressed: true });
      for (let i = 0; i < 72; i++) system.update(tick++, FIXED_DT, player, NO_INPUT);
      expect(system.transport.status).toBe('ON_LIFT');
      // seated at the loading point (path start), not teleported up the line
      expect(player.position.z).toBeGreaterThan(-0.5);
      expect(player.position.z).toBeLessThanOrEqual(0);
    }
  });

  it('chairCount tem piso mínimo (lifts curtos mostram cadeiras)', () => {
    const { system } = makeSystem();
    // path sintético ≈ 84.9 m < CHAIR_SPACING_M → cairia em 0/1 sem o piso
    expect(system.chairCount('lift-test')).toBeGreaterThanOrEqual(4);
  });
});

describe('LiftSystem side exits', () => {
  const left = { position: { x: -5, y: 130, z: -52 }, yawDeg: -90, label: 'Left Run' };
  const right = { position: { x: 30, y: 130, z: -52 }, yawDeg: 90, label: 'Right Run' };
  const withChoices = {
    ...definition,
    lifts: definition.lifts.map((lift) => ({
      ...lift,
      exitChoices: { left, right },
      // The side-exit top is a plaza: every exit keeps the dismount push.
      plazaTop: true,
    })),
  };
  const exit = definition.spawnPoints.find((spawn) => spawn.id === 'lift-exit')!;

  /** Boards, skips to the top and gets off holding `steer(ticksSinceStandingUp)`. */
  function getOff(steer: (sinceTicks: number) => number): PlayerState {
    const physics = new StubPhysicsWorld();
    const handle = physics.createBody({
      bodyType: 'dynamic',
      shape: { kind: 'capsule', halfHeight: 0.5, radius: 0.3 },
      position: { x: 0, y: 62, z: 0 },
      lockRotations: true,
    });
    const system = new LiftSystem(withChoices, physics, handle);
    const player = playerAtBoarding();
    let tick = 0;
    system.update(tick++, FIXED_DT, player, { ...NO_INPUT, interactPressed: true });
    for (let i = 0; i < 72; i++) system.update(tick++, FIXED_DT, player, NO_INPUT);
    system.update(tick++, FIXED_DT, player, { ...NO_INPUT, liftSkipToTop: true });
    let since = 0;
    for (let i = 0; i < 600 && system.transport.status !== 'RIDING'; i++) {
      const off = system.transport.status === 'DISEMBARKING';
      system.update(tick++, FIXED_DT, player, { ...NO_INPUT, steer: steer(off ? since++ : 0) });
    }
    expect(system.transport.status).toBe('RIDING');
    return player;
  }

  const speedOf = (p: PlayerState): number => Math.hypot(p.velocity.x, p.velocity.z);

  it('not leaning leaves by the exit spawn, with the plaza push', () => {
    const player = getOff(() => 0);
    expect(player.position.x).toBeCloseTo(exit.position.x, 3);
    expect(player.position.z).toBeCloseTo(exit.position.z, 3);
    expect(Math.cos(player.yaw - (exit.yawDeg * Math.PI) / 180)).toBeCloseTo(1, 6);
    expect(speedOf(player)).toBeCloseTo(6, 6);
  });

  it('leaning left or right releases at that side’s own point and heading', () => {
    for (const [steer, choice] of [
      [-1, left],
      [1, right],
    ] as const) {
      const player = getOff(() => steer);
      expect(player.position.x).toBeCloseTo(choice.position.x, 3);
      expect(player.position.z).toBeCloseTo(choice.position.z, 3);
      expect(player.velocity.x).toBeCloseTo(steer * 6, 6);
      expect(player.velocity.z).toBeCloseTo(0, 6);
    }
  });

  it('a timid lean picks nothing; letting go keeps the side picked', () => {
    expect(getOff(() => 0.2).position.x).toBeCloseTo(exit.position.x, 3);
    expect(getOff((since) => (since < 5 ? 1 : 0)).position.x).toBeCloseTo(right.position.x, 3);
  });

  it('a change of mind just after standing up is honoured, a late one is not', () => {
    expect(getOff((since) => (since < 20 ? -1 : 1)).position.x).toBeCloseTo(right.position.x, 3);
    expect(getOff((since) => (since < 70 ? 0 : 1)).position.x).toBeCloseTo(exit.position.x, 3);
  });

  it('the slide never jumps, even when re-planned mid-way', () => {
    const physics = new StubPhysicsWorld();
    const handle = physics.createBody({
      bodyType: 'dynamic',
      shape: { kind: 'capsule', halfHeight: 0.5, radius: 0.3 },
      position: { x: 0, y: 62, z: 0 },
      lockRotations: true,
    });
    const system = new LiftSystem(withChoices, physics, handle);
    const player = playerAtBoarding();
    let tick = 0;
    system.update(tick++, FIXED_DT, player, { ...NO_INPUT, interactPressed: true });
    for (let i = 0; i < 72; i++) system.update(tick++, FIXED_DT, player, NO_INPUT);
    system.update(tick++, FIXED_DT, player, { ...NO_INPUT, liftSkipToTop: true });
    let since = 0;
    let maxStep = 0;
    for (let i = 0; i < 600 && system.transport.status !== 'RIDING'; i++) {
      const off = system.transport.status === 'DISEMBARKING';
      const before = { ...player.position };
      system.update(tick++, FIXED_DT, player, { ...NO_INPUT, steer: off && since++ > 25 ? 1 : 0 });
      if (off) {
        maxStep = Math.max(
          maxStep,
          Math.hypot(player.position.x - before.x, player.position.z - before.z),
        );
      }
    }
    expect(player.position.x).toBeCloseTo(right.position.x, 3);
    expect(maxStep).toBeLessThan(0.5);
  });
});
