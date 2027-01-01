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
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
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
import { ScheduleTitle } from './schedule-title';
import { scrollerOf } from '../../shared/ui/scroll-edges';
import { followUpPurpose, labPurpose, withoutTitle, type Purpose } from './appointment-labels';
import { AppointmentSetupDialog } from './appointment-setup-dialog';
import { openAppointmentSheet } from './appointment-sheet';
import type { Appointment, AppointmentRange, DayOnlyBooking } from './data/appointment.model';
import { AppointmentService } from './data/appointment.service';
import { AppointmentSetupService } from './data/appointment-setup.service';
import { DentistMark } from './dentist-mark';
import {
  SLOT_MINUTES,
  bookingRange,
  clockToMinutes,
  fitOf,
  gridHours,
  landingStart,
  layoutLanes,
  minutesToClock,
  standing,
} from './schedule-layout';

type View = 'day' | 'week';

// Exact underdamped unit step, sampled for the compositor (mass 1, k 400, damping 30).
// The same displacement drives both pages so they stay joined through overshoot.
const calendarSpring = (() => {
  const decay = 15;
  const frequency = Math.sqrt(400 - decay ** 2);
  const samples = Array.from({ length: 81 }, (_, index) => {
    const t = (index / 80) * 0.66;
    const phase = frequency * t;
    const displacement =
      Math.exp(-decay * t) * (Math.cos(phase) + (decay / frequency) * Math.sin(phase));
    return index === 80 ? 1 : Number((1 - displacement).toFixed(5));
  });
  return 'linear(' + samples.join(',') + ')';
})();

// Normalized travel at 30 Hz. The week follows the initial flick, then settles;
// the timetable starts five frames later and catches up without overshooting.
const frameMs = 1000 / 30;
const weekMotion = {
  duration: 18 * frameMs,
  easing:
    'linear(0, .051, .119, .205, .297, .373, .454, .579, .724, .837, .912, .954, .977, .989, .995, .998, .999, 1, 1)',
};
const dayMotion = {
  duration: 15 * frameMs,
  easing:
    'linear(0, .008, .053, .166, .328, .499, .65, .768, .852, .909, .945, .968, .982, .991, .997, 1)',
};
const followDelay = 5 * frameMs;

/** Saturday, the first day of the Iranian week, in JavaScript's numbering. */
const SATURDAY = 6;
const weekdayIndex = (date: Date) => (getDay(date) + 7 - SATURDAY) % 7;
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
/** The column of visits nobody was named for, in the URL as in `?dentist=`. */
const NOBODY = 'none';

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
  /** That dentist's colour; `null` where one works, and the colour says what it is for. */
  color: string | null;
  /** One dentist's visits are looked at, and this is not one: it steps back. */
  faded: boolean;
}

/** One dentist's column in the day, and what its head says. */
interface Lane {
  id: string;
  /** `null` for the visits nobody was named for. */
  dentist: { id: string; name: string } | null;
  name: string;
  /** The name and {@link status} as far as a phone's shared width goes. */
  short: string;
  brief: string;
  color: string;
  /** One switched off keeps their visits, and takes no new one. */
  bookable: boolean;
  free: boolean;
  status: string;
}

/** A visit being dragged, and the column, hour and dentist it would land on. */
interface Drag {
  a: Appointment;
  col: string;
  key: string;
  minutes: number;
  dentistId: string | null;
}

