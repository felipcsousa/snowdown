import { describe, expect, it } from 'vitest';
import { runScenario, constantInput } from './Scenario';
import { flatGroundScenario, constantSlopeScenario } from './definitions';
import { StubPhysicsWorld } from '../helpers/StubPhysicsWorld';
import { RapierPhysicsAdapter } from '../../src/physics/RapierPhysicsAdapter';
import { GRAVITY } from '../../src/simulation/config';
import { TelemetryRecorder } from '../../src/simulation/telemetry/TelemetryRecorder';
import { createInputSnapshot, type InputSnapshot } from '../../src/simulation/state/InputSnapshot';
import type { SimulationState } from '../../src/simulation/state/SimulationState';
import { buildGrayboxMountain } from '../fixtures/graybox/grayboxMountain';
import { terrainHeightAt } from '../../src/simulation/mountain/TerrainGrid';
import { createTerrainGrid } from '../../src/simulation/mountain/TerrainGrid';
import type { MountainDefinition } from '../../src/simulation/mountain/MountainDefinition';
import type { WorldSetup } from '../../src/simulation/Simulation';
import type { ArenaHandles } from '../../src/simulation/systems/WorldSetup';

/** Comprimentos dos trechos no ar (runs de ticks consecutivos airborne). */
function airtimeRuns(samples: readonly { grounded: boolean; tick: number }[]): number[] {
  const runs: number[] = [];
  let current = 0;
  for (const sample of samples) {
    if (!sample.grounded) {
      current += 1;
    } else if (current > 0) {
      runs.push(current);
      current = 0;
    }
  }
  if (current > 0) runs.push(current);
  return runs;
}

function longestRun(runs: number[]): number {
  return runs.length ? Math.max(...runs) : 0;
}

/** Empurro de skate a cada `everyTicks` ticks (borda de press correta). */
function skateCadence(everyTicks: number, startTick = 30) {
  let next = startTick;
  return (tick: number): InputSnapshot => {
    const snap = createInputSnapshot(tick);
    if (tick === next) {
      snap.skate = true;
      snap.skatePressed = true;
      next += everyTicks;
    }
    return snap;
  };
}

describe('skate no plano (P8)', () => {
  it('empurros partem do repouso e percorrem dezenas de metros — sem virar turbo', () => {
    const recorder = new TelemetryRecorder({ scenario: 'skate-flat', seed: 31 });
    const result = runScenario(
      { ...flatGroundScenario({ ticks: 1200 }), input: skateCadence(45) },
      { physics: new StubPhysicsWorld(), recorder },
    );
    const p = result.finalState.player;
    expect(p.condition).toBe('RIDING');
    expect(p.grounded).toBe(true);

    const dist = Math.hypot(p.position.x, p.position.z);
    expect(dist).toBeGreaterThan(40); // traversa o aceito 40–60 m com folga
    expect(dist).toBeLessThan(180); // …mas não é um motor infinito

    const maxSpeed = Math.max(...recorder.getSamples().map((s) => s.speed));
    expect(maxSpeed).toBeGreaterThan(3); // propulsão útil de verdade
    expect(maxSpeed).toBeLessThanOrEqual(8); // teto do skateMaxSpeedMs
  }, 30000);

  it('sem input o plano não propulsiona nada (repouso é repouso)', () => {
    const result = runScenario(flatGroundScenario({ ticks: 300 }), {
      physics: new StubPhysicsWorld(),
    });
    expect(
      Math.hypot(result.finalState.player.position.x, result.finalState.player.position.z),
    ).toBeLessThan(0.5);
  });
});

