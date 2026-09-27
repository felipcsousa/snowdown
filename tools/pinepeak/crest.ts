import { bakePinePeakTerrain } from '../../src/simulation/mountain/pinepeak/pinepeakTerrain';
import { CORE_BOUNDS as B } from '../../src/simulation/mountain/pinepeak/pinepeakLayout';
export function main(): void {
  const t = bakePinePeakTerrain();
  for (const z of [610, 660, 710, 760, 1110, 1135]) {
    let crest = -Infinity;
    for (let d = 5; d <= 400; d += 5) crest = Math.max(crest, t.heightAt(B.maxX - d, z));
    let crestW = -Infinity;
    for (let d = 5; d <= 400; d += 5) crestW = Math.max(crestW, t.heightAt(B.minX + d, z));
    console.log(
      `z=${z} E edge ${t.heightAt(B.maxX - 5, z).toFixed(0)} crest ${crest.toFixed(0)} | W edge ${t.heightAt(B.minX + 5, z).toFixed(0)} crest ${crestW.toFixed(0)}`,
    );
  }
}
