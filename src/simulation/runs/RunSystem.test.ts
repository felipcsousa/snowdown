import { describe, expect, it } from 'vitest';
import { RunSystem } from './RunSystem';
import { createRunState } from '../state/RunState';
import { testPlayerState } from '../../../tests/helpers/testPlayerState';
import { syntheticMountain } from '../../../tests/helpers/syntheticMountain';
import { FIXED_DT } from '../config';
import type { PisteTracking } from '../mountain/PisteTrackingSystem';
import type { PlayerState } from '../state/PlayerState';

const definition = syntheticMountain();

function trackingInside(pisteId: string): PisteTracking {
  return {
    currentPisteId: pisteId,
    nearestPisteId: pisteId,
    distanceFromCenterline: 2,
    insideKnownPiste: true,
    offPiste: false,
  };
}

function trackingOff(nearest: string): PisteTracking {
  return {
    currentPisteId: null,
    nearestPisteId: nearest,
    distanceFromCenterline: 60,
    insideKnownPiste: false,
    offPiste: true,
  };
}

/** Driver mínimo: um tick do RunSystem com estados prev/curr sintéticos. */
function tick(
  system: RunSystem,
  run: ReturnType<typeof createRunState>,
  from: PlayerState,
  to: PlayerState,
  tracking: PisteTracking,
  tickNumber: number,
  dt: number = FIXED_DT,
  riding: boolean = true,
): void {
  system.update(run, from, to, tracking, tickNumber, dt, riding);
}

