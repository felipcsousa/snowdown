import { describe, expect, it } from 'vitest';
import {
  CHAIRS_PER_DAY,
  VacationClock,
  createClockState,
  dayFraction,
  normalizeClockState,
} from './VacationClock';

describe('VacationClock', () => {
  it('spends the day in chairs: last call one before the end, then overtime', () => {
    const clock = new VacationClock(createClockState());
    const uses = [];
    for (let i = 0; i < CHAIRS_PER_DAY + 2; i++) uses.push(clock.useChair());
    expect(uses).toEqual([
      ...Array.from({ length: CHAIRS_PER_DAY - 2 }, () => 'counted'),
      'last-call',
      'day-over',
      'overtime',
      'overtime',
    ]);
    expect(clock.chairs).toBe(CHAIRS_PER_DAY);
    expect(clock.over).toBe(true);
  });

  it('runs from morning to golden hour and stays there', () => {
    const clock = new VacationClock(createClockState());
    expect(clock.fraction).toBe(0);
    expect(clock.phase).toBe('manhã');
    for (let i = 0; i < 3; i++) clock.useChair();
    expect(clock.phase).toBe('dia');
    for (let i = 0; i < 3; i++) clock.useChair();
    expect(clock.fraction).toBe(1);
    expect(clock.phase).toBe('fim de tarde');
    expect(clock.fractionAfterChair).toBe(1);
    expect(dayFraction(99)).toBe(1);
  });

  it('sleeping starts the next day fresh and saves', () => {
    let saves = 0;
    const state = createClockState();
    const clock = new VacationClock(state, () => saves++);
    clock.useChair();
    clock.note('runs');
    clock.note('stamps', 2);
    clock.note('lessons', 0);
    expect(clock.summary).toMatchObject({ runs: 1, stamps: 2, lessons: 0 });
    clock.sleep();
    expect(state).toEqual({ day: 2, chairs: 0, runs: 0, stamps: 0, lessons: 0 });
    expect(saves).toBe(4);
    expect(clock.label).toBe(`Dia 2 · manhã · cadeira 0/${CHAIRS_PER_DAY}`);
  });

  it('normalizes a damaged state field by field', () => {
    expect(normalizeClockState(null)).toEqual(createClockState());
    expect(normalizeClockState({ day: 0, chairs: 99, runs: -3, stamps: 1.5, lessons: 2 })).toEqual({
      day: 1,
      chairs: CHAIRS_PER_DAY,
      runs: 0,
      stamps: 0,
      lessons: 2,
    });
  });
});