describe('pop × surface follow (P8)', () => {
  it('pop gera artime real no plano e o pouso macio não derruba', () => {
    const recorder = new TelemetryRecorder({ scenario: 'pop-flat', seed: 32 });
    const input = (tick: number): InputSnapshot => {
      const snap = createInputSnapshot(tick);
      if (tick === 240) {
        snap.jump = true;
        snap.jumpPressed = true;
      }
      return snap;
    };
    const result = runScenario(
      { ...flatGroundScenario({ ticks: 480 }), input },
      { physics: new StubPhysicsWorld(), recorder },
    );
    // 4.5 m/s de pop → ~0.9 s de voo ≈ 55 ticks
    expect(longestRun(airtimeRuns(recorder.getSamples()))).toBeGreaterThanOrEqual(30);
    expect(result.finalState.player.condition).toBe('RIDING');
  });
});

// --- quedas: montanha mínima com start no spawn e finish no pouso ---

const FALL_MOUNTAIN: MountainDefinition = {
  id: 'fall-test',
  name: 'Fall Test',
  spawnPoints: [{ id: 's', position: { x: 0, y: 0, z: 0 }, yawDeg: 0 }],
  pistes: [],
  lifts: [],
  regions: [
    {
      id: 'start',
      kind: 'run-start',
      position: { x: 0, y: 0, z: 0 },
      radius: 6,
      // Banda Y (guard R2): a queda nasce NO AR (y 14) e pousa fora do raio
      // XZ — sem a banda o gatilho grounded-only nunca iniciaria a run e as
      // stats de queda/airtime não teriam dono.
      minY: 10,
      maxY: 20,
      finishRegionIds: ['finish'],
    },
    // finish além do ponto de pouso: o run só termina DEPOIS do impacto
    { id: 'finish', kind: 'run-finish', position: { x: 0, y: 0, z: -19.5 }, radius: 0.4 },
  ],
  signs: [],
};

/** Plano em y=0; o jogador nasce em spawnY com velocidade −Z inicial. */
function flatFallWorld(spawnY: number, initialVz: number): WorldSetup {
  return (physics): ArenaHandles => {
    const terrain = createTerrainGrid(24, 24, 10, -120, -120);
    terrain.heights.fill(0);
    const ground = physics.createTerrainCollider(terrain);
    const player = physics.createBody({
      bodyType: 'dynamic',
      shape: { kind: 'capsule', halfHeight: 0.5, radius: 0.3 },
      position: { x: 0, y: spawnY, z: 0 },
      lockRotations: true,
      friction: 0,
    });
    physics.setLinvel(player, { x: 0, y: 0, z: initialVz });
    return { ground, player, spawn: { x: 0, y: spawnY, z: 0 } };
  };
}

function conditionLog(): {
  conditions: string[];
  input: (tick: number, state: Readonly<SimulationState>) => InputSnapshot;
} {
  const conditions: string[] = [];
  return {
    conditions,
    input: (tick, state) => {
      conditions.push(state.player.condition);
      return createInputSnapshot(tick);
    },
  };
}

