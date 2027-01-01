import { describe, expect, it } from 'vitest';

import {
  DAY_END,
  DAY_START,
  DURATIONS,
  bookingRange,
  clashes,
  clockToMinutes,
  fitOf,
  gridHours,
  landingStart,
  layoutLanes,
  minutesToClock,
  slotsFor,
  standing,
} from './schedule-layout';

describe('bookingRange', () => {
  const day = { start: DAY_START, end: DAY_END };

  it('snaps the end and includes the pressed quarter when dragging up', () => {
    expect(bookingRange(600, 659, day)).toEqual({ minutes: 600, duration: 60 });
    expect(bookingRange(600, 556, day)).toEqual({ minutes: 555, duration: 60 });
  });

  it('keeps the preview within the day and the longest offered duration', () => {
    expect(bookingRange(600, 900, day).duration).toBe(240);
    expect(bookingRange(900, 500, day)).toEqual({ minutes: 675, duration: 240 });
    expect(bookingRange(DAY_END - 15, DAY_END + 30, day).duration).toBe(15);
  });

  it('books the usual half hour when the hand only slips on a click', () => {
    expect(bookingRange(600, 600, day)).toEqual({ minutes: 600, duration: 30 });
    expect(bookingRange(600, 606, day)).toEqual({ minutes: 600, duration: 30 });
    expect(bookingRange(600, 594, day)).toEqual({ minutes: 585, duration: 30 });
  });

  it('draws only lengths the form offers, and never starts before the day', () => {
    for (let cursor = DAY_START; cursor <= DAY_END; cursor += 5) {
      const { minutes, duration } = bookingRange(DAY_START + 30, cursor, day);
      expect(DURATIONS).toContain(duration);
      expect(minutes).toBeGreaterThanOrEqual(DAY_START);
    }
  });
});

const visit = (id: string, from: string, to: string) => ({
  id,
  start: clockToMinutes(from),
  end: clockToMinutes(to),
});

describe('the book’s clock', () => {
  it('reads and writes HH:mm', () => {
    expect(clockToMinutes('09:30')).toBe(570);
    expect(minutesToClock(570)).toBe('09:30');
    expect(Number.isNaN(clockToMinutes('ده'))).toBe(true);
  });
});

describe('layoutLanes', () => {
  it('gives a visit that overlaps nothing the whole width', () => {
    const [a, b] = layoutLanes([visit('a', '09:00', '09:30'), visit('b', '09:30', '10:00')]);
    expect([a.lane, a.lanes, b.lane, b.lanes]).toEqual([0, 1, 0, 1]);
  });

  it('puts overlapping visits side by side, as narrow as the busiest moment needs', () => {
    const placed = layoutLanes([
      visit('a', '09:00', '10:00'),
      visit('b', '09:15', '09:45'),
      visit('c', '09:45', '10:30'),
    ]);
    const by = Object.fromEntries(placed.map((p) => [p.item.id, p]));
    expect(by['a'].lane).toBe(0);
    expect(by['b'].lane).toBe(1);
    // b is over by 09:45, so c takes its column.
    expect(by['c'].lane).toBe(1);
    expect(placed.every((p) => p.lanes === 2)).toBe(true);
  });

  it('puts the lower rank first of those that start together, however long', () => {
    const placed = layoutLanes([
      { ...visit('second', '09:00', '11:00'), rank: 1 },
      { ...visit('first', '09:00', '09:30'), rank: 0 },
    ]);
    expect(placed.map((p) => [p.item.id, p.lane])).toEqual([
      ['first', 0],
      ['second', 1],
    ]);
  });

  it('starts a new group once the last one is over', () => {
    const placed = layoutLanes([
      visit('a', '09:00', '09:30'),
      visit('b', '09:00', '09:30'),
      visit('c', '11:00', '11:30'),
    ]);
    expect(placed.find((p) => p.item.id === 'c')).toMatchObject({ lane: 0, lanes: 1 });
  });
});

describe('gridHours', () => {
  it('is the clinic’s day, stretched to a booking outside it', () => {
    expect(gridHours([])).toEqual({ start: DAY_START, end: DAY_END });
    expect(gridHours([visit('a', '07:30', '08:00'), visit('b', '22:00', '22:20')])).toEqual({
      start: 7 * 60,
      end: 23 * 60,
    });
  });
});

describe('slotsFor', () => {
  it('marks a start busy when the visit would run into a booking, and past before now', () => {
    const slots = slotsFor([visit('a', '10:00', '10:30')], 30, clockToMinutes('09:00'), {
      units: 1,
      dentistId: null,
    });
    const at = (t: string) => slots.find((s) => s.time === t)!;
    expect(at('08:45').past).toBe(true);
    expect(at('09:30').busy).toBe(false);
    expect(at('09:45').busy).toBe(true);
    expect(at('10:15').busy).toBe(true);
    expect(at('10:30').busy).toBe(false);
  });

  it('names the bookings a visit would clash with', () => {
    const booked = [visit('a', '10:00', '10:30'), visit('b', '11:00', '11:30')];
    expect(clashes(booked, clockToMinutes('10:15'), 60).map((b) => b.id)).toEqual(['a', 'b']);
  });
});

