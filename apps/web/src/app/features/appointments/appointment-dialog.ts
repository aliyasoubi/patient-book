import { ScrollEdges } from '../../shared/ui/scroll-edges';
import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
  type Signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { DateAdapter } from '@angular/material/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { isSameDay } from 'date-fns-jalali';
import {
  Subscription,
  catchError,
  debounceTime,
  distinctUntilChanged,
  map,
  of,
  switchMap,
} from 'rxjs';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { isHandledByCaller } from '../../core/interceptors/error.interceptor';
import { jalaliInWords } from '../../core/jalali/jalali-words';
import type { LabWorkType, SurgeryKind } from '../../core/models/common.model';
import { dropPickOnRetype } from '../../shared/form-sync';
import { formatPersianNumber } from '../../shared/pipes/persian-number.pipe';
import { PhonePipe } from '../../shared/pipes/phone.pipe';
import {
  PbBanner,
  PbButton,
  PbDateField,
  PbFilterChips,
  PbIcon,
  PbIconButton,
  PbSegmentedButton,
  PbTextField,
} from '../../shared/ui';
import type { FilterChipOption, SegmentOption, TextFieldOption } from '../../shared/ui';
import { markSubmitted } from '../../shared/ui/form-submitted';
import { PatientsService } from '../patients/data/patients.service';
import type { PatientSuggestion } from '../patients/data/patient.model';
import { followUpPurpose, labPurpose, type Purpose } from './appointment-labels';
import type { Appointment, AppointmentInput, AppointmentLinks } from './data/appointment.model';
import { AppointmentService } from './data/appointment.service';
import { AppointmentSetupService } from './data/appointment-setup.service';
import {
  DEFAULT_DURATION,
  DURATIONS,
  clockToMinutes,
  fitOf,
  minutesToClock,
  slotsFor,
  type Room,
  type Slot,
} from './schedule-layout';

export interface AppointmentDialogData {
  /** Change this booking. */
  appointmentId?: string;
  /** A new booking's day, Jalali `yyyy/MM/dd`, and hour, `HH:mm`, when picked on the grid. */
  day?: string;
  time?: string;
  minutes?: number;
  /** Booked for this file, which the form then does not change. */
  patient?: { id: string; fileNo: string; fullName: string; mobile?: string | null } | null;
  /** The name to book under when there is no file. */
  recordedName?: string;
  /** Booked as this lab fitting or follow-up, fixed by where the form was opened. */
  labCase?: { id: string; labName?: string | null; workTypes?: LabWorkType[] };
  followUp?: { id: string; kind: SurgeryKind };
  /** The call that booked it, written down with the booking or not at all. */
  contact?: { version: number; note: string | null };
  /** The dentist whose visits the book was showing when the form was opened. */
  dentistId?: string | null;
  /** Offer «booked, no day yet»: the follow-up list books with or without one. */
  allowNoDay?: boolean;
}

export type AppointmentDialogResult =
  | { kind: 'saved'; appointment: Appointment; before: Appointment | null }
  | { kind: 'noDay' };

interface LinkedPatient {
  id: string;
  fileNo: string;
  fullName: string;
  mobile?: string | null;
}

interface Booked {
  id: string;
  start: number;
  end: number;
  name: string;
  dentistId: string | null;
  patientId: string | null;
}

/** The common reasons, one tap each; anything else is typed. Literal keys for the i18n check. */
const REASON_KEYS = [
  'appointmentReason.checkup',
  'appointmentReason.scaling',
  'appointmentReason.filling',
  'appointmentReason.rootCanal',
  'appointmentReason.extraction',
  'appointmentReason.consult',
] as const;

/** Names a warning lists before it counts the rest. */
const NAMES_SHOWN = 3;

