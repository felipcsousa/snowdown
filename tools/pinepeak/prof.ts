import { bakePinePeakTerrain } from '../../src/simulation/mountain/pinepeak/pinepeakTerrain';
export function main(a: string[]): void {
  const t = bakePinePeakTerrain();
  const p = t.pisteProfiles.find((q) => q.id === (a[0] ?? 'summit-line'))!;
  console.log(p.samples.slice(0, 40).filter((_, i) => i % 3 === 0).map((q) => `${q.s.toFixed(0)}:${q.y.toFixed(1)}`).join(' '));
}
