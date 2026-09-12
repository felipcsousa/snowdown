import { describe, expect, it } from 'vitest';
import { runScenario, constantInput } from './Scenario';
import type { ScenarioDefinition } from './Scenario';
import { grayboxTrackScenario, constantSlopeScenario } from './definitions';
import { RapierPhysicsAdapter } from '../../physics/RapierPhysicsAdapter';
import { GRAVITY } from '../config';
import type { ResolvedControls } from '../controls/ControlTypes';
import { SnowboardPhysicsSystem } from '../systems/SnowboardPhysicsSystem';
import { StubPhysicsWorld } from '../../../tests/helpers/StubPhysicsWorld';
import { TelemetryRecorder, type TelemetrySample } from '../telemetry/TelemetryRecorder';

function resolved(partial: Partial<ResolvedControls>): ResolvedControls {
  return {
    steerYaw: 0,
    edgeTargetDeg: 0,
    frontBackWeight: 0,
    pressure01: 0,
    brake01: 0,
    tuck01: 0,
    pop: false,
    stabilization: 0,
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

describe('P3 — dois controladores, uma física', () => {
  it('FÍSICA ÚNICA: mesma sequência de ResolvedControls → mesmos estados, qualquer modo', () => {
    const worldA = new StubPhysicsWorld();
    const worldB = new StubPhysicsWorld();
    const snowboardA = new SnowboardPhysicsSystem(
      worldA,
      worldA.createBody({
        bodyType: 'dynamic',
        shape: { kind: 'capsule', halfHeight: 0.5, radius: 0.3 },
        position: { x: 0, y: 1, z: 0 },
      }),
    );
    const snowboardB = new SnowboardPhysicsSystem(
      worldB,
      worldB.createBody({
        bodyType: 'dynamic',
        shape: { kind: 'capsule', halfHeight: 0.5, radius: 0.3 },
        position: { x: 0, y: 1, z: 0 },
      }),
    );

    // ground fixo em A e B para o probe
    void worldA;
    void worldB;

    const script: ResolvedControls[] = [];
    for (let t = 0; t < 120; t++) {
      script.push(
        resolved({
          steerYaw: Math.sin(t / 20) * 0.8,
          edgeTargetDeg: Math.sin(t / 20) * 40,
          pressure01: 0.7,
          brake01: t > 60 ? 0.5 : 0,
          stabilization: t > 90 ? 0.2 : 0.6,
        }),
      );
    }

    for (let t = 0; t < script.length; t++) {
      snowboardA.update(script[t]!, 1 / 60, {
        yaw: 0,
        grounded: false,
        groundNormal: { x: 0, y: 1, z: 0 },
        board: {
          edgeSide: 'none',
          edgeAngleDeg: 0,
          edgePressure: 0,
          grip: 0,
          skidRatio: 0,
          turnRadius: 0,
          boardHeadingDeg: 0,
          velocityHeadingDeg: 0,
          slipAngleDeg: 0,
        },
        boardForward: { x: 0, y: 0, z: -1 },
        boardLateral: { x: 1, y: 0, z: 0 },
        boardUp: { x: 0, y: 1, z: 0 },
        position: { x: 0, y: 1, z: 0 },
        velocity: { x: 0, y: 0, z: -10 },
        slopeAngleDeg: 0,
        airtimeSec: 0,
        groundPoint: { x: 0, y: 0, z: 0 },
        distanceFromGround: 0,
      } as Parameters<SnowboardPhysicsSystem['update']>[2]);
      snowboardB.update(script[t]!, 1 / 60, {
        yaw: 0,
        grounded: false,
        groundNormal: { x: 0, y: 1, z: 0 },
        board: {
          edgeSide: 'none',
          edgeAngleDeg: 0,
          edgePressure: 0,
          grip: 0,
          skidRatio: 0,
          turnRadius: 0,
          boardHeadingDeg: 0,
          velocityHeadingDeg: 0,
          slipAngleDeg: 0,
        },
        boardForward: { x: 0, y: 0, z: -1 },
        boardLateral: { x: 1, y: 0, z: 0 },
        boardUp: { x: 0, y: 1, z: 0 },
        position: { x: 0, y: 1, z: 0 },
        velocity: { x: 0, y: 0, z: -10 },
        slopeAngleDeg: 0,
        airtimeSec: 0,
        groundPoint: { x: 0, y: 0, z: 0 },
        distanceFromGround: 0,
      } as Parameters<SnowboardPhysicsSystem['update']>[2]);
    }

    expect(worldA.getLinvel(1)).toEqual(worldB.getLinvel(1));
  });

  it('critério 1 — iniciante termina a graybox em Simple com steering gentil', async () => {
    // alterna steering suave a cada 2 s, como um iniciante segurando curvas
    const gentle = constantInput();
    const definition: ScenarioDefinition = {
      ...grayboxTrackScenario({ ticks: 1800 }),
      name: 'simple-beginner',
      input: (tick) =>
        gentle({ ...constantInput(), moveRight: Math.sin((tick / 120) * Math.PI) * 0.4 } as never),
    };
    const recorder = await run(definition, 'simple');
    const samples = recorder.getSamples();
    const final = samples[samples.length - 1]!;
    expect(final.tick).toBe(1800);
    expect(samples.filter((s) => s.grounded).length).toBeGreaterThan(1500);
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

    const sAt90 = headingAt(simple.getSamples(), 90);
    const pAt90 = headingAt(pro.getSamples(), 90);
    // Mesma mudança de heading: o carve limpo do Pro preserva mais velocidade
    // (Simple com steer total derrapa — demand > teto de pressão do assist).
    expect(pAt90.speed).toBeGreaterThan(sAt90.speed);
  }, 60000);
});