/**
 * Booking a visit, or moving one: who, what for, with which dentist, which
 * day, how long and at what hour.
 *
 * Someone who has never been here needs no file to be booked: a name typed
 * that is no file's is offered as a first visit, with a mobile beside it.
 * Their file is made from the visit once they come.
 *
 * The hour is picked from the day's quarter hours, laid out as a grid of
 * hours by quarters. A start with no dental unit free is marked, and picking
 * it names who has them; one while the dentist has another visit is marked
 * more lightly. Staff may squeeze a visit in on purpose, so both are said,
 * never refused.
 *
 * With two or more dentists working here, the form asks who the visit is
 * with, and offers whoever the patient saw last.
 *
 * For a patient with a file, their lab work back at the clinic and their
 * open follow-ups are offered as what the visit is for: booked as one, the
 * lab board or the follow-up list moves with it. The form saves itself and
 * closes with the saved booking; a refusal stays on the form, said above
 * its buttons.
 */
@Component({
  selector: 'pb-appointment-dialog',
  standalone: true,
  imports: [ScrollEdges,
    ReactiveFormsModule,
    MatDialogModule,
    TranslatePipe,
    PhonePipe,
    PbBanner,
    PbButton,
    PbDateField,
    PbFilterChips,
    PbIcon,
    PbIconButton,
    PbSegmentedButton,
    PbTextField,
  ],
  templateUrl: './appointment-dialog.html',
  styleUrl: './appointment-dialog.scss',
})
export class AppointmentDialog {
  protected readonly ref =
    inject<MatDialogRef<AppointmentDialog, AppointmentDialogResult | undefined>>(MatDialogRef);
  protected readonly data = inject<AppointmentDialogData>(MAT_DIALOG_DATA);
  private readonly appointments = inject(AppointmentService);
  private readonly setup = inject(AppointmentSetupService);
  private readonly patients = inject(PatientsService);
  private readonly dateAdapter = inject<DateAdapter<Date>>(DateAdapter);
  private readonly i18n = inject(TranslateService);
  private readonly errors = inject(ApiErrorTranslator);
  private readonly injector = inject(Injector);
  private readonly slotList = viewChild<ElementRef<HTMLElement>>('slotList');

  protected readonly form = inject(FormBuilder).nonNullable.group({
    name: [this.data.patient?.fullName ?? this.data.recordedName ?? ''],
    mobile: [''],
    day: [this.parseDay(this.data.day) ?? this.dateAdapter.today()] as [Date | null],
    reason: [''],
  });

  /** The booking being changed, once loaded; `null` for a new one. */
  protected readonly original = signal<Appointment | null>(null);
  protected readonly loadingOriginal = signal(!!this.data.appointmentId);
  protected readonly editing = !!this.data.appointmentId;

  protected readonly minutes = signal<number>(this.data.minutes ?? DEFAULT_DURATION);
  protected readonly time = signal<number | null>(
    this.data.time ? clockToMinutes(this.data.time) : null,
  );
  /** Pressed save without an hour: the grid says so. */
  protected readonly timeMissing = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  // -- Who ------------------------------------------------------------------

  protected readonly linkedPatient = signal<LinkedPatient | null>(this.data.patient ?? null);
  /** Opened for a file, a lab case or a follow-up: who it is for is already settled. */
  protected readonly whoLocked = signal(
    !!this.data.patient || !!this.data.labCase || !!this.data.followUp,
  );

  /** The files a typed name may be, and the name they were found for. */
  private readonly search: Signal<{ q: string; found: PatientSuggestion[] }> = toSignal(
    this.form.controls.name.valueChanges.pipe(
      debounceTime(250),
      map((v) => v.trim()),
      distinctUntilChanged(),
      switchMap((q) => {
        const current = this.search();
        if (current.found.some((p) => p.id === q)) return of(current);
        if (q.length < 2 || this.whoLocked()) return of({ q, found: [] });
        return this.patients.suggest(q).pipe(
          map((found) => ({ q, found })),
          // Nobody looked: that is not «no such file», so no name is given for it.
          catchError(() => of({ q: '', found: [] })),
        );
      }),
    ),
    { initialValue: { q: '', found: [] } },
  );
  private readonly patientMatches = computed(() => this.search().found);

  /** The name as it stands in the field, when it could be someone without a file. */
  private readonly newName = signal('');
  /** Offered as a first visit, and taken. */
  private readonly firstVisitSaid = signal(false);

