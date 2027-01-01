import { Injectable, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { parse as parseJalali } from 'date-fns-jalali';
import { EMPTY, Observable, Subject, catchError, filter, map, of, switchMap, tap } from 'rxjs';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { isHandledByCaller } from '../../core/interceptors/error.interceptor';
import { jalaliInWords } from '../../core/jalali/jalali-words';
import { formatPersianNumber } from '../../shared/pipes/persian-number.pipe';
import { ToastService } from '../../shared/ui';
import {
  AppointmentDialog,
  type AppointmentDialogData,
  type AppointmentDialogResult,
} from './appointment-dialog';
import type { Appointment, AppointmentStatus } from './data/appointment.model';
import { AppointmentService } from './data/appointment.service';
import { AppointmentSetupService } from './data/appointment-setup.service';

/** What each status change says once done. Literal keys for the i18n check. */
const STATUS_DONE: Record<AppointmentStatus, string> = {
  booked: 'appointments.rebooked',
  arrived: 'appointments.arrivedDone',
  missed: 'appointments.missedDone',
  cancelled: 'appointments.cancelledDone',
};

/**
 * Booking, from wherever it starts — the schedule, the lab board, the
 * follow-up list, a patient's page — and the same toast after it: what was
 * done, and an Undo. Every write here, undo included, is announced on
 * {@link changed}, so whichever page shows the book reloads.
 */
@Injectable({ providedIn: 'root' })
export class AppointmentBooking {
  private readonly dialog = inject(MatDialog);
  private readonly api = inject(AppointmentService);
  private readonly setup = inject(AppointmentSetupService);
  private readonly toast = inject(ToastService);
  private readonly i18n = inject(TranslateService);
  private readonly errors = inject(ApiErrorTranslator);

  readonly changed = new Subject<void>();

  /**
   * The booking form. Emits once if it closed with a booking saved — already
   * announced, with its Undo — or with «no day yet»; nothing if dismissed.
   */
  book(
    data: AppointmentDialogData,
    gridTrigger?: HTMLElement,
  ): Observable<AppointmentDialogResult> {
    return this.dialog
      .open<AppointmentDialog, AppointmentDialogData, AppointmentDialogResult | undefined>(
        AppointmentDialog,
        { data, width: '580px', maxWidth: '94vw', autoFocus: false, restoreFocus: !gridTrigger },
      )
      .afterClosed()
      .pipe(
        // Focusing a day-high grid button normally scrolls to the middle of the day.
        tap(() => gridTrigger?.focus({ preventScroll: true })),
        filter((result): result is AppointmentDialogResult => !!result),
        tap((result) => {
          if (result.kind === 'saved') this.saved(result.appointment, result.before);
        }),
      );
  }

  /** The patient came, did not, or the booking is off — with an Undo that puts it back. */
  setStatus(a: Appointment, status: AppointmentStatus): Observable<Appointment> {
    return this.api.setStatus(a.id, status, a.version).pipe(
      tap((saved) => {
        this.changed.next();
        const ref = this.toast.success(
          this.i18n.instant(STATUS_DONE[status], { name: a.recordedName }),
          { action: this.i18n.instant('appointments.undo') },
        );
        ref.onAction().subscribe(() =>
          this.api.setStatus(saved.id, a.status, saved.version).subscribe({
            next: () => this.undone(),
            error: (error: unknown) => this.failed(error),
          }),
        );
      }),
      catchError((error: unknown) => {
        this.failed(error);
        return EMPTY;
      }),
    );
  }

  /** Dragged to another hour, day or dentist on the book: saved there, with the same Undo as a change made in the form. */
  move(
    a: Appointment,
    to: { day: string; time: string; dentistId?: string | null },
    onUndo?: (visit: Appointment) => void,
  ): Observable<Appointment> {
    return this.api.update(a.id, { ...to, expectedVersion: a.version }).pipe(
      tap((saved) => this.saved(saved, a, onUndo)),
      catchError((error: unknown) => {
        this.failed(error);
        return EMPTY;
      }),
    );
  }

  /** A booking by its id, for a page opened from one; `null` if it is gone. */
  find(id: string): Observable<Appointment | null> {
    return this.api.get(id).pipe(catchError(() => of(null)));
  }

  /**
   * The file made for a first visit, tied to it. Read afresh, as the visit may
   * have been marked or moved while the file was being filled in. Says whether
   * it was tied: the file is saved either way.
   */
  giveFile(id: string, patient: { id: string; fullName: string }): Observable<boolean> {
    return this.api.get(id).pipe(
      switchMap((a) =>
        a.patient
          ? of(a)
          : this.api.update(id, {
              patientId: patient.id,
              recordedName: patient.fullName,
              expectedVersion: a.version,
            }),
      ),
      map((a) => a.patient?.id === patient.id),
      tap((tied) => tied && this.changed.next()),
      catchError(() => of(false)),
    );
  }

  /** «سه‌شنبه ۲۵ آذر، ساعت ۱۰:۳۰» */
  when(a: Pick<Appointment, 'day' | 'time'>): string {
    return this.i18n.instant('calendar.dayWithTime', {
      day: this.dayInWords(a.day, false),
      time: formatPersianNumber(a.time),
    });
  }

  /** «سه‌شنبه ۲۵ آذر ۱۴۰۵» for a Jalali `yyyy/MM/dd`. */
  dayInWords(day: string, year = true): string {
    return jalaliInWords(parseJalali(day, 'yyyy/MM/dd', new Date()), this.i18n, { year });
  }

  private saved(a: Appointment, before: Appointment | null, onUndo?: (visit: Appointment) => void): void {
    this.changed.next();
    const sameHour = before?.day === a.day && before.time === a.time;
    const handed = !!before && !!a.dentist && a.dentist.id !== before.dentist?.id;
    const done = !before
      ? 'appointments.bookedDone'
      : handed
        ? 'appointments.handedDone'
        : sameHour
          ? 'appointments.changedDone'
          : 'appointments.movedDone';
    // One switched off takes no visit back: no Undo that would only be refused.
    const gone =
      a.dentist?.id !== before?.dentist?.id &&
      this.setup.dentists().some((d) => d.id === before?.dentist?.id && !d.isActive);
    const ref = this.toast.success(
      this.i18n.instant(done, {
        name: a.recordedName,
        when: this.when(a),
        dentist: a.dentist?.name,
      }),
      gone ? {} : { action: this.i18n.instant('appointments.undo') },
    );
    ref.onAction().subscribe(() => {
      const undo: Observable<unknown> = before
        ? this.api.update(a.id, {
            day: before.day,
            time: before.time,
            minutes: before.minutes,
            reason: before.reason,
            // Who and what for too: the form changes those as well.
            patientId: before.patient?.id ?? null,
            recordedName: before.recordedName,
            // `mobile` reads the file's own number for a visit with a file:
            // not one to write onto the booking.
            ...(before.patient && a.patient
              ? {}
              : { mobile: before.patient ? null : before.mobile }),
            labCaseId: before.labCase?.id ?? null,
            surgeryId: before.followUp?.id ?? null,
            dentistId: before.dentist?.id ?? null,
            expectedVersion: a.version,
          }).pipe(tap(restored => onUndo?.(restored)))
        : this.api.remove(a.id, a.version);
      undo.subscribe({
        next: () => this.undone(),
        error: (error: unknown) => this.failed(error),
      });
    });
  }

  private undone(): void {
    this.changed.next();
    this.toast.success(this.i18n.instant('appointments.undone'));
  }

  /** A refusal the interceptor leaves to the caller — someone changed it first — said here. */
  private failed(error: unknown): void {
    if (isHandledByCaller(error)) this.toast.error(this.errors.translate(error));
    this.changed.next();
  }
}
