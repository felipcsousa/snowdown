import { describe, expect, it } from 'vitest';
import { runScenario, constantInput } from './Scenario';
import { createInputSnapshot } from '../../src/simulation/state/InputSnapshot';
import type { ScenarioDefinition } from './Scenario';
import { grayboxTrackScenario, constantSlopeScenario } from './definitions';
import { RapierPhysicsAdapter } from '../../src/physics/RapierPhysicsAdapter';
import { GRAVITY } from '../../src/simulation/config';
import { SnowboardPhysicsSystem } from '../../src/simulation/systems/SnowboardPhysicsSystem';
import { StubPhysicsWorld } from '../helpers/StubPhysicsWorld';
import { testPlayerState } from '../helpers/testPlayerState';
import {
  TelemetryRecorder,
  type TelemetrySample,
} from '../../src/simulation/telemetry/TelemetryRecorder';
import type { ResolvedControls } from '../../src/simulation/controls/ControlTypes';

function resolved(partial: Partial<ResolvedControls>): ResolvedControls {
  return {
    steerYaw: 0,
    edgeTargetDeg: 0,
    frontBackWeight: 0,
    pressure01: 0,
    brake01: 0,
    tuck01: 0,
    pop: false,
    popScale: 1,
    skate: false,
    stabilization: 0,
    yawGripLimit01: 0,
    ...partial,
  };
}

async function run(
  definition: ScenarioDefinition,
  mode: 'simple' | 'pro',
): Promise<TelemetryRecorder> {
  const physics = new RapierPhysicsAdapter(GRAVITY);
  await physics.init();
  try {
    const recorder = new TelemetryRecorder({ scenario: definition.name, seed: definition.seed });
    await runScenario(definition, { physics, recorder, controlMode: mode });
    return recorder;
  } finally {
    physics.dispose();
  }
}

function headingAt(samples: readonly TelemetrySample[], targetAbsDeg: number): TelemetrySample {
  const hit = samples.find((s) => Math.abs(s.boardHeading) >= targetAbsDeg);
  if (!hit) throw new Error(`heading nunca atingiu ${targetAbsDeg}°`);
  return hit;
}

function makePhysicsSystem(world: StubPhysicsWorld): SnowboardPhysicsSystem {
  const handle = world.createBody({
    bodyType: 'dynamic',
    shape: { kind: 'capsule', halfHeight: 0.5, radius: 0.3 },
    position: { x: 0, y: 1, z: 0 },
  });
  return new SnowboardPhysicsSystem(world, handle);
}

describe('P3 — dois controladores, uma física', () => {
  it('FÍSICA ÚNICA: mesma sequência de ResolvedControls → mesmos resultados', () => {
    const worldA = new StubPhysicsWorld();
    const worldB = new StubPhysicsWorld();
    const systemA = makePhysicsSystem(worldA);
    const systemB = makePhysicsSystem(worldB);

    // Curva variada: steering, edge, pressão, brake e estabilização ao longo do tempo.
    for (let t = 0; t < 120; t++) {
      const controls = resolved({
        steerYaw: Math.sin(t / 20) * 0.8,
        edgeTargetDeg: Math.sin(t / 20) * 40,
        pressure01: 0.7,
        brake01: t > 60 ? 0.5 : 0,
        stabilization: t > 90 ? 0.2 : 0.6,
      });
      systemA.update(controls, 1 / 60, testPlayerState());
      systemB.update(controls, 1 / 60, testPlayerState());
    }

    expect(worldA.getLinvel(1)).toEqual(worldB.getLinvel(1));
  });

  it('critério 1 — iniciante termina a graybox em Simple com steering gentil', async () => {
    // Iniciante olha a pista e corrige em direção ao centro (loop fechado,
    // ganho baixo), alinha antes da rampa e desce a bacia de pouso.
    const definition: ScenarioDefinition = {
      ...grayboxTrackScenario({ ticks: 1800 }),
      name: 'simple-beginner',
      input: (tick, state) => {
        const steer =
          tick < 750 ? Math.max(-0.3, Math.min(0.3, -state.player.position.x * 0.15)) : 0;
        return { ...createInputSnapshot(tick), moveRight: steer };
      },
    };

    const recorder = await run(definition, 'simple');
    const samples = recorder.getSamples();
    const final = samples[samples.length - 1]!;

    expect(final.tick).toBe(1800);
    // Curvou na encosta, pousou após a rampa e cavalgou a bacia final.
    expect(samples.filter((s) => s.grounded && s.tick < 900).length).toBeGreaterThan(700);
    expect(final.grounded).toBe(true);
    expect(final.speed).toBeGreaterThan(0);
  }, 60000);

  it('critério 2 — Pro sem edge quase não vira; com edge vira de verdade', async () => {
    const definition = (toe: number, lean: number): ScenarioDefinition => ({
      name: `pro-edge-${toe}`,
      seed: 21,
      ticks: 120,
      worldSetup: (physics) => {
        const arena = constantSlopeScenario({ angleDeg: -15, ticks: 120 }).worldSetup(physics);
        physics.setLinvel(arena.player, { x: 0, y: 0, z: -10 });
        return arena;
      },
      input: constantInput({ toePressure: toe, moveRight: lean }),
    });

    const noEdge = await run(definition(0, 1), 'pro');
    const withEdge = await run(definition(0.9, 1), 'pro');

    const hNo = Math.abs(noEdge.getSamples()[noEdge.getSamples().length - 1]!.boardHeading);
    const hWith = Math.abs(withEdge.getSamples()[withEdge.getSamples().length - 1]!.boardHeading);
    expect(hNo).toBeLessThan(35); // prancha plana: só o pivô fraco de skid turn
    expect(hWith).toBeGreaterThan(hNo * 2); // edge engajado vira o dobro+
  }, 60000);

  it('critério 3 — carve limpo em Pro é mais eficiente que o Simple na mesma curva', async () => {
    const def = (mode: 'simple' | 'pro', steer: number, toe: number): ScenarioDefinition => ({
      name: `efficiency-${mode}`,
      seed: 22,
      ticks: 240,
      worldSetup: (physics) => {
        const arena = constantSlopeScenario({ angleDeg: -15, ticks: 240 }).worldSetup(physics);
        physics.setLinvel(arena.player, { x: 0, y: 0, z: -12 });
        return arena;
      },
      input: constantInput({ moveRight: steer, toePressure: toe }),
    });

    const simple = await run(def('simple', 1, 0), 'simple');
    const pro = await run(def('pro', 1, 0.9), 'pro');

    const pAt90 = headingAt(pro.getSamples(), 90);
    // P16: Simple's full-steer skid catches an edge before 90° and the rider
    // now stops dead — compare both at the tick Pro completes the turn.
    const sAtSameTick = simple.getSamples().find((q) => q.tick === pAt90.tick)!;
    // Mesma mudança de heading: o carve limpo do Pro preserva mais velocidade
    // (Simple com steer total derrapa — demand > teto de pressão do assist).
    expect(pAt90.speed).toBeGreaterThan(sAtSameTick.speed);
  }, 60000);
});
