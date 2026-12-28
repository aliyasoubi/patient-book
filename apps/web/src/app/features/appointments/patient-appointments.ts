import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { catchError, combineLatest, map, of, startWith, switchMap } from 'rxjs';

import { AuthService } from '../../core/services/auth.service';
import { LoadError } from '../../shared/components/load-error';
import { formatPersianNumber } from '../../shared/pipes/persian-number.pipe';
import { PbButton, PbIcon, PbStatusChip, PbSurface } from '../../shared/ui';
import type { StatusTone } from '../../shared/ui';
import { teethSummary } from '../../shared/ui/tooth-picker/teeth';
import { AppointmentBooking } from './appointment-booking';
import {
  APPOINTMENT_STATUS_LABELS,
  APPOINTMENT_STATUS_TONES,
  followUpPurpose,
  labPurpose,
} from './appointment-labels';
import { openAppointmentSheet } from './appointment-sheet';
import type { Appointment } from './data/appointment.model';
import { AppointmentService } from './data/appointment.service';

/** Past visits shown before «all». */
const PAST_SHOWN = 5;

interface Row {
  a: Appointment;
  when: string;
  range: string;
  what: string;
  /** What was done, each with its teeth. */
  done: string[];
  tone: StatusTone;
  /** The status's i18n key. */
  label: string;
}

/**
 * A patient's page of the appointment book: what is still ahead, then the
 * visits gone by, each opening the same sheet as on the schedule. A booking
 * made here is for this file.
 */
@Component({
  selector: 'pb-patient-appointments',
  standalone: true,
  imports: [NgTemplateOutlet, TranslatePipe, LoadError, PbButton, PbIcon, PbStatusChip, PbSurface],
  template: `
    <pb-surface [title]="'appointments.patientTitle' | translate">
      @switch (state()) {
        @case ('failed') {
          <pb-load-error [message]="'appointments.patientFailed' | translate" (retry)="reload()" />
        }
        @case ('loading') {
          <p class="empty">{{ 'appointments.patientLoading' | translate }}</p>
        }
        @default {
          @if (!upcoming().length && !past().length) {
            <p class="empty">{{ 'appointments.patientEmpty' | translate }}</p>
          }
          @if (upcoming().length) {
            <h3 class="group">{{ 'appointments.upcoming' | translate }}</h3>
            <ul class="rows">
              @for (r of upcoming(); track r.a.id) {
                <ng-container *ngTemplateOutlet="row; context: { $implicit: r }" />
              }
            </ul>
          }
          @if (past().length) {
            <h3 class="group">{{ 'appointments.past' | translate }}</h3>
            <ul class="rows">
              @for (r of pastShown(); track r.a.id) {
                <ng-container *ngTemplateOutlet="row; context: { $implicit: r }" />
              }
            </ul>
            @if (past().length > pastShown().length) {
              <pb-button variant="text" tone="neutral" (click)="showAll.set(true)">
                {{ 'appointments.showAll' | translate: { count: faNum(past().length) } }}
              </pb-button>
            }
          }
        }
      }
      @if (canEdit && !archived()) {
        <pb-button variant="text" icon="add" (click)="book()">
          {{ 'appointments.new' | translate }}
        </pb-button>
      }
    </pb-surface>

    <ng-template #row let-r>
      <li>
        <button
          type="button"
          class="row"
          [attr.data-status]="r.a.status"
          (click)="open(r.a)"
        >
          <pb-icon class="row__icon" name="calendar-time" [size]="18" />
          <span class="row__body">
            <strong>{{ r.when }}</strong>
            <small>{{ r.range }}@if (r.what) { · {{ r.what }} }</small>
            @for (line of r.done; track $index) {
              <span class="row__done">
                <pb-icon name="check" [size]="14" [stroke]="2.4" />
                {{ line }}
              </span>
            }
          </span>
          <pb-status-chip [tone]="r.tone">{{ r.label | translate }}</pb-status-chip>
        </button>
      </li>
    </ng-template>
  `,
  styles: `
    .empty {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-body-medium);
    }

    .group {
      margin: var(--pb-space-2) 0 var(--pb-space-1);
      color: var(--pb-neutral-500);
      font-size: 0.75rem;
      font-weight: 700;

      &:first-of-type {
        margin-block-start: 0;
      }
    }

    .rows {
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-2);
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .row {
      display: flex;
      align-items: center;
      gap: var(--pb-space-2);
      inline-size: 100%;
      padding: var(--pb-space-3);
      border: 0;
      border-radius: 14px;
      background: var(--pb-well);
      color: inherit;
      font: var(--mat-sys-body-medium);
      text-align: start;
      cursor: pointer;
      transition: background-color var(--pb-duration-short) var(--pb-ease-standard);

      &:hover {
        background: color-mix(in srgb, var(--pb-brand) 7%, var(--pb-well));
      }

      &:focus-visible {
        outline: 2px solid var(--pb-brand);
        outline-offset: 2px;
      }

      &[data-status='cancelled'] .row__body strong {
        color: var(--pb-neutral-500);
        text-decoration: line-through;
      }
    }

    .row__icon {
      flex: 0 0 auto;
      color: var(--mat-sys-primary);
    }

    .row__body {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-inline-size: 0;

      small {
        overflow: hidden;
        color: var(--mat-sys-on-surface-variant);
        font: var(--mat-sys-body-small);
        font-feature-settings: var(--pb-font-numeric);
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    }

    .row__done {
      display: flex;
      align-items: center;
      gap: var(--pb-space-1);
      margin-block-start: var(--pb-space-1);
      color: var(--pb-graphite);
      font-size: 0.8125rem;
      font-weight: 600;

      pb-icon {
        flex: 0 0 auto;
        color: var(--pb-brand-strong);
      }
    }
  `,
})
export class PatientAppointments {
  private readonly api = inject(AppointmentService);
  private readonly booking = inject(AppointmentBooking);
  private readonly dialog = inject(MatDialog);
  private readonly i18n = inject(TranslateService);
  protected readonly canEdit = inject(AuthService).can('editAppointments');

