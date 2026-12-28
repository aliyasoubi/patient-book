import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DateAdapter, MAT_DATE_LOCALE } from '@angular/material/core';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { Observable, Subject, of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { JalaliDateAdapter } from '../../core/jalali/jalali-date-adapter';
import { AuthService } from '../../core/services/auth.service';
import { AppointmentBooking } from './appointment-booking';
import type { Appointment, AppointmentRange } from './data/appointment.model';
import { AppointmentService } from './data/appointment.service';
import { AppointmentSetupService } from './data/appointment-setup.service';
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
  treatments: [],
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
        {
          provide: AppointmentSetupService,
          useValue: { load: () => undefined, units: signal(3), activeDentists: signal([]) },
        },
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
