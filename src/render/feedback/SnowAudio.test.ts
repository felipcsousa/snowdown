import { describe, expect, it } from 'vitest';
import { snowAudioTargets, type SnowAudioInput } from './SnowAudio';

const base: SnowAudioInput = {
  grounded: true,
  riding: true,
  speedMs: 14,
  edgeAngleDeg: 0,
  edgePressure: 0.5,
  skidRatio: 0,
  brake: 0,
};

describe('snowAudioTargets', () => {
  it('a deeper edge carves louder and higher', () => {
    const flat = snowAudioTargets(base);
    const deep = snowAudioTargets({ ...base, edgeAngleDeg: 40, edgePressure: 1 });
    expect(deep.carveGain).toBeGreaterThan(flat.carveGain * 2);
    expect(deep.carveHz).toBeGreaterThan(flat.carveHz);
  });

  it('skidding or braking swaps the hiss for the scrape', () => {
    const skid = snowAudioTargets({ ...base, edgeAngleDeg: 30, skidRatio: 1 });
    expect(skid.carveGain).toBe(0);
    expect(skid.scrapeGain).toBeGreaterThan(0.3);
    expect(snowAudioTargets({ ...base, brake: 1 }).scrapeGain).toBeGreaterThan(0.3);
  });

  it('silent in the air, on a lift and at a standstill', () => {
    for (const s of [{ grounded: false }, { riding: false }, { speedMs: 0 }]) {
      const t = snowAudioTargets({ ...base, edgeAngleDeg: 30, brake: 1, ...s });
      expect(t.carveGain + t.scrapeGain).toBe(0);
    }
  });

  it('chatter speeds up with speed', () => {
    expect(snowAudioTargets({ ...base, speedMs: 20 }).chatterHz).toBeGreaterThan(
      snowAudioTargets({ ...base, speedMs: 4 }).chatterHz,
    );
  });
});
