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
import { toSignal } from '@angular/core/rxjs-interop';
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
import {
  DEFAULT_DURATION,
  DURATIONS,
  clashes,
  clockToMinutes,
  minutesToClock,
  slotsFor,
} from './schedule-layout';

export interface AppointmentDialogData {
  /** Change this booking. */
  appointmentId?: string;
  /** A new booking's day, Jalali `yyyy/MM/dd`, and hour, `HH:mm`, when picked on the grid. */
  day?: string;
  time?: string;
  /** Booked for this file, which the form then does not change. */
  patient?: { id: string; fileNo: string; fullName: string; mobile?: string | null } | null;
  /** The name to book under when there is no file. */
  recordedName?: string;
  /** Booked as this lab fitting or follow-up, fixed by where the form was opened. */
  labCase?: { id: string; labName?: string | null; workTypes?: LabWorkType[] };
  followUp?: { id: string; kind: SurgeryKind };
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

/**
 * Booking a visit, or moving one: who, what for, which day, how long and at
 * what hour.
 *
 * The hour is picked from the day's quarter hours, laid out as a grid of
 * hours by quarters. A start that would run into another booking is marked,
 * and picking it names the booking — the book is one dentist's, but staff
 * may squeeze a short visit in on purpose, so it is said, not refused.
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
  imports: [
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

  protected readonly minutes = signal<number>(DEFAULT_DURATION);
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

  private readonly patientMatches: Signal<PatientSuggestion[]> = toSignal(
    this.form.controls.name.valueChanges.pipe(
      debounceTime(250),
      map((v) => v.trim()),
      distinctUntilChanged(),
      switchMap((q) => {
        const current = this.patientMatches();
        if (current.some((p) => p.id === q)) return of(current);
        if (q.length < 2 || this.whoLocked()) return of<PatientSuggestion[]>([]);
        return this.patients.suggest(q).pipe(catchError(() => of<PatientSuggestion[]>([])));
      }),
    ),
    { initialValue: [] as PatientSuggestion[] },
  );

  protected readonly patientOptions = computed<TextFieldOption[]>(() => {
    this.i18n.currentLang();
    return this.patientMatches().map((p) => ({
      value: p.id,
      label: p.fullName || this.i18n.instant('patient.unnamed'),
      meta: this.i18n.instant('labs.patientFile', { fileNo: p.fileNo }),
    }));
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
    const values = new Set<number>([...DURATIONS, this.minutes()]);
    return [...values]
      .sort((a, b) => a - b)
      .map((m) => ({
        value: String(m),
        label: formatPersianNumber(m),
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

  /** The bookings the chosen hour runs into. */
  protected readonly clashing = computed(() => {
    const start = this.time();
    return start === null ? [] : clashes(this.booked(), start, this.minutes());
  });

  protected readonly clashText = computed(() =>
    this.clashing()
      .map((b) => `${b.name} (${formatPersianNumber(minutesToClock(b.start))})`)
      .join(this.i18n.instant('list.separator')),
  );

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

    // A file picked: what the visit could be for comes with it.
    effect(() => {
      const patient = this.linkedPatient();
      untracked(() => {
        this.linksRequest?.unsubscribe();
        this.links.set(null);
        if (!patient || this.fixedPurpose()) {
          this.purpose.set('visit');
          return;
        }
        this.linksRequest = this.appointments.links(patient.id).subscribe({
          next: (links) => this.links.set(links),
          error: () => undefined,
        });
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
    if (!match) return;
    this.linkedPatient.set(match);
    this.form.controls.name.setValue(match.fullName, { emitEvent: false });
    this.form.controls.name.markAsDirty();
  }

  protected unlink(): void {
    this.linkedPatient.set(null);
  }

  protected setMinutes(value: string): void {
    this.minutes.set(Number(value));
  }

  protected pick(minutes: number): void {
    this.time.set(minutes);
    this.timeMissing.set(false);
  }

  protected setPurpose(value: string | undefined): void {
    this.purpose.set(value ?? 'visit');
  }

  protected slotLabel(slot: { time: string; busy: boolean }): string {
    const time = formatPersianNumber(slot.time);
    return slot.busy ? this.i18n.instant('appointments.slotBusy', { time }) : time;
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
      ...(kind === 'lab' ? { labCaseId: id } : {}),
      ...(kind === 'followUp' ? { surgeryId: id } : {}),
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
            .filter((a) => a.id !== own && a.status !== 'cancelled')
            .map((a) => ({
              id: a.id,
              start: clockToMinutes(a.time),
              end: clockToMinutes(a.time) + a.minutes,
              name: a.recordedName,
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
          list?.querySelector<HTMLElement>('.slot:not(.is-past, .is-busy)');
        if (list && target) {
          const row = target.closest<HTMLElement>('.hour') ?? target;
          list.scrollTop = Math.max(0, row.offsetTop - list.offsetTop - 8);
        }
      },
      { injector: this.injector },
    );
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