describe('rider condition: quedas de verdade (P8)', () => {
  it('pouso duro → FALLEN → RECOVERING → RIDING; stats contam exatamente 1', () => {
    const { conditions, input } = conditionLog();
    const result = runScenario(
      // P14/P16: the crash bleeds speed and the slide stops dead — the finish
      // sits inside that slide (after the impact point, before the stop).
      { name: 'fall-hard', seed: 41, ticks: 480, worldSetup: flatFallWorld(14, -12), input },
      { physics: new StubPhysicsWorld(), mountain: FALL_MOUNTAIN },
    );

    expect(conditions).toContain('FALLEN');
    expect(conditions).toContain('RECOVERING');
    expect(result.finalState.player.condition).toBe('RIDING');

    const completed = result.simulation.mountainSystems!.runSystem.completed;
    expect(completed).toHaveLength(1);
    expect(completed[0]!.stats.falls).toBe(1);
  }, 30000);

  it('queda custa velocidade: impacto corta e o deslize freia enquanto caído', () => {
    const log: Array<{ condition: string; speed: number }> = [];
    runScenario(
      {
        name: 'fall-speed',
        seed: 43,
        ticks: 200,
        worldSetup: flatFallWorld(14, -12),
        input: (tick, state) => {
          const v = state.player.velocity;
          log.push({ condition: state.player.condition, speed: Math.hypot(v.x, v.z) });
          return createInputSnapshot(tick);
        },
      },
      { physics: new StubPhysicsWorld(), mountain: FALL_MOUNTAIN },
    );
    const first = log.findIndex((e) => e.condition === 'FALLEN');
    expect(first).toBeGreaterThan(0);
    const before = log[first - 1]!.speed;
    expect(log[first]!.speed).toBeLessThan(before * 0.6);
    // ~0.5 s down later the slide keeps bleeding what was left
    expect(log[first + 30]!.speed).toBeLessThan(before * 0.45);
  }, 30000);

  it('pouso macio não derruba: RIDING o tempo todo, falls 0', () => {
    const { conditions, input } = conditionLog();
    // 3.2 m de spawn → queda de ~2.4 m → impacto ≈ 6.9 m/s < 8.5
    const result = runScenario(
      { name: 'fall-soft', seed: 42, ticks: 300, worldSetup: flatFallWorld(3.2, -6), input },
      { physics: new StubPhysicsWorld(), mountain: FALL_MOUNTAIN },
    );

    expect(conditions.every((c) => c === 'RIDING')).toBe(true);
    const completed = result.simulation.mountainSystems!.runSystem.completed;
    expect(completed).toHaveLength(1);
    expect(completed[0]!.stats.falls).toBe(0);
  }, 30000);
});

