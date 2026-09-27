import { bakePinePeakTerrain } from '../../src/simulation/mountain/pinepeak/pinepeakTerrain';
export function main(args: string[]): void {
  const t = bakePinePeakTerrain();
  const blue = t.pisteProfiles.find((p) => p.id === (args[0] ?? 'pine-traverse'))!;
  for (const s of [380, 420, 460, 500, 540, 580]) {
    const i = blue.samples.findIndex((p) => p.s >= s);
    const p = blue.samples[i]!;
    const a = blue.samples[i - 2]!;
    const b = blue.samples[i + 2]!;
    const l = Math.hypot(b.x - a.x, b.z - a.z);
    const nx = -(b.z - a.z) / l;
    const nz = (b.x - a.x) / l;
    const row: string[] = [];
    for (let o = -40; o <= 40; o += 8)
      row.push((t.heightAt(p.x + nx * o, p.z + nz * o) - p.y).toFixed(1).padStart(6));
    console.log(
      `s=${s} (${p.x.toFixed(0)},${p.z.toFixed(0)}) prof ${p.y.toFixed(1)} | ${row.join(' ')}`,
    );
  }
}
