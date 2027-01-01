import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { DateAdapter, MAT_DATE_LOCALE } from '@angular/material/core';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { Observable, Subject, of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { JalaliDateAdapter } from '../../core/jalali/jalali-date-adapter';
import { AuthService } from '../../core/services/auth.service';
import { AppointmentBooking } from './appointment-booking';
import type { Appointment, AppointmentRange, Dentist } from './data/appointment.model';
import { AppointmentService } from './data/appointment.service';
import { Schedule } from './schedule';

const visit = (name: string, time: string, end: string): Appointment => ({
  id: name,
  status: 'booked',
  day: '1405/10/02',
  days: 0,
  time,
  end,
  minutes: 30,
  reason: '',
  recordedName: name,
  mobile: null,
  patient: null,
  labCase: null,
  followUp: null,
  dentist: null,
  version: 1,
});
const mina = visit('mina', '12:00', '12:30');
const sara = visit('sara', '13:00', '13:30');
const book = (...appointments: Appointment[]): AppointmentRange => ({ appointments, dayOnly: [] });

describe('Schedule, left open', () => {
  let hidden = false;
  const range =
    vi.fn<(from: string, to: string, quiet?: boolean) => Observable<AppointmentRange>>();

  beforeEach(() => {
    // 2 Dey 1405, ten in the morning.
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date(2026, 11, 23, 10, 0));
    hidden = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    range.mockReset().mockReturnValue(of(book(mina)));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function render() {
    TestBed.configureTestingModule({
      imports: [Schedule],
      providers: [
        provideRouter([]),
        provideTranslateService(),
        { provide: MAT_DATE_LOCALE, useValue: 'fa-IR' },
        { provide: DateAdapter, useClass: JalaliDateAdapter },
        { provide: AppointmentService, useValue: { range } },
        { provide: AppointmentBooking, useValue: { changed: new Subject<void>() } },
        { provide: HttpClient, useValue: { get: () => of({ units: 3, dentists: [] }) } },
        { provide: AuthService, useValue: { can: () => true } },
      ],
    });
    const fixture = TestBed.createComponent(Schedule);
    const el = fixture.nativeElement as HTMLElement;
    const settle = () => {
      fixture.detectChanges();
      fixture.detectChanges();
    };
    settle();
    return {
      wait: (ms: number) => {
        vi.advanceTimersByTime(ms);
        settle();
      },
      settle,
      hint: () => el.querySelector('.schedule-note .empty'),
      selectDay: (index: number) => {
        el.querySelectorAll<HTMLButtonElement>('.strip__day')[index].click();
        settle();
      },
      names: () => [...el.querySelectorAll('.appt__name')].map((n) => n.textContent?.trim()),
      busy: () => el.querySelector('.agenda')?.getAttribute('aria-busy'),
      failed: () => !!el.querySelector('pb-load-error'),
    };
  }

  it('keeps the same hint and loaded week when moving between empty days', () => {
    range.mockReturnValue(of(book()));
    const { hint, selectDay } = render();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    try {
      const original = hint();
      expect(original).not.toBeNull();
      const requests = range.mock.calls.length;
      selectDay(1);
      selectDay(2);
      expect(hint()).toBe(original);
      expect(range).toHaveBeenCalledTimes(requests);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows what a colleague booked within the minute, under what is on screen', () => {
    const { wait, settle, names, busy } = render();
    expect(names()).toEqual(['mina']);

    const reply = new Subject<AppointmentRange>();
    range.mockReturnValue(reply);
    wait(60_000);
    expect(range).toHaveBeenLastCalledWith('1405/09/28', '1405/10/04', true);
    expect(busy()).toBe('false');
    expect(names()).toEqual(['mina']);

    reply.next(book(mina, sara));
    settle();
    expect(names()).toEqual(['mina', 'sara']);
  });

  it('keeps the bookings when the book cannot be read, and says so until it can', () => {
    const { wait, names, failed } = render();
    range.mockReturnValue(throwError(() => new Error('down')));
    wait(60_000);
    // A server that is only restarting says nothing yet.
    expect(failed()).toBe(false);
    wait(10_000);
    expect(failed()).toBe(true);
    expect(names()).toEqual(['mina']);

    range.mockReturnValue(of(book(mina, sara)));
    wait(60_000);
    expect(failed()).toBe(false);
    expect(names()).toEqual(['mina', 'sara']);
  });

  it('leaves the book alone while the page is hidden, and reads it on coming back', () => {
    const { wait, settle, names } = render();
    const loads = range.mock.calls.length;
    range.mockReturnValue(of(book(mina, sara)));
    hidden = true;
    wait(180_000);
    expect(range).toHaveBeenCalledTimes(loads);

    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    settle();
    expect(names()).toEqual(['mina', 'sara']);
  });
});

describe('Schedule, where several dentists work', () => {
  const dentist = (id: string, isActive = true): Dentist => ({ id, name: `Dr ${id}`, isActive });
  const withDentist = (a: Appointment, id: string | null): Appointment => ({
    ...a,
    dentist: id ? { id, name: `Dr ${id}` } : null,
  });
  const booking = {
    changed: new Subject<void>(),
    book: vi.fn(() => of()),
    move: vi.fn((a: Appointment) => of(a)),
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // Ten past twelve: mina is in the chair.
    vi.setSystemTime(new Date(2026, 11, 23, 12, 10));
    vi.clearAllMocks();
    // jsdom has none. Nothing matches but the wish for less motion.
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('reduced-motion'),
      addListener: () => undefined,
      removeListener: () => undefined,
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function render(dentists: Dentist[], ...appointments: Appointment[]) {
    TestBed.configureTestingModule({
      imports: [Schedule],
      providers: [
        provideRouter([]),
        provideTranslateService(),
        { provide: MAT_DATE_LOCALE, useValue: 'fa-IR' },
        { provide: DateAdapter, useClass: JalaliDateAdapter },
        { provide: AppointmentService, useValue: { range: () => of(book(...appointments)) } },
        { provide: AppointmentBooking, useValue: booking },
        { provide: HttpClient, useValue: { get: () => of({ units: 3, dentists }) } },
        { provide: AuthService, useValue: { can: () => true } },
      ],
    });
    const fixture = TestBed.createComponent(Schedule);
    const el = fixture.nativeElement as HTMLElement;
    const settle = () => {
      fixture.detectChanges();
      fixture.detectChanges();
    };
    settle();
    const all = <T extends HTMLElement>(selector: string) => [...el.querySelectorAll<T>(selector)];
    return {
      fixture,
      all,
      settle,
      tap: (target: HTMLElement) => {
        target.click();
        settle();
      },
      heads: () => all('.lane').map((h) => h.querySelector('strong')?.textContent?.trim()),
      states: () => all('.lane small').map((s) => s.textContent?.trim()),
      columns: () =>
        all('.agenda .col').map((c) =>
          [...c.querySelectorAll('.appt__name')].map((n) => n.textContent?.trim()),
        ),
      slim: () => all('.agenda .col').map((c) => c.classList.contains('is-slim')),
    };
  }

  it('gives each a column of their own, in the clinic’s order, whoever is busy', () => {
    const { heads, columns, states } = render(
      [dentist('one'), dentist('two'), dentist('three')],
      withDentist(sara, 'one'),
      withDentist(mina, 'two'),
    );
    expect(heads()).toEqual(['Dr one', 'Dr two', 'Dr three']);
    expect(columns()).toEqual([['sara'], ['mina'], []]);
    expect(states()).toEqual([
      'appointments.freeUntil',
      'appointments.busyUntil',
      // None booked with them today: they may not be in.
      'appointments.noVisits',
    ]);
  });

  it('does not say «no visits» of a week that is still on its way', () => {
    const next = new Subject<AppointmentRange>();
    const { states, settle, fixture } = render([dentist('one'), dentist('two')]);
    vi.spyOn(TestBed.inject(AppointmentService), 'range').mockReturnValue(next);
    const page = fixture.componentInstance as unknown as { shift(direction: 1): void };
    for (let day = 0; day < 7; day++) page.shift(1);
    settle();
    expect(states()).toEqual(['', '']);

    next.next(book());
    settle();
    expect(states()).toEqual(['appointments.noVisits', 'appointments.noVisits']);
  });

  it('leaves no visit out: one with nobody named, switched off, or added since', () => {
    const { heads, columns } = render(
      [dentist('one'), dentist('left', false), dentist('two'), dentist('gone', false)],
      withDentist(mina, null),
      withDentist(sara, 'left'),
      withDentist(visit('omid', '15:00', '15:30'), 'new'),
    );
    expect(heads()).toEqual(['Dr one', 'Dr left', 'Dr two', 'Dr new', 'appointments.noDentist']);
    expect(columns()).toEqual([[], ['sara'], [], ['omid'], ['mina']]);
  });

  it('keeps the one column where one dentist works', () => {
    const { heads, columns } = render([dentist('one')], withDentist(mina, 'one'), sara);
    expect(heads()).toEqual([]);
    expect(columns()).toEqual([['mina', 'sara']]);
  });

  it('opens a dentist’s column by its head, another’s by its strip, and all again', () => {
    const { all, tap, slim } = render(
      [dentist('one'), dentist('two')],
      withDentist(mina, 'one'),
      withDentist(sara, 'two'),
    );
    tap(all('.lane')[1]);
    expect(slim()).toEqual([true, false]);
    // A strip only shows when they are busy: its visits are out of reach.
    expect(all('.appt').map((a) => a.hasAttribute('inert'))).toEqual([true, false]);

    tap(all('.col__open')[0]);
    expect(slim()).toEqual([false, true]);

    tap(all('.lanes__all')[0]);
    expect(slim()).toEqual([false, false]);
  });

  it('books a free hour with the dentist whose column it is in', () => {
    const { all, tap } = render([dentist('one'), dentist('two')]);
    tap(all('.col__book')[1]);
    expect(booking.book).toHaveBeenCalledWith(
      expect.objectContaining({ day: '1405/10/02', dentistId: 'two' }),
      expect.anything(),
    );
  });

  it('hands a visit dragged to another column to its dentist, but to none who has left', () => {
    const { all, settle } = render(
      [dentist('one'), dentist('left', false), dentist('two')],
      withDentist(mina, 'one'),
      withDentist(sara, 'left'),
    );
    // Columns a hundred pixels wide, from the top of the window.
    all('.agenda .col').forEach((col, i) =>
      vi
        .spyOn(col, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(i * 100, 0, 100, 1000)),
    );
    const drag = (to: number) => {
      const card = all('.appt').find((a) => a.textContent?.includes('mina'))!;
      const top = (12 - 8) * 60 * 1.4;
      vi.spyOn(card, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 100, 42));
      const at = (x: number) => ({ clientX: x, clientY: top + 5, button: 0, bubbles: true });
      card.dispatchEvent(new PointerEvent('pointerdown', at(50)));
      document.dispatchEvent(new PointerEvent('pointermove', at(to)));
      document.dispatchEvent(new PointerEvent('pointerup', at(to)));
      settle();
    };
    drag(150);
    expect(booking.move).not.toHaveBeenCalled();
    drag(250);
    expect(booking.move).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: 'mina' }),
      { day: '1405/10/02', time: '12:00', dentistId: 'two' },
      expect.any(Function),
    );
  });
});
