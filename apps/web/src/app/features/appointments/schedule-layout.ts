/**
 * The arithmetic of the appointment book's page: hours as minutes, how
 * visits that overlap share a column, and which starting times are free.
 * Kept apart from the components so it is tested on its own.
 */

/** The hours the grid and the time picker offer, unless a booking lies outside them. */
export const DAY_START = 8 * 60;
export const DAY_END = 22 * 60;
/** The book is kept in quarter hours. */
export const SLOT_MINUTES = 15;
/** The lengths a visit here runs to, half an hour to four, one tap each. */
export const DURATIONS = [30, 60, 90, 120, 150, 180, 210, 240] as const;
export const DEFAULT_DURATION = 30;

/**
 * The hours drawn out from the quarter pressed, down or up, that quarter
 * included. As long as one of the lengths the form offers, so a hand that
 * slips on a click books what the click would have; shorter only where the
 * day ends first.
 */
export function bookingRange(
  anchor: number,
  cursor: number,
  { start, end }: { start: number; end: number },
): { minutes: number; duration: number } {
  const [step] = DURATIONS;
  const longest = DURATIONS[DURATIONS.length - 1];
  const up = cursor < anchor;
  const held = up ? anchor + SLOT_MINUTES : anchor;
  const room = up ? held - start : end - held;
  const drawn = Math.round(Math.abs(cursor - held) / step) * step;
  const duration = Math.min(
    room,
    Math.max(step, Math.min(drawn, longest, Math.floor(room / step) * step)),
  );
  return { minutes: up ? held - duration : held, duration };
}

