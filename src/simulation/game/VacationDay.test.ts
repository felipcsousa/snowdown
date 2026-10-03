import { describe, expect, it } from 'vitest';
import { VacationDay, type PowderRide, type VacationDayDeps } from './VacationDay';
import type { PisteInfo } from './runFacts';
import type { Jacket } from './Wardrobe';
import type { RecordRunContext } from './DayEvent';
import type { RunFacts } from './runFacts';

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

/** Seed 9's calendar: day 1 record (Lake Route), day 3 park (Village
 *  Descent), day 4 clean (Lake Route), day 5 powder — windows per DayEvent. */
const SEED = 9;

function makeDay(over: Partial<VacationDayDeps> = {}): VacationDay {
  return new VacationDay({
    seed: SEED,
    pistes: PISTES,
    eventWonOn: () => false,
    winEvent: () => [],
    powderProgress: () => 0,
    ...over,
  });
}

function run(over: Partial<RunFacts & RecordRunContext> = {}): RunFacts & RecordRunContext {
  return {
    pisteId: 'lake-route',
    timeSec: 80,
    falls: 0,
    skidSec: 10,
    trickScore: 0,
    previousBestSec: null,
    medal: false,
    ...over,
  };
}

const RIDING: PowderRide = { riding: true, offPiste: true, speedMs: 6 };

function jacket(name: string): Jacket {
  return { id: name, name, color: null, how: '', unlock: null };
}

describe('VacationDay — the event of the day', () => {
  it('draws the event once per day, from the weather', () => {
    const day = makeDay();
    expect(day.event(1)).toBe(day.event(1));
    expect(makeDay().event(1)).toEqual(day.event(1));
    expect(day.event(1)!.kind).toBe('record'); // day 1 is clear
    expect(day.event(3)!.kind).toBe('park'); // cloudy
    expect(day.event(4)!.kind).toBe('clean'); // snow
    const powder = day.event(5)!;
    expect(powder.kind).toBe('powder');
    expect(powder.pisteId).toBeNull();
  });

  it('holds nothing on a world without pistes', () => {
    const day = makeDay({ pistes: [] });
    expect(day.event(1)).toBeNull();
    expect(day.openEvent(1, 3)).toBeNull();
    expect(day.morningNews(1, 0)).toEqual([
      { title: 'Dia 1 · céu limpo', body: 'dia de recorde', tone: 'info' },
    ]);
  });

  it('a new day redraws the event and resets the powder count', () => {
    const day = makeDay();
    day.notePowder(RIDING, 10, 5, 3);
    expect(day.powderSec).toBe(10);
    expect(day.event(6)!.kind).toBe('park');
    expect(day.powderSec).toBe(0);
  });

  it('the event opens inside its window and closes after it', () => {
    const day = makeDay();
    const event = day.event(1)!; // window: chairs 2..5
    expect(day.openEvent(1, 1)).toBeNull();
    expect(day.openEvent(1, 2)).toBe(event);
    expect(day.openEvent(1, 6)).toBeNull();
  });

  it('a won event is not offered again that day', () => {
    const day = makeDay({ eventWonOn: (d) => d === 5 });
    expect(day.event(5)).not.toBeNull();
    expect(day.openEvent(5, 3)).toBeNull();
  });
});

describe('VacationDay — the powder event', () => {
  it('counts fast off-piste riding and wins at the target', () => {
    const won: number[] = [];
    const day = makeDay({ winEvent: (d) => (won.push(d), [jacket('Azul-noite')]) });
    // Day 5 is powder, open from chair 2.
    expect(day.notePowder(RIDING, 30, 5, 3)).toEqual([]);
    expect(day.powderSec).toBe(30);
    // Standing in the trees, carving the piste or walking counts nothing.
    expect(day.notePowder({ ...RIDING, speedMs: 4 }, 10, 5, 3)).toEqual([]);
    expect(day.notePowder({ ...RIDING, offPiste: false }, 10, 5, 3)).toEqual([]);
    expect(day.notePowder({ ...RIDING, riding: false }, 10, 5, 3)).toEqual([]);
    expect(day.powderSec).toBe(30);
    // The last seconds land the event, news first the win then the jacket.
    expect(day.notePowder(RIDING, 15, 5, 3)).toEqual([
      { title: 'Evento vencido!', body: 'Neve fresca fora de pista', tone: 'medal' },
      { title: 'Jaqueta nova', body: 'Azul-noite · no caderno', tone: 'medal' },
    ]);
    expect(day.powderSec).toBe(45);
    expect(won).toEqual([5]);
  });

  it('counts nothing outside the window or once won', () => {
    let wins = 0;
    const day = makeDay({
      winEvent: () => {
        wins += 1;
        return [];
      },
      eventWonOn: (d) => wins > 0 && d === 5,
    });
    expect(day.notePowder(RIDING, 10, 5, 1)).toEqual([]); // opens at chair 2
    expect(day.powderSec).toBe(0);
    expect(day.notePowder(RIDING, 45, 5, 3)).not.toEqual([]); // win
    day.notePowder(RIDING, 10, 5, 3);
    expect(day.powderSec).toBe(45); // the win closed the event
    expect(wins).toBe(1);
  });

  it('a reload resumes the powder progress saved for the day', () => {
    // The profile side: accumulate, save at a checkpoint, hand back what the
    // day owns (a powder day of another year reads as nothing).
    let savedDay = -1;
    let savedSec = 0;
    const deps: VacationDayDeps = {
      seed: SEED,
      pistes: PISTES,
      eventWonOn: () => false,
      winEvent: () => [],
      powderProgress: (day) => (day === savedDay ? savedSec : 0),
    };
    const before = new VacationDay(deps);
    before.notePowder(RIDING, 30, 5, 3);
    savedDay = 5; // the notebook.savePowder checkpoint
    savedSec = before.powderSec;
    const after = new VacationDay(deps);
    expect(after.powderSec).toBe(0); // nothing yet: the day was not drawn
    expect(after.event(5)!.kind).toBe('powder');
    expect(after.powderSec).toBe(30); // resumed from the saved profile
    // The remaining seconds land the event on the resumed instance.
    expect(after.notePowder(RIDING, 15, 5, 3)).not.toEqual([]);
    expect(after.powderSec).toBe(45);
  });
});