  /** Booked under a name alone: said so, or no file goes by it. */
  protected readonly firstVisit = computed(() => {
    const name = this.newName();
    if (!name || this.linkedPatient() || this.whoLocked()) return false;
    const { q, found } = this.search();
    return this.firstVisitSaid() || (q === name && !found.length);
  });

  protected readonly patientOptions = computed<TextFieldOption[]>(() => {
    this.i18n.currentLang();
    const options: TextFieldOption[] = this.patientMatches().map((p) => ({
      value: p.id,
      label: p.fullName || this.i18n.instant('patient.unnamed'),
      meta: this.i18n.instant('labs.patientFile', { fileNo: p.fileNo }),
    }));
    const name = this.newName();
    if (name && !this.linkedPatient()) {
      options.push({
        id: 'first-visit',
        value: name,
        label: name,
        meta: this.i18n.instant('appointments.firstVisitOption'),
      });
    }
    return options;
  });

  protected readonly initial = computed(() =>
    (this.linkedPatient()?.fullName || this.form.controls.name.value || '').trim().charAt(0),
  );

  // -- What for -------------------------------------------------------------

  /** Fixed by where the form was opened, or by the booking being changed. */
  protected readonly fixedPurpose = signal<Purpose | null>(this.purposeFromData());
  private readonly links = signal<AppointmentLinks | null>(null);
  /** `visit`, `lab:<id>` or `followUp:<id>`. */
  protected readonly purpose = signal('visit');

  protected readonly purposeOptions = computed<FilterChipOption[]>(() => {
    this.i18n.currentLang();
    const links = this.links();
    if (!links || (!links.labCases.length && !links.followUps.length)) return [];
    return [
      { value: 'visit', label: this.i18n.instant('appointments.forVisit'), icon: 'event' },
      ...links.labCases.map((c) => ({
        value: `lab:${c.id}`,
        label: labPurpose(c, this.i18n).label,
        icon: 'dental-lab',
      })),
      ...links.followUps.map((f) => ({
        value: `followUp:${f.id}`,
        label: this.followUpLabel(f, links.followUps.length > 1),
        icon: 'calendar-check',
      })),
    ];
  });

  // -- With whom ------------------------------------------------------------

  protected readonly dentistId = signal<string | null>(this.data.dentistId ?? null);
  /** Said by staff, or by the page the form was opened from: the patient's last visit is not asked. */
  private dentistSaid = this.editing || !!this.data.dentistId;

  /** Nothing to ask where one dentist works — unless this visit already names one. */
  protected readonly dentistOptions = computed<FilterChipOption[]>(() => {
    const own = this.original()?.dentist;
    const offered = this.setup.dentists().filter((d) => d.isActive || d.id === own?.id);
    return offered.length > 1 || own
      ? offered.map((d) => ({ value: d.id, label: d.name, color: this.setup.colorOf(d.id) }))
      : [];
  });

  private readonly room = computed<Room>(() => ({
    units: this.setup.units(),
    dentistId: this.dentistOptions().length ? this.dentistId() : null,
    patientId: this.linkedPatient()?.id ?? null,
  }));

  // -- When -----------------------------------------------------------------

  private readonly day = toSignal(this.form.controls.day.valueChanges, {
    initialValue: this.form.controls.day.value,
  });
  /** Only the last day, or file, asked for counts: an earlier answer coming late is dropped. */
  private dayRequest?: Subscription;
  private linksRequest?: Subscription;
  /** The day's other bookings, which the hours are judged against. */
  private readonly booked = signal<Booked[]>([]);
  protected readonly loadingDay = signal(false);

  protected readonly durations = computed<SegmentOption[]>(() => {
    this.i18n.currentLang();
    const values = new Set<number>([...DURATIONS, this.minutes()]);
    return [...values]
      .sort((a, b) => a - b)
      .map((m) => ({
        value: String(m),
        label: this.lengthLabel(m),
      }));
  });

  private readonly isToday = computed(() => {
    const day = this.day();
    return !!day && isSameDay(day, new Date());
  });

