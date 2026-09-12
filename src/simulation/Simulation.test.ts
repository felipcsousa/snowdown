import { describe, expect, it } from 'vitest';
import { Simulation } from './Simulation';
import { StubPhysicsWorld } from '../../tests/helpers/StubPhysicsWorld';
import { FIXED_DT, PLAYER_HALF_EXTENT } from './config';
import { DEFAULT_TUNING } from './tuning/SnowboardTuning';
import { Rng } from './Rng';
import type { InputSnapshot } from './state/InputSnapshot';

function makeSim(): Simulation {
  return new Simulation({ physics: new StubPhysicsWorld() });
}

function neutralInput(seq = 0): InputSnapshot {
  return {
    seq,
    moveForward: 0,
    moveRight: 0,
    heelPressure: 0,
    toePressure: 0,
    jump: false,
    jumpPressed: false,
    brake: 0,
    tuck: 0,
  };
}

function scriptedInputs(count: number, seed: number): InputSnapshot[] {
  const rng = new Rng(seed);
  const snapshots: InputSnapshot[] = [];
  let previousJump = false;
  for (let i = 0; i < count; i++) {
    const jump = rng.next() < 0.1;
    snapshots.push({
      seq: i,
      moveForward: rng.range(-1, 1),
      moveRight: rng.range(-1, 1),
      heelPressure: 0,
      toePressure: 0,
      jump,
      jumpPressed: jump && !previousJump,
      brake: 0,
      tuck: 0,
    });
    previousJump = jump;
  }
  return snapshots;
}

describe('Simulation', () => {
  it('incrementa tick e tempo de simulação por passo fixo', () => {
    const sim = makeSim();
    expect(sim.state.tick).toBe(0);
    sim.step();
    sim.step();
    sim.step();
    expect(sim.state.tick).toBe(3);
    expect(sim.state.run.elapsedSec).toBeCloseTo(3 * FIXED_DT, 6);
    expect(sim.state.run.started).toBe(true);
  });

  it('repousa no chão e reporta grounded com probe completo', () => {
    const sim = makeSim();
    for (let i = 0; i < 120; i++) sim.step(); // 2 s
    const p = sim.state.player;
    expect(p.grounded).toBe(true);
    expect(p.position.y).toBeCloseTo(PLAYER_HALF_EXTENT, 2);
    expect(p.distanceFromGround).toBeCloseTo(0, 3);
    expect(p.groundPoint.y).toBeCloseTo(0, 3); // topo do chão
    expect(p.slopeAngleDeg).toBeCloseTo(0, 3);
    expect(Math.abs(p.velocity.y)).toBeLessThan(0.01);
  });

  it('steering (A/D) gira o yaw sem deslizar lateralmente no plano', () => {
    const sim = makeSim();
    for (let i = 0; i < 60; i++) sim.step(); // assentar
    const yaw0 = sim.state.player.yaw;
    const input = neutralInput(1);
    input.moveRight = 1;
    sim.applyInput(input);
    for (let i = 0; i < 60; i++) sim.step();
    const p = sim.state.player;
    expect(p.yaw).toBeGreaterThan(yaw0 + 0.3); // autoridade base 0.25 × 2.2 rad/s
    expect(Math.hypot(p.velocity.x, p.velocity.z)).toBeLessThan(0.5); // grip matou o lateral
  });

  it('jumpPressed no chão gera velocidade ao longo do boardUp', () => {
    const sim = makeSim();
    for (let i = 0; i < 90; i++) sim.step();
    const input = neutralInput(1);
    input.jump = true;
    input.jumpPressed = true;
    sim.applyInput(input);
    sim.step();
    // sobe além da margem do probe (0.25 m) antes de considerar airborne
    sim.applyInput(neutralInput(2));
    for (let i = 0; i < 10; i++) sim.step();
    const p = sim.state.player;
    expect(p.velocity.y).toBeGreaterThan(1);
    expect(p.grounded).toBe(false);
    expect(p.airtimeSec).toBeGreaterThan(0);
    expect(p.distanceFromGround).toBeGreaterThan(0.1);
  });

  it('landing realinha a velocidade ao plano (v_n some em ~0.1s)', () => {
    const sim = makeSim();
    for (let i = 0; i < 90; i++) sim.step(); // assentar
    // teleporta para cima com velocidade descendente forte
    const input = neutralInput(2);
    input.jump = true;
    input.jumpPressed = true;
    sim.applyInput(input);
    sim.step();
    // solta o input (edge de pulo não pode persistir) e aguarda queda + pouso
    sim.applyInput(neutralInput(3));
    for (let i = 0; i < 90; i++) sim.step();
    const p = sim.state.player;
    expect(p.grounded).toBe(true);
    expect(Math.abs(p.velocity.y)).toBeLessThan(0.5);
    expect(p.airtimeSec).toBe(0);
  });

  it('mesma seed + mesmo stream de inputs → estados idênticos (determinismo)', () => {
    const inputs = scriptedInputs(240, 1234);

    const a = makeSim();
    const b = makeSim();
    for (const input of inputs) {
      a.applyInput(input);
      a.step();
      b.applyInput(input);
      b.step();
    }
    expect(JSON.stringify(a.state)).toBe(JSON.stringify(b.state));
  });

  it('estado é serializável como JSON puro', () => {
    const sim = makeSim();
    sim.step();
    const roundTrip = JSON.parse(JSON.stringify(sim.state)) as typeof sim.state;
    expect(roundTrip.tick).toBe(sim.state.tick);
    expect(roundTrip.player.position).toEqual(sim.state.player.position);
    expect(roundTrip.player.board.edgeSide).toBe('none');
    expect(roundTrip.player.boardUp).toEqual({ x: 0, y: 1, z: 0 });
    expect(roundTrip.player.board.slipAngleDeg).toBe(0);
  });

  it('tuning centralizado: glide < plow, curvas de edge presentes', () => {
    expect(DEFAULT_TUNING.glideFriction).toBeLessThan(DEFAULT_TUNING.plowFriction);
    expect(DEFAULT_TUNING.baseLateralGrip).toBeGreaterThan(0);
  });
});