  readonly patient = input.required<{
    id: string;
    fileNo: string;
    fullName: string;
    mobile: string | null;
  }>();
  readonly archived = input(false);
  /** How many are still ahead, for the tab's badge. */
  readonly upcomingCount = output<number>();

  private readonly reloads = signal(0);
  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  private readonly rows = signal<Appointment[]>([]);
  protected readonly showAll = signal(false);

  protected readonly faNum = formatPersianNumber;

  /** Booked and not yet gone by, soonest first. */
  protected readonly upcoming = computed(() =>
    this.rows()
      .filter((a) => a.status === 'booked' && a.days >= 0)
      .reverse()
      .map((a) => this.toRow(a)),
  );

  /** Everything else, latest first: visits come or missed, called off, or left unmarked. */
  protected readonly past = computed(() =>
    this.rows()
      .filter((a) => !(a.status === 'booked' && a.days >= 0))
      .map((a) => this.toRow(a)),
  );

  protected readonly pastShown = computed(() =>
    this.showAll() ? this.past() : this.past().slice(0, PAST_SHOWN),
  );

  constructor() {
    combineLatest([toObservable(computed(() => this.patient().id)), toObservable(this.reloads)])
      .pipe(
        switchMap(([id]) =>
          this.api.forPatient(id).pipe(
            map((rows) => ({ rows, failed: false })),
            catchError(() => of({ rows: [] as Appointment[], failed: true })),
            startWith(null),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((result) => {
        if (!result) {
          // A reload keeps the rows on screen; only the first load says «loading».
          if (!this.rows().length) this.state.set('loading');
          return;
        }
        this.rows.set(result.rows);
        this.state.set(result.failed ? 'failed' : 'ready');
      });

    this.booking.changed.pipe(takeUntilDestroyed()).subscribe(() => this.reload());

    effect(() => this.upcomingCount.emit(this.upcoming().length));
  }

  protected reload(): void {
    this.reloads.update((n) => n + 1);
  }

  protected book(): void {
    const p = this.patient();
    this.booking
      .book({
        patient: { id: p.id, fileNo: p.fileNo, fullName: p.fullName, mobile: p.mobile },
      })
      .subscribe();
  }

  protected open(a: Appointment): void {
    openAppointmentSheet(this.dialog, this.booking, a, this.canEdit);
  }

  private toRow(a: Appointment): Row {
    this.i18n.currentLang();
    const purpose = a.labCase
      ? labPurpose(a.labCase, this.i18n)
      : a.followUp
        ? followUpPurpose(a.followUp.kind, this.i18n)
        : null;
    return {
      a,
      when: this.booking.dayInWords(a.day),
      range: this.i18n.instant('appointments.fromTo', {
        from: formatPersianNumber(a.time),
        to: formatPersianNumber(a.end),
      }),
      what: [purpose?.label ?? a.reason, a.dentist?.name].filter(Boolean).join(' · '),
      done: a.treatments.map((t) =>
        [t.name, teethSummary(t.teethFdi, this.i18n)].filter(Boolean).join(' · '),
      ),
      tone: APPOINTMENT_STATUS_TONES[a.status],
      label: APPOINTMENT_STATUS_LABELS[a.status],
    };
  }
}
