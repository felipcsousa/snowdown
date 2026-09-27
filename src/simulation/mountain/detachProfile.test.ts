import { describe, expect, it } from 'vitest';
import { arcToPhase, detachProfile, detachSpeedFactor, phaseToArc } from './detachProfile';

describe('detachable terminal profile', () => {
  const prof = detachProfile(1000);
  it('maps phase ↔ arc monotonically and round-trips', () => {
    let prev = -1;
    for (let p = 0; p <= prof.phaseLength; p += 3) {
      const s = phaseToArc(p, prof);
      expect(s).toBeGreaterThanOrEqual(prev);
      prev = s;
      expect(arcToPhase(s, prof)).toBeCloseTo(p, 6);
    }
    expect(phaseToArc(prof.phaseLength, prof)).toBeCloseTo(1000, 6);
  });

  it('chairs crawl in the stations and run at line speed between them', () => {
    expect(detachSpeedFactor(5, prof)).toBeCloseTo(0.3);
    expect(detachSpeedFactor(500, prof)).toBe(1);
    expect(detachSpeedFactor(995, prof)).toBeCloseTo(0.3);
    // time-even spacing bunches chairs in the station (≈ ratio × spacing)
    const spacing = prof.phaseLength / 40;
    expect(phaseToArc(spacing, prof)).toBeCloseTo(spacing * 0.3, 6);
  });

  it('short lifts keep a line section (zone ≤ 20% of the length)', () => {
    const short = detachProfile(60);
    expect(short.zone).toBeCloseTo(12);
  });
});
