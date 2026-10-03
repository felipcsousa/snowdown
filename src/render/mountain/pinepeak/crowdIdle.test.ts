import { describe, expect, it } from 'vitest';
import {
  IDLE_CLIPS,
  LOOK_MAX_YAW,
  attention,
  cheers,
  idlesOf,
  inSight,
  lookYaw,
  nextIdle,
  regard,
} from './crowdIdle';

describe('crowd idles', () => {
  it('each role keeps to its own repertoire', () => {
    const seen = { fire: new Set<string>(), terrace: new Set<string>(), watch: new Set<string>() };
    for (const role of ['fire', 'terrace', 'watch'] as const) {
      for (let i = 0; i < 200; i++) seen[role].add(nextIdle(role, null, i / 200, 0.5).clip);
    }
    // Nobody warms their hands at a café table or shades their eyes at the fire.
    expect(seen.fire.has('warm')).toBe(true);
    expect(seen.fire.has('spot')).toBe(false);
    expect(seen.terrace.has('warm')).toBe(false);
    expect(seen.terrace.has('chat_a') && seen.terrace.has('chat_b')).toBe(true);
    expect(seen.watch.has('spot')).toBe(true);
    for (const role of ['fire', 'terrace', 'watch'] as const)
      for (const clip of seen[role]) expect(IDLE_CLIPS).toContain(clip);
  });

  it('the staff play what nobody else does', () => {
    const teach = new Set<string>();
    for (let i = 0; i < 200; i++) teach.add(nextIdle('teach', null, i / 200, 0.5).clip);
    expect([...teach].sort()).toEqual(['stand', 'teach_beckon', 'teach_demo', 'teach_point']);
    for (const role of ['fire', 'terrace', 'watch'] as const)
      expect(idlesOf(role).some((clip) => clip.startsWith('teach_'))).toBe(false);
    // A figure loads only its own idles — and always the stance gestures sit on.
    expect(idlesOf('teach')).toEqual(['stand', 'teach_beckon', 'teach_demo', 'teach_point']);
    expect(idlesOf('fire')).toContain('stand');
  });

  it('always moves on to something else', () => {
    for (const current of idlesOf('terrace')) {
      for (let i = 0; i < 50; i++)
        expect(nextIdle('terrace', current, i / 50, 0).clip).not.toBe(current);
    }
  });

  it('holds a beat for a readable while', () => {
    expect(nextIdle('fire', null, 0, 0).holdSec).toBeGreaterThanOrEqual(5);
    expect(nextIdle('fire', null, 0, 0.999).holdSec).toBeLessThanOrEqual(12);
  });
});

describe('lookYaw', () => {
  it('turns the head toward the target, left positive', () => {
    // Facing +Z (yaw 0): a target at +X is to the left (three.js, y up).
    expect(lookYaw(0, 0, 0, 5, 5)).toBeCloseTo(Math.PI / 4);
    expect(lookYaw(0, 0, 0, -5, 5)).toBeCloseTo(-Math.PI / 4);
    expect(lookYaw(0, 0, 0, 0, 9)).toBeCloseTo(0);
  });

  it('clamps to what a neck can do and ignores what is behind', () => {
    expect(lookYaw(0, 0, 0, 5, -0.5)).toBeCloseTo(LOOK_MAX_YAW);
    expect(lookYaw(0, 0, 0, 0.2, -5)).toBe(0);
    // Dead ahead needs no head turn, but it is very much in sight.
    expect(inSight(0, 0, 0, 0, 9)).toBe(true);
    expect(inSight(0, 0, 0, 0.2, -5)).toBe(false);
    // The figure's own facing is taken out.
    expect(lookYaw(0, 0, Math.PI / 2, 5, 0)).toBeCloseTo(0);
  });
});

describe('regard', () => {
  it('only minds whoever is close, and more the closer they are', () => {
    expect(attention(0, 0, 0, 30)).toBe(0);
    expect(attention(0, 0, 0, 12)).toBeGreaterThan(0);
    expect(attention(0, 0, 0, 12)).toBeLessThan(attention(0, 0, 0, 8));
    expect(attention(0, 0, 0, 5)).toBe(1);
    expect(regard(0, 0, 0, 30, 30)).toBe(0);
    expect(regard(0, 0, 0, 4, 4)).toBeCloseTo(Math.PI / 4);
  });
});

describe('cheers', () => {
  it('a bigger trick carries further and moves more people', () => {
    expect(cheers(0, 100, 0)).toBe(false);
    expect(cheers(1, 100, 0)).toBe(true);
    expect(cheers(0.2, 10, 0.9)).toBe(false);
    expect(cheers(1, 10, 0.8)).toBe(true);
  });
});
