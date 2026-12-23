import { BreakpointObserver } from '@angular/cdk/layout';
import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenu, MatMenuModule } from '@angular/material/menu';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  addDays,
  format as formatJalali,
  getDate,
  getDay,
  getMonth,
  getYear,
  isSameDay,
  isValid,
  parse as parseJalali,
  startOfWeek,
} from 'date-fns-jalali';
import {
  EMPTY,
  Observable,
  catchError,
  combineLatest,
  filter,
  finalize,
  fromEvent,
  interval,
  map,
  merge,
  of,
  retry,
  startWith,
  switchMap,
  take,
  takeUntil,
  tap,
} from 'rxjs';

import { JALALI_MONTH_KEYS, JALALI_WEEKDAY_KEYS } from '../../core/jalali/jalali-date-adapter';
import { jalaliInWords } from '../../core/jalali/jalali-words';
import { AuthService } from '../../core/services/auth.service';
import { LoadError } from '../../shared/components/load-error';
import { formatPersianNumber } from '../../shared/pipes/persian-number.pipe';
import {
  PbButton,
  PbIcon,
  PbIconButton,
  PbPage,
  PbPageHeader,
  PbShamsiCalendar,
  PbSwitcher,
} from '../../shared/ui';
import type { SwitcherOption } from '../../shared/ui';
import { AppointmentBooking } from './appointment-booking';
import { followUpPurpose, labPurpose, type Purpose } from './appointment-labels';
import { AppointmentSetupDialog } from './appointment-setup-dialog';
import { openAppointmentSheet } from './appointment-sheet';
import type { Appointment, AppointmentRange, DayOnlyBooking } from './data/appointment.model';
import { AppointmentService } from './data/appointment.service';
import { AppointmentSetupService } from './data/appointment-setup.service';
import {
  SLOT_MINUTES,
  clockToMinutes,
  fitOf,
  gridHours,
  landingStart,
  layoutLanes,
  minutesToClock,
} from './schedule-layout';

type View = 'day' | 'week';

/** Saturday, the first day of the Iranian week, in JavaScript's numbering. */
const SATURDAY = 6;
/** Pixels a minute takes: a quarter hour is just tall enough for its hour and name. */
const PPM = 1.4;
/** From this long before its hour, a visit offers «آمد» on the book itself. */
const ARRIVING_MINUTES = 30;
/** Moved this far, a visit held down is being dragged, not tapped. */
const DRAG_SLACK = 5;
/** A block shorter than this shows one line, the hour and the name; taller, what it is for too. */
const ROOMY = 38;
/** The week's seven columns need this much window beside the navigation rail. */
const WIDE = '(min-width: 1100px)';
/** A phone: the strip under the title already names the weekday. */
const NARROW = '(max-width: 560px)';

interface Block {
  a: Appointment;
  start: number;
  end: number;
  top: number;
  height: number;
  lane: number;
  lanes: number;
  purpose: Purpose | null;
  /** Its hour is over and nobody said whether the patient came. */
  unmarked: boolean;
  /** The patient is due about now, or late: one tap marks them as come. */
  arriving: boolean;
  /** Who it is with, where two or more dentists work. */
  dentist: string | null;
  /** One dentist's visits are looked at, and this is not one: it steps back. */
  faded: boolean;
}

/** A visit being dragged, and the hour it would land on. */
interface Drag {
  a: Appointment;
  key: string;
  minutes: number;
}

interface Column {
  date: Date;
  key: string;
  today: boolean;
  selected: boolean;
  weekday: string;
  dayNumber: string;
  count: number;
  blocks: Block[];
}

const keyOf = (d: Date): string => formatJalali(d, 'yyyy/MM/dd');

/**
 * نوبت‌ها — the appointment book, a day or a week at a time.
 *
 * The day reads as a column of hours with each visit drawn where it falls,
 * as tall as it is long; visits that overlap stand side by side. A tap on a
 * free hour books it; a tap on a visit opens it, to mark the patient as come
 * or not, call it off or move it. With a mouse a visit is dragged to another
 * hour, or in the week to another day; and one due about now carries «آمد»
 * itself. Lab fittings and follow-ups booked here
 * carry their own colour, and moving them moves the lab board and the
 * follow-up list too. Those booked for a day with no hour — before the book
 * was kept here — wait above the hours, to be given one.
 *
 * It is one book for every dentist and dental unit. One dentist's visits can
 * be picked out: the others step back but stay, so an hour that looks free
 * still has a unit free.
 *
 * The day and view are in the URL, so a reload or a link lands on the same
 * page of the book.
 */
