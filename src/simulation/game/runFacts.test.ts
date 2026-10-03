import { describe, expect, it } from 'vitest';
import {
  CLEAN_SKID_MAX,
  DEFAULT_STYLE_TARGET,
  isCleanLine,
  medalFor,
  skidShare,
  stampId,
  styleTargetFor,
  type RunFacts,
} from './runFacts';

function facts(over: Partial<RunFacts> = {}): RunFacts {
  return { pisteId: 'lake-route', timeSec: 100, falls: 0, skidSec: 25, trickScore: 0, ...over };
}

describe('runFacts — medalFor', () => {
  it('walks the medal ladder down to bronze, then nothing', () => {
    expect(medalFor(60, [60, 70, 90])).toBe('gold');
    expect(medalFor(70, [60, 70, 90])).toBe('silver');
    expect(medalFor(90, [60, 70, 90])).toBe('bronze');
    expect(medalFor(90.1, [60, 70, 90])).toBeNull();
  });
});

describe('runFacts — the clean-line rule (defined once)', () => {
  it('no falls and at most a quarter of the run skidding', () => {
    expect(isCleanLine(facts({ skidSec: 25 }))).toBe(true);
    expect(isCleanLine(facts({ skidSec: 25.1 }))).toBe(false);
    expect(isCleanLine(facts({ falls: 1, skidSec: 0 }))).toBe(false);
  });

  it('an untimed run is 0% skidded: the stamp passes it, the day event refuses it', () => {
    const untimed = facts({ timeSec: 0, skidSec: 0 });
    expect(skidShare(untimed)).toBe(0);
    expect(isCleanLine(untimed)).toBe(true); // notebook: judges the riding
    expect(isCleanLine(untimed, { requireTimed: true })).toBe(false); // day event
  });

  it('keeps the shared constant at a quarter', () => {
    expect(CLEAN_SKID_MAX).toBe(0.25);
  });
});

describe('runFacts — the style target', () => {
  const PISTE = {
    id: 'village-descent',
    name: 'Village Descent',
    startRegionId: 'start-village-descent',
    medals: [50, 60, 80] as [number, number, number],
  };

  it('the piste’s own target when authored, the default when not', () => {
    expect(styleTargetFor({ ...PISTE, styleTarget: 3000 })).toBe(3000);
    expect(styleTargetFor(PISTE)).toBe(DEFAULT_STYLE_TARGET);
  });
});

describe('runFacts — stamp vocabulary', () => {
  it('a stamp id is `<pisteId>:<kind>`', () => {
    expect(stampId('lake-route', 'clean')).toBe('lake-route:clean');
    expect(stampId('ridge-run', 'medal')).toBe('ridge-run:medal');
  });
});