  protected readonly hours = computed(() => {
    const now = new Date();
    const slots = slotsFor(
      this.booked(),
      this.minutes(),
      this.isToday() ? now.getHours() * 60 + now.getMinutes() : null,
      this.room(),
    );
    const rows: { hour: string; slots: typeof slots }[] = [];
    for (const slot of slots) {
      const hour = formatPersianNumber(Math.floor(slot.minutes / 60));
      const row = rows.at(-1);
      if (row?.hour === hour) row.slots.push(slot);
      else rows.push({ hour, slots: [slot] });
    }
    return rows;
  });

  /** What to say of the hour picked: its patient booked then already, no unit free, or its dentist busy. */
  protected readonly warning = computed<{ text: string; light: boolean } | null>(() => {
    this.i18n.currentLang();
    const start = this.time();
    if (start === null) return null;
    const room = this.room();
    const { full, sameDentist, samePatient } = fitOf(this.booked(), start, this.minutes(), room);
    if (samePatient.length) {
      return {
        light: false,
        text: this.i18n.instant('appointments.patientClash', {
          from: formatPersianNumber(minutesToClock(samePatient[0].start)),
          to: formatPersianNumber(minutesToClock(samePatient[0].end)),
        }),
      };
    }
    if (full.length) {
      const names = this.namesOf(full);
      return {
        light: false,
        text:
          room.units === 1
            ? this.i18n.instant('appointments.clash', { names })
            : this.i18n.instant('appointments.unitsFull', {
                units: formatPersianNumber(room.units),
                names,
              }),
      };
    }
    if (!sameDentist.length) return null;
    return {
      light: true,
      text: this.i18n.instant('appointments.dentistClash', {
        dentist: this.dentistOptions().find((d) => d.value === room.dentistId)?.label ?? '',
        names: this.namesOf(sameDentist),
      }),
    };
  });

  protected readonly summary = computed(() => {
    const start = this.time();
    if (start === null) return '';
    return this.i18n.instant('appointments.fromTo', {
      from: formatPersianNumber(minutesToClock(start)),
      to: formatPersianNumber(minutesToClock(start + this.minutes())),
    });
  });

  protected readonly reasonOptions: TextFieldOption[] = REASON_KEYS.map((key) => {
    const label = this.i18n.instant(key);
    return { value: label, label };
  });

  protected readonly faNum = formatPersianNumber;

  constructor() {
    dropPickOnRetype(this.form.controls.name, this.linkedPatient, () =>
      this.linkedPatient.set(null),
    );
    this.form.controls.name.valueChanges.pipe(takeUntilDestroyed()).subscribe((typed) => {
      if (typed.trim() !== this.newName()) this.nameTyped(typed);
    });

    this.setup.load();

    // A file picked: what the visit could be for comes with it, and whom they saw last.
    effect(() => {
      const patient = this.linkedPatient();
      untracked(() => {
        this.linksRequest?.unsubscribe();
        this.links.set(null);
        if (!patient || this.fixedPurpose()) this.purpose.set('visit');
        if (!this.dentistSaid) this.dentistId.set(null);
        if (!patient) return;
        this.linksRequest = this.appointments.links(patient.id).subscribe({
          next: (links) => {
            if (!this.dentistSaid) this.dentistId.set(links.lastDentistId);
            if (!this.fixedPurpose()) this.links.set(links);
          },
          error: () => undefined,
        });
      });
    });

    // Until an hour is picked, the grid keeps to the first one that suits.
    effect(() => {
      this.room();
      untracked(() => {
        if (this.time() === null) this.revealPicked();
      });
    });

    effect(() => {
      const day = this.day();
      untracked(() => this.loadDay(day));
    });

    if (this.data.appointmentId) this.load(this.data.appointmentId);
  }

  protected onPatientSelected(option: TextFieldOption): void {
    const match = this.patientMatches().find((p) => p.id === option.value);
    if (!match) {
      this.firstVisitSaid.set(true);
      return;
    }
    this.linkedPatient.set(match);
    this.form.controls.name.setValue(match.fullName, { emitEvent: false });
    this.nameTyped(match.fullName);
    this.form.controls.name.markAsDirty();
  }

