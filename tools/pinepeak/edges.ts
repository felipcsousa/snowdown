import { bakePinePeakTerrain } from '../../src/simulation/mountain/pinepeak/pinepeakTerrain';
import { CORE_BOUNDS as B } from '../../src/simulation/mountain/pinepeak/pinepeakLayout';
export function main(): void {
  const t = bakePinePeakTerrain();
  const bad: string[] = [];
  for (let x = B.minX + 10; x < B.maxX; x += 25) {
    const s = t.heightAt(x, B.minZ + 5) - t.heightAt(x, B.minZ + 70);
    const n = t.heightAt(x, B.maxZ - 5) - t.heightAt(x, B.maxZ - 70);
    if (s < 3) bad.push(`S x=${x} ${s.toFixed(1)}`);
    if (n < 3) bad.push(`N x=${x} ${n.toFixed(1)}`);
  }
  for (let z = B.minZ + 10; z < B.maxZ; z += 25) {
    const w = t.heightAt(B.minX + 5, z) - t.heightAt(B.minX + 70, z);
    const e = t.heightAt(B.maxX - 5, z) - t.heightAt(B.maxX - 70, z);
    if (w < 3) bad.push(`W z=${z} ${w.toFixed(1)}`);
    if (e < 3) bad.push(`E z=${z} ${e.toFixed(1)}`);
  }
  console.log(bad.join('\n') || 'all edges rise');
}
