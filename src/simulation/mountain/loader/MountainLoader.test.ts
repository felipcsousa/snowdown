import { describe, expect, it } from 'vitest';
import {
  blenderPointToRuntime,
  blenderYawToRuntime,
  buildMountainDefinition,
  normalizeObjectId,
} from './MountainLoader';
import type { MountainSourceBundle } from './MountainSourceData';
import type { Vec3 } from '../../state/Vec3';

/** Minimal valid bundle (same shape the Blender exporter emits). */
function validSource(): MountainSourceBundle {
  return {
    mountainId: 'test-mountain',
    pistes: {
      mountain: 'test-mountain',
      coordinate_system: 'blender-z-up',
      pistes: [
        {
          id: 'PISTE_01',
          difficulty: 'blue',
          width: 20,
          start_region: 'RUN_START_top',
          display_label: '01',
          points: [
            [0, 0, 500],
            [10, 100, 300],
            [20, 200, 100],
          ],
        },
      ],
    },
    lifts: {
      mountain: 'test-mountain',
      coordinate_system: 'blender-z-up',
      lifts: [
        {
          id: 'LIFT_main',
          type: 'chairlift',
          display_name: 'MAIN',
          speed_mps: 3,
          seat_drop_m: 4,
          path: [
            [30, 200, 100],
            [35, 100, 400],
          ],
          bottom_station: [30, 200, 100],
          top_station: [35, 100, 400],
          boarding_region: 'LIFT_BOARD_main',
          exit_spawn: 'LIFT_EXIT_main',
        },
      ],
    },
    gameplay: {
      mountain: 'test-mountain',
      coordinate_system: 'blender-z-up',
      spawns: [
        { id: 'SPAWN_top', position: [0, 0, 510], yaw_deg: 0 },
        { id: 'LIFT_EXIT_main', position: [40, 90, 405], yaw_deg: -8 },
      ],
      regions: [
        {
          id: 'RUN_START_top',
          kind: 'run-start',
          position: [0, 0, 500],
          radius: 26,
          finish_region_ids: ['RUN_FINISH_base'],
        },
        { id: 'RUN_FINISH_base', kind: 'run-finish', position: [20, 200, 95], radius: 30 },
        { id: 'LIFT_BOARD_main', kind: 'lift-boarding', position: [30, 200, 100], radius: 20 },
      ],
      signs: [
        { id: 'SIGN_top', position: [5, 0, 505], yaw_deg: 12, label: '↓ 01', difficulty: 'blue' },
      ],
    },
  };
}

describe('Conversões Blender → runtime (fronteira exportador/loader, ADR-020)', () => {
  it('normaliza nomes Blender em ids runtime kebab-case', () => {
    expect(normalizeObjectId('PISTE_03')).toBe('piste-03');
    expect(normalizeObjectId('LIFT_la_liebre')).toBe('lift-la-liebre');
    expect(normalizeObjectId('RUN_START_summit_west')).toBe('run-start-summit-west');
    expect(normalizeObjectId('LIFT_EXIT_condor')).toBe('lift-exit-condor');
    expect(normalizeObjectId('SPAWN_summit_plaza')).toBe('spawn-summit-plaza');
  });

  it('rejeita nomes com caracteres fora do vocabulário', () => {
    expect(() => normalizeObjectId('PISTE 03')).toThrow(/inválido/);
    expect(() => normalizeObjectId('3PISTE')).toThrow(/inválido/);
    expect(() => normalizeObjectId('PISTE_ção')).toThrow(/inválido/);
  });

  it('converte Z-up para Y-up: y vira altura, descida +Y vira -Z', () => {
    const runtime = blenderPointToRuntime([100, -400, 950]);
    expect(runtime).toEqual({ x: 100, y: 950, z: 400 });
    expect(runtime.z).toBe(-(-400));
  });

  it('conversão de yaw: 0° olha a descida (+Y blender → -Z runtime), 90° olha o leste', () => {
    expect(blenderYawToRuntime(0)).toBe(0);
    expect(blenderYawToRuntime(90)).toBe(90);
    // direção runtime de um yaw: (sin yaw, -cos yaw)
    const dir = (yawDeg: number): Vec3 => ({
      x: Math.sin((yawDeg * Math.PI) / 180),
      y: 0,
      z: -Math.cos((yawDeg * Math.PI) / 180),
    });
    const south = dir(blenderYawToRuntime(0));
    expect(south.z).toBeCloseTo(-1); // descida
    const east = dir(blenderYawToRuntime(90));
    expect(east.x).toBeCloseTo(1); // leste
  });

  it('rejeita posições não finitas', () => {
    expect(() => blenderPointToRuntime([0, Number.NaN, 0])).toThrow(/inválido/);
  });
});