  protected unlink(): void {
    this.linkedPatient.set(null);
  }

  /** A number typed looks for a file by its number or mobile: nobody's name. */
  private nameTyped(typed: string): void {
    const name = typed.trim();
    this.newName.set(name.length > 1 && /\p{L}/u.test(name) ? name : '');
    this.firstVisitSaid.set(false);
  }

  protected setMinutes(value: string): void {
    this.minutes.set(Number(value));
  }

  protected pick(minutes: number): void {
    this.time.set(minutes);
    this.timeMissing.set(false);
  }

  /** Inside the visit as it stands, from the hour picked to its end. */
  protected covered(minutes: number): boolean {
    const start = this.time();
    return start !== null && minutes > start && minutes < start + this.minutes();
  }

  protected setPurpose(value: string | undefined): void {
    this.purpose.set(value ?? 'visit');
  }

  /** Tapped again, the dentist picked is let go: not every booking knows yet. */
  protected setDentist(id: string | undefined): void {
    this.dentistSaid = true;
    this.dentistId.set(id ?? null);
  }

  protected slotLabel(slot: Slot): string {
    const time = formatPersianNumber(slot.time);
    if (slot.patientBusy) return this.i18n.instant('appointments.slotPatientBusy', { time });
    if (slot.busy) return this.i18n.instant('appointments.slotBusy', { time });
    return slot.dentistBusy ? this.i18n.instant('appointments.slotDentistBusy', { time }) : time;
  }

  protected noDay(): void {
    this.ref.close({ kind: 'noDay' });
  }

  protected submit(): void {
    const { name, mobile, day, reason } = this.form.getRawValue();
    const patient = this.linkedPatient();
    const start = this.time();
    const nameMissing = !patient && !this.whoLocked() && !name.trim();
    if (nameMissing) this.form.controls.name.setErrors({ required: true });
    if (start === null) this.timeMissing.set(true);
    if (this.form.invalid || !day || start === null || nameMissing) {
      markSubmitted(this.form);
      return;
    }

    const [kind, id] = this.purpose().split(':');
    const body: AppointmentInput = {
      day: this.dateAdapter.toIso8601(day),
      time: minutesToClock(start),
      minutes: this.minutes(),
      reason: reason.trim(),
      patientId: patient?.id ?? null,
      // Left out when empty: a file, lab case or follow-up names them.
      recordedName: name.trim() || undefined,
      // A file has its own number; this one is for someone without one.
      ...(patient ? {} : { mobile: mobile.trim() || null }),
      ...(this.data.labCase ? { labCaseId: this.data.labCase.id } : {}),
      ...(this.data.followUp ? { surgeryId: this.data.followUp.id } : {}),
      ...(this.data.contact
        ? { contactVersion: this.data.contact.version, contactNote: this.data.contact.note }
        : {}),
      ...(kind === 'lab' ? { labCaseId: id } : {}),
      ...(kind === 'followUp' ? { surgeryId: id } : {}),
      // Not asked, not said: the visit keeps whoever it is with.
      ...(this.dentistOptions().length ? { dentistId: this.dentistId() } : {}),
    };

    this.saving.set(true);
    this.error.set(null);
    const original = this.original();
    const request = original
      ? this.appointments.update(original.id, { ...body, expectedVersion: original.version })
      : this.appointments.create(body);
    request.subscribe({
      next: (appointment) =>
        this.ref.close({ kind: 'saved', appointment, before: original }),
      error: (error: unknown) => {
        this.saving.set(false);
        // Other failures the interceptor has already said.
        if (isHandledByCaller(error)) this.error.set(this.errors.translate(error));
      },
    });
  }

