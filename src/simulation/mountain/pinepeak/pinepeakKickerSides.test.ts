import { describe, expect, it } from 'vitest';
import { buildPinePeakMountain } from './pinepeakMountain';
import { jumpProfile, jumpTailM, kickerMesh, rampProfile } from './pinepeakFeatures';

/**
 * Regression suite for the kicker's lateral (tarefa 08c). Since 2386fc9 the
 * render and the collider share `kickerMesh`, so the bank you see is the bank
 * you hit: it must sit ON the piste (the 08b skirt dove 1.4 m below the snow
 * line and read — and rode — as a trench), wind front-facing on both sides,
 * and leave the ridable top exactly as it was before the 08 rework.
 */

const mountain = buildPinePeakMountain();
const kickers = mountain.definition.kickers!;
const heightAt = mountain.terrain.heightAt;

const acrossOf = (
  k: { origin: { x: number; z: number }; dirX: number; dirZ: number },
  x: number,
  z: number,
): number => -(x - k.origin.x) * k.dirZ + (z - k.origin.z) * k.dirX;
const travelOf = (
  k: { origin: { x: number; z: number }; dirX: number; dirZ: number },
  x: number,
  z: number,
): number => (x - k.origin.x) * k.dirX + (z - k.origin.z) * k.dirZ;
/** The landing flares a little wider than the ramp (mesh invariant since 358541c). */
const flareOf = (
  k: { length: number; deckLength: number; landingLength: number },
  t: number,
): number => (t > k.length ? 1 + 0.15 * Math.min(1, (t - k.length) / jumpTailM(k)) : 1);

