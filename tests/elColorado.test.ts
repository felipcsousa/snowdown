import { describe, expect, it } from 'vitest';
import { loadElColoradoContent } from './helpers/elColorado';
import { PisteTrackingSystem } from '../src/simulation/mountain/PisteTrackingSystem';
import { RunSystem } from '../src/simulation/runs/RunSystem';
import { LiftSystem } from '../src/simulation/mountain/LiftSystem';
import { createRunState } from '../src/simulation/state/RunState';
import { testPlayerState } from './helpers/testPlayerState';
import { StubPhysicsWorld } from './helpers/StubPhysicsWorld';
import { regionContains } from '../src/simulation/mountain/MountainDefinition';
import { FIXED_DT } from '../src/simulation/config';
import type { PlayerState } from '../src/simulation/state/PlayerState';

/**
 * Integração El Colorado (P9 §45): a definition exportada do Blender carrega,
 * o terreno é são, os lifts sobem acima do terreno, o tracking enxerga as
 * pistas autoradas e o loop de run/lift funciona NESSA montanha — provando
 * que synthetic/graybox/El Colorado são consumidores dos mesmos sistemas.
 */

describe('P9 §45 — El Colorado (conteúdo real exportado do Blender)', () => {
  it(
    'A. definition íntegra: 40 pistes, 12 lifts, ids únicos, spawns completos',
    { timeout: 120000 },
    async () => {
      const { definition } = await loadElColoradoContent();
      expect(definition.id).toBe('el-colorado');
      expect(definition.pistes).toHaveLength(40);
      expect(definition.lifts).toHaveLength(12);

      const ids = [
        ...definition.pistes.map((p) => p.id),
        ...definition.lifts.map((l) => l.id),
        ...definition.regions.map((r) => r.id),
        ...definition.spawnPoints.map((s) => s.id),
      ];
      expect(new Set(ids).size).toBe(ids.length);

      // lifts legíveis nos mapas de referência
      const liftIds = new Set(definition.lifts.map((l) => l.id));
      for (const expected of [
        'lift-condor',
        'lift-el-leon',
        'lift-la-liebre',
        'lift-cornisa',
        'lift-yaretas',
        'lift-colorado-chico',
        'lift-pinguino',
        'lift-cururo',
        'lift-cono-este',
        'lift-los-pioneros',
        'lift-la-copa',
        'lift-las-zorras',
      ]) {
        expect(liftIds.has(expected)).toBe(true);
      }
    },
  );

  it(
    'B. terreno são: finito, summit acima da base, bounds amplos, sem picos catastróficos',
    { timeout: 120000 },
    async () => {
      const { terrain } = await loadElColoradoContent();
      const { positions } = terrain.collider;
      const { bounds } = terrain;
      expect(positions.length).toBeGreaterThan(100_000); // 50k verts * 3
      for (let i = 0; i < positions.length; i++) {
        expect(Number.isFinite(positions[i]!)).toBe(true);
      }
      // summit dome ~975, base ~128 (escala de design comprimida)
      expect(bounds.maxY).toBeGreaterThan(900);
      expect(bounds.minY).toBeGreaterThan(50);
      expect(bounds.minY).toBeLessThan(200);
      expect(bounds.maxY - bounds.minY).toBeGreaterThan(700);
      // footprint ~4 x 3.2 km, centrado na origem
      expect(bounds.maxX - bounds.minX).toBeGreaterThan(3500);
      expect(bounds.maxZ - bounds.minZ).toBeGreaterThan(2800);
      expect(Math.abs((bounds.minX + bounds.maxX) / 2)).toBeLessThan(300);
    },
  );

  it(
    'C. tracking enxerga pistas autoradas em pontos da centerline',
    { timeout: 120000 },
    async () => {
      const { definition } = await loadElColoradoContent();
      const tracker = new PisteTrackingSystem(definition);
      const state = { insideKnownPiste: false, currentPisteId: null as string | null };

      for (const pisteId of ['piste-06', 'piste-15', 'piste-80', 'piste-50', 'piste-99']) {
        const piste = definition.pistes.find((p) => p.id === pisteId)!;
        for (const point of piste.centerline) {
          const tracking = tracker.update(point.x, point.z);
          if (tracking.currentPisteId === pisteId && tracking.insideKnownPiste) {
            state.insideKnownPiste = true;
            state.currentPisteId = tracking.currentPisteId;
            break;
          }
        }
        expect(state.currentPisteId, `pista ${pisteId} deveria ser rastreada`).toBe(pisteId);
        state.currentPisteId = null;
      }
      expect(state.insideKnownPiste).toBe(true);
    },
  );

  it(
    'D. lifts: ganho positivo, caminho acima do terreno, embarque/saída resolvem',
    { timeout: 120000 },
    async () => {
      const { definition, terrain } = await loadElColoradoContent();
      expect(definition.lifts.length).toBeGreaterThan(0);

      for (const lift of definition.lifts) {
        const bottom = lift.path[0]!;
        const top = lift.path[lift.path.length - 1]!;
        const gain = top.y - bottom.y;
        expect(gain, `${lift.id} deve subir`).toBeGreaterThan(20);

        expect(
          definition.regions.some((r) => r.id === lift.boardingRegionId),
          `${lift.id} boarding`,
        ).toBe(true);
        expect(
          definition.spawnPoints.some((s) => s.id === lift.exitSpawnId),
          `${lift.id} exit`,
        ).toBe(true);

        // cabo acima do terreno em TODOS os waypoints (raycast contra o mesh real)
        for (const point of lift.path) {
          const ground = terrain.groundYAt(point.x, point.z);
          expect(Number.isFinite(ground), `${lift.id} groundY finito`).toBe(true);
          expect(
            point.y - ground,
            `${lift.id} folga do cabo em (${point.x.toFixed(0)}, ${point.z.toFixed(0)})`,
          ).toBeGreaterThan(1);
        }
      }
    },
  );

  it(
    'E. conectividade: starts na cabeceira das pistas, exits perto do topo, finishes drenados',
    { timeout: 120000 },
    async () => {
      const { definition } = await loadElColoradoContent();
      const nearXZ = (
        a: { x: number; z: number },
        b: { x: number; z: number },
        limit: number,
      ): boolean => Math.hypot(a.x - b.x, a.z - b.z) <= limit;

      for (const piste of definition.pistes) {
        const start = definition.regions.find((r) => r.id === piste.startRegionId)!;
        const head = piste.centerline[0]!;
        expect(nearXZ(start.position, head, 160), `${piste.id}: start longe da cabeceira`).toBe(
          true,
        );
      }

      for (const lift of definition.lifts) {
        const exit = definition.spawnPoints.find((s) => s.id === lift.exitSpawnId)!;
        expect(
          nearXZ(exit.position, lift.topStation, 90),
          `${lift.id}: exit longe da estação superior`,
        ).toBe(true);
      }

      for (const finish of definition.regions.filter((r) => r.kind === 'run-finish')) {
        const drained = definition.pistes.some((piste) => {
          const tail = piste.centerline[piste.centerline.length - 1]!;
          return nearXZ(finish.position, tail, 150);
        });
        expect(drained, `finish ${finish.id} sem pista drenando até ele`).toBe(true);
      }
    },
  );

  it(
    'F. run+lift por INPUT na montanha real: corre, finaliza, embarca, desembarca',
    { timeout: 120000 },
    async () => {
      const { definition } = await loadElColoradoContent();
      const tracker = new PisteTrackingSystem(definition);
      const runSystem = new RunSystem(definition);

      const physics = new StubPhysicsWorld();
      const handle = physics.createBody({
        bodyType: 'dynamic',
        shape: { kind: 'capsule', halfHeight: 0.5, radius: 0.3 },
        position: { x: 0, y: 1000, z: 0 },
        lockRotations: true,
      });
      const liftSystem = new LiftSystem(definition, physics, handle);

      let player = testPlayerState({ grounded: true });
      let run = createRunState();
      let tick = 0;

      const stepTo = (
        x: number,
        z: number,
        input = { interactPressed: false, liftSpeedToggle: false, liftSkipToTop: false },
        y?: number,
      ): void => {
        const prev = player;
        player = teleportAt(prev, x, z, y);
        tick += 1;
        const tracking = tracker.update(player.position.x, player.position.z);
        runSystem.update(run, prev, player, tracking, tick, FIXED_DT);
        liftSystem.update(tick, FIXED_DT, player, input);
      };

      // 1. cruzar a start do summit oeste → run RUNNING
      const startWest = definition.regions.find((r) => r.id === 'run-start-summit-west')!;
      stepTo(startWest.position.x, startWest.position.z);
      expect(run.status).toBe('RUNNING');
      // 2. descer pela piste-03 (y da centerline, como na descida real)
      const piste03 = definition.pistes.find((p) => p.id === 'piste-03')!;
      const mid = piste03.centerline[Math.floor(piste03.centerline.length / 2)]!;
      stepTo(mid.x, mid.z, undefined, mid.y);
      // 3. finish da base oeste
      const finishWest = definition.regions.find((r) => r.id === 'run-finish-base-west')!;
      stepTo(finishWest.position.x, finishWest.position.z, undefined, 160);
      expect(run.status).toBe('FINISHED');
      expect(runSystem.completed).toHaveLength(1);
      expect(runSystem.completed[0]!.stats.verticalDropM).toBeGreaterThan(50);

      // 4. embarcar no Cóndor (base principal) → subir → skip → desembarcar
      run = createRunState();
      const boarding = definition.regions.find((r) => r.id === 'lift-board-condor')!;
      stepTo(boarding.position.x, boarding.position.z, {
        interactPressed: true,
        liftSpeedToggle: false,
        liftSkipToTop: false,
      });
      expect(liftSystem.transport.status).toBe('LIFT_BOARDING');
      for (let i = 0; i < 72; i++) stepTo(boarding.position.x, boarding.position.z);
      expect(liftSystem.transport.status).toBe('ON_LIFT');
      stepTo(boarding.position.x, boarding.position.z, {
        interactPressed: false,
        liftSpeedToggle: false,
        liftSkipToTop: true,
      });
      expect(liftSystem.transport.status).toBe('DISEMBARKING');
      const exit = definition.spawnPoints.find((s) => s.id === 'lift-exit-condor')!;
      // tick seguinte: DISEMBARKING → RIDING; jogador segue na saída (sem teleporte
      // de volta ao embarque — o corpo foi entregue ao exit spawn pelo lift)
      stepTo(exit.position.x, exit.position.z);
      expect(liftSystem.transport.status).toBe('RIDING');
      expect(liftSystem.completedRides).toHaveLength(1);
      expect(
        Math.hypot(player.position.x - exit.position.x, player.position.z - exit.position.z),
      ).toBeLessThan(5);
      // região de embarque NÃO contém a saída (setores distintos)
      expect(regionContains(boarding, exit.position.x, exit.position.z)).toBe(false);
    },
  );
});

function teleportAt(base: PlayerState, x: number, z: number, y?: number): PlayerState {
  return testPlayerState({
    position: { x, y: y ?? base.position.y, z },
    velocity: { x: 0, y: 0, z: 0.5 },
    grounded: true,
  });
}
