import { describe, expect, it } from 'vitest';
import { runScenario, type ScenarioDefinition } from './scenarios/Scenario';
import { StubPhysicsWorld } from './helpers/StubPhysicsWorld';
import { syntheticMountain } from './helpers/syntheticMountain';
import { createTerrainGrid } from '../src/simulation/mountain/TerrainGrid';
import { createInputSnapshot, type InputSnapshot } from '../src/simulation/state/InputSnapshot';
import { PLAYER_HALF_EXTENT } from '../src/simulation/config';
import type { PhysicsWorld } from '../src/physics/PhysicsWorld';
import type { ArenaHandles } from '../src/simulation/systems/WorldSetup';
import type { WorldSetup } from '../src/simulation/Simulation';
import type { SimulationState } from '../src/simulation/state/SimulationState';

const definition = syntheticMountain();

/** Arena plana com terrain collider + spawn numa região dada. */
function flatMountainWorld(spawnId: string): WorldSetup {
  return (physics: PhysicsWorld): ArenaHandles => {
    const terrain = createTerrainGrid(24, 24, 10, -120, -120);
    terrain.heights.fill(60);
    const ground = physics.createTerrainCollider(terrain);
    const spawn = definition.spawnPoints.find((point) => point.id === spawnId)!.position;
    // O y do definition é a altitude da montanha real (ex.: cume 500); aqui o
    // terreno do fixture é plano em 60. Nasce APOIADO no chão: gatilhos de run
    // por região exigem contato real desde o R2 (grounded || banda Y).
    const playerSpawn = { x: spawn.x, y: 60 + PLAYER_HALF_EXTENT, z: spawn.z };
    const player = physics.createBody({
      bodyType: 'dynamic',
      shape: { kind: 'capsule', halfHeight: 0.5, radius: 0.3 },
      position: { ...playerSpawn },
      lockRotations: true,
      friction: 0,
    });
    return { ground, player, spawn: { ...playerSpawn } };
  };
}

function neutral(tick: number): InputSnapshot {
  return createInputSnapshot(tick);
}

function scenarioAt(
  spawnId: string,
  ticks: number,
  input: (tick: number, state: Readonly<SimulationState>) => InputSnapshot,
  seed = 1,
): ScenarioDefinition {
  return {
    name: `mountain-${spawnId}`,
    seed,
    ticks,
    worldSetup: flatMountainWorld(spawnId),
    input,
  };
}

describe('Integração Simulation + montanha contínua (via runScenario)', () => {
  it('run inicia ao cruzar/região de spawn e avança RUNNING com ticks', () => {
    // spawn-top está DENTRO da start-blue (XZ (0, ~5) vs centro (0,0) r10)
    const result = runScenario(scenarioAt('spawn-top', 10, neutral), {
      physics: new StubPhysicsWorld(),
      mountain: definition,
    });

    expect(result.finalState.run.status).toBe('RUNNING');
    expect(result.finalState.run.index).toBe(1);
    expect(result.simulation.mountainSystems).not.toBeNull();
    expect(result.finalState.piste.insideKnownPiste).toBe(true); // spawn sobre a blue
  });

  it('loop de lift completo por INPUT: embarca → sobe → skip → desembarca → RIDING', () => {
    // spawn-lift-base não é start region (run segue IDLE); F embarca, H pula o cabo.
    let skipSent = false;
    const input = (tick: number, state: Readonly<SimulationState>): InputSnapshot => {
      const snap = neutral(tick);
      if (state.transport.status === 'RIDING' && tick === 90) {
        snap.interactPressed = true;
      }
      if (state.transport.status === 'ON_LIFT' && !skipSent) {
        snap.liftSkipPressed = true;
        skipSent = true;
      }
      return snap;
    };
    // Embarque (t90) + boarding (72) + skip + o deslize de desembarque (até
    // 160 ticks) + 2 ticks de checagem. Mais que isso seria demais: o exit
    // sintético está 70 m acima do terreno plano e o player terminaria EM
    // QUEDA REAL.
    const result = runScenario(scenarioAt('spawn-lift-base', 328, input), {
      physics: new StubPhysicsWorld(),
      mountain: definition,
    });

    expect(result.finalState.run.status).toBe('IDLE'); // base do lift não é start region
    expect(result.finalState.transport.status).toBe('RIDING');
    expect(result.finalState.transport.liftId).toBeNull();
    expect(result.simulation.mountainSystems!.liftSystem.completedRides).toHaveLength(1);

    const exit = definition.spawnPoints.find((spawn) => spawn.id === 'lift-exit')!;
    // desembarque + deslize residual no plano: perto do exit, sem airtime de lift
    const p = result.finalState.player.position;
    expect(Math.hypot(p.x - exit.position.x, p.z - exit.position.z)).toBeLessThan(5);
    expect(result.finalState.player.airtimeSec).toBeLessThan(0.1);
  });

  it('warpTo aborts the run, parks the rider at the spawn and is refused on a lift', () => {
    const { simulation } = runScenario(scenarioAt('spawn-top', 10, neutral), {
      physics: new StubPhysicsWorld(),
      mountain: definition,
    });
    expect(simulation.state.run.status).toBe('RUNNING');
    const away = { position: { x: 80, y: 60 + PLAYER_HALF_EXTENT, z: 60 }, yawDeg: 90 };
    expect(simulation.warpTo(away)).toBe(true);
    expect(simulation.state.run.status).toBe('ABORTED');
    expect(simulation.state.player.position).toEqual(away.position);
    expect(simulation.state.player.velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect(simulation.state.player.yaw).toBeCloseTo(Math.PI / 2);
    expect(simulation.previousState.player.position).toEqual(away.position);
    expect(simulation.mountainSystems!.runSystem.completed).toHaveLength(0);
    simulation.step();
    const p = simulation.state.player.position;
    expect(Math.hypot(p.x - 80, p.z - 60)).toBeLessThan(1);

    const boarding = (tick: number, state: Readonly<SimulationState>): InputSnapshot => {
      const snap = neutral(tick);
      if (state.transport.status === 'RIDING' && tick === 90) snap.interactPressed = true;
      return snap;
    };
    const lift = runScenario(scenarioAt('spawn-lift-base', 200, boarding), {
      physics: new StubPhysicsWorld(),
      mountain: definition,
    });
    expect(lift.simulation.state.transport.status).not.toBe('RIDING');
    const before = { ...lift.simulation.state.player.position };
    expect(lift.simulation.warpTo(away)).toBe(false);
    expect(lift.simulation.state.player.position).toEqual(before);
  });

  it('mesma seed + mesmos inputs em montanha → estados idênticos (determinismo)', () => {
    const scripted = (tick: number): InputSnapshot => {
      const snap = neutral(tick);
      snap.moveRight = (tick % 7) / 7 - 0.5;
      return snap;
    };
    const make = () =>
      runScenario(scenarioAt('spawn-lift-base', 120, scripted, 42), {
        physics: new StubPhysicsWorld(),
        mountain: definition,
      });
    const a = make();
    const b = make();
    expect(JSON.stringify(a.finalState)).toBe(JSON.stringify(b.finalState));
  });
});
