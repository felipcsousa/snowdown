import type { MountainDefinition } from '../../src/simulation/mountain/MountainDefinition';

/**
 * Minimal synthetic mountain for system tests (P7 §32): the SAME systems
 * (tracking, run, lift, session) must work on ANY definition — this one is
 * deliberately different from the graybox (tiny, straight, flat-ish).
 * Convention here: downhill = −Z, start near z=0, finish near z=−900.
 */
export function syntheticMountain(): MountainDefinition {
  return {
    id: 'synthetic',
    name: 'Synthetic Test Mountain',
    spawnPoints: [
      { id: 'spawn-top', position: { x: 0, y: 500, z: 5 }, yawDeg: 0 },
      { id: 'lift-exit', position: { x: 15, y: 130, z: -48 }, yawDeg: 180 },
      { id: 'spawn-lift-base', position: { x: 38, y: 62, z: 8 }, yawDeg: 0 },
    ],
    pistes: [
      {
        id: 'blue-test',
        name: 'BLUE TEST',
        difficulty: 'blue',
        centerline: [
          { x: 0, y: 500, z: 0 },
          { x: 0, y: 300, z: -400 },
          { x: 0, y: 100, z: -800 },
        ],
        width: 20,
        startRegionId: 'start-blue',
      },
      {
        id: 'red-test',
        name: 'RED TEST',
        difficulty: 'red',
        centerline: [
          { x: 200, y: 500, z: 0 },
          { x: 200, y: 100, z: -800 },
        ],
        width: 12,
        startRegionId: 'start-red',
      },
    ],
    lifts: [
      {
        id: 'lift-test',
        name: 'TEST CHAIRLIFT',
        type: 'chairlift',
        // base em x=30, LONGE do XZ da start-blue (0,0) — boarding não pode
        // coincidir com start region (embarque cancela run/recicla estados).
        path: [
          { x: 30, y: 62, z: 0 },
          { x: 30, y: 132, z: -48 },
        ],
        bottomStation: { x: 30, y: 60, z: 0 },
        topStation: { x: 30, y: 130, z: -48 },
        speedMetersPerSecond: 3,
        boardingRegionId: 'board-main',
        exitSpawnId: 'lift-exit',
        seatDropM: 4,
      },
    ],
    regions: [
      // Associação explícita largada → chegada (P12.1 B): a blue só conclui
      // no gate da blue; a red, no gate da red (cruzando o gate errado a
      // corrida segue RUNNING — comportamento testado).
      {
        id: 'start-blue',
        kind: 'run-start',
        position: { x: 0, y: 500, z: 0 },
        radius: 10,
        finishRegionIds: ['finish-test'],
      },
      {
        id: 'start-red',
        kind: 'run-start',
        position: { x: 200, y: 500, z: 0 },
        radius: 10,
        finishRegionIds: ['finish-test-red'],
      },
      { id: 'finish-test', kind: 'run-finish', position: { x: 0, y: 100, z: -900 }, radius: 25 },
      {
        id: 'finish-test-red',
        kind: 'run-finish',
        position: { x: 200, y: 100, z: -900 },
        radius: 25,
      },
      { id: 'board-main', kind: 'lift-boarding', position: { x: 30, y: 60, z: 0 }, radius: 12 },
    ],
    signs: [],
  };
}

/** Variant with different geometry/ids — proves zero graybox coupling. */
export function mirroredSyntheticMountain(): MountainDefinition {
  const base = syntheticMountain();
  return {
    ...base,
    id: 'synthetic-mirror',
    name: 'Mirrored Synthetic Mountain',
    pistes: base.pistes.map((piste) => ({
      ...piste,
      id: piste.id === 'blue-test' ? 'green-b' : 'black-b',
      name: piste.id === 'blue-test' ? 'GREEN B' : 'BLACK B',
      centerline: piste.centerline.map((point) => ({ ...point, x: -point.x })),
    })),
    regions: base.regions.map((region) => ({
      ...region,
      position: { ...region.position, x: -region.position.x },
    })),
  };
}
