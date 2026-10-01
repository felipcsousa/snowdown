import { describe, expect, it } from 'vitest';
import { PisteTrackingSystem } from '../src/simulation/mountain/PisteTrackingSystem';
import { RunSystem } from '../src/simulation/runs/RunSystem';
import { LiftSystem } from '../src/simulation/mountain/LiftSystem';
import { createRunState } from '../src/simulation/state/RunState';
import { testPlayerState } from './helpers/testPlayerState';
import { mirroredSyntheticMountain, syntheticMountain } from './helpers/syntheticMountain';
import { StubPhysicsWorld } from './helpers/StubPhysicsWorld';
import { FIXED_DT } from '../src/simulation/config';
import type { MountainDefinition } from '../src/simulation/mountain/MountainDefinition';
import type { PlayerState } from '../src/simulation/state/PlayerState';

/**
 * Critério arquitetural P7 §32: os sistemas consomem QUALQUER
 * MountainDefinition — trocar a montanha (PinePeak, graybox ou sintética)
 * não pode exigir mudança em PisteTracking/Run/Lift/Session. O mesmo script
 * data-driven roda em duas montanhas com geometrias/ids diferentes e produz
 * as MESMAS transições estruturais.
 */
interface LoopTrace {
  runStatuses: string[];
  transportStatuses: string[];
  routeTypes: string[];
  completedRuns: number;
  liftRides: number;
  chairCount: number;
}

function teleport(base: PlayerState, x: number, z: number, grounded: boolean): PlayerState {
  return testPlayerState({
    position: { x, y: base.position.y, z },
    velocity: { x: 0, y: 0, z: 0.5 },
    grounded,
  });
}

function scriptedLoop(definition: MountainDefinition, seedPiste: number): LoopTrace {
  const trace: LoopTrace = {
    runStatuses: ['IDLE'],
    transportStatuses: ['RIDING'],
    routeTypes: [],
    completedRuns: 0,
    liftRides: 0,
    chairCount: 0,
  };
  const tracker = new PisteTrackingSystem(definition);
  const runSystem = new RunSystem(definition);

  const physics = new StubPhysicsWorld();
  const handle = physics.createBody({
    bodyType: 'dynamic',
    shape: { kind: 'capsule', halfHeight: 0.5, radius: 0.3 },
    position: { x: 0, y: 60, z: 0 },
    lockRotations: true,
  });
  const liftSystem = new LiftSystem(definition, physics, handle);

  const run = createRunState();
  let player = testPlayerState({ grounded: true });
  let tick = 0;

  const stepTo = (
    x: number,
    z: number,
    grounded = true,
    input = { interactPressed: false, liftSpeedToggle: false, liftSkipToTop: false },
  ): void => {
    const prev = player;
    player = teleport(prev, x, z, grounded);
    tick += 1;
    const tracking = tracker.update(player.position.x, player.position.z);
    runSystem.update(run, prev, player, tracking, tick, FIXED_DT);
    liftSystem.update(tick, FIXED_DT, player, input);
    if (runStatusChanged(trace, run.status)) trace.runStatuses.push(run.status);
    if (transportChanged(trace, liftSystem.transport.status)) {
      trace.transportStatuses.push(liftSystem.transport.status);
    }
  };

  // 1. cai na start region da piste 0 → run começa
  const pisteA = definition.pistes[seedPiste]!;
  const startA = definition.regions.find((r) => r.id === pisteA.startRegionId)!;
  stepTo(startA.position.x, startA.position.z);
  // 2. desce pela centerline
  const midA = pisteA.centerline[Math.floor(pisteA.centerline.length / 2)]!;
  stepTo(midA.x, midA.z);
  // 3. off-piste entre as pistas
  stepTo((pisteA.centerline[0]!.x + definition.pistes[1 - seedPiste]!.centerline[0]!.x) / 2, -400);
  // 4. entra na outra piste
  const pisteB = definition.pistes[1 - seedPiste]!;
  const midB = pisteB.centerline[pisteB.centerline.length - 1]!;
  stepTo(midB.x, midB.z);
  // 5. finish válido PARA A LARGADA em questão (P12.1 B: chegada
  //    incompatível não conclui — o script pede a chegada associada)
  const finishId = startA.kind === 'run-start' ? startA.finishRegionIds[0] : undefined;
  const finish = finishId
    ? definition.regions.find((r) => r.id === finishId)!
    : definition.regions.find((r) => r.kind === 'run-finish')!;
  stepTo(finish.position.x, finish.position.z);
  trace.completedRuns = runSystem.completed.length;
  trace.routeTypes = runSystem.completed[0]?.route.map((segment) => segment.type) ?? [];

  // 6. embarca no lift
  const boarding = definition.regions.find((r) => r.kind === 'lift-boarding')!;
  stepTo(boarding.position.x, boarding.position.z, true, {
    interactPressed: true,
    liftSpeedToggle: false,
    liftSkipToTop: false,
  });
  for (let i = 0; i < 72; i++) stepTo(boarding.position.x, boarding.position.z);
  // 7. skip → desembarque
  stepTo(boarding.position.x, boarding.position.z, true, {
    interactPressed: false,
    liftSpeedToggle: false,
    liftSkipToTop: true,
  });
  // …e o deslize da cadeira até o exit.
  for (let i = 0; i < 200 && liftSystem.transport.status !== 'RIDING'; i++) {
    stepTo(boarding.position.x, boarding.position.z);
  }
  trace.liftRides = liftSystem.completedRides.length;
  trace.chairCount = liftSystem.chairCount(definition.lifts[0]!.id);

  return trace;
}

function runStatusChanged(trace: LoopTrace, status: string): boolean {
  const last = trace.runStatuses[trace.runStatuses.length - 1];
  return last !== status;
}
function transportChanged(trace: LoopTrace, status: string): boolean {
  const last = trace.transportStatuses[trace.transportStatuses.length - 1];
  return last !== status;
}

describe('P7 §32 — troca de montanha sem tocar sistemas', () => {
  it('mesmo script data-driven, montanhas diferentes, mesmas transições', () => {
    const a = scriptedLoop(syntheticMountain(), 0);
    const b = scriptedLoop(mirroredSyntheticMountain(), 1);

    expect(a.runStatuses).toEqual(['IDLE', 'RUNNING', 'FINISHED']);
    expect(a.runStatuses).toEqual(b.runStatuses);
    expect(a.transportStatuses).toEqual(b.transportStatuses);
    expect(a.transportStatuses).toEqual([
      'RIDING',
      'LIFT_BOARDING',
      'ON_LIFT',
      'DISEMBARKING',
      'RIDING',
    ]);
    expect(a.routeTypes).toEqual(b.routeTypes);
    // o trecho final até o finish (100 m além do fim da pista) é off-piste honesto
    expect(a.routeTypes).toEqual(['piste', 'off-piste', 'piste', 'off-piste']);
    expect(a.completedRuns).toBe(1);
    expect(b.completedRuns).toBe(1);
    expect(a.liftRides).toBe(1);
    expect(b.liftRides).toBe(1);
    expect(a.chairCount).toBe(b.chairCount);
  });
});