interface Column {
  /** The day, and in a day of dentists whose column it is. */
  id: string;
  date: Date;
  key: string;
  lane: Lane | null;
  /** Another dentist's column is open: this one is a strip that shows when they are busy. */
  slim: boolean;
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
 * carry their own icon — and colour, where one dentist works — and moving
 * them moves the lab board and the follow-up list too. Those booked for a day
 * with no hour — before the book was kept here — wait above the hours, to be
 * given one.
 *
 * Where two or more dentists work, each has a colour everywhere and a column
 * in the day, always in the same place, whose head says whether they are free.
 * A free hour in it books with them, and a visit dragged to it is theirs. A
 * head tapped opens that column wide; the others narrow to strips that still
 * show when they are busy, as every dentist shares the same dental units. In
 * the week, a dentist picked out fades the others for the same reason.
 *
 * The day and view are in the URL, so a reload or a link lands on the same
 * page of the book.
 */
@Component({
  selector: 'pb-schedule',
  host: { '(document:keydown.escape)': 'cancelRange()' },
  standalone: true,
  imports: [
    DentistMark,
    ScheduleTitle,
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
  styleUrls: ['./schedule.scss', './schedule-lanes.scss', './schedule-visits.scss'],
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
  protected readonly shortScreen = toSignal(
    this.breakpoints.observe('(max-height: 500px)').pipe(map((r) => r.matches)),
    { initialValue: false },
  );
  protected readonly wide = toSignal(this.breakpoints.observe(WIDE).pipe(map((r) => r.matches)), {
    initialValue: true,
  });
  protected readonly narrow = toSignal(this.breakpoints.observe(NARROW).pipe(map((r) => r.matches)), {
    initialValue: false,
  });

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

  private readonly weekStart = computed(
    () => startOfWeek(this.selected(), { weekStartsOn: SATURDAY }),
    { equal: isSameDay },
  );
  private readonly weekDays = computed(() =>
    Array.from({ length: 7 }, (_, i) => addDays(this.weekStart(), i)),
  );

  /** Re-read every minute: the line for now, «today» after midnight, visits left unmarked. */
  private readonly now = signal(new Date());
  private readonly nowMinutes = computed(() => this.now().getHours() * 60 + this.now().getMinutes());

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
  private readonly reading = signal(true);
  /** Until the dentists are known as well: they say whose columns the visits go in. */
  protected readonly loading = computed(() => this.reading() || !this.setup.settled());
  protected readonly failed = signal(false);

  private readonly data = toSignal(
    combineLatest([toObservable(this.weekStart), toObservable(this.reloads)]).pipe(
      switchMap(([start]) => {
        this.reading.set(true);
        return this.api.range(keyOf(start), keyOf(addDays(start, 6))).pipe(
          map((range) => {
            this.failed.set(false);
            this.reading.set(false);
            return { range, start };
          }),
          catchError(() => {
            this.failed.set(true);
            this.reading.set(false);
            return of(null);
          }),
          startWith(undefined),
        );
      }),
    ),
    { initialValue: undefined },
  );
  /** The last week that loaded: kept on screen while the next one is in flight. */
  private readonly shown = signal<AppointmentRange>({ appointments: [], dayOnly: [] });
  private readonly shownWeek = signal<Date | null>(null);
  /** What is on screen is the week asked for, not the one before it. */
  private readonly upToDate = computed(() => this.shownWeek() === this.weekStart());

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

  protected readonly gridHeight = computed(() => (this.hours().end - this.hours().start) * PPM);

  /**
   * The dentists' columns in the day, in the order the clinic keeps them:
   * everyone working here, anyone else with a visit that day, and last the
   * visits nobody was named for. None where one dentist works.
   */
  protected readonly lanes = computed<Lane[]>(() => {
    if (this.view() === 'week' || !this.dentists().length) return [];
    this.i18n.currentLang();
    const visits = this.byDay().get(keyOf(this.selected())) ?? [];
    const has = (id: string) => visits.some((a) => (a.dentist?.id ?? NOBODY) === id);
    const known = this.setup.dentists();
    // Added by a colleague since the list was read.
    const unlisted = new Map(
      visits.flatMap(({ dentist: d }) =>
        d && !known.some((k) => k.id === d.id) ? [[d.id, { ...d, isActive: false }]] : [],
      ),
    );
    const nobody = {
      id: NOBODY,
      name: this.i18n.instant('appointments.noDentist') as string,
      isActive: false,
    };
    return [...known, ...unlisted.values(), nobody]
      .filter((d) => d.isActive || has(d.id))
      .map(({ id, name, isActive }) => ({
        id,
        name,
        dentist: id === NOBODY ? null : { id, name },
        short: withoutTitle(name, this.i18n),
        color: this.setup.colorOf(id),
        bookable: isActive || id === NOBODY,
        ...this.laneHead(
          id,
          visits.filter((a) => (a.dentist?.id ?? NOBODY) === id),
        ),
      }));
  });

  /** Three or more side by side on a phone: a head has room for a word and an hour. */
  protected readonly cramped = computed(
    () => this.narrow() && this.lanes().length > 2 && !this.opened(),
  );
  /** Four or more: only the name, under the badge. */
  protected readonly stacked = computed(() => this.cramped() && this.lanes().length > 3);

  /** The column opened wide, its head tapped; `null` while all stand side by side. */
  protected readonly opened = computed(
    () => this.lanes().find((l) => l.id === this.chosenDentist()) ?? null,
  );

  protected readonly columns = computed<Column[]>(() => {
    this.i18n.currentLang();
    const now = this.now();
    const nowMinutes = this.nowMinutes();
    const selected = this.selected();
    const week = this.view() === 'week';
    const focus = week ? this.focus() : null;
    const named = this.dentists().length > 0;
    const lanes = this.lanes();
    const opened = this.opened();
    // For a button on a visit: not in the week's columns, nor in those several share on a phone.
    const room =
      !week &&
      (this.wide() || !lanes.length || !!opened || (lanes.length === 2 && !this.narrow()));
    const places: { date: Date; lane: Lane | null }[] = week
      ? this.weekDays().map((date) => ({ date, lane: null }))
      : lanes.length
        ? lanes.map((lane) => ({ date: selected, lane }))
        : [{ date: selected, lane: null }];
    return places.map(({ date, lane }) => {
      const key = keyOf(date);
      const slim = !!lane && !!opened && lane.id !== opened.id;
      const items = (this.byDay().get(key) ?? [])
        .filter((a) => !lane || (a.dentist?.id ?? NOBODY) === lane.id)
        .map((a) => {
          const start = clockToMinutes(a.time);
          const rank = named ? this.setup.rankOf(a.dentist?.id) : 0;
          return { a, start, end: start + a.minutes, rank };
        });
      const today = isSameDay(date, now);
      const past = date < now && !today;
      const blocks = layoutLanes(items).map(({ item, lane: place, lanes: sharing }) => ({
        ...item,
        lane: place,
        lanes: sharing,
        dentist: named ? (item.a.dentist?.name ?? null) : null,
        color: named ? this.setup.colorOf(item.a.dentist?.id) : null,
        faded: this.fades(item.a, focus),
        top: (item.start - this.hours().start) * PPM,
        height: Math.max(item.a.minutes, SLOT_MINUTES) * PPM,
        purpose: this.purposeOf(item.a),
        unmarked: item.a.status === 'booked' && (past || (today && item.end <= nowMinutes)),
        arriving:
          this.canEdit &&
          today &&
          item.a.status === 'booked' &&
          item.start - nowMinutes <= ARRIVING_MINUTES &&
          room &&
          !slim &&
          (sharing === 1 || this.wide()),
      }));
      return {
        id: lane ? `${key}/${lane.id}` : key,
        date,
        key,
        lane,
        slim,
        today,
        selected: isSameDay(date, selected),
        weekday: this.i18n.instant(`dayShort.${JALALI_WEEKDAY_KEYS[getDay(date)]}`),
        dayNumber: formatPersianNumber(getDate(date)),
        count: blocks.filter((b) => !b.faded).length,
        blocks,
      };
    });
  });

  protected readonly selectedColumn = computed(() => weekdayIndex(this.selected()) + 1);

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

  // Don't flash an empty state while the next week's bookings are in flight.
  protected readonly dayEmpty = linkedSignal<boolean | undefined, boolean>({
    source: () => {
      // The dentists' heads say it for each of them.
      if (this.failed() || this.view() !== 'day' || this.lanes().length) return false;
      if (!this.upToDate()) return undefined;
      return !this.columns()[0]?.blocks.length && !this.dayOnly().length;
    },
    computation: (empty, previous) => empty ?? previous?.value ?? false,
  });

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
    const minutes = this.nowMinutes();
    const { start, end } = this.hours();
    return minutes < start || minutes > end ? null : (minutes - start) * PPM;
  });

  /** The free hour under the pointer, on the column it is over: what a click there books. */
  protected readonly hover = signal<{ col: string; minutes: number; duration?: number } | null>(
    null,
  );
  protected rangeStart?: { id: number; y: number; minutes: number; col: string };
  private ignoreClick = false;
  private pressedMinute?: number;
  private touchHold?: AbortController;

  // -- Moving a visit by hand -------------------------------------------------

  protected readonly drag = signal<Drag | null>(null);
  /** The visit held has moved: the click its release ends in is not a tap on it. */
  private dragged = false;

  /** Where the visit being dragged would land, drawn on that day's or dentist's column. */
  protected readonly landing = computed(() => {
    const drag = this.drag();
    if (!drag) return null;
    const { a, col, key, minutes, dentistId } = drag;
    const others = (this.byDay().get(key) ?? [])
      // One who did not come left the unit free.
      .filter((o) => o.id !== a.id && o.status !== 'missed')
      .map((o) => ({
        start: clockToMinutes(o.time),
        end: clockToMinutes(o.time) + o.minutes,
        dentistId: o.dentist?.id,
        patientId: o.patient?.id,
      }));
    const { full, sameDentist, samePatient } = fitOf(others, minutes, a.minutes, {
      units: this.setup.units(),
      dentistId,
      patientId: a.patient?.id ?? null,
    });
    return {
      col,
      name: a.recordedName,
      time: formatPersianNumber(minutesToClock(minutes)),
      top: (minutes - this.hours().start) * PPM,
      height: Math.max(a.minutes, SLOT_MINUTES) * PPM,
      clash: full.length > 0 || samePatient.length > 0,
      note: samePatient.length
        ? 'appointments.landingPatientBusy'
        : full.length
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
    afterNextRender(() => {
      const host = this.host.nativeElement;
      const title = host.querySelector('pb-page-header');
      const header = host.querySelector('.calendar-header');
      if (!title || !header || typeof IntersectionObserver === 'undefined') return;
      const observer = new IntersectionObserver(
        ([entry]) => header.classList.toggle('is-stuck', !entry.isIntersecting),
        { root: host.closest('main.page') },
      );
      observer.observe(title);
      this.destroyRef.onDestroy(() => observer.disconnect());
    });
    this.destroyRef.onDestroy(() => this.touchHold?.abort());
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
      if (data && !this.loading()) {
        this.shown.set(data.range);
        this.shownWeek.set(data.start);
      }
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

    // Let the page enter first. A user gesture takes priority over centering.
    effect(() => {
      if (this.loading() || this.scrolledToNow || !this.showingToday()) return;
      this.scrolledToNow = true;
      afterNextRender(() => this.centerNow(), { injector: this.injector });
    });
  }

  private centerNow(): void {
    const host = this.host.nativeElement;
    const line = host.querySelector<HTMLElement>('.agenda > .grid > .page-track > .col > .now');
    const area = host.querySelector<HTMLElement>('.calendar-scroll');
    if (!line || !area) return;
    const page = scrollerOf(area);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => {
        controller.abort();
        if (line.isConnected && this.showingToday()) {
          page.scrollTo({
            top:
              page.scrollTop +
              line.getBoundingClientRect().top -
              page.getBoundingClientRect().top -
              page.clientHeight / 2,
            behavior: reduced ? 'instant' : 'smooth',
          });
        }
      },
      reduced ? 0 : 260,
    );
    const stop = () => {
      clearTimeout(timer);
      controller.abort();
    };
    for (const name of ['wheel', 'pointerdown', 'keydown', 'scroll']) {
      page.addEventListener(name, stop, { passive: true, signal: controller.signal });
    }
    const unregister = this.destroyRef.onDestroy(stop);
    controller.signal.addEventListener('abort', unregister);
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
    const next = view === 'week' ? 'week' : 'day';
    if (next === this.view()) return;
    const host = this.host.nativeElement;
    const nav = host.querySelector<HTMLElement>('.nav');
    const row = host.querySelector<HTMLElement>('.nav > .strip-window, .schedule > .heads');
    const scroll = host.querySelector<HTMLElement>('.calendar-scroll');
    this.chosenView.set(next);
    if (!nav || !row || !scroll || !nav.animate ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const before = row.getBoundingClientRect();
    const navHeight = nav.getBoundingClientRect().height;
    const scrollTop = scroll.getBoundingClientRect().top;
    const grid = scroll.querySelector<HTMLElement>('.agenda > .grid');
    const gridInset = grid && getComputedStyle(grid).marginBlockStart;
    const outgoing = row.cloneNode(true) as HTMLElement;
    outgoing.inert = true;
    outgoing.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
    this.clearViewMotion();

    afterNextRender(() => {
      if (this.view() !== next) return;
      const incoming = host.querySelector<HTMLElement>('.strip-window, .heads');
      if (!incoming) return;
      const after = incoming.getBoundingClientRect();
      const height = nav.getBoundingClientRect().height;
      const delta = scrollTop - scroll.getBoundingClientRect().top;
      const index = this.weekDays().findIndex(day => isSameDay(day, this.selected()));
      const timing = {
        duration: 520,
        easing: 'linear(0, .04, .16, .34, .54, .71, .83, .91, .956, .981, .994, 1)',
        fill: 'backwards' as const,
      };
      const play = (el: HTMLElement, frames: Keyframe[], delay = 0) => {
        const animation = el.animate(frames, { ...timing, delay });
        this.viewMotion.push(animation);
        return animation;
      };

      // Collapse the toolbar surface without moving its controls or reflowing the rows below.
      play(nav, [
        { height: navHeight + 'px', marginBottom: height - navHeight + 'px', justifyContent: 'flex-start' },
        { height: height + 'px', marginBottom: '0px', justifyContent: 'flex-start' },
      ]);
      const dy = before.top - after.top;
      Object.assign(outgoing.style, {
        position: 'absolute', top: before.top - nav.getBoundingClientRect().top + 'px',
        left: before.left - nav.getBoundingClientRect().left + 'px', width: before.width + 'px',
        zIndex: '2', pointerEvents: 'none',
      });
      nav.parentElement!.append(outgoing);
      this.outgoingRow = outgoing;
      play(outgoing, [
        { translate: '0 0', opacity: 1 },
        { opacity: 0, offset: .65 },
        { translate: '0 ' + -dy + 'px', opacity: 0 },
      ]).onfinish = () => outgoing.remove();
      play(incoming, [
        { translate: '0 ' + dy + 'px', opacity: 0 },
        { opacity: 1, offset: .68 },
        { translate: '0 0', opacity: 1 },
      ]);
      for (const el of host.querySelectorAll<HTMLElement>('.schedule-note, .lanes')) {
        play(el, [{ opacity: 0 }, { opacity: 1 }], 150);
      }

      // Keep the hour rail in place while the selected day expands into the available width.
      const cols = scroll.querySelectorAll<HTMLElement>('.grid > .page-track > .col');
      // A day that opens into a column a dentist grows from none of them.
      const split = next === 'day' && cols.length > 1;
      const focus = split || index < 0 ? undefined : cols[next === 'week' ? index : 0];
      if (focus) {
        const width = focus.parentElement!.clientWidth;
        const slot = width / 7;
        const start = next === 'week' ? width - 6 : slot;
        const end = next === 'week' ? slot : width;
        const direction = getComputedStyle(focus).direction === 'rtl' ? -1 : 1;
        const x = next === 'week' ? 0 : direction * index * slot;
        play(focus, [
          { flex: '0 0 ' + start + 'px', translate: x + 'px 0' },
          { flex: '0 0 ' + end + 'px', translate: '0 0' },
        ], 55);
      }
      for (const col of cols) {
        if (col !== focus) play(col, [{ opacity: 0 }, { opacity: 1 }], 80);
      }
      const margin = parseFloat(getComputedStyle(scroll).marginBlockStart);
      if (grid && gridInset) {
        play(grid, [
          { marginBlockStart: gridInset },
          { marginBlockStart: getComputedStyle(grid).marginBlockStart },
        ], 60);
      }
      play(scroll, [
        { marginBlockStart: margin + delta + 'px' },
        { marginBlockStart: margin + 'px' },
      ], 60);
      void Promise.allSettled(this.viewMotion.map(animation => animation.finished)).then(() => {
        if (this.outgoingRow === outgoing) this.clearViewMotion();
      });
    }, { injector: this.injector });
  }

  private readonly viewMotion: Animation[] = [];
  private outgoingRow?: HTMLElement;

  private clearViewMotion(): void {
    for (const animation of this.viewMotion.splice(0)) animation.cancel();
    this.outgoingRow?.remove();
    this.outgoingRow = undefined;
  }

  /** One dentist's column opened, or in the week their visits picked out; again, everyone's. */
  protected showDentist(id: string | null): void {
    this.hover.set(null);
    this.chosenDentist.update((chosen) => (chosen === id ? null : id));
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
    this.select(addDays(this.selected(), direction * (this.view() === 'week' ? 7 : 1)));
  }

  protected goToday(): void {
    this.scrolledToNow = false;
    this.select(new Date());
  }

  protected select(date: Date): void {
    const previous = this.selected();
    const changingWeek = !isSameDay(
      this.weekStart(),
      startOfWeek(date, { weekStartsOn: SATURDAY }),
    );
    const samePage = this.view() === 'week' ? !changingWeek : isSameDay(previous, date);
    this.cancelRange();
    this.hover.set(null);
    if (!samePage && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const direction = date > previous ? 1 : -1;
      this.slideIndicator(date, changingWeek ? direction : 0);
      this.slidePages(direction, changingWeek);
    }
    this.selected.set(date);
  }

  private slideIndicator(date: Date, weekDirection: number): void {
    const strip = this.host.nativeElement.querySelector<HTMLElement>('.nav > .strip-window > .strip');
    const marker = strip?.querySelector<HTMLElement>('.strip__indicator');
    if (!strip || !marker) return;
    const index = weekdayIndex(date);
    const target = strip.querySelectorAll<HTMLElement>(':scope > .strip__day')[index];
    if (!target) return;
    // Sample the current position even when a previous spring is still moving.
    const current = marker.getBoundingClientRect().left;
    const origin = weekDirection
      ? strip.parentElement!.getBoundingClientRect().left -
        weekDirection * strip.offsetWidth +
        this.weekOffset()
      : strip.getBoundingClientRect().left;
    const delta = current - origin - target.offsetLeft;
    const timing = weekDirection ? this.weekTiming() : dayMotion;
    // Interpolate the same displacement in RTL day slots, so even skipped days
    // pick up the foreground colour only while the marker passes over them.
    const viewport = strip.parentElement!;
    const pitch = (strip.offsetWidth + parseFloat(getComputedStyle(strip).columnGap)) / 7;
    viewport.getAnimations().filter(a => a.id === 'day-ink').forEach(a => a.cancel());
    viewport.animate(
      [{ '--pb-day-position': index - delta / pitch }, { '--pb-day-position': index }],
      { ...timing, id: 'day-ink' },
    );
    marker.getAnimations().forEach((animation) => animation.cancel());
    marker.animate(
      [{ transform: `translateX(${delta}px)` }, { transform: 'translateX(0)' }],
      timing,
    );
  }

  private swipe?: { x: number; y: number; id: number; time: number };
  private swipeOffset = 0;
  private weekTouch?: { x: number; y: number; track: HTMLElement | null; time: number };
  private readonly weekOffset = signal(0);
  protected readonly adjacentWeek = computed(() => {
    const dx = this.weekOffset();
    if (!dx) return null;
    const direction = Math.sign(dx);
    return {
      transform: `translateX(calc(${-100 * direction}% + ${dx}px))`,
      days: this.strip().map((day) => {
        const date = addDays(day.date, 7 * direction);
        return {
          key: day.key,
          weekday: day.weekday,
          dayNumber: formatPersianNumber(getDate(date)),
        };
      }),
    };
  });

  protected startWeekSwipe(event: PointerEvent): void {
    if (event.pointerType !== 'touch') return;
    if (!event.isPrimary) return this.cancelWeekSwipe();
    const track = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('.strip');
    this.weekTouch = { x: event.clientX, y: event.clientY, track, time: 0 };
  }

  protected moveWeekSwipe(event: PointerEvent): void {
    const start = this.weekTouch;
    if (!start?.track || event.pointerType !== 'touch') return;
    const dx = event.clientX - start.x;
    if (!this.weekOffset() && Math.abs(dx) < Math.max(6, Math.abs(event.clientY - start.y))) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (!start.time) start.time = performance.now();
    start.track.style.transform = `translateX(${dx}px)`;
    this.weekOffset.set(dx);
  }

  protected cancelWeekSwipe(): void {
    const track = this.weekTouch?.track;
    if (track && this.weekOffset()) {
      const transform = track.style.transform;
      track.style.transform = '';
      track.animate([{ transform }, { transform: 'translateX(0)' }], {
        duration: 340,
        easing: calendarSpring,
      });
    }
    this.weekTouch = undefined;
    this.weekOffset.set(0);
  }

  protected finishWeekSwipe(event: PointerEvent): void {
    const start = this.weekTouch;
    if (!start || event.pointerType !== 'touch') return;
    const dx = event.clientX - start.x;
    if (Math.abs(dx) < Math.max(32, Math.abs(event.clientY - start.y) * 1.5))
      return this.cancelWeekSwipe();
    this.select(addDays(this.selected(), dx > 0 ? 7 : -7));
    this.weekOffset.set(0);
    this.weekTouch = undefined;
  }

  protected startSwipe(event: PointerEvent): void {
    if (event.pointerType !== 'touch') return;
    this.swipe = event.isPrimary
      ? { x: event.clientX, y: event.clientY, id: event.pointerId, time: event.timeStamp }
      : undefined;
    if (!event.isPrimary) {
      this.touchHold?.abort();
      this.resetSwipe();
    }
  }

  protected moveSwipe(event: PointerEvent): void {
    const start = this.swipe;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    if (!this.swipeOffset && Math.abs(dx) < Math.max(8, Math.abs(event.clientY - start.y) * 1.5))
      return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    this.swipeOffset = dx;
    for (const track of this.host.nativeElement.querySelectorAll<HTMLElement>('.agenda > .grid')) {
      track.style.transform = `translateX(${dx}px)`;
    }
  }

  protected resetSwipe(): void {
    this.swipe = undefined;
    if (!this.swipeOffset) return;
    for (const track of this.host.nativeElement.querySelectorAll<HTMLElement>('.agenda > .grid')) {
      const transform = track.style.transform;
      track.style.transform = '';
      track.animate([{ transform }, { transform: 'translateX(0)' }], {
        duration: 620,
        easing: calendarSpring,
      });
    }
    this.swipeOffset = 0;
  }

  protected endSwipe(event: PointerEvent): void {
    const start = this.swipe;
    this.swipe = undefined;
    if (start?.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const velocity = Math.abs(dx) / Math.max(1, event.timeStamp - start.time);
    const threshold = velocity > 0.45 ? 32 : (event.currentTarget as HTMLElement).clientWidth / 4;
    if (Math.abs(dx) < Math.max(threshold, Math.abs(event.clientY - start.y) * 1.5)) {
      this.resetSwipe();
      return;
    }
    this.ignoreClick = true;
    this.shift(dx > 0 ? 1 : -1);
    this.swipeOffset = 0;
  }

  // When the user pulls the timetable across a week boundary it leads instead.
  private weekTiming(): KeyframeAnimationOptions {
    return {
      ...weekMotion,
      duration: this.weekOffset() ? 400 : weekMotion.duration,
      delay: this.swipeOffset ? 4 * frameMs : 0,
      fill: 'backwards',
    };
  }

  /** Keep the outgoing view inert until the spring settles. */
  private slidePages(direction: number, changingWeek: boolean): void {
    const host = this.host.nativeElement;
    const pulledFor = this.weekTouch?.time ? performance.now() - this.weekTouch.time : 0;
    const delay = changingWeek && !this.swipeOffset ? Math.max(0, followDelay - pulledFor) : 0;
    const tracks = changingWeek
      ? '.strip-window > .strip:not(.adjacent), .heads > .page-track, .agenda > .grid'
      : '.agenda > .grid';
    for (const track of host.querySelectorAll<HTMLElement>(tracks)) {
      const lower = track.classList.contains('grid');
      const offset = lower ? this.swipeOffset : this.weekOffset();
      const timing: KeyframeAnimationOptions = lower
        ? {
            ...dayMotion,
            delay,
            fill: 'backwards',
          }
        : this.weekTiming();
      const active = track.getAnimations();
      const previous = track.querySelector<HTMLElement>(':scope > .previous-page');
      const interrupted = previous && active.length ? getComputedStyle(track).transform : null;
      const old = track.cloneNode(true) as HTMLElement;
      active.forEach((animation) => animation.cancel());
      track.style.transform = '';
      previous?.remove();
      old.style.transform = interrupted ?? '';
      old.inert = true;
      old.classList.add('previous-page');
      if (!lower) old.style.setProperty('--week-shift', String(direction * 7));
      old.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
      old.querySelectorAll('.ghost, .strip__indicator').forEach((node) => node.remove());
      track.append(old);
      const slide = track.animate(
        [
          { transform: `translateX(calc(${-100 * direction}% + ${offset}px))` },
          { transform: 'translateX(0)' },
        ],
        timing,
      );
      old.style.left = `${100 * direction}%`;
      const clear = () => old.remove();
      slide.onfinish = slide.oncancel = clear;
    }
  }

  private readonly pickMenu = viewChild<MatMenu>('pickMenu');

  /** A day picked on the calendar: go there, and put the calendar away. */
  protected pickDay(date: Date): void {
    this.select(date);
    this.pickMenu()?.closed.emit('click');
  }

  /** A week column's head opens that day. */
  protected openDay(date: Date): void {
    this.selected.set(date);
    this.setView('day');
  }

  protected beginRange(event: PointerEvent, col: Column): void {
    if (!event.isPrimary || event.button !== 0) return;
    this.ignoreClick = false;
    const minutes = this.minutesAt(event);
    this.pressedMinute = minutes;
    const target = event.currentTarget as HTMLElement;
    if (event.pointerType === 'touch') {
      // A quick vertical gesture still scrolls. Hold first to reserve a range.
      this.touchHold?.abort();
      const hold = new AbortController();
      this.touchHold = hold;
      const timer = window.setTimeout(() => {
        this.swipe = undefined;
        this.rangeStart = { id: event.pointerId, y: event.clientY, col: col.id, minutes };
        this.hover.set({ col: col.id, ...bookingRange(minutes, minutes, this.hours()) });
      }, 360);
      hold.signal.addEventListener('abort', () => clearTimeout(timer));
      target.addEventListener(
        'touchmove',
        (move) => {
          if (this.rangeStart && move.cancelable) move.preventDefault();
        },
        { passive: false, signal: hold.signal },
      );
      return;
    }
    this.rangeStart = { id: event.pointerId, y: event.clientY, col: col.id, minutes };
    this.hover.set({ col: col.id, minutes });
    target.setPointerCapture(event.pointerId);
  }

  protected cancelRange(): void {
    this.touchHold?.abort();
    if (!this.rangeStart) return;
    this.ignoreClick = true;
    this.rangeStart = undefined;
    this.hover.set(null);
  }

  protected finishRange(event: PointerEvent, col: Column): void {
    this.touchHold?.abort();
    if (this.rangeStart?.id !== event.pointerId) return;
    this.onPointer(event, col);
    const range = this.hover();
    this.rangeStart = undefined;
    if (!range?.duration) return;
    this.ignoreClick = true;
    this.hover.set(null);
    this.bookFromGrid(event, col, range.minutes, range.duration);
  }

  protected onPointer(event: PointerEvent, col: Column): void {
    if (this.drag()) return;
    const start = this.rangeStart;
    if (event.pointerType === 'touch' && !start) {
      if (
        this.swipe &&
        Math.hypot(event.clientX - this.swipe.x, event.clientY - this.swipe.y) > DRAG_SLACK
      ) {
        this.touchHold?.abort();
      }
      return;
    }
    if (start) {
      if (start.id !== event.pointerId) return;
      if (!this.hover()?.duration && Math.abs(event.clientY - start.y) < DRAG_SLACK) return;
      const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
      const cursor = this.hours().start + Math.max(0, event.clientY - rect.top) / PPM;
      const range = bookingRange(start.minutes, cursor, this.hours());
      this.hover.set({ col: start.col, ...range });
      return;
    }
    const minutes = this.minutesAt(event);
    const current = this.hover();
    if (current?.col !== col.id || current.minutes !== minutes) {
      this.hover.set({ col: col.id, minutes });
    }
  }

  /** A free hour tapped: book it. */
  protected onGridClick(event: MouseEvent, col: Column): void {
    if (this.ignoreClick && event.detail) return;
    const minutes = this.pressedMinute ?? this.minutesAt(event);
    this.pressedMinute = undefined;
    this.hover.set(null);
    this.bookFromGrid(event, col, minutes);
  }

  /** With the dentist whose column it is, or whose visits are picked out in the week. */
  private bookFromGrid(event: MouseEvent, col: Column, start: number, minutes?: number): void {
    const dentistId = col.lane ? col.lane.dentist?.id : this.focus()?.id;
    this.booking
      .book(
        { day: col.key, time: minutesToClock(start), minutes, dentistId },
        event.currentTarget as HTMLElement,
      )
      .subscribe();
  }

  protected newAppointment(): void {
    this.booking.book({ day: keyOf(this.selected()), dentistId: this.focus()?.id }).subscribe();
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
   * the quarter hour it lies over, and with the dentist whose column that is;
   * Escape leaves it where it was. A finger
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
        const over = this.landingAt(e, held, a);
        if (over) this.drag.set(over);
      });

    end.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((dropped) => {
      const to = this.drag();
      if (!to) return;
      const { key: day, dentistId } = to;
      const time = minutesToClock(to.minutes);
      const stays = day === a.day && time === a.time && dentistId === (a.dentist?.id ?? null);
      if (!dropped || stays) {
        this.drag.set(null);
        return;
      }
      // Shown in its new place at once; the reload every write brings confirms it.
      this.booking
        .move(a, { day, time, dentistId }, (restored) => this.restoreVisit(restored))
        .pipe(finalize(() => this.drag.set(null)))
        .subscribe((saved) =>
          this.shown.update((range) => ({
            ...range,
            appointments: range.appointments.map((o) => (o.id === saved.id ? saved : o)),
          })),
        );
    });
  }

  /** Measure across columns too: a week move can recreate the button in another day. */
  private restoreVisit(restored: Appointment): void {
    if (this.destroyRef.destroyed) return;
    const host = this.host.nativeElement;
    const card = () => host.querySelector<HTMLElement>(
      `.agenda > .grid > .page-track > .col > .appt[data-visit-id="${CSS.escape(restored.id)}"]`,
    );
    const from = card()?.getBoundingClientRect();
    this.shown.update(range => ({
      ...range,
      appointments: range.appointments.map(a => a.id === restored.id ? restored : a),
    }));
    if (!from || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    afterNextRender(() => {
      const el = card();
      if (!el) return;
      el.classList.remove('appt--in');
      const to = el.getBoundingClientRect();
      if (!to.width || !to.height) return;
      el.animate([
        {
          translate: `${from.left - to.left}px ${from.top - to.top}px`,
          scale: `${from.width / to.width} ${from.height / to.height}`,
          transformOrigin: 'top left',
          zIndex: 3,
        },
        { translate: '0 0', scale: '1', transformOrigin: 'top left', zIndex: 3 },
      ], dayMotion);
    }, { injector: this.injector });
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

  /**
   * The day, dentist and quarter hour under the pointer, for a visit held
   * `held` pixels below its top; `null` off the book, or over a dentist who
   * takes no new visits.
   */
  private landingAt(event: PointerEvent, held: number, a: Appointment): Drag | null {
    const bodies = [
      ...this.host.nativeElement.querySelectorAll('.agenda > .grid > .page-track > .col'),
    ].map((el) => el.getBoundingClientRect());
    const i = bodies.findIndex((r) => event.clientX >= r.left && event.clientX < r.right);
    const col = this.columns()[i];
    if (!col) return null;
    const dentistId = (col.lane ? col.lane.dentist : a.dentist)?.id ?? null;
    if (col.lane && !col.lane.bookable && dentistId !== a.dentist?.id) return null;
    const minutes = this.hours().start + (event.clientY - held - bodies[i].top) / PPM;
    return {
      a,
      col: col.id,
      key: col.key,
      dentistId,
      minutes: landingStart(minutes, a.minutes, this.hours()),
    };
  }

  /** What a head says: of a dentist today, busy or free and until when; otherwise how many visits. */
  private laneHead(
    id: string,
    visits: readonly Appointment[],
  ): Pick<Lane, 'free' | 'status' | 'brief'> {
    // Not «no visits» of a week still on its way.
    if (!this.upToDate()) return { free: false, status: '', brief: '' };
    if (!visits.length) {
      // Today as well: they may not be in, and that is not «free».
      return { free: false, status: this.i18n.instant('appointments.noVisits'), brief: '' };
    }
    if (id === NOBODY || !this.showingToday() || this.nowTop() === null) {
      const count = formatPersianNumber(visits.length);
      const status = this.i18n.instant('appointments.visitCount', { count });
      return { free: false, status, brief: status };
    }
    const { busy, until } = standing(
      visits
        // One who did not come left the dentist free.
        .filter((a) => a.status !== 'missed')
        .map((a) => ({ start: clockToMinutes(a.time), end: clockToMinutes(a.time) + a.minutes })),
      this.nowMinutes(),
    );
    const freeNow = this.i18n.instant('appointments.freeNow');
    if (until === null) return { free: true, status: freeNow, brief: freeNow };
    const time = formatPersianNumber(minutesToClock(until));
    return {
      free: !busy,
      status: busy
        ? this.i18n.instant('appointments.busyUntil', { time })
        : this.i18n.instant('appointments.freeUntil', { time }),
      brief: busy ? this.i18n.instant('appointments.until', { time }) : freeNow,
    };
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