describe('graybox: surface follow na montanha real (P8, Rapier — stub não acelera ladeira)', () => {
  const runtime = buildGrayboxMountain({ cellSize: 10 });

  function rideScenario(
    name: string,
    seed: number,
    ticks: number,
    input: (tick: number, state: Readonly<SimulationState>) => InputSnapshot,
  ) {
    return {
      name,
      seed,
      ticks,
      worldSetup: midMountainWorld(30, -600),
      input,
    };
  }

  /** Spawn sobre a centerline informada (para a descida groomed da red). */
  function midMountainWorld(x: number, z: number): WorldSetup {
    return (physics): ArenaHandles => {
      const ground = physics.createTerrainCollider(runtime.terrain);
      const y = terrainHeightAt(runtime.terrain, x, z) + 1;
      const player = physics.createBody({
        bodyType: 'dynamic',
        shape: { kind: 'capsule', halfHeight: 0.5, radius: 0.3 },
        position: { x, y, z },
        lockRotations: true,
        friction: 0,
      });
      return { ground, player, spawn: { x, y, z } };
    };
  }

  it('descida neutra quase não sai do chão — rolos não viram sequência de saltos', async () => {
    const physics = new RapierPhysicsAdapter(GRAVITY);
    await physics.init();
    try {
      const recorder = new TelemetryRecorder({ scenario: 'graybox-ride', seed: 21 });
      // P16: a fall now stops the rider and costs ~3.3 s held while getting
      // up — the neutral run gets the extra clock to reach the runout.
      const result = runScenario(rideScenario('graybox-ride', 21, 3000, constantInput()), {
        physics,
        recorder,
        mountain: runtime.definition,
      });

      const samples = recorder.getSamples();
      // Acima da bacia freeride (z > −800; feature off-piste MACRO, pré-existente
      // e legível): o terreno suave NÃO produz saltos — rolos ficam retidos.
      expect(longestRun(airtimeRuns(samples.filter((s) => s.z > -800)))).toBeLessThanOrEqual(3);
      // Na bacia pode haver voo real (macro geometria a 20+ m/s), mas não
      // trem de micro-saltos: todo trecho no ar é ou blip retido (≤ 3 ticks)
      // ou voo balístico de verdade (≥ 12 ticks ≈ 0.2 s).
      const runs = airtimeRuns(samples);
      // no máximo 1 hop intermediário residual (aterrissagem clipada pelo
      // surface follow) — nada de trem de micro-saltos
      expect(runs.filter((r) => r > 3 && r < 12).length).toBeLessThanOrEqual(1);
      expect(runs.reduce((total, r) => total + r, 0)).toBeLessThanOrEqual(400);
      expect(result.finalState.player.condition).toBe('RIDING');
      expect(result.finalState.player.grounded).toBe(true);
      // desceu o trecho íngreme de verdade (spawn z −600 → runout)
      expect(result.finalState.player.position.z).toBeLessThan(-1100);
    } finally {
      physics.dispose();
    }
  }, 60000);

  it('descida groomed (red): zero artime acidental sobre a pista', async () => {
    const physics = new RapierPhysicsAdapter(GRAVITY);
    await physics.init();
    try {
      const recorder = new TelemetryRecorder({ scenario: 'graybox-red-groomed', seed: 61 });
      // Centerline da red (dados da graybox duplicados aqui — o teste é
      // sobre a PISTA, não o traçado).
      const RED_XZ: ReadonlyArray<[number, number]> = [
        [0, -60],
        [-60, -230],
        [40, -420],
        [130, -590],
        [40, -730],
        [120, -900],
        [70, -1060],
        [10, -1200],
        [0, -1310],
      ];
      const input = (tick: number, state: Readonly<SimulationState>): InputSnapshot => {
        const snap = createInputSnapshot(tick);
        const { x, z } = state.player.position;
        let target = RED_XZ[RED_XZ.length - 1]!;
        for (const wp of RED_XZ) {
          if (wp[1] < z - 60) {
            target = wp;
            break;
          }
        }
        const err = target[0] - x;
        snap.moveRight = Math.abs(err) < 3 ? 0 : Math.max(-0.5, Math.min(0.5, err / 30));
        const speed = Math.hypot(
          state.player.velocity.x,
          state.player.velocity.y,
          state.player.velocity.z,
        );
        // Descida controlada, não reto a fundo. The assist no longer over-rotates
        // the board, so the bot's turns stopped scrubbing speed by accident:
        // it holds the same ~16 m/s envelope with the brake itself.
        snap.brake = speed > 15.5 ? 0.7 : 0;
        return snap;
      };
      const result = runScenario(
        {
          name: 'graybox-red-groomed',
          seed: 61,
          // P14: a crash now costs real speed — the bot's late tumble needs
          // a little more clock to clear the critical flank.
          ticks: 7200,
          worldSetup: midMountainWorld(130, -590), // spawn sobre a centerline da red
          input,
        },
        { physics, recorder, mountain: runtime.definition },
      );

      // Aceitação P8: sobre a pista groomada (≤ 8 m da centerline) o contato
      // nunca perde o chão. Artime só existe fora da linha (corte de curva
      // do bot sobre a faixa de blending — erro de LINA, não rugosidade).
      const samples = recorder.getSamples();
      const airborne = samples.filter((s) => !s.grounded);
      const distanceToRed = (px: number, pz: number): number => {
        let best = Number.POSITIVE_INFINITY;
        for (let i = 0; i < RED_XZ.length - 1; i++) {
          const [ax, az] = RED_XZ[i]!;
          const [bx, bz] = RED_XZ[i + 1]!;
          const abx = bx - ax;
          const abz = bz - az;
          const t = Math.max(
            0,
            Math.min(1, ((px - ax) * abx + (pz - az) * abz) / (abx * abx + abz * abz)),
          );
          best = Math.min(best, Math.hypot(px - (ax + abx * t), pz - (az + abz * t)));
        }
        return best;
      };
      // A emenda fim-de-corredor → planície (z ≈ −1310) é borda de mundo,
      // não rugosidade de pista: a aceitação cobre a encosta groomada.
      // P16: the acceptance window is the critical flank itself (z −730…
      // −1010, the same bar as the reach check below): since falls stop the
      // rider and the restart follows the pre-fall line, the bot's own path
      // past it varies with its tumbles.
      const bad = airborne.filter((s) => s.z > -1010 && distanceToRed(s.x, s.z) <= 8);
      expect(bad).toHaveLength(0);
      // Um tombo tardio do bot (derrapagem própria) não invalida a pista:
      // recuperação é verificada nos testes dedicados da FSM.
      expect(['RIDING', 'RECOVERING']).toContain(result.finalState.player.condition);
      // cobre o trecho crítico (flanco da bacia, z −730…−1000) com folga;
      // o restante da descida até o runout é coberto no teste neutro acima.
      // P14: falls now cost real speed, so the bot's own tumbles eat into
      // its clock — the bar is the end of that critical flank (+10 m).
      expect(result.finalState.player.position.z).toBeLessThan(-1010);
      // majoritariamente no chão no trecho final (o instante exato do último
      // tick é arbitrário — um hop residual de emenda não é falha).
      const tail = samples.slice(-300);
      expect(tail.filter((s) => s.grounded).length / tail.length).toBeGreaterThan(0.95);
    } finally {
      physics.dispose();
    }
  }, 90000);

  it('pop no meio da descida gera voo real — retention não absolve pop', async () => {
    const physics = new RapierPhysicsAdapter(GRAVITY);
    await physics.init();
    try {
      const recorder = new TelemetryRecorder({ scenario: 'graybox-pop', seed: 22 });
      const input = (tick: number): InputSnapshot => {
        const snap = createInputSnapshot(tick);
        if (tick === 600) {
          snap.jump = true;
          snap.jumpPressed = true;
        }
        return snap;
      };
      const result = runScenario(rideScenario('graybox-pop', 22, 2000, input), {
        physics,
        recorder,
        mountain: runtime.definition,
      });

      const samples = recorder.getSamples();
      expect(longestRun(airtimeRuns(samples.filter((s) => s.tick < 600)))).toBeLessThanOrEqual(3);
      expect(
        longestRun(airtimeRuns(samples.filter((s) => s.tick >= 600 && s.tick < 1200))),
      ).toBeGreaterThanOrEqual(30);
      // pouso em descida pode derrubar — a FSM garante retorno a RIDING
      expect(result.finalState.player.condition).toBe('RIDING');
    } finally {
      physics.dispose();
    }
  }, 60000);
});

