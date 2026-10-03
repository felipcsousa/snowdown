import { describe, expect, it } from 'vitest';
import { howToUnlock, jacketUnlocked, unlockedJackets, type WardrobeState } from './Wardrobe';
import { createProfile } from './Profile';
import { stampId } from './runFacts';

function state(over: Partial<WardrobeState> = {}): WardrobeState {
  return { stamps: [], eventsWon: 0, heliski: false, ...over };
}

describe('Wardrobe — the unlock rule (pure over the profile)', () => {
  it('the default is worn from the start; the rest waits for its proof', () => {
    expect(jacketUnlocked(state(), 'laranja', 20)).toBe(true);
    expect(jacketUnlocked(state(), 'limao', 20)).toBe(false);
    expect(jacketUnlocked(state(), 'no such', 20)).toBe(false);
  });

  it('a stamp unlocks its jacket — the exact stamp, not the piste or the kind', () => {
    expect(jacketUnlocked(state({ stamps: ['lake-route:medal'] }), 'lago', 20)).toBe(false);
    expect(jacketUnlocked(state({ stamps: [stampId('lake-route', 'clean')] }), 'lago', 20)).toBe(
      true,
    );
    expect(jacketUnlocked(state({ stamps: [stampId('ridge-run', 'medal')] }), 'ridge', 20)).toBe(
      true,
    );
  });

  it('a stamp count unlocks at the count — "all" means the whole notebook', () => {
    expect(jacketUnlocked(state({ stamps: ['a', 'b'] }), 'limao', 20)).toBe(false);
    expect(jacketUnlocked(state({ stamps: ['a', 'b', 'c'] }), 'limao', 20)).toBe(true);
    expect(jacketUnlocked(state({ stamps: ['a', 'b'] }), 'guia', 8)).toBe(false);
    expect(jacketUnlocked(state({ stamps: ['a', 'b', 'c', 'd'] }), 'guia', 4)).toBe(true);
    // An empty notebook is never "complete".
    expect(jacketUnlocked(state(), 'guia', 0)).toBe(false);
  });

  it('event wins and the heliski clearance unlock their own', () => {
    expect(jacketUnlocked(state({ eventsWon: 2 }), 'noite', 20)).toBe(false);
    expect(jacketUnlocked(state({ eventsWon: 3 }), 'noite', 20)).toBe(true);
    expect(jacketUnlocked(state({ heliski: true }), 'expedicao', 20)).toBe(true);
  });

  it('unlockedJackets lists them in authored order', () => {
    expect(
      unlockedJackets(state({ stamps: [stampId('lake-route', 'clean')], eventsWon: 3 }), 20).map(
        (j) => j.id,
      ),
    ).toEqual(['laranja', 'lago', 'noite']);
  });

  it('reads a real profile without ceremony', () => {
    const profile = createProfile();
    profile.eventsWon = 3;
    expect(jacketUnlocked(profile, 'noite', 20)).toBe(true);
  });
});

describe('Wardrobe — howToUnlock', () => {
  it('derives the sentence from the unlock struct, so it can never drift', () => {
    expect(howToUnlock(null)).toBe('Sua de saída');
    expect(howToUnlock({ stamp: 'ridge-run:style' })).toBe('Estilo na Ridge Run');
    expect(howToUnlock({ count: 5 })).toBe('Ganhe 5 carimbos');
    expect(howToUnlock({ count: 'all' })).toBe('Complete o caderno');
    expect(howToUnlock({ events: 3 })).toBe('Vença 3 eventos do dia');
    expect(howToUnlock({ heliski: true })).toBe('Seja liberado pelo guia de heliski');
  });
});