@Component({
  selector: 'pb-schedule',
  standalone: true,
  imports: [
    MatIconModule,
    MatMenuModule,
    TranslatePipe,
    LoadError,
    PbButton,
    PbIcon,
    PbIconButton,
    PbPage,
    PbPageHeader,
    PbShamsiCalendar,
    PbSwitcher,
  ],
  templateUrl: './schedule.html',
  styleUrl: './schedule.scss',
})
export class Schedule {
  private readonly api = inject(AppointmentService);
  private readonly booking = inject(AppointmentBooking);
  private readonly setup = inject(AppointmentSetupService);
  private readonly dialog = inject(MatDialog);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly i18n = inject(TranslateService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly canEdit = inject(AuthService).can('editAppointments');

  private readonly breakpoints = inject(BreakpointObserver);
  protected readonly wide = toSignal(this.breakpoints.observe(WIDE).pipe(map((r) => r.matches)), {
    initialValue: true,
  });
  private readonly narrow = toSignal(
    this.breakpoints.observe(NARROW).pipe(map((r) => r.matches)),
    { initialValue: false },
  );

  // -- Where in the book ----------------------------------------------------

  private readonly params = this.route.snapshot.queryParamMap;
  protected readonly selected = signal<Date>(this.dayFromUrl(this.params.get('d')));
  private readonly chosenView = signal<View>(this.params.get('view') === 'week' ? 'week' : 'day');
  /** A week needs the width for seven columns; a narrower screen keeps to the day. */
  protected readonly view = computed<View>(() => (this.wide() ? this.chosenView() : 'day'));

  protected readonly views: SwitcherOption[] = [
    { value: 'day', label: 'appointments.viewDay' },
    { value: 'week', label: 'appointments.viewWeek' },
  ];

  private readonly weekStart = computed(() =>
    startOfWeek(this.selected(), { weekStartsOn: SATURDAY }),
  );
  private readonly weekDays = computed(() =>
    Array.from({ length: 7 }, (_, i) => addDays(this.weekStart(), i)),
  );

  /** Re-read every minute: the line for now, «today» after midnight, visits left unmarked. */
  private readonly now = signal(new Date());

  // -- Whose visits ---------------------------------------------------------

  /** Offered to pick from once there is a choice to make. */
  protected readonly dentists = computed(() => {
    const active = this.setup.activeDentists();
    return active.length > 1 ? active : [];
  });
  private readonly chosenDentist = signal<string | null>(this.params.get('dentist'));
  /** The dentist whose visits stand out; `null` for everyone's. */
  protected readonly focus = computed(
    () => this.dentists().find((d) => d.id === this.chosenDentist()) ?? null,
  );

  // -- The book -------------------------------------------------------------

  private readonly reloads = signal(0);
  protected readonly loading = signal(true);
  protected readonly failed = signal(false);

  private readonly data = toSignal(
    combineLatest([
      toObservable(this.weekStart),
      toObservable(this.reloads),
    ]).pipe(
      switchMap(([start]) => {
        this.loading.set(true);
        return this.api.range(keyOf(start), keyOf(addDays(start, 6))).pipe(
          map((range) => {
            this.failed.set(false);
            this.loading.set(false);
            return range;
          }),
          catchError(() => {
            this.failed.set(true);
            this.loading.set(false);
            return of<AppointmentRange | null>(null);
          }),
          startWith(undefined),
        );
      }),
    ),
    { initialValue: undefined },
  );
  /** The last week that loaded: kept on screen while the next one is in flight. */
  private readonly shown = signal<AppointmentRange>({ appointments: [], dayOnly: [] });

  /** Every visit not called off, by day. */
  private readonly byDay = computed(() => {
    const days = new Map<string, Appointment[]>();
    for (const a of this.shown().appointments) {
      if (a.status === 'cancelled') continue;
      days.set(a.day, [...(days.get(a.day) ?? []), a]);
    }
    return days;
  });

  protected readonly ppm = PPM;

  /** The hours shown: the clinic's day, stretched to any visit outside it this week. */
  protected readonly hours = computed(() =>
    gridHours(
      [...this.byDay().values()].flat().map((a) => {
        const start = clockToMinutes(a.time);
        return { start, end: start + a.minutes };
      }),
    ),
  );

  protected readonly hourMarks = computed(() => {
    const { start, end } = this.hours();
    const marks: { label: string; top: number }[] = [];
    for (let m = start; m < end; m += 60) {
      marks.push({ label: formatPersianNumber(minutesToClock(m)), top: (m - start) * PPM });
    }
    return marks;
  });

  protected readonly gridHeight = computed(
    () => (this.hours().end - this.hours().start) * PPM,
  );

  protected readonly columns = computed<Column[]>(() => {
    this.i18n.currentLang();
    const now = this.now();
    const nowMinutes = now.getHours() * 60 + now.getMinutes();
    const selected = this.selected();
    const days = this.view() === 'week' ? this.weekDays() : [selected];
    const focus = this.focus();
    const named = this.dentists().length > 0;
    return days.map((date) => {
      const key = keyOf(date);
      const items = (this.byDay().get(key) ?? []).map((a) => {
        const start = clockToMinutes(a.time);
        return { a, start, end: start + a.minutes };
      });
      const today = isSameDay(date, now);
      const past = date < now && !today;
      const blocks = layoutLanes(items).map(({ item, lane, lanes }) => ({
        ...item,
        lane,
        lanes,
        dentist: named ? (item.a.dentist?.name ?? null) : null,
        faded: this.fades(item.a, focus),
        top: (item.start - this.hours().start) * PPM,
        height: Math.max(item.a.minutes, SLOT_MINUTES) * PPM,
        purpose: this.purposeOf(item.a),
        unmarked: item.a.status === 'booked' && (past || (today && item.end <= nowMinutes)),
        // The week's columns, and a phone's shared ones, have no room for it.
        arriving:
          this.canEdit &&
          today &&
          item.a.status === 'booked' &&
          item.start - nowMinutes <= ARRIVING_MINUTES &&
          !this.fades(item.a, focus) &&
          this.view() === 'day' &&
          (lanes === 1 || this.wide()),
      }));
      return {
        date,
        key,
        today,
        selected: isSameDay(date, selected),
        weekday: this.i18n.instant(`dayShort.${JALALI_WEEKDAY_KEYS[getDay(date)]}`),
        dayNumber: formatPersianNumber(getDate(date)),
        count: blocks.filter((b) => !b.faded).length,
        blocks,
      };
    });
  });

  /** The week strip above a day: each day with how many are booked. */
  protected readonly strip = computed(() => {
    this.i18n.currentLang();
    const now = this.now();
    const selected = this.selected();
    const focus = this.focus();
    return this.weekDays().map((date) => ({
      date,
      key: keyOf(date),
      today: isSameDay(date, now),
      selected: isSameDay(date, selected),
      weekday: this.i18n.instant(`dayShort.${JALALI_WEEKDAY_KEYS[getDay(date)]}`),
      label: jalaliInWords(date, this.i18n, { year: false }),
      dayNumber: formatPersianNumber(getDate(date)),
      count: (this.byDay().get(keyOf(date)) ?? []).filter((a) => !this.fades(a, focus)).length,
    }));
  });

  /** Fittings and follow-ups booked with no hour: the selected day's, or the whole week's, each with its day. */
  protected readonly dayOnly = computed(() => {
    this.i18n.currentLang();
    const key = keyOf(this.selected());
    const week = this.view() === 'week';
    return this.shown()
      .dayOnly.filter((d) => week || d.day === key)
      .map((d) => ({
        d,
        day: week ? this.booking.dayInWords(d.day, false) : null,
        purpose:
          d.kind === 'labCase'
            ? labPurpose({ labName: d.labName, workTypes: d.workTypes }, this.i18n)
            : followUpPurpose(d.surgeryKind ?? 'implant', this.i18n),
      }));
  });

  protected readonly dayEmpty = computed(
    () =>
      !this.loading() &&
      !this.failed() &&
      this.view() === 'day' &&
      !this.columns()[0]?.blocks.length &&
      !this.dayOnly().length,
  );

  protected readonly title = computed(() => {
    this.i18n.currentLang();
    if (this.view() === 'day') {
      const narrow = this.narrow();
      return jalaliInWords(this.selected(), this.i18n, {
        weekday: !narrow,
        // A phone has room for the year only where it says something.
        year: !narrow || getYear(this.selected()) !== getYear(this.now()),
      });
    }
    const [first, last] = [this.weekDays()[0], this.weekDays()[6]];
    const month = (d: Date) => this.i18n.instant(JALALI_MONTH_KEYS[getMonth(d)]);
    const from =
      getMonth(first) === getMonth(last)
        ? formatPersianNumber(getDate(first))
        : `${formatPersianNumber(getDate(first))} ${month(first)}`;
    return this.i18n.instant('appointments.weekRange', {
      from,
      to: `${formatPersianNumber(getDate(last))} ${month(last)} ${formatPersianNumber(getYear(last))}`,
    });
  });

  protected readonly showingToday = computed(() => {
    const now = this.now();
    return this.view() === 'day'
      ? isSameDay(this.selected(), now)
      : this.weekDays().some((d) => isSameDay(d, now));
  });

  /** Where the line for now falls, on today's column; `null` when today is not shown or the hour is off the grid. */
  protected readonly nowTop = computed(() => {
    const now = this.now();
    const minutes = now.getHours() * 60 + now.getMinutes();
    const { start, end } = this.hours();
    return minutes < start || minutes > end ? null : (minutes - start) * PPM;
  });

  /** The free hour under the pointer, on the column it is over: what a click there books. */
  protected readonly hover = signal<{ key: string; minutes: number } | null>(null);

  // -- Moving a visit by hand -------------------------------------------------

  protected readonly drag = signal<Drag | null>(null);
  /** The visit held has moved: the click its release ends in is not a tap on it. */
  private dragged = false;

  /** Where the visit being dragged would land, drawn on that day's column. */
  protected readonly landing = computed(() => {
    const drag = this.drag();
    if (!drag) return null;
    const { a, key, minutes } = drag;
    const others = (this.byDay().get(key) ?? [])
      // One who did not come left the unit free.
      .filter((o) => o.id !== a.id && o.status !== 'missed')
      .map((o) => ({
        start: clockToMinutes(o.time),
        end: clockToMinutes(o.time) + o.minutes,
        dentistId: o.dentist?.id,
      }));
    const { full, sameDentist } = fitOf(others, minutes, a.minutes, {
      units: this.setup.units(),
      dentistId: a.dentist?.id ?? null,
    });
    return {
      key,
      name: a.recordedName,
      time: formatPersianNumber(minutesToClock(minutes)),
      top: (minutes - this.hours().start) * PPM,
      height: Math.max(a.minutes, SLOT_MINUTES) * PPM,
      clash: full.length > 0,
      note: full.length
        ? 'appointments.landingFull'
        : sameDentist.length
          ? 'appointments.landingDentistBusy'
          : null,
    };
  });

  protected readonly roomy = ROOMY;
  protected readonly faNum = formatPersianNumber;
  protected readonly clock = minutesToClock;

  private scrolledToNow = false;

  constructor() {
    // Every minute, and on coming back to the page: the line for now moves on,
    // and the book is read again, as others write in it too.
    merge(interval(60_000), fromEvent(document, 'visibilitychange'))
      .pipe(
        filter(() => !document.hidden),
        tap(() => this.now.set(new Date())),
        switchMap(() => this.readAgain()),
        takeUntilDestroyed(),
      )
      .subscribe((range) => this.shown.set(range));

    // Keep the last week on screen until the next has come.
    effect(() => {
      const data = this.data();
      if (data) untracked(() => this.shown.set(data));
    });

    this.setup.load();
    this.booking.changed.pipe(takeUntilDestroyed()).subscribe(() => this.reload());

    // The page's own link in the menu names no day: from any other, it is the way back to today.
    this.route.queryParamMap
      .pipe(
        filter((params) => !params.has('d')),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.goToday());

    // The URL follows the page, so a reload or a shared link opens the same day.
    effect(() => {
      const d = formatJalali(this.selected(), 'yyyy-MM-dd');
      const view = this.chosenView();
      const dentist = this.chosenDentist();
      untracked(() =>
        this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { d, view: view === 'week' ? 'week' : null, dentist },
          replaceUrl: true,
        }),
      );
    });