describe('fitOf', () => {
  const at = (id: string, from: string, to: string, dentistId: string | null = null) => ({
    ...visit(id, from, to),
    dentistId,
  });
  const ids = (visits: { id: string }[]) => visits.map((v) => v.id);
  const tenTo = (minutes: number) => [clockToMinutes('10:00'), minutes] as const;

  it('takes a visit while a unit is free, and is full with the last one gone', () => {
    const booked = [at('a', '10:00', '11:00'), at('b', '10:00', '10:30')];
    expect(fitOf(booked, ...tenTo(30), { units: 3, dentistId: null }).full).toEqual([]);
    expect(ids(fitOf(booked, ...tenTo(30), { units: 2, dentistId: null }).full)).toEqual([
      'a',
      'b',
    ]);
  });

  it('counts the visits running at once, not every one met on the way', () => {
    // One after the other: together they only ever fill one unit.
    const booked = [at('a', '10:00', '10:30'), at('b', '10:30', '11:00')];
    expect(fitOf(booked, ...tenTo(60), { units: 2, dentistId: null }).full).toEqual([]);
    // A third beside the later one fills the second unit half way through.
    const busier = [...booked, at('c', '10:45', '11:15')];
    expect(fitOf(busier, ...tenTo(45), { units: 2, dentistId: null }).full).toEqual([]);
    // Only those two are named: the first one is over by then.
    expect(ids(fitOf(busier, ...tenTo(60), { units: 2, dentistId: null }).full)).toEqual([
      'b',
      'c',
    ]);
  });

  it('names the dentist’s own visits, whatever unit is free', () => {
    const booked = [at('a', '10:00', '10:30', 'd1'), at('b', '10:00', '10:30', 'd2'), at('c', '10:15', '10:45')];
    const fit = fitOf(booked, ...tenTo(30), { units: 5, dentistId: 'd1' });
    expect(fit.full).toEqual([]);
    expect(ids(fit.sameDentist)).toEqual(['a']);
    expect(fitOf(booked, ...tenTo(30), { units: 5, dentistId: null }).sameDentist).toEqual([]);
  });

  it('names the patient’s own visits at that hour, and no one’s when booked under a name', () => {
    const booked = [
      { ...at('a', '09:30', '10:15'), patientId: 'p1' },
      { ...at('b', '10:00', '10:30'), patientId: 'p2' },
      { ...at('c', '10:30', '11:00'), patientId: 'p1' },
      { ...at('d', '10:00', '10:30'), patientId: null },
    ];
    const room = { units: 9, dentistId: null };
    // The one that begins as this ends is no clash.
    expect(ids(fitOf(booked, ...tenTo(30), { ...room, patientId: 'p1' }).samePatient)).toEqual([
      'a',
    ]);
    expect(fitOf(booked, ...tenTo(30), { ...room, patientId: null }).samePatient).toEqual([]);
  });
});

describe('standing', () => {
  const span = (from: string, to: string) => ({
    start: clockToMinutes(from),
    end: clockToMinutes(to),
  });
  const book = [span('11:00', '11:30'), span('09:00', '10:00'), span('10:00', '10:30')];
  const now = (clock: string) => {
    const { busy, until } = standing(book, clockToMinutes(clock));
    return [busy, until === null ? null : minutesToClock(until)];
  };

  it('is busy through visits that follow one another, until the first gap', () => {
    expect(now('09:20')).toEqual([true, '10:30']);
    expect(now('11:00')).toEqual([true, '11:30']);
  });

  it('is free until the next visit, and from then on when there is none', () => {
    expect(now('08:30')).toEqual([false, '09:00']);
    expect(now('10:30')).toEqual([false, '11:00']);
    expect(now('11:30')).toEqual([false, null]);
  });

  it('looks past a short visit inside a long one', () => {
    const both = [span('09:00', '11:00'), span('09:15', '09:30'), span('10:45', '11:15')];
    expect(standing(both, clockToMinutes('09:20'))).toEqual({
      busy: true,
      until: clockToMinutes('11:15'),
    });
  });
});

describe('landingStart', () => {
  const day = { start: DAY_START, end: DAY_END };

  it('snaps to the nearest quarter hour', () => {
    expect(minutesToClock(landingStart(clockToMinutes('10:07'), 30, day))).toBe('10:00');
    expect(minutesToClock(landingStart(clockToMinutes('10:08'), 30, day))).toBe('10:15');
  });

  it('keeps the whole visit inside the hours shown', () => {
    expect(landingStart(DAY_START - 40, 30, day)).toBe(DAY_START);
    expect(minutesToClock(landingStart(DAY_END, 90, day))).toBe('20:30');
  });
});