describe('RunSystem — estado da run', () => {
  it('READY(IDLE) → RUNNING ao cruzar start region; RUNNING → FINISHED no finish', () => {
    const system = new RunSystem(definition);
    const run = createRunState();
    const outside = testPlayerState({ position: { x: 40, y: 500, z: 0 }, grounded: true });
    const atStart = testPlayerState({ position: { x: 0, y: 500, z: -2 }, grounded: true });
    tick(system, run, outside, atStart, trackingInside('blue-test'), 10);
    expect(run.status).toBe('RUNNING');
    expect(run.index).toBe(1);
    expect(run.startTick).toBe(10);

    // desce alguns ticks
    let pos = atStart;
    for (let i = 0; i < 60; i++) {
      const next = testPlayerState({
        position: { x: pos.position.x, y: pos.position.y - 0.5, z: pos.position.z - 1 },
        velocity: { x: 0, y: -3, z: -10 },
        grounded: true,
      });
      const prev = pos;
      pos = next;
      tick(system, run, prev, next, trackingInside('blue-test'), 11 + i);
    }
    expect(run.elapsedTicks).toBe(60);

    // cruza o finish
    const atFinish = testPlayerState({
      position: { x: 0, y: pos.position.y - 0.2, z: -900 },
      grounded: true,
    });
    tick(system, run, pos, atFinish, trackingInside('blue-test'), 100);
    expect(run.status).toBe('FINISHED');
    expect(run.finishTick).toBe(100);
    expect(system.completed).toHaveLength(1);
  });

  it('stats congelam no FINISHED e o jogador continua fisicamente solto', () => {
    const system = new RunSystem(definition);
    const run = createRunState();
    const start = testPlayerState({ position: { x: 0, y: 500, z: -2 }, grounded: true });
    tick(system, run, start, start, trackingInside('blue-test'), 1);
    const atFinish = testPlayerState({
      position: { x: 0, y: 480, z: -900 },
      velocity: { x: 0, y: 0, z: -12 },
      grounded: true,
    });
    tick(system, run, start, atFinish, trackingInside('blue-test'), 2);
    expect(run.status).toBe('FINISHED');
    const completed = system.completed[0]!;
    const frozen = completed.stats.distanceM;

    // segue deslizando: stats NÃO mudam (freeze), sem novas runs
    const later = testPlayerState({
      position: { x: 5, y: 470, z: -960 },
      velocity: { x: 0, y: 0, z: -10 },
      grounded: true,
    });
    tick(system, run, atFinish, later, trackingOff('blue-test'), 3);
    tick(system, run, later, later, trackingOff('blue-test'), 4);
    expect(system.completed).toHaveLength(1);
    expect(system.completed[0]!.stats.distanceM).toBe(frozen);
  });

  it('cruzar finish e depois outro start inicia run nova com index incrementado', () => {
    const system = new RunSystem(definition);
    const run = createRunState();
    const a = testPlayerState({ position: { x: 0, y: 500, z: -2 }, grounded: true });
    tick(system, run, a, a, trackingInside('blue-test'), 1);
    const finish = testPlayerState({ position: { x: 0, y: 480, z: -900 }, grounded: true });
    tick(system, run, a, finish, trackingInside('blue-test'), 2);
    expect(run.status).toBe('FINISHED');

    const backAtStart = testPlayerState({ position: { x: 0, y: 500, z: -3 }, grounded: true });
    tick(system, run, finish, backAtStart, trackingInside('blue-test'), 3);
    expect(run.status).toBe('RUNNING');
    expect(run.index).toBe(2);
    expect(run.elapsedTicks).toBe(0);
  });

  it('queda: transição para FALLEN conta fall exatamente uma vez', () => {
    const system = new RunSystem(definition);
    const run = createRunState();
    const start = testPlayerState({ position: { x: 0, y: 500, z: -2 }, grounded: true });
    tick(system, run, start, start, trackingInside('blue-test'), 1);
    const airborne = testPlayerState({
      position: { x: 0, y: 400, z: -30 },
      grounded: false,
    });
    // P8: quem detecta a queda é o RiderConditionSystem (FSM); o RunSystem
    // apenas OBSERVA a transição RIDING → FALLEN — exatamente um evento.
    const fallen = testPlayerState({
      position: { x: 0, y: 380, z: -35 },
      velocity: { x: 0, y: -1, z: -10 },
      grounded: true,
      condition: 'FALLEN',
    });
    tick(system, run, airborne, fallen, trackingInside('blue-test'), 2);
    // run ainda RUNNING: checa via continue até finish (já recuperado)
    const recovered = testPlayerState({
      position: { x: 0, y: 370, z: -40 },
      grounded: true,
      condition: 'RIDING',
    });
    tick(system, run, fallen, recovered, trackingInside('blue-test'), 3);
    const atFinish = testPlayerState({ position: { x: 0, y: 300, z: -900 }, grounded: true });
    tick(system, run, recovered, atFinish, trackingInside('blue-test'), 4);
    expect(system.completed[0]!.stats.falls).toBe(1);
  });
  it('voando sobre a região NÃO dispara start/finish (exige contato ou banda Y)', () => {
    const system = new RunSystem(definition);
    const run = createRunState();

    // airborne sobre a start region: nada acontece
    const overhead = testPlayerState({
      position: { x: 0, y: 520, z: -2 },
      grounded: false,
    });
    tick(system, run, overhead, overhead, trackingInside('blue-test'), 1);
    expect(run.status).toBe('IDLE');

    // ...mas pousando dentro dela inicia a run
    tick(
      system,
      run,
      overhead,
      testPlayerState({ position: { x: 0, y: 500, z: -2 }, grounded: true }),
      trackingInside('blue-test'),
      2,
    );
    expect(run.status).toBe('RUNNING');

    // desce até perto do finish
    let pos = testPlayerState({ position: { x: 0, y: 499, z: -10 }, grounded: true });
    for (let i = 0; i < 10; i++) {
      const next = testPlayerState({
        position: { x: 0, y: pos.position.y - 1, z: pos.position.z - 5 },
        grounded: true,
      });
      tick(system, run, pos, next, trackingInside('blue-test'), 3 + i);
      pos = next;
    }

    // airborne sobre o finish: NÃO finaliza (sem banda Y autorada)
    const airborneOverFinish = testPlayerState({
      position: { x: 0, y: pos.position.y, z: -900 },
      grounded: false,
    });
    tick(system, run, pos, airborneOverFinish, trackingInside('blue-test'), 20);
    expect(run.status).toBe('RUNNING');

    // contato no finish finaliza
    tick(
      system,
      run,
      airborneOverFinish,
      testPlayerState({ position: { x: 0, y: 300, z: -901 }, grounded: true }),
      trackingInside('blue-test'),
      21,
    );
    expect(run.status).toBe('FINISHED');
  });

  it('riding=false (transport no comando) pausa stats/route mas mantém a run RUNNING', () => {
    const system = new RunSystem(definition);
    const run = createRunState();
    const atStart = testPlayerState({ position: { x: 0, y: 500, z: -2 }, grounded: true });
    tick(system, run, atStart, atStart, trackingInside('blue-test'), 1);
    expect(run.status).toBe('RUNNING');

    let pos = testPlayerState({
      position: { x: 0, y: 499, z: -10 },
      velocity: { x: 0, y: -1, z: -10 },
      grounded: true,
    });
    for (let i = 0; i < 30; i++) {
      const next = testPlayerState({
        position: { x: 0, y: pos.position.y - 0.5, z: pos.position.z - 0.5 },
        velocity: { x: 0, y: -1, z: -10 },
        grounded: true,
      });
      tick(system, run, pos, next, trackingInside('blue-test'), 2 + i);
      pos = next;
    }
    const ticksBefore = run.elapsedTicks;
    const completedBefore = system.completed.length; // 0 — run ainda RUNNING

    // 60 ticks suspensos (ON_LIFT): elapsedTicks congelado, run segue RUNNING
    for (let i = 0; i < 60; i++) {
      const next = testPlayerState({
        position: { x: 0, y: pos.position.y, z: pos.position.z },
        grounded: false,
      });
      tick(system, run, pos, next, trackingInside('blue-test'), 40 + i, 1 / 60, false);
      pos = next;
    }
    expect(run.status).toBe('RUNNING');
    expect(run.elapsedTicks).toBe(ticksBefore);
    expect(system.completed).toHaveLength(completedBefore);
  });
});

