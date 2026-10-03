import { describe, expect, it } from 'vitest';
import type { PisteInfo, TokenInfo } from './GameSession';
import { Notebook } from './Notebook';
import { howToUnlock, JACKETS } from './Wardrobe';
import { stampId, type RunFacts } from './runFacts';
import { createProfile, memoryProfileStore } from './Profile';

const PISTES: PisteInfo[] = [
  { id: 'lake-route', name: 'Lake Route', startRegionId: 'start-lake', medals: [60, 70, 90] },
  {
    id: 'village-descent',
    name: 'Village Descent',
    startRegionId: 'start-village',
    medals: [50, 60, 80],
    styleTarget: 3000,
  },
];
const at = { x: 0, y: 0, z: 0 };
const TOKENS: TokenInfo[] = [
  { id: 1, position: at, air: false, pisteId: 'lake-route' },
  { id: 2, position: at, air: true, pisteId: 'lake-route' },
  { id: 3, position: at, air: false, pisteId: 'village-descent' },
];

function facts(over: Partial<RunFacts> = {}): RunFacts {
  return { pisteId: 'lake-route', timeSec: 100, falls: 0, skidSec: 50, trickScore: 0, ...over };
}

function notebook(store = memoryProfileStore()): Notebook {
  return new Notebook(PISTES, TOKENS, store);
}

describe('Notebook stamps', () => {
  it('a slow, skidded, trickless run earns nothing and says how far it was', () => {
    const book = notebook();
    const outcome = book.onRun(facts());
    expect(outcome.earned).toEqual([]);
    expect(outcome.next?.kind).toBe('medal');
    expect(outcome.next?.hint).toBe('Bronze a 10.0 s');
    const [, clean, style] = book.pisteStamps('lake-route');
    expect(clean!.hint).toBe('Derrapou 50% (máx. 25%)');
    expect(style!.hint).toBe('Faltam 1.000 pts em manobras');
  });

  it('awards medal, clean line and style from what the run did', () => {
    const book = notebook();
    const outcome = book.onRun(facts({ timeSec: 85, skidSec: 10, trickScore: 1200 }));
    expect(outcome.earned.map((s) => s.kind)).toEqual(['medal', 'clean', 'style']);
    expect(outcome.next?.kind).toBe('flakes');
    expect(book.stampCount).toBe(3);
  });

  it('a fall spoils the clean line however little the board skidded', () => {
    const book = notebook();
    book.onRun(facts({ falls: 1, skidSec: 0 }));
    const clean = book.pisteStamps('lake-route')[1]!;
    expect(clean.earned).toBe(false);
    expect(clean.hint).toBe('Faltou: 1 queda');
  });

  it('uses the piste’s own style target', () => {
    const book = notebook();
    const outcome = book.onRun(facts({ pisteId: 'village-descent', trickScore: 2999 }));
    expect(outcome.earned.some((s) => s.kind === 'style')).toBe(false);
    expect(
      book.onRun(facts({ pisteId: 'village-descent', trickScore: 3000 })).earned[0]?.kind,
    ).toBe('style');
  });

  it('never awards the same stamp twice', () => {
    const book = notebook();
    book.onRun(facts({ timeSec: 85 }));
    expect(book.onRun(facts({ timeSec: 80 })).earned).toEqual([]);
    expect(book.stampCount).toBe(1);
  });

  it('earns the flakes stamp with the last snowflake of the piste, once', () => {
    const book = notebook();
    expect(book.onFlake(TOKENS[0]!)).toBeNull();
    expect(book.pisteStamps('lake-route')[3]!.hint).toBe('Falta 1 floco');
    expect(book.onFlake(TOKENS[0]!)).toBeNull();
    expect(book.onFlake(TOKENS[1]!)?.id).toBe(stampId('lake-route', 'flakes'));
    expect(book.onFlake(TOKENS[1]!)).toBeNull();
  });
});

describe('Notebook suggestions', () => {
  it('offers one missing stamp per track, spread over the pistes', () => {
    const book = notebook();
    expect(book.suggestions().map((s) => s.id)).toEqual([
      'lake-route:medal',
      'village-descent:style',
      'lake-route:flakes',
    ]);
    book.onRun(facts({ timeSec: 85, skidSec: 10 }));
    book.onFlake(TOKENS[2]!);
    expect(book.suggestions().map((s) => s.id)).toEqual([
      'village-descent:medal',
      'lake-route:style',
      'lake-route:flakes',
    ]);
  });
});

describe('Notebook persistence', () => {
  it('a new notebook on the same store remembers stamps, flakes and records', () => {
    const store = memoryProfileStore();
    const first = notebook(store);
    first.onRun(facts({ timeSec: 85 }));
    first.onFlake(TOKENS[0]!);
    first.records.save('lake-route', 85);
    const second = notebook(store);
    expect(second.stampCount).toBe(1);
    expect(second.flakeProgress('lake-route')).toEqual({ got: 1, total: 2 });
    expect(second.records.best('lake-route')).toBe(85);
    expect(second.records.best('village-descent')).toBeNull();
  });
});

