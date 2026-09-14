import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/simulation/Simulation';
import { StubPhysicsWorld } from './helpers/StubPhysicsWorld';
import { syntheticMountain } from './helpers/syntheticMountain';
import { createTerrainGrid } from '../src/simulation/mountain/TerrainGrid';
import { createInputSnapshot } from '../src/simulation/state/InputSnapshot';
import type { PhysicsWorld } from '../src/physics/PhysicsWorld';
import type { ArenaHandles } from '../src/simulation/systems/WorldSetup';
import type { WorldSetup } from '../src/simulation/Simulation';

const definition = syntheticMountain();

/** Arena plana com terrain collider + spawn numa região dada. */
function flatMountainWorld(spawnId: string): WorldSetup {
  return (physics: PhysicsWorld): ArenaHandles => {
    const terrain = createTerrainGrid(24, 24, 10, -120, -120);
    terrain.heights.fill(60);
    const ground = physics.createTerrainCollider(terrain);
    const spawn = definition.spawnPoints.find((point) => point.id === spawnId)!.position;
    const player = physics.createBody({
      bodyType: 'dynamic',
      shape: { kind: 'capsule', halfHeight: 0.5, radius: 0.3 },
      position: { ...spawn },
      lockRotations: true,
      friction: 0,
    });
    return { ground, player, spawn: { ...spawn } };
  };
}

function neutral(seq: number) {
  return createInputSnapshot(seq);
}

describe('Integração Simulation + montanha contínua (Stub)', () => {
  it('run inicia ao cruzar/região de spawn e avança RUNNING com ticks', () => {
    // spawn-top está DENTRO da start-blue (XZ (0, ~5) vs centro (0,0) r10)
    const sim = new Simulation({
      physics: new StubPhysicsWorld(),
      worldSetup: flatMountainWorld('spawn-top'),
      mountain: definition,
    });
    for (let i = 0; i < 10; i++) {
      sim.applyInput(neutral(i));
      sim.step();
    }
    expect(sim.state.run.status).toBe('RUNNING');
    expect(sim.state.run.index).toBe(1);
    expect(sim.mountainSystems).not.toBeNull();
    expect(sim.state.piste.insideKnownPiste).toBe(true); // spawn sobre a blue
  });

  it('loop de lift completo por INPUT: embarca → sobe → skip → desembarca → RIDING', () => {
    const sim = new Simulation({
      physics: new StubPhysicsWorld(),
      worldSetup: flatMountainWorld('spawn-lift-base'),
      mountain: definition,
    });
    // assenta no chão
    for (let i = 0; i < 90; i++) {
      sim.applyInput(neutral(i));
      sim.step();
    }
    expect(sim.state.run.status).toBe('IDLE'); // base do lift não é start region

    // F pressionado → boarding
    const board = createInputSnapshot(100);
    board.interactPressed = true;
    sim.applyInput(board);
    sim.step();
    expect(sim.state.transport.status).toBe('LIFT_BOARDING');

    for (let i = 0; i < 80; i++) {
      sim.applyInput(neutral(101 + i));
      sim.step();
    }
    expect(sim.state.transport.status).toBe('ON_LIFT');

    // H (skip) → topo
    const skip = createInputSnapshot(200);
    skip.liftSkipToTop = true;
    sim.applyInput(skip);
    sim.step();
    sim.applyInput(neutral(201));
    sim.step();
    sim.applyInput(neutral(202));
    sim.step();

    expect(sim.state.transport.status).toBe('RIDING');
    expect(sim.state.transport.liftId).toBeNull();
    expect(sim.mountainSystems!.liftSystem.completedRides).toHaveLength(1);
    const exit = definition.spawnPoints.find((spawn) => spawn.id === 'lift-exit')!;
    // desembarque + 1 tick de física: player perto do exit, deslizando
    const dx = sim.state.player.position.x - exit.position.x;
    const dz = sim.state.player.position.z - exit.position.z;
    expect(Math.hypot(dx, dz)).toBeLessThan(1);
    expect(Math.hypot(sim.state.player.velocity.x, sim.state.player.velocity.z)).toBeGreaterThan(
      0.5,
    );
    // física da prancha reativada (no terreno de teste o exit está no ar:
    // alguns centésimos de airtime real são esperados, não segundos de lift)
    expect(sim.state.player.airtimeSec).toBeLessThan(0.1);
  });

  it('mesma seed + mesmos inputs em montanha → estados idênticos (determinismo)', () => {
    const make = () =>
      new Simulation({
        physics: new StubPhysicsWorld(),
        worldSetup: flatMountainWorld('spawn-lift-base'),
        mountain: definition,
        seed: 42,
      });
    const a = make();
    const b = make();
    for (let i = 0; i < 120; i++) {
      const input = neutral(i);
      input.moveRight = (i % 7) / 7 - 0.5;
      a.applyInput(input);
      a.step();
      b.applyInput(input);
      b.step();
    }
    expect(JSON.stringify(a.state)).toBe(JSON.stringify(b.state));
  });
});