describe('buildMountainDefinition', () => {
  it('monta a definition com ids normalizados e geometria convertida', () => {
    const definition = buildMountainDefinition(validSource());
    expect(definition.id).toBe('test-mountain');
    expect(definition.pistes[0]!.id).toBe('piste-01');
    expect(definition.lifts[0]!.id).toBe('lift-main');
    expect(definition.regions.map((r) => r.id)).toEqual([
      'run-start-top',
      'run-finish-base',
      'lift-board-main',
    ]);
    expect(definition.spawnPoints.map((s) => s.id)).toEqual(['spawn-top', 'lift-exit-main']);
    // centro da pista: blender (10, 100, 300) → runtime (10, 300, -100)
    expect(definition.pistes[0]!.centerline[1]).toEqual({ x: 10, y: 300, z: -100 });
    // ganho do lift: 400 - 100 = +300 (runtime y)
    expect(definition.lifts[0]!.path[1]!.y - definition.lifts[0]!.path[0]!.y).toBe(300);
    // referências resolvem
    expect(definition.lifts[0]!.boardingRegionId).toBe('lift-board-main');
    expect(definition.lifts[0]!.exitSpawnId).toBe('lift-exit-main');
    expect(definition.pistes[0]!.startRegionId).toBe('run-start-top');
  });

  it('rejeita pista com difficulty inválida', () => {
    const source = validSource();
    (source.pistes.pistes[0] as { difficulty: string }).difficulty = 'diamante';
    expect(() => buildMountainDefinition(source)).toThrow(/difficulty/);
  });

  it('rejeita lift que não sobe (ganho <= 20 m)', () => {
    const source = validSource();
    source.lifts.lifts[0]!.path[1]![2] = 110; // topo quase à altura da base
    expect(() => buildMountainDefinition(source)).toThrow(/subir/);
  });

  it('rejeita referência de start region ausente', () => {
    const source = validSource();
    source.pistes.pistes[0]!.start_region = 'RUN_START_fantasma';
    expect(() => buildMountainDefinition(source)).toThrow(/start region ausente/);
  });

  it('rejeita run-start sem finish_region_ids (P12.1 B)', () => {
    const source = validSource();
    const start = source.gameplay.regions[0] as { finish_region_ids?: string[] };
    delete start.finish_region_ids;
    expect(() => buildMountainDefinition(source)).toThrow(/sem finish_region_ids/);
  });

  it('rejeita run-start cuja chegada associada não existe ou não é run-finish', () => {
    const dangling = validSource();
    (dangling.gameplay.regions[0] as { finish_region_ids: string[] }).finish_region_ids = [
      'RUN_FINISH_fantasma',
    ];
    expect(() => buildMountainDefinition(dangling)).toThrow(/ausente\/inválida/);

    const wrongKind = validSource();
    (wrongKind.gameplay.regions[0] as { finish_region_ids: string[] }).finish_region_ids = [
      'LIFT_BOARD_main',
    ];
    expect(() => buildMountainDefinition(wrongKind)).toThrow(/ausente\/inválida/);
  });

  it('rejeita spawn de desembarque ausente', () => {
    const source = validSource();
    source.lifts.lifts[0]!.exit_spawn = 'LIFT_EXIT_fantasma';
    expect(() => buildMountainDefinition(source)).toThrow(/saída ausente/);
  });

  it('rejeita ids duplicados entre arquivos', () => {
    const source = validSource();
    source.lifts.lifts[0]!.id = 'PISTE_01';
    expect(() => buildMountainDefinition(source)).toThrow(/duplicado/);
  });

  it('rejeita largura de pista absurda', () => {
    const source = validSource();
    source.pistes.pistes[0]!.width = 500;
    expect(() => buildMountainDefinition(source)).toThrow(/width/);
  });

  it('rejeita sistema de coordenadas desconhecido', () => {
    const source = validSource();
    (source.pistes as { coordinate_system: string }).coordinate_system = 'epsg:31983';
    expect(() => buildMountainDefinition(source)).toThrow(/blender-z-up/);
  });

  it('rejeita polilinha com menos de 2 pontos', () => {
    const source = validSource();
    source.lifts.lifts[0]!.path = [[30, 200, 100]];
    expect(() => buildMountainDefinition(source)).toThrow(/>= 2 pontos/);
  });
});