describe('VacationDay — a finished run against the event', () => {
  it('record: beat the previous best, or medal on a first time', () => {
    const day = makeDay();
    expect(day.noteRunFinished(run({ medal: true }), 1, 3)).toEqual([
      { title: 'Evento vencido!', body: 'Dia de recorde · Lake Route', tone: 'medal' },
    ]);
    expect(day.noteRunFinished(run({ medal: false }), 1, 3)).toEqual([]);
    expect(day.noteRunFinished(run({ previousBestSec: 80 }), 1, 3)).toEqual([]);
    expect(day.noteRunFinished(run({ previousBestSec: 81 }), 1, 3)).not.toEqual([]);
  });

  it('park: the trick points of one run', () => {
    const day = makeDay();
    // Day 3: park session on Village Descent, open from the first chair.
    expect(
      day.noteRunFinished(run({ pisteId: 'village-descent', trickScore: 4499 }), 3, 1),
    ).toEqual([]);
    expect(
      day.noteRunFinished(run({ pisteId: 'village-descent', trickScore: 4500 }), 3, 1),
    ).toEqual([
      { title: 'Evento vencido!', body: 'Sessão de manobras · Village Descent', tone: 'medal' },
    ]);
  });

  it('clean: no falls and little skidding', () => {
    const day = makeDay();
    expect(day.noteRunFinished(run(), 4, 3)).not.toEqual([]);
    expect(day.noteRunFinished(run({ falls: 1 }), 4, 3)).toEqual([]);
    expect(day.noteRunFinished(run({ skidSec: 30 }), 4, 3)).toEqual([]);
  });

  it('only inside the window, on the event’s piste, and never for powder', () => {
    const day = makeDay();
    expect(day.noteRunFinished(run({ medal: true }), 1, 1)).toEqual([]); // opens at chair 2
    expect(day.noteRunFinished(run({ medal: true, pisteId: 'village-descent' }), 1, 3)).toEqual([]);
    // A run can look like a winner; powder is still won by riding only.
    expect(day.noteRunFinished(run({ medal: true }), 5, 3)).toEqual([]);
  });
});

describe('VacationDay — the morning news', () => {
  it('leads with the event, then the day and its weather', () => {
    const day = makeDay();
    expect(day.morningNews(1, 0)).toEqual([
      {
        title: 'Evento do dia',
        body: 'Dia de recorde · Lake Route · abre na cadeira 2',
        tone: 'info',
      },
      { title: 'Dia 1 · céu limpo', body: 'dia de recorde', tone: 'info' },
    ]);
  });
});

describe('VacationDay — chair announcements', () => {
  const day = makeDay();

  it('a counted chair says which one, of how many, and when', () => {
    expect(day.chairNews('counted', 'Subida', 2, 3, 'dia')).toEqual([
      { title: 'Cadeira 3 de 7', body: 'Subida · dia 2, dia', tone: 'info' },
    ]);
  });

  it('the last chair and the end of the day get their own words', () => {
    expect(day.chairNews('last-call', 'Volta à largada', 2, 6, 'fim de tarde')).toEqual([
      {
        title: 'Última cadeira à vista',
        body: 'Falta uma subida para o fim do dia',
        tone: 'info',
      },
    ]);
    expect(day.chairNews('day-over', 'Subida', 2, 7, 'fim de tarde')).toEqual([
      { title: 'Fim do dia', body: 'Desça até a vila e durma no alojamento', tone: 'info' },
    ]);
  });

  it('overtime says nothing', () => {
    expect(day.chairNews('overtime', 'Subida', 2, 7, 'fim de tarde')).toEqual([]);
  });
});
