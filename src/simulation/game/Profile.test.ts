import { describe, expect, it } from 'vitest';
import {
  DEFAULT_JACKET_ID,
  createProfile,
  memoryProfileStore,
  mergeLegacyRecords,
  normalizeProfile,
} from './Profile';

describe('normalizeProfile', () => {
  it('turns anything that is not a profile into a fresh one', () => {
    for (const raw of [null, undefined, 'x', 3, []]) {
      expect(normalizeProfile(raw)).toEqual(createProfile());
    }
  });

  it('keeps the valid fields of a damaged save', () => {
    const profile = normalizeProfile({
      records: { red: 61.5, blue: 'fast', green: -2, black: Infinity },
      stamps: ['red:medal', 7, 'red:medal'],
      flakes: [1, 1, 2.5, '3', 4],
      jacket: '',
    });
    expect(profile.records).toEqual({ red: 61.5 });
    expect(profile.stamps).toEqual(['red:medal']);
    expect(profile.flakes).toEqual([1, 4]);
    expect(profile.jacket).toBe(DEFAULT_JACKET_ID);
  });

  it('keeps the powder progress of a day, and falls back per field', () => {
    expect(normalizeProfile({ powderDay: 4, powderSec: 12.5 })).toMatchObject({
      powderDay: 4,
      powderSec: 12.5,
    });
    expect(normalizeProfile({ powderDay: -3 }).powderDay).toBe(-1);
    expect(normalizeProfile({ powderDay: 2.5 }).powderDay).toBe(-1);
    expect(normalizeProfile({ powderSec: -1 }).powderSec).toBe(0);
    expect(normalizeProfile({ powderSec: 'x' }).powderSec).toBe(0);
    expect(normalizeProfile(null)).toMatchObject({ powderDay: -1, powderSec: 0 });
  });
});

describe('mergeLegacyRecords', () => {
  it('takes the faster time and reports whether anything changed', () => {
    const profile = createProfile();
    profile.records.red = 70;
    expect(mergeLegacyRecords(profile, { red: 65, blue: 80, green: null, black: NaN })).toBe(true);
    expect(profile.records).toEqual({ red: 65, blue: 80 });
    expect(mergeLegacyRecords(profile, { red: 68, blue: 80 })).toBe(false);
    expect(profile.records.red).toBe(65);
  });
});

describe('memoryProfileStore', () => {
  it('hands out copies: a loaded profile never aliases the saved one', () => {
    const store = memoryProfileStore();
    const profile = store.load();
    profile.stamps.push('red:medal');
    expect(store.load().stamps).toEqual([]);
    store.save(profile);
    expect(store.load().stamps).toEqual(['red:medal']);
  });
});
