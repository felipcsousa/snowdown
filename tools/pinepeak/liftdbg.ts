import { buildPinePeakMountain } from '../../src/simulation/mountain/pinepeak/pinepeakMountain';
import { LiftPath } from '../../src/simulation/mountain/LiftPath';
export function main(): void {
  const m = buildPinePeakMountain();
  for (const l of m.definition.lifts) {
    const p = new LiftPath(l.path);
    const ys = l.path.map((q) => q.y);
    console.log(l.id, 'pts', l.path.length, 'len', p.totalLength.toFixed(0), 'speed', l.speedMetersPerSecond, 'minY', Math.min(...ys).toFixed(0), 'maxY', Math.max(...ys).toFixed(0), 'first', l.path[0], 'last', l.path[l.path.length - 1]);
  }
}
