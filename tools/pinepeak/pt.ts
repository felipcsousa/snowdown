import { bakePinePeakTerrain } from '../../src/simulation/mountain/pinepeak/pinepeakTerrain';
export function main(a: string[]): void {
  const t = bakePinePeakTerrain();
  for (let i = 0; i < a.length; i += 2) console.log(a[i], a[i + 1], t.heightAt(Number(a[i]), Number(a[i + 1])).toFixed(1));
}
