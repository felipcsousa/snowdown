import * as THREE from 'three';

/** Settled roof snow: a continuous cap with wind drifts, a softened ridge
 * and a rolled lip. Small spatial waves vary its thickness without changing
 * the underlying roof pitch or making the accumulation look like frosting. */
export function roofSnow(
  width: number,
  rise: number,
  depth: number,
  eaveY: number,
  overhang: number,
  thickness = 0.42,
): THREE.BufferGeometry {
  const w = width + overhang * 2 + 0.16;
  const d = depth + overhang * 2 + 0.16;
  const g = new THREE.BoxGeometry(w, thickness, d, Math.ceil(w / 0.8), 4, Math.ceil(d / 0.8));
  const p = g.getAttribute('position');
  const pitch = rise / (width / 2);
  for (let i = 0; i < p.count; i++) {
    const ox = p.getX(i),
      oz = p.getZ(i);
    const t = (p.getY(i) + thickness / 2) / thickness;
    const round =
      Math.min(0.16, thickness * 0.4) * (1 - Math.sqrt(Math.max(0, 1 - (t * 2 - 1) ** 2)));
    const x = ox - Math.sign(ox) * round * Math.max(0, 1 - (w / 2 - Math.abs(ox)) / 0.45);
    const z = oz - Math.sign(oz) * round * Math.max(0, 1 - (d / 2 - Math.abs(oz)) / 0.45);
    const ridge = Math.sqrt(x * x + 0.18 ** 2) - 0.18;
    const edge = Math.min(w / 2 - Math.abs(ox), d / 2 - Math.abs(oz));
    const drift =
      thickness *
      (0.35 * Math.sin(x * 0.53 + z * 0.38) +
        0.22 * Math.cos(z * 0.61) +
        0.3 * Math.exp(-((x / (width * 0.2)) ** 2)));
    const lip = thickness * 0.22 * Math.max(0, 1 - edge / 0.6);
    // Seat the underside into the timber roof; a cap floating over the
    // fascia reads as a second roof rather than accumulated snow.
    const lower = eaveY + rise - Math.abs(x) * pitch - 0.1;
    const upper = eaveY + rise - ridge * pitch + 0.025 + thickness + drift - lip;
    const y = lower + t * (upper - lower);
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}