describe('kicker banks sit on the snow and wind front-facing (08c)', () => {
  it('every bank triangle faces up and away from the jump axis (FrontSide-safe)', () => {
    for (const k of kickers) {
      const { positions, indices, surfaceCount } = kickerMesh(k, heightAt);
      for (let ti = surfaceCount; ti < indices.length; ti += 3) {
        const a = indices[ti]! * 3;
        const b = indices[ti + 1]! * 3;
        const c = indices[ti + 2]! * 3;
        const u = [
          positions[b]! - positions[a]!,
          positions[b + 1]! - positions[a + 1]!,
          positions[b + 2]! - positions[a + 2]!,
        ];
        const w = [
          positions[c]! - positions[a]!,
          positions[c + 1]! - positions[a + 1]!,
          positions[c + 2]! - positions[a + 2]!,
        ];
        const n = [
          u[1]! * w[2]! - u[2]! * w[1]!,
          u[2]! * w[0]! - u[0]! * w[2]!,
          u[0]! * w[1]! - u[1]! * w[0]!,
        ];
        // ny > 0: no back-facing bank under FrontSide (the 08b bug). Holds for
        // the toe too, even where it lies on laterally rising ground.
        expect(n[1], `${k.id} tri ${ti / 3} ny`).toBeGreaterThan(0);
        // The chamfer is the wall the rider sees: its normal must point away
        // from the axis. Where the bank is barely above the piste (the tail
        // apron, or ground rising outward) a slight inward tilt is correct
        // geometry, not a winding bug — ny > 0 is the winding proof there.
        const cx = (positions[a]! + positions[b]! + positions[c]!) / 3;
        const cy = (positions[a + 1]! + positions[b + 1]! + positions[c + 1]!) / 3;
        const cz = (positions[a + 2]! + positions[b + 2]! + positions[c + 2]!) / 3;
        const side = Math.sign(acrossOf(k, cx, cz));
        const norm = Math.hypot(n[0]!, n[1]!, n[2]!);
        const tilt = (side * (-n[0]! * k.dirZ + n[2]! * k.dirX)) / norm;
        if (cy - heightAt(cx, cz) > 0.15) {
          expect(tilt, `${k.id} wall tri ${ti / 3} outward tilt`).toBeGreaterThan(0);
        } else {
          expect(tilt, `${k.id} apron tri ${ti / 3} outward tilt`).toBeGreaterThan(-0.3);
        }
      }
    }
  });

  it('no bank vertex buries below the snow: worst seat = ground − 0.05 m', () => {
    let worst = Infinity;
    let worstAt = '';
    for (const k of kickers) {
      const { positions } = kickerMesh(k, heightAt);
      for (let i = 0; i < positions.length; i += 3) {
        const x = positions[i]!;
        const z = positions[i + 2]!;
        const t = travelOf(k, x, z);
        if (Math.abs(acrossOf(k, x, z)) <= (k.width / 2) * flareOf(k, t) + 1e-9) continue; // body
        const deficit = positions[i + 1]! - heightAt(x, z);
        if (deficit < worst) {
          worst = deficit;
          worstAt = k.id;
        }
        expect(deficit, `${k.id} vertex ${i / 3}`).toBeGreaterThanOrEqual(-0.05 - 1e-9);
      }
    }
    // The seat is exactly the promised 5 cm kiss into the snow — not shallower.
    expect(worst, `worst bank deficit at ${worstAt}`).toBeGreaterThanOrEqual(-0.0501);
    expect(worst).toBeLessThan(-0.049);
  });

  it('the bank reads 35–55° wherever it has a metre of height to carry', () => {
    for (const k of kickers) {
      const { positions } = kickerMesh(k, heightAt);
      // Edge heights come from the mesh's own rim vertices — recomputing the
      // profile from a round-tripped `t` flips to the landing table a hair
      // past the lip and would misread the lip station's real drop.
      const edgeY = new Map<string, number>();
      for (let i = 0; i < positions.length; i += 3) {
        const x = positions[i]!;
        const z = positions[i + 2]!;
        const t = travelOf(k, x, z);
        const across = acrossOf(k, x, z);
        const edge = (k.width / 2) * flareOf(k, t);
        if (Math.abs(Math.abs(across) - edge) > 1e-9) continue;
        edgeY.set(`${t.toFixed(3)}|${Math.sign(across)}`, positions[i + 1]!);
      }
      for (let i = 0; i < positions.length; i += 3) {
        const x = positions[i]!;
        const z = positions[i + 2]!;
        const t = travelOf(k, x, z);
        const across = acrossOf(k, x, z);
        const edge = (k.width / 2) * flareOf(k, t);
        if (Math.abs(across) <= edge + 1e-9) continue; // body vertices
        const yEdge = edgeY.get(`${t.toFixed(3)}|${Math.sign(across)}`);
        if (yEdge === undefined) continue;
        const drop = yEdge - positions[i + 1]!;
        if (drop < 1) continue; // apron where the jump has no height
        const deg = (Math.atan2(drop, Math.abs(across) - edge) * 180) / Math.PI;
        // Design band 35–55° (run = 0.85–0.96 × SHOULDER_RUN). Piste crossfall
        // modulates the apparent edge→seat angle a couple of degrees, so the
        // assert gives it that much slack on both ends.
        expect(
          deg,
          `${k.id} station t=${t.toFixed(1)} side=${Math.sign(across)}`,
        ).toBeGreaterThanOrEqual(33);
        expect(
          deg,
          `${k.id} station t=${t.toFixed(1)} side=${Math.sign(across)}`,
        ).toBeLessThanOrEqual(56);
      }
    }
  });

  it('the ridable top is vertex-identical to the pre-08 mesh (358541c)', () => {
    // The 358541c top-surface build, pinned: RAMP_ROWS=8, JUMP_COLS=5,
    // LIP_BACK_M=0.7, ~1.1 m rows past the back face, +y winding.
    const REF_RAMP_ROWS = 8;
    const REF_COLS = 5;
    const REF_LIP_BACK_M = 0.7;
    for (const k of kickers) {
      const positions: number[] = [];
      const indices: number[] = [];
      const nx = -k.dirZ;
      const nz = k.dirX;
      const half = k.width / 2;
      const above = (t: number): number =>
        t <= k.length ? rampProfile(t / k.length, k.height) : jumpProfile(k, t - k.length);
      const tail = jumpTailM(k);
      const at = (t: number, side: number): number => {
        const x = k.origin.x + k.dirX * t + nx * side;
        const z = k.origin.z + k.dirZ * t + nz * side;
        positions.push(x, heightAt(x, z) + above(t), z);
        return positions.length / 3 - 1;
      };
      const stations: number[] = [];
      for (let r = 0; r <= REF_RAMP_ROWS; r++) stations.push((r / REF_RAMP_ROWS) * k.length);
      stations.push(k.length + REF_LIP_BACK_M);
      const n = Math.ceil((tail - REF_LIP_BACK_M) / 1.1);
      for (let r = 1; r <= n; r++)
        stations.push(k.length + REF_LIP_BACK_M + ((tail - REF_LIP_BACK_M) * r) / n);
      const rows = stations.map((t) => {
        const row: number[] = [];
        for (let c = 0; c < REF_COLS; c++) {
          const side = -half + (k.width * c) / (REF_COLS - 1);
          row.push(at(t, side * flareOf(k, t)));
        }
        return row;
      });
      for (let r = 0; r < rows.length - 1; r++) {
        for (let c = 0; c < REF_COLS - 1; c++) {
          indices.push(
            rows[r]![c]!,
            rows[r]![c + 1]!,
            rows[r + 1]![c]!,
            rows[r]![c + 1]!,
            rows[r + 1]![c + 1]!,
            rows[r + 1]![c]!,
          );
        }
      }
      const mesh = kickerMesh(k, heightAt);
      expect(mesh.surfaceCount).toBe(indices.length);
      for (let i = 0; i < indices.length; i++) expect(mesh.indices[i]).toBe(indices[i]);
      for (let i = 0; i < positions.length; i++) {
        expect(Math.abs(mesh.positions[i]! - positions[i]!)).toBeLessThanOrEqual(1e-9);
      }
    }
  });
});