describe('Notebook titles and jackets', () => {
  it('titles follow the stamp count up to the full notebook', () => {
    const book = notebook();
    expect(book.title).toBe('Turista');
    expect(book.nextTitle).toEqual({ name: 'Aprendiz', missing: 3 });
    const outcome = book.onRun(facts({ timeSec: 85, skidSec: 10, trickScore: 1200 }));
    expect(outcome.titleChanged).toBe(true);
    expect(book.title).toBe('Aprendiz');
  });

  it('a jacket unlocks with its stamp and is reported by that run', () => {
    const book = notebook();
    expect(book.jacketUnlocked('lago')).toBe(false);
    expect(book.equip('lago')).toBe(false);
    const outcome = book.onRun(facts({ skidSec: 10 }));
    expect(outcome.jackets.map((j) => j.id)).toEqual(['lago']);
    expect(book.equip('lago')).toBe(true);
    expect(book.jacket.id).toBe('lago');
  });

  it('a saved jacket that is not unlocked falls back to the default', () => {
    const profile = createProfile();
    profile.jacket = 'guia';
    expect(notebook(memoryProfileStore(profile)).jacket).toBe(JACKETS[0]);
  });

  it('every how-to-earn sentence is derived from its unlock struct', () => {
    expect(JACKETS.map((j) => j.how)).toEqual([
      'Sua de saída',
      'Ganhe 3 carimbos',
      'Linha limpa na Lake Route',
      'Estilo na Village Descent',
      'Medalha na Ridge Run',
      'Vença 3 eventos do dia',
      'Seja liberado pelo guia de heliski',
      'Complete o caderno',
    ]);
    for (const jacket of JACKETS) expect(howToUnlock(jacket.unlock)).toBe(jacket.how);
    expect(howToUnlock({ stamp: 'ridge-run:style' })).toBe('Estilo na Ridge Run');
    expect(howToUnlock({ count: 5 })).toBe('Ganhe 5 carimbos');
    expect(howToUnlock(null)).toBe('Sua de saída');
  });

  it('the full notebook is the top title and unlocks the last jacket', () => {
    const profile = createProfile();
    for (const piste of PISTES) {
      for (const kind of ['medal', 'clean', 'style', 'flakes'] as const) {
        profile.stamps.push(stampId(piste.id, kind));
      }
    }
    const book = notebook(memoryProfileStore(profile));
    expect(book.title).toBe('Guia da montanha');
    expect(book.nextTitle).toBeNull();
    expect(book.jacketUnlocked('guia')).toBe(true);
  });
});

describe('Notebook events', () => {
  it('counts one win per day and unlocks the events jacket at three', () => {
    const store = memoryProfileStore();
    const book = notebook(store);
    expect(book.winEvent(1)).toEqual([]);
    expect(book.winEvent(1)).toEqual([]);
    expect(book.eventsWon).toBe(1);
    expect(book.eventWonOn(1)).toBe(true);
    expect(book.eventWonOn(2)).toBe(false);
    book.winEvent(2);
    expect(book.winEvent(3).map((j) => j.id)).toEqual(['noite']);
    expect(notebook(store).eventsWon).toBe(3);
  });
});

describe('Notebook heliski', () => {
  const RIDGE: PisteInfo[] = [
    { id: 'ridge-run', name: 'Ridge Run', startRegionId: 'start-ridge', medals: [60, 70, 90] },
  ];

  it('the guide clears the rider only with the lesson, the medal and the clean line', () => {
    const store = memoryProfileStore();
    const book = new Notebook(RIDGE, [], store);
    expect(book.heliskiRequirements().map((r) => r.label)).toEqual([
      'Aula "Linha de expedição" com Bento',
      'Medalha na Ridge Run',
      'Linha limpa na Ridge Run',
    ]);
    expect(book.heliskiRequirements().map((r) => r.done)).toEqual([false, false, false]);
    expect(book.checkHeliski()).toEqual([]);
    book.onRun({ pisteId: 'ridge-run', timeSec: 85, falls: 0, skidSec: 5, trickScore: 0 });
    expect(book.heliskiRequirements().map((r) => r.done)).toEqual([false, true, true]);
    expect(book.checkHeliski()).toEqual([]);
    expect(book.heliskiCleared).toBe(false);
    book.completeLesson('avancado');
    expect(book.checkHeliski().map((j) => j.id)).toEqual(['expedicao']);
    expect(book.heliskiCleared).toBe(true);
    expect(book.checkHeliski()).toEqual([]);
    expect(new Notebook(RIDGE, [], store).heliskiCleared).toBe(true);
  });
});

describe('Notebook powder', () => {
  it("keeps the day's powder seconds and hands them back only for that day", () => {
    const store = memoryProfileStore();
    const book = notebook(store);
    expect(book.powderProgress(5)).toBe(0);
    book.savePowder(5, 30.5);
    expect(book.powderProgress(5)).toBe(30.5);
    expect(book.powderProgress(6)).toBe(0);
    // A reload (a new notebook on the same store) resumes them.
    expect(notebook(store).powderProgress(5)).toBe(30.5);
  });
});
