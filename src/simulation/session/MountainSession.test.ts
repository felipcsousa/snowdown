import { describe, expect, it } from 'vitest';
import { MountainSession } from './MountainSession';
import { GRAYBOX_IDS } from '../../../tests/fixtures/graybox/grayboxMountain';
import type { CompletedRun } from '../runs/RunSystem';
import { createRunStats } from '../runs/RunStats';

function fakeRun(index: number, distance: number, vertical: number): CompletedRun {
  const stats = createRunStats();
  stats.distanceM = distance;
  stats.verticalDropM = vertical;
  stats.airtimeSec = 2;
  stats.falls = 1;
  return {
    index,
    startRegionId: 'start-test',
    startTick: 0,
    finishTick: 600 * index,
    elapsedTicks: 600 * index,
    stats,
    route: [{ type: 'piste', pisteId: 'blue-a' }],
    routeDescription: 'BLUE A',
  };
}

describe('MountainSession', () => {
  it('duas runs → session.runs.length === 2, sem resetar a montanha', () => {
    const session = new MountainSession();
    session.recordRun(fakeRun(1, 1200, 300));
    session.recordLift(GRAYBOX_IDS.liftMain);
    session.recordRun(fakeRun(2, 1500, 250));

    const snapshot = session.snapshot;
    expect(snapshot.runs).toHaveLength(2);
    expect(snapshot.runs[0]!.index).toBe(1);
    expect(snapshot.runs[1]!.index).toBe(2);
    expect(snapshot.liftsTaken).toEqual([GRAYBOX_IDS.liftMain]);
    expect(snapshot.totalDistance).toBeCloseTo(2700, 3);
    expect(snapshot.totalVertical).toBeCloseTo(550, 3);
    expect(snapshot.totalAirTime).toBeCloseTo(4, 3);
    expect(snapshot.totalFalls).toBe(2);
  });
});