    // Today, once loaded: open the book at the line for now. At once, not
    // scrolled to: a page that moves a second later moves under a tap.
    effect(() => {
      if (this.loading() || this.scrolledToNow || !this.showingToday()) return;
      this.scrolledToNow = true;
      afterNextRender(
        () =>
          this.host.nativeElement
            .querySelector('.now')
            ?.scrollIntoView({ block: 'center', behavior: 'instant' }),
        { injector: this.injector },
      );
    });
  }

  protected reload(): void {
    this.reloads.update((n) => n + 1);
  }

  /**
   * The week read again under what is on screen: nothing dims, and what a
   * colleague booked appears in its place. It gives way to a load, and to a
   * visit being dragged. A server restarting is given a moment; after that the
   * bookings stay, under the line saying they could not be read.
   */
  private readAgain(): Observable<AppointmentRange> {
    const start = this.weekStart();
    const settled = () => !this.loading() && !this.drag() && this.weekStart() === start;
    if (!settled()) return EMPTY;
    return this.api.range(keyOf(start), keyOf(addDays(start, 6)), true).pipe(
      retry({ count: 2, delay: 5_000 }),
      catchError(() => {
        if (settled()) this.failed.set(true);
        return EMPTY;
      }),
      filter(settled),
      tap(() => this.failed.set(false)),
    );
  }

  protected setView(view: string): void {
    this.chosenView.set(view === 'week' ? 'week' : 'day');
  }

  protected showDentist(id: string | null): void {
    this.chosenDentist.set(id);
  }

  /** The units and dentists the book is kept by; a new name shows on the visits at once. */
  protected openSetup(): void {
    this.dialog
      .open(AppointmentSetupDialog, { width: '480px', maxWidth: '92vw', autoFocus: false })
      .afterClosed()
      .subscribe(() => this.reload());
  }

  /** A day back or on, or a week in the week view. */
  protected shift(direction: -1 | 1): void {
    this.selected.update((d) => addDays(d, direction * (this.view() === 'week' ? 7 : 1)));
  }

  protected goToday(): void {
    this.scrolledToNow = false;
    this.selected.set(new Date());
  }

  protected select(date: Date): void {
    this.selected.set(date);
  }

  private readonly pickMenu = viewChild<MatMenu>('pickMenu');

  /** A day picked on the calendar: go there, and put the calendar away. */
  protected pickDay(date: Date): void {
    this.selected.set(date);
    this.pickMenu()?.closed.emit('click');
  }

  /** A week column's head opens that day. */
  protected openDay(date: Date): void {
    this.selected.set(date);
    this.chosenView.set('day');
  }

  protected onPointer(event: PointerEvent, col: Column): void {
    if (event.pointerType === 'touch' || this.drag()) return;
    const minutes = this.minutesAt(event);
    const current = this.hover();
    if (current?.key !== col.key || current.minutes !== minutes) {
      this.hover.set({ key: col.key, minutes });
    }
  }

  /** A free hour tapped: book it. */
  protected onGridClick(event: MouseEvent, col: Column): void {
    this.newAppointment(col.key, minutesToClock(this.minutesAt(event)));
  }

  protected newAppointment(day = keyOf(this.selected()), time?: string): void {
    this.booking.book({ day, time, dentistId: this.focus()?.id }).subscribe();
  }

  /** A fitting or follow-up booked for the day with no hour: give it one. */
  protected giveHour(item: DayOnlyBooking): void {
    if (!this.canEdit) return;
    this.booking
      .book({
        day: item.day,
        patient: item.patient,
        recordedName: item.recordedName,
        dentistId: this.focus()?.id,
        ...(item.kind === 'labCase'
          ? { labCase: { id: item.id, labName: item.labName, workTypes: item.workTypes } }
          : { followUp: { id: item.id, kind: item.surgeryKind ?? 'implant' } }),
      })
      .subscribe();
  }

  /** A tap, or Enter, on a visit — but not the click that ends dragging it. */
  protected open(a: Appointment, event: MouseEvent): void {
    if (this.dragged && event.detail > 0) return;
    openAppointmentSheet(this.dialog, this.booking, a, this.canEdit);
  }

  protected arrive(a: Appointment): void {
    this.booking.setStatus(a, 'arrived').subscribe();
  }

  /**
   * A booked visit held with a mouse or pen and moved: let go, it is saved on
   * the quarter hour it lies over; Escape leaves it where it was. A finger
   * scrolls the book instead, and moves a visit from its sheet.
   */
  protected grab(event: PointerEvent, a: Appointment): void {
    this.dragged = false;
    if (!this.canEdit || a.status !== 'booked') return;
    if (event.button !== 0 || event.pointerType === 'touch') return;
    const { clientX, clientY } = event;
    const held = clientY - (event.currentTarget as HTMLElement).getBoundingClientRect().top;

    const end = merge(
      fromEvent(document, 'pointerup').pipe(map(() => true)),
      fromEvent(document, 'pointercancel').pipe(map(() => false)),
      fromEvent<KeyboardEvent>(document, 'keydown').pipe(
        filter((e) => e.key === 'Escape'),
        map(() => false),
      ),
    ).pipe(take(1));

    fromEvent<PointerEvent>(document, 'pointermove')
      .pipe(takeUntil(end), takeUntilDestroyed(this.destroyRef))
      .subscribe((e) => {
        const far = Math.hypot(e.clientX - clientX, e.clientY - clientY) >= DRAG_SLACK;
        if (!this.dragged && !far) return;
        this.dragged = true;
        this.hover.set(null);
        const over = this.landingAt(e, held, a.minutes);
        if (over) this.drag.set({ a, ...over });
      });

    end.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((dropped) => {
      const to = this.drag();
      if (!to) return;
      const time = minutesToClock(to.minutes);
      if (!dropped || (to.key === a.day && time === a.time)) {
        this.drag.set(null);
        return;
      }
      // Shown in its new place at once; the reload every write brings confirms it.
      this.booking
        .move(a, to.key, time)
        .pipe(finalize(() => this.drag.set(null)))
        .subscribe((saved) =>
          this.shown.update((range) => ({
            ...range,
            appointments: range.appointments.map((o) => (o.id === saved.id ? saved : o)),
          })),
        );
    });
  }

  protected blockLabel(b: Block): string {
    const visit = this.i18n.instant('appointments.blockAria', {
      name: b.a.recordedName,
      from: formatPersianNumber(b.a.time),
      to: formatPersianNumber(b.a.end),
    });
    return [
      visit,
      b.dentist,
      b.a.patient?.medicalHistory && this.i18n.instant('appointments.hasMedicalHistory'),
    ]
      .filter(Boolean)
      .join(this.i18n.instant('list.separator'));
  }

  private minutesAt(event: MouseEvent): number {
    const body = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const raw = this.hours().start + (event.clientY - body.top) / PPM;
    const snapped = Math.floor(raw / SLOT_MINUTES) * SLOT_MINUTES;
    return Math.min(Math.max(snapped, this.hours().start), this.hours().end - SLOT_MINUTES);
  }

  /** The day and quarter hour under the pointer, for a visit held `held` pixels below its top. */
  private landingAt(
    event: PointerEvent,
    held: number,
    length: number,
  ): { key: string; minutes: number } | null {
    const bodies = [...this.host.nativeElement.querySelectorAll('.col')].map((el) =>
      el.getBoundingClientRect(),
    );
    const i = bodies.findIndex((r) => event.clientX >= r.left && event.clientX < r.right);
    const col = this.columns()[i];
    if (!col) return null;
    const minutes = this.hours().start + (event.clientY - held - bodies[i].top) / PPM;
    return { key: col.key, minutes: landingStart(minutes, length, this.hours()) };
  }

  private fades(a: Appointment, focus: { id: string } | null): boolean {
    return !!focus && a.dentist?.id !== focus.id;
  }

  private purposeOf(a: Appointment): Purpose | null {
    if (a.labCase) return labPurpose(a.labCase, this.i18n);
    if (a.followUp) return followUpPurpose(a.followUp.kind, this.i18n);
    return null;
  }

  private dayFromUrl(value: string | null): Date {
    if (!value) return new Date();
    const parsed = parseJalali(value, 'yyyy-MM-dd', new Date());
    return isValid(parsed) ? parsed : new Date();
  }
}
