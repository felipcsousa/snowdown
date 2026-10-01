import { describe, expect, it } from 'vitest';
import { Simulation, type WorldSetup } from './Simulation';
import { StubPhysicsWorld } from '../../tests/helpers/StubPhysicsWorld';
import { syntheticMountain } from '../../tests/helpers/syntheticMountain';
import { createTerrainGrid } from './mountain/TerrainGrid';
import { createInputSnapshot, type InputSnapshot } from './state/InputSnapshot';
import { PLAYER_HALF_EXTENT } from './config';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { ArenaHandles } from './systems/WorldSetup';

const definition = syntheticMountain();

/** Arena plana (terreno a 60 m) com spawn do definition — mesmo fixture do
 *  mountainSimulation.test.ts, para dirigir a Simulation por QUADROS. */
function flatMountainWorld(spawnId: string): WorldSetup {
  return (physics: PhysicsWorld): ArenaHandles => {
    const terrain = createTerrainGrid(24, 24, 10, -120, -120);
    terrain.heights.fill(60);
    const ground = physics.createTerrainCollider(terrain);
    const spawn = definition.spawnPoints.find((point) => point.id === spawnId)!.position;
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

function makeSim(spawnId = 'spawn-lift-base'): Simulation {
  return new Simulation({
    physics: new StubPhysicsWorld(),
    worldSetup: flatMountainWorld(spawnId),
    mountain: definition,
  });
}

function neutral(seq: number): InputSnapshot {
  return createInputSnapshot(seq);
}

/** Um quadro renderizado: aplica o snapshot e roda `ticks` passos fixos. */
function frame(sim: Simulation, input: InputSnapshot, ticks: number): void {
  sim.applyInput(input);
  for (let i = 0; i < ticks; i++) sim.step();
}

/** Quadros neutros até estabilizar no chão (capsula assenta + probe grounded). */
function settle(sim: Simulation, frames: number, seqStart: number): number {
  for (let i = 0; i < frames; i++) frame(sim, neutral(seqStart + i), 1);
  return seqStart + frames;
}

describe('Eventos discretos — consumo exatamente uma vez (P12.1 A)', () => {
  it('liftSpeedPressed em quadro de 1 tick alterna uma vez (4x)', () => {
    const sim = makeSim();
    let seq = settle(sim, 90, 0);
    const toggle = neutral(seq++);
    toggle.liftSpeedPressed = true;
    frame(sim, toggle, 1);
    expect(sim.state.transport.speedScaleTarget).toBe(4);
  });

  it('liftSpeedPressed em quadro de 2 ticks NÃO alterna duas vezes', () => {
    const sim = makeSim();
    let seq = settle(sim, 90, 0);
    const toggle = neutral(seq++);
    toggle.liftSpeedPressed = true;
    frame(sim, toggle, 2);
    // O consumo duplo voltaria o alvo a 1 — o bug diagnosticado.
    expect(sim.state.transport.speedScaleTarget).toBe(4);
  });

  it('liftSpeedPressed em quadro de 5 ticks (MAX_SUBSTEPS) alterna uma vez', () => {
    const sim = makeSim();
    let seq = settle(sim, 90, 0);
    const toggle = neutral(seq++);
    toggle.liftSpeedPressed = true;
    frame(sim, toggle, 5);
    expect(sim.state.transport.speedScaleTarget).toBe(4);
  });

  it('evento em quadro SEM ticks sobrevive até o próximo tick que rodar', () => {
    const sim = makeSim();
    let seq = settle(sim, 90, 0);
    const toggle = neutral(seq++);
    toggle.liftSpeedPressed = true;
    frame(sim, toggle, 0); // quadro renderizou, nenhum tick consumiu
    frame(sim, neutral(seq++), 1); // o próximo tick ainda vê o evento
    expect(sim.state.transport.speedScaleTarget).toBe(4);
  });

  it('segurar a tecla não gera repetição; soltar e pressionar gera novo evento', () => {
    const sim = makeSim();
    let seq = settle(sim, 90, 0);

    const press = neutral(seq++);
    press.liftSpeedPressed = true;
    frame(sim, press, 1);
    expect(sim.state.transport.speedScaleTarget).toBe(4);

    // segurando (o snapshot só carrega a EDGE do press: quadros seguintes
    // vêm com liftSpeedPressed=false): nenhum novo toggle
    frame(sim, neutral(seq++), 1);
    expect(sim.state.transport.speedScaleTarget).toBe(4);

    // novo press (soltou e pressionou de novo): segundo toggle → 1
    const pressAgain = neutral(seq++);
    pressAgain.liftSpeedPressed = true;
    frame(sim, pressAgain, 1);
    expect(sim.state.transport.speedScaleTarget).toBe(1);
  });

  it('embarque: interact em quadro de 2 ticks embarca uma única vez', () => {
    const sim = makeSim();
    let seq = settle(sim, 90, 0);
    const press = neutral(seq++);
    press.interactPressed = true;
    frame(sim, press, 2);
    expect(sim.state.transport.status).toBe('LIFT_BOARDING');
    expect(sim.state.transport.liftId).toBe('lift-test');
  });

  it('embarque: interact em quadro sem ticks sobrevive', () => {
    const sim = makeSim();
    let seq = settle(sim, 90, 0);
    const press = neutral(seq++);
    press.interactPressed = true;
    frame(sim, press, 0);
    expect(sim.state.transport.status).toBe('RIDING'); // nada rodou ainda
    frame(sim, neutral(seq++), 1);
    expect(sim.state.transport.status).toBe('LIFT_BOARDING');
  });

  it('jump: press em quadro sem ticks ainda dispara o pop no próximo tick', () => {
    const sim = makeSim();
    let seq = settle(sim, 90, 0);
    expect(sim.state.player.grounded).toBe(true);

    const press = neutral(seq++);
    press.jump = true;
    press.jumpPressed = true;
    frame(sim, press, 0); // evento enfileirado, nenhum tick
    frame(sim, neutral(seq++), 1);
    expect(sim.state.player.velocity.y).toBeGreaterThan(3);
  });

  it('jump: toque (press+release) em quadro de 2 ticks dispara o pop exatamente uma vez', () => {
    const sim = makeSim();
    let seq = settle(sim, 90, 0);

    // P20: segurar carrega, soltar dispara — um toque dentro do quadro
    // enfileira os dois eventos e o pop sai uma vez só.
    const press = neutral(seq++);
    press.jump = false;
    press.jumpPressed = true;
    sim.applyInput(press);
    const pops: number[] = [];
    for (let i = 0; i < 2; i++) {
      const before = sim.state.player.velocity.y;
      sim.step();
      const after = sim.state.player.velocity.y;
      if (after - before > 3) pops.push(i);
    }
    expect(pops).toEqual([0]);
  });

  it('skate: press em quadro sem ticks ainda arma/dispara no próximo tick', () => {
    const sim = makeSim();
    let seq = settle(sim, 90, 0);
    const press = neutral(seq++);
    press.skatePressed = true;
    frame(sim, press, 0);
    frame(sim, neutral(seq++), 1);
    expect(sim.state.player.skateCooldownSec).toBeGreaterThan(0);
  });

  it('skip to top em quadro de 2 ticks desembarca com exatamente uma ride', () => {
    const sim = makeSim();
    let seq = settle(sim, 90, 0);
    const board = neutral(seq++);
    board.interactPressed = true;
    frame(sim, board, 1);
    for (let i = 0; i < 72; i++) frame(sim, neutral(seq++), 1); // LIFT_BOARDING → ON_LIFT
    expect(sim.state.transport.status).toBe('ON_LIFT');

    const skip = neutral(seq++);
    skip.liftSkipPressed = true;
    frame(sim, skip, 2); // skip no 1º tick; daí o deslize de desembarque
    for (let i = 0; i < 200 && sim.state.transport.status !== 'RIDING'; i++) {
      frame(sim, neutral(seq++), 1);
    }
    expect(sim.state.transport.status).toBe('RIDING');
    expect(sim.mountainSystems!.liftSystem.completedRides).toHaveLength(1);
  });
});

describe('Eventos discretos — invariância ao agrupamento de quadros', () => {
  /** Timeline de ações em TERMOS DE QUADROS (não de ticks). Cada entrada é o
   *  snapshot daquele quadro; o agendamento decide quantos ticks cada quadro
   *  executa (0..5). Os eventos discretos precisam produzir o mesmo gameplay
   *  em qualquer agendamento. */
  interface ActionFrame {
    kind: 'neutral' | 'toggleSpeed' | 'interact' | 'skip';
  }

  function buildTimeline(): ActionFrame[] {
    const frames: ActionFrame[] = [];
    for (let i = 0; i < 90; i++) frames.push({ kind: 'neutral' }); // assenta
    frames.push({ kind: 'toggleSpeed' }); // G → 4x
    for (let i = 0; i < 20; i++) frames.push({ kind: 'neutral' });
    frames.push({ kind: 'interact' }); // F → embarca
    for (let i = 0; i < 90; i++) frames.push({ kind: 'neutral' }); // boarding + subida
    frames.push({ kind: 'toggleSpeed' }); // G → 1x
    frames.push({ kind: 'skip' }); // H → topo
    for (let i = 0; i < 340; i++) frames.push({ kind: 'neutral' }); // deslize de desembarque
    return frames;
  }

  function runTimeline(schedule: (frameIndex: number) => number): Simulation {
    const sim = makeSim();
    const timeline = buildTimeline();
    let seq = 0;
    for (let f = 0; f < timeline.length; f++) {
      const action = timeline[f]!;
      const snap = neutral(seq++);
      if (action.kind === 'toggleSpeed') snap.liftSpeedPressed = true;
      if (action.kind === 'interact') snap.interactPressed = true;
      if (action.kind === 'skip') snap.liftSkipPressed = true;
      frame(sim, snap, schedule(f));
    }
    return sim;
  }

  it('mesma timeline com 1 tick/quadro vs [0,2] alternado vs [0,1,2,5] → mesmo gameplay discreto', () => {
    const onePerFrame = runTimeline(() => 1);
    const zeroTwo = runTimeline((f) => (f % 2 === 0 ? 0 : 2));
    const mixed = runTimeline((f) => [0, 1, 2, 5][f % 4]!);

    for (const sim of [onePerFrame, zeroTwo, mixed]) {
      const transport = sim.state.transport;
      expect(transport.status).toBe('RIDING'); // skip → desembarque → riding
      expect(transport.liftId).toBeNull();
      expect(transport.speedScaleTarget).toBe(1); // dois toggles, consumo único
      expect(sim.mountainSystems!.liftSystem.completedRides).toHaveLength(1);
      expect(sim.state.run.status).toBe('IDLE'); // base do lift não é start
    }
  });
});