  private load(id: string): void {
    this.appointments.get(id).subscribe({
      next: (a) => {
        this.original.set(a);
        this.dentistId.set(a.dentist?.id ?? null);
        this.loadingOriginal.set(false);
        this.minutes.set(a.minutes);
        this.time.set(clockToMinutes(a.time));
        this.form.patchValue({
          name: a.recordedName,
          mobile: a.patient ? '' : (a.mobile ?? ''),
          day: this.parseDay(a.day),
          reason: a.reason,
        });
        this.linkedPatient.set(a.patient ? { ...a.patient, mobile: a.mobile } : null);
        if (a.labCase) {
          this.fixedPurpose.set(labPurpose(a.labCase, this.i18n));
          this.whoLocked.set(true);
        } else if (a.followUp) {
          this.fixedPurpose.set(followUpPurpose(a.followUp.kind, this.i18n));
          this.whoLocked.set(true);
        }
      },
      error: (error: unknown) => {
        this.loadingOriginal.set(false);
        this.error.set(this.errors.translate(error));
      },
    });
  }

  private loadDay(day: Date | null): void {
    this.dayRequest?.unsubscribe();
    this.booked.set([]);
    if (!day) return;
    const key = this.dateAdapter.toIso8601(day);
    const own = this.data.appointmentId;
    this.loadingDay.set(true);
    this.dayRequest = this.appointments.range(key, key).subscribe({
      next: ({ appointments }) => {
        this.loadingDay.set(false);
        this.booked.set(
          appointments
            // One who did not come left the unit free.
            .filter((a) => a.id !== own && (a.status === 'booked' || a.status === 'arrived'))
            .map((a) => ({
              id: a.id,
              start: clockToMinutes(a.time),
              end: clockToMinutes(a.time) + a.minutes,
              name: a.recordedName,
              dentistId: a.dentist?.id ?? null,
              patientId: a.patient?.id ?? null,
            })),
        );
        this.revealPicked();
      },
      error: () => this.loadingDay.set(false),
    });
  }

  /** The picked hour, or else the first one free, in view in the hour grid. */
  private revealPicked(): void {
    afterNextRender(
      () => {
        const list = this.slotList()?.nativeElement;
        const target =
          list?.querySelector<HTMLElement>('.slot.is-picked') ??
          list?.querySelector<HTMLElement>('.slot:not(.is-past, .is-busy, .is-dentist-busy)');
        if (list && target) {
          const row = target.closest<HTMLElement>('.hour') ?? target;
          list.scrollTop = Math.max(0, row.offsetTop - list.offsetTop - 8);
        }
      },
      { injector: this.injector },
    );
  }

  private namesOf(visits: readonly Booked[]): string {
    const names = visits
      .slice(0, NAMES_SHOWN)
      .map((b) => `${b.name} (${formatPersianNumber(minutesToClock(b.start))})`)
      .join(this.i18n.instant('list.separator'));
    const more = visits.length - NAMES_SHOWN;
    return more > 0
      ? this.i18n.instant('appointments.andMore', { names, count: formatPersianNumber(more) })
      : names;
  }

  /** In hours: «نیم», «۱», «۱٫۵». A length off the half hour, kept from an older visit, as «۰:۴۵». */
  private lengthLabel(minutes: number): string {
    if (minutes === 30) return this.i18n.instant('appointments.halfHour');
    if (minutes % 30) return formatPersianNumber(minutesToClock(minutes).replace(/^0/, ''));
    return (minutes / 60).toLocaleString('fa-IR');
  }

  /** With another follow-up beside it, the day it is due tells them apart. */
  private followUpLabel(f: AppointmentLinks['followUps'][number], dated: boolean): string {
    const { label } = followUpPurpose(f.kind, this.i18n);
    const due = dated ? this.parseDay(f.followUpDate) : null;
    return due ? `${label} · ${jalaliInWords(due, this.i18n, { weekday: false })}` : label;
  }

  private purposeFromData(): Purpose | null {
    if (this.data.labCase) return labPurpose(this.data.labCase, this.i18n);
    if (this.data.followUp) return followUpPurpose(this.data.followUp.kind, this.i18n);
    return null;
  }

  private parseDay(day: string | undefined | null): Date | null {
    return day ? this.dateAdapter.parse(day, 'yyyy/MM/dd') : null;
  }
}