describe('RunSystem — rota (run ≠ piste)', () => {
  it('blue → off-piste → red é registrada nessa ordem', () => {
    const system = new RunSystem(definition);
    const run = createRunState();
    const p = testPlayerState({ position: { x: 0, y: 500, z: -2 }, grounded: true });

    tick(system, run, p, p, trackingInside('blue-test'), 1);
    expect(run.status).toBe('RUNNING');

    const q = testPlayerState({ position: { x: 90, y: 400, z: -300 }, grounded: true });
    tick(system, run, p, q, trackingOff('red-test'), 2); // sai da blue (off-piste)
    const r = testPlayerState({ position: { x: 200, y: 300, z: -600 }, grounded: true });
    tick(system, run, q, r, trackingInside('red-test'), 3); // entra na red

    // o finish comum fica em (0, −900); o jogador chega nele vindo da red
    const finish = testPlayerState({ position: { x: 0, y: 280, z: -905 }, grounded: true });
    tick(system, run, r, finish, trackingInside('red-test'), 4);

    expect(system.completed).toHaveLength(1);
    const route = system.completed[0]!.route;
    expect(route).toEqual([
      { type: 'piste', pisteId: 'blue-test' },
      { type: 'off-piste' },
      { type: 'piste', pisteId: 'red-test' },
    ]);
    expect(system.completed[0]!.routeDescription).toBe('BLUE TEST → OFF-PISTE → RED TEST');
  });
});

describe('RunSystem — stats', () => {
  it('distância, vertical, max/avg speed, carve/skid/airtime', () => {
    const system = new RunSystem(definition);
    const run = createRunState();
    const start = testPlayerState({ position: { x: 0, y: 500, z: -2 }, grounded: true });
    tick(system, run, start, start, trackingInside('blue-test'), 1);

    // 1s carve limpo: 60 ticks a 10 m/s descendo reto
    let from = start;
    for (let i = 0; i < 60; i++) {
      const to = testPlayerState({
        position: { x: 0, y: from.position.y - 1, z: from.position.z - Math.sqrt(99) },
        velocity: { x: 0, y: -1, z: -Math.sqrt(99) },
        grounded: true,
      });
      const prev = from;
      from = to;
      tick(system, run, prev, to, trackingInside('blue-test'), 2 + i);
    }

    // 0.5s de skid
    for (let i = 0; i < 30; i++) {
      const to = testPlayerState({
        position: { x: 0, y: from.position.y - 0.5, z: from.position.z - Math.sqrt(56.25) },
        velocity: { x: 0, y: -0.5, z: -Math.sqrt(56.25) },
        grounded: true,
        board: { ...testPlayerState().board, skidRatio: 0.8 },
      });
      const prev = from;
      from = to;
      tick(system, run, prev, to, trackingInside('blue-test'), 62 + i);
    }

    // 0.5s de ar (sem avanço em z para não cruzar o finish antes da hora)
    for (let i = 0; i < 30; i++) {
      const to = testPlayerState({
        position: { x: 0, y: from.position.y - 1, z: from.position.z },
        velocity: { x: 0, y: -2, z: -8 },
        grounded: false,
      });
      const prev = from;
      from = to;
      tick(system, run, prev, to, trackingInside('blue-test'), 92 + i);
    }

    const atFinish = testPlayerState({
      position: { x: 0, y: from.position.y, z: -905 },
      grounded: true,
    });
    tick(system, run, from, atFinish, trackingInside('blue-test'), 122);

    const stats = system.completed[0]!.stats;
    expect(stats.timeSec).toBeCloseTo(121 / 60, 5);
    expect(stats.cleanCarveSec).toBeCloseTo(61 / 60, 3);
    expect(stats.skidSec).toBeCloseTo(0.5, 3);
    expect(stats.airtimeSec).toBeCloseTo(0.5, 3);
    expect(stats.maxSpeedMs).toBeCloseTo(10, 1);
    expect(stats.distanceM).toBeGreaterThan(140);
    expect(stats.verticalDropM).toBeGreaterThan(40);
    expect(stats.avgSpeedMs).toBeCloseTo(stats.distanceM / stats.timeSec, 4);
  });
});