/** Minutes after midnight for `HH:mm`; `NaN` for anything else. */
export function clockToMinutes(clock: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(clock.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : Number.NaN;
}

/** `HH:mm` for minutes after midnight. */
export function minutesToClock(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  return `${String(h).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** The hours the grid shows: the clinic's day, stretched to take in any booking outside it. */
export function gridHours(
  items: readonly { start: number; end: number }[],
): { start: number; end: number } {
  let start = DAY_START;
  let end = DAY_END;
  for (const item of items) {
    start = Math.min(start, Math.floor(item.start / 60) * 60);
    end = Math.max(end, Math.ceil(item.end / 60) * 60);
  }
  return { start, end: Math.min(end, 24 * 60) };
}

export interface Placed<T> {
  item: T;
  /** The column the visit sits in among the ones it overlaps, from 0. */
  lane: number;
  /** How many columns its overlapping group needs. */
  lanes: number;
}

/**
 * Side by side where visits overlap, full width where they do not. Visits
 * that touch one another, directly or through a third, form a group; each
 * takes the first column free at its start, and every visit in the group is
 * as narrow as the group's busiest moment needs. Of those that start at the
 * same minute the lower `rank` goes first.
 */
export function layoutLanes<T extends { start: number; end: number; rank?: number }>(
  items: readonly T[],
): Placed<T>[] {
  const sorted = [...items].sort(
    (a, b) => a.start - b.start || (a.rank ?? 0) - (b.rank ?? 0) || b.end - a.end,
  );
  const placed: Placed<T>[] = [];
  let group: Placed<T>[] = [];
  let laneEnds: number[] = [];
  let groupEnd = -1;

  const close = (): void => {
    for (const p of group) p.lanes = laneEnds.length;
    group = [];
    laneEnds = [];
  };

  for (const item of sorted) {
    if (item.start >= groupEnd) close();
    let lane = laneEnds.findIndex((end) => end <= item.start);
    if (lane === -1) lane = laneEnds.push(item.end) - 1;
    else laneEnds[lane] = item.end;
    const p: Placed<T> = { item, lane, lanes: 1 };
    group.push(p);
    placed.push(p);
    groupEnd = Math.max(groupEnd, item.end);
  }
  close();
  return placed;
}

/**
 * Where a visit dragged to `minutes` lands: the nearest quarter hour, kept
 * whole inside the hours shown.
 */
export function landingStart(
  minutes: number,
  length: number,
  hours: { start: number; end: number },
): number {
  const snap = (m: number, round: (n: number) => number) => round(m / SLOT_MINUTES) * SLOT_MINUTES;
  const latest = snap(hours.end - length, Math.floor);
  return Math.max(hours.start, Math.min(snap(minutes, Math.round), latest));
}

/**
 * How a dentist stands at `now`, by the book: with someone until their visits
 * next leave a gap — one that starts as another ends leaves none — or free
 * until the next one; `until` is `null` with no more to come.
 */
export function standing(
  visits: readonly { start: number; end: number }[],
  now: number,
): { busy: boolean; until: number | null } {
  let until = now;
  let next: number | null = null;
  for (const v of [...visits].sort((a, b) => a.start - b.start)) {
    if (v.end <= now) continue;
    if (v.start > until) {
      next = v.start;
      break;
    }
    until = Math.max(until, v.end);
  }
  return until > now ? { busy: true, until } : { busy: false, until: next };
}

/** A visit on the day, as another is weighed against it. */
export interface Span {
  start: number;
  end: number;
  dentistId?: string | null;
  patientId?: string | null;
}

/** What a new visit has to fit: the clinic's dental units, and the dentist and patient it is with. */
export interface Room {
  units: number;
  dentistId: string | null;
  patientId?: string | null;
}

export interface Slot {
  minutes: number;
  time: string;
  /** No unit is free for the whole of a visit started here. */
  busy: boolean;
  /** Its dentist has another visit during it. */
  dentistBusy: boolean;
  /** Its patient has another visit during it. */
  patientBusy: boolean;
  /** Already over, on today's page. */
  past: boolean;
}

/**
 * Every quarter hour of the clinic's day as a starting time for a visit of
 * `length` minutes: busy where every unit is taken at some moment of it —
 * still offered, since staff may squeeze one in on purpose — and past once
 * gone by today.
 */
export function slotsFor(
  booked: readonly Span[],
  length: number,
  nowMinutes: number | null,
  room: Room,
): Slot[] {
  const slots: Slot[] = [];
  for (let m = DAY_START; m + SLOT_MINUTES <= DAY_END; m += SLOT_MINUTES) {
    const { full, sameDentist, samePatient } = fitOf(booked, m, length, room);
    slots.push({
      minutes: m,
      time: minutesToClock(m),
      busy: full.length > 0,
      dentistBusy: sameDentist.length > 0,
      patientBusy: samePatient.length > 0,
      past: nowMinutes !== null && m < nowMinutes,
    });
  }
  return slots;
}

/** The bookings a visit from `start` for `length` minutes would run into. */
export function clashes<T extends { start: number; end: number }>(
  booked: readonly T[],
  start: number,
  length: number,
): T[] {
  return booked.filter((b) => b.start < start + length && start < b.end);
}

/**
 * What stands in the way of a visit from `start` for `length` minutes: the
 * visits that, at some moment of it, already fill every unit — not the others
 * a long visit meets on the way; those of its own dentist, who may still go
 * between two units while an anaesthetic takes effect; and those of its own
 * patient — most often one call taken twice, but also a lab fitting beside a
 * follow-up, as a visit holds only one of them. So staff are told, not stopped.
 */
export function fitOf<T extends Span>(
  booked: readonly T[],
  start: number,
  length: number,
  { units, dentistId, patientId }: Room,
): { full: T[]; sameDentist: T[]; samePatient: T[] } {
  const over = clashes(booked, start, length);
  // How many run at once can only rise at the start, or where one of them begins.
  const moments = [start, ...over.map((b) => b.start).filter((m) => m > start)];
  const at = (m: number) => over.filter((b) => b.start <= m && m < b.end);
  const filling = new Set(moments.map(at).filter((there) => there.length >= units).flat());
  return {
    full: over.filter((b) => filling.has(b)),
    sameDentist: dentistId ? over.filter((b) => b.dentistId === dentistId) : [],
    samePatient: patientId ? over.filter((b) => b.patientId === patientId) : [],
  };
}
