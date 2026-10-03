import { describe, expect, it } from 'vitest';
import { HELISKI_PISTE_ID, heliskiGateOpen, heliskiRequirements } from './Heliski';
import { stampId } from './runFacts';

const NOTHING: string[] = [];

describe('Heliski — the guide\'s gate', () => {
  it('asks for the advanced lesson, a medal and a clean line on the black run', () => {
    expect(HELISKI_PISTE_ID).toBe('ridge-run');
    expect(heliskiRequirements(NOTHING, NOTHING).map((r) => r.label)).toEqual([
      'Aula "Linha de expedição" com Bento',
      'Medalha na Ridge Run',
      'Linha limpa na Ridge Run',
    ]);
    expect(heliskiRequirements(NOTHING, NOTHING).map((r) => r.done)).toEqual([
      false,
      false,
      false,
    ]);
  });

  it('opens only when every requirement is met', () => {
    const stamps = [stampId('ridge-run', 'medal'), stampId('ridge-run', 'clean')];
    expect(heliskiGateOpen(stamps, NOTHING)).toBe(false);
    expect(heliskiGateOpen(stamps, ['fundamentos'])).toBe(false);
    expect(heliskiGateOpen(stamps, ['avancado'])).toBe(true);
  });
});
