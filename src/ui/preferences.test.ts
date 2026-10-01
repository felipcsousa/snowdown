import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, normalizePreferences } from './preferences';

describe('player presentation preferences', () => {
  it('restores safe defaults from absent or corrupt storage', () => {
    for (const raw of [null, undefined, 'bad', { master: 'loud', ui: NaN, effects: Infinity }]) {
      expect(normalizePreferences(raw)).toEqual(DEFAULT_PREFERENCES);
    }
  });
  it('bounds volumes and HUD scale while preserving independent mix levels', () => {
    expect(
      normalizePreferences({ master: 2, ui: -1, effects: 0.3, ambience: 0.1, hudScale: 20 }),
    ).toMatchObject({
      master: 1,
      ui: 0,
      effects: 0.3,
      ambience: 0.1,
      hudScale: 1.2,
    });
  });
  it('preserves muted audio, hidden map, reduced motion and low quality', () => {
    expect(
      normalizePreferences({ master: 0, minimap: false, reducedMotion: true, quality: 'low' }),
    ).toMatchObject({
      master: 0,
      minimap: false,
      reducedMotion: true,
      quality: 'low',
    });
  });
});