describe('skate em encostas (Rapier — stub não inclina)', () => {
  async function slopeRun(angleDeg: number, ticks: number, skate: boolean) {
    const physics = new RapierPhysicsAdapter(GRAVITY);
    await physics.init();
    try {
      const recorder = new TelemetryRecorder({ scenario: `slope-${angleDeg}`, seed: 51 });
      const result = runScenario(
        {
          ...constantSlopeScenario({ angleDeg, ticks }),
          input: skate ? skateCadence(10, 0) : (tick: number) => createInputSnapshot(tick),
        },
        { physics, recorder },
      );
      return { result, recorder };
    } finally {
      physics.dispose();
    }
  }

  it('descida íngreme: patinar não compra vantagem significativa', async () => {
    const neutral = await slopeRun(-12, 600, false);
    const spam = await slopeRun(-12, 600, true);
    const maxNeutral = Math.max(...neutral.recorder.getSamples().map((s) => s.speed));
    const maxSpam = Math.max(...spam.recorder.getSamples().map((s) => s.speed));
    expect(maxNeutral).toBeGreaterThan(10); // descida acelera de verdade
    expect(maxSpam).toBeLessThan(maxNeutral * 1.05 + 0.3);
  }, 60000);

  it('subida leve (2°): patinar progride — devagar', async () => {
    const { result } = await slopeRun(2, 900, true);
    expect(result.finalState.player.position.z).toBeLessThan(-3);
  }, 60000);

  it('subida além do gate (6°): skate desliga e não há progresso', async () => {
    const { result } = await slopeRun(6, 600, true);
    expect(result.finalState.player.position.z).toBeGreaterThan(-0.5);
  }, 60000);
});
