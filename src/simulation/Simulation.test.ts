import { describe, expect, it } from 'vitest';
import { Simulation } from './Simulation';
import { StubPhysicsWorld } from '../../tests/helpers/StubPhysicsWorld';
import { FIXED_DT, PLAYER_HALF_EXTENT } from './config';
import { Rng } from './Rng';
import type { InputSnapshot } from './state/InputSnapshot';

function makeSim(): Simulation {
  return new Simulation({ physics: new StubPhysicsWorld() });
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
      jump,
      jumpPressed: jump && !previousJump,
      brake: false,
      tuck: false,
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

  it('repousa no chão e reporta grounded', () => {
    const sim = makeSim();
    for (let i = 0; i < 120; i++) sim.step(); // 2 s
    expect(sim.state.player.grounded).toBe(true);
    expect(sim.state.player.position.y).toBeCloseTo(PLAYER_HALF_EXTENT, 2);
    expect(Math.abs(sim.state.player.velocity.y)).toBeLessThan(0.01);
  });

  it('input horizontal empurra o jogador na direção desejada', () => {
    const sim = makeSim();
    for (let i = 0; i < 60; i++) sim.step(); // assentar no chão
    const x0 = sim.state.player.position.x;
    sim.applyInput({
      seq: 1,
      moveForward: 0,
      moveRight: 1,
      jump: false,
      jumpPressed: false,
      brake: false,
      tuck: false,
    });
    for (let i = 0; i < 60; i++) sim.step();
    expect(sim.state.player.position.x).toBeGreaterThan(x0 + 1);
    expect(sim.state.player.velocity.x).toBeGreaterThan(4);
  });

  it('jumpPressed no chão gera velocidade vertical', () => {
    const sim = makeSim();
    for (let i = 0; i < 90; i++) sim.step();
    sim.applyInput({
      seq: 1,
      moveForward: 0,
      moveRight: 0,
      jump: true,
      jumpPressed: true,
      brake: false,
      tuck: false,
    });
    sim.step();
    expect(sim.state.player.velocity.y).toBeGreaterThan(1);
    expect(sim.state.player.position.y).toBeGreaterThan(PLAYER_HALF_EXTENT);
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
    expect(roundTrip.player.board.edge).toBe('none');
  });
});
