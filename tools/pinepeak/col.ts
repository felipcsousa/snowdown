import { bakePinePeakTerrain } from '../../src/simulation/mountain/pinepeak/pinepeakTerrain';
export function main(args: string[]): void {
  const t = bakePinePeakTerrain();
  const x = Number(args[0] ?? 85);
  const row: string[] = [];
  for (let z = 820; z <= 1150; z += 30) row.push(`${z}:${t.heightAt(x, z).toFixed(0)}`);
  console.log(row.join('  '));
}
