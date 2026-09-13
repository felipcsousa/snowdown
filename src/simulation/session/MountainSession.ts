import type { CompletedRun } from '../runs/RunSystem';

/**
 * Session accumulations across many runs on the SAME mountain world (P7 §25).
 * Lives app-side; never resets while the page lives. No persistence yet.
 */
export interface MountainSessionData {
  runs: CompletedRun[];
  liftsTaken: string[];
  totalDistance: number;
  totalVertical: number;
  totalAirTime: number;
  totalFalls: number;
}

export class MountainSession {
  private readonly data: MountainSessionData = {
    runs: [],
    liftsTaken: [],
    totalDistance: 0,
    totalVertical: 0,
    totalAirTime: 0,
    totalFalls: 0,
  };

  recordRun(run: CompletedRun): void {
    this.data.runs.push(run);
    this.data.totalDistance += run.stats.distanceM;
    this.data.totalVertical += run.stats.verticalDropM;
    this.data.totalAirTime += run.stats.airtimeSec;
    this.data.totalFalls += run.stats.falls;
  }

  recordLift(liftId: string): void {
    this.data.liftsTaken.push(liftId);
  }

  get snapshot(): Readonly<MountainSessionData> {
    return this.data;
  }
}
