import { bakePinePeakTerrain, baseHeight } from '../../src/simulation/mountain/pinepeak/pinepeakTerrain';
export function main(a: string[]): void {
  const t = bakePinePeakTerrain();
  const p = t.pisteProfiles.find((q) => q.id === (a[0] ?? 'pine-traverse'))!;
  const s0 = Number(a[1] ?? 450);
  const s1 = Number(a[2] ?? 850);
  for (let i = 3; i < p.samples.length - 3; i += 6) {
    const q = p.samples[i]!;
    if (q.s < s0 || q.s > s1) continue;
    const a0 = p.samples[i - 3]!;
    const b0 = p.samples[i + 3]!;
    const dx = b0.x - a0.x;
    const dz = b0.z - a0.z;
    const l = Math.hypot(dx, dz);
    const gx = baseHeight(q.x + 5, q.z) - baseHeight(q.x - 5, q.z);
    const gz = baseHeight(q.x, q.z + 5) - baseHeight(q.x, q.z - 5);
    const fall = Math.atan2(-gx, -gz); // downhill heading in XZ (atan2(x, z))
    const dir = Math.atan2(dx, dz);
    let off = ((dir - fall) * 180) / Math.PI;
    while (off > 180) off -= 360;
    while (off < -180) off += 360;
    const grade = (Math.atan((a0.y - b0.y) / (b0.s - a0.s)) * 180) / Math.PI;
    const nx = -dz / l;
    const nz = dx / l;
    const L = t.heightAt(q.x + nx * (p.halfWidth + 8), q.z + nz * (p.halfWidth + 8)) - q.y;
    const R = t.heightAt(q.x - nx * (p.halfWidth + 8), q.z - nz * (p.halfWidth + 8)) - q.y;
    console.log(`s=${q.s.toFixed(0)} grade ${grade.toFixed(1)}° dir-vs-fall ${off.toFixed(0)}° edge(+n) ${L.toFixed(1)} edge(-n) ${R.toFixed(1)}`);
  }
}
