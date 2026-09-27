import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dreamGroomWeight, dreamHeight } from '../src/simulation/mountain/dream/dreamMountain';

/**
 * P12.2 — extraction contract: `dream_layout.py` (the Blender-side bootstrap)
 * is a frozen EXACT port of the TS surface. This test pins the port against a
 * sample grid emitted by the Python module (tools/blender/dream_sample_grid.json,
 * committed), so the .blend bootstrap and the runtime fixture can never drift
 * apart silently. It also pins the P12.2 authored geography invariants
 * (closed world) that the Blender mesh is built from.
 */

interface Sample {
  x: number;
  z: number;
  legacy: number;
  authored: number;
  groom: number;
}

const gridPath = resolve(
  dirname(new URL(import.meta.url).pathname),
  '../tools/blender/dream_sample_grid.json',
);
const grid = JSON.parse(readFileSync(gridPath, 'utf-8')) as {
  tolerance: number;
  samples: Sample[];
};

describe('P12.2 — bootstrap port (dream_layout.py × dreamHeight TS)', () => {
  it('legacy surface matches the frozen Python port everywhere sampled', () => {
    expect(grid.samples.length).toBeGreaterThan(500);
    for (const sample of grid.samples) {
      const ts = dreamHeight(sample.x, sample.z);
      expect(
        Math.abs(ts - sample.legacy),
        `legacy drift em (${sample.x}, ${sample.z}): TS ${ts} vs py ${sample.legacy}`,
      ).toBeLessThan(1e-5);
      const groom = dreamGroomWeight(sample.x, sample.z);
      expect(
        Math.abs(groom - sample.groom),
        `groom drift em (${sample.x}, ${sample.z})`,
      ).toBeLessThan(1e-5);
    }
  });

  it('authored geography closes the world (pad plano, cristas, bacia, paredões)', () => {
    // The authored function is the source of the Blender mesh — pin its shape:
    const authored = (x: number, z: number): number => {
      const row = grid.samples.find((s) => s.x === x && s.z === z);
      return row ? row.authored : Number.NaN;
    };
    // Village pad stays exactly flat at 150.
    expect(Math.abs(authored(-60, -4450) - 150)).toBeLessThan(0.01);
    // Lateral spines rise above the legacy terrain at their crest anchors.
    expect(authored(-820, -900)).toBeGreaterThan(dreamHeight(-820, -900) + 50);
    expect(authored(900, -800)).toBeGreaterThan(dreamHeight(900, -800) + 50);
    // South basin closure (moraine) rises well above the pad.
    expect(authored(0, -4870)).toBeGreaterThan(200);
    // P12.2 r4 planform: outside the lobed boundary lies the VALLEY FLOOR
    // and its foothill fade (never a wall comparable to the massif — the
    // crest at the same z is ~1180 m).
    const low = (v: number): boolean => v > 40 && v < 350;
    expect(low(authored(-1000, -4450))).toBe(true);
    expect(low(authored(1100, -800))).toBe(true);
    expect(authored(1100, -800)).toBeLessThan(authored(900, -800) - 500);
  });
});
