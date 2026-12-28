import { ScrollEdges } from '../../shared/ui/scroll-edges';
import { Component, computed, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { AuthService } from '../../core/services/auth.service';
import { formatPersianNumber } from '../../shared/pipes/persian-number.pipe';
import { PhonePipe } from '../../shared/pipes/phone.pipe';
import { PbBanner, PbButton, PbIcon, PbStatusChip } from '../../shared/ui';
import { AppointmentBooking } from './appointment-booking';
import {
  APPOINTMENT_STATUS_LABELS,
  APPOINTMENT_STATUS_TONES,
  followUpPurpose,
  labPurpose,
} from './appointment-labels';
import type { Appointment, AppointmentStatus } from './data/appointment.model';
import { VisitWork } from './visit-work';

export interface AppointmentSheetData {
  appointment: Appointment;
  canEdit: boolean;
}

/** What the sheet closes with: a status to set, the booking to change, or the next one to make. */
export type AppointmentSheetAction = AppointmentStatus | 'edit' | 'next';

/**
 * One booking, opened from the schedule: when, who, what for — with the
 * way to their file and to the lab case or follow-up it holds — and the
 * front desk's buttons: came, did not come, call off, change. Once they came
 * it is where the visit is finished: what was done, and the next one booked.
 * A visit marked by mistake is put back as booked, until work is recorded on
 * it. One booked without a file has a button that makes it.
 */
@Component({
  selector: 'pb-appointment-sheet',
  standalone: true,
  imports: [
    ScrollEdges,
    MatDialogModule,
    RouterLink,
    TranslatePipe,
    PhonePipe,
    PbBanner,
    PbButton,
    PbIcon,
    PbStatusChip,
    VisitWork,
  ],
  template: `
    <mat-dialog-content class="sheet">
      <header class="sheet__head">
        <div class="sheet__when">
          <strong>{{ range() }}</strong>
          <span>{{ day() }}</span>
        </div>
        <pb-status-chip [tone]="tone()">{{ statusLabel() | translate }}</pb-status-chip>
      </header>

      <div class="who">
        <span class="who__avatar" aria-hidden="true">{{ initial }}</span>
        <span class="who__text">
          <strong>{{ a.recordedName || ('patient.unnamed' | translate) }}</strong>
          @if (a.patient) {
            <a [routerLink]="['/patients', a.patient.id]" mat-dialog-close>
              {{ 'labs.patientFile' | translate: { fileNo: a.patient.fileNo } }}
            </a>
          } @else {
            <small>{{ 'appointments.noFile' | translate }}</small>
          }
        </span>
        @if (a.mobile) {
          <bdi class="who__phone" dir="ltr">{{ a.mobile | phone }}</bdi>
        }
        @if (canOpenFile) {
          <pb-button
            class="who__open"
            variant="stroked"
            icon="user-plus"
            type="button"
            (click)="openFile()"
          >
            {{ 'appointments.openFile' | translate }}
          </pb-button>
        }
      </div>

      <!-- As on their file: what a dentist must not miss before treating. -->
      @if (a.patient?.medicalHistory; as history) {
        <pb-banner
          tone="warning"
          size="compact"
          icon="medical_information"
          role="note"
          [title]="'patientDetail.medicalHistory' | translate"
        >
          {{ history }}
        </pb-banner>
      }

      @if (purpose(); as p) {
        <a
          class="purpose"
          [attr.data-kind]="p.kind"
          [routerLink]="p.kind === 'labCase' ? '/labs' : '/surgery'"
          [queryParams]="purposeParams()"
          mat-dialog-close
        >
          <pb-icon [name]="p.icon" [size]="18" />
          <span>{{ p.label }}</span>
          <pb-icon class="purpose__go" name="chevron-left" [size]="16" />
        </a>
      }

      @if (a.dentist; as dentist) {
        <p class="dentist">
          <pb-icon name="user" [size]="16" />
          {{ 'appointments.withDentist' | translate: { name: dentist.name } }}
        </p>
      }

      @if (a.reason) {
        <p class="reason">{{ a.reason }}</p>
      }

      @if (finishing || treatments().length) {
        <pb-visit-work [appointment]="a" [canEdit]="finishing" [(treatments)]="treatments" />
      }
    </mat-dialog-content>

    <mat-dialog-actions class="sheet__actions">
      @if (data.canEdit) {
        @if (a.status === 'booked') {
          <pb-button variant="text" tone="danger" type="button" (click)="ref.close('cancelled')">
            {{ 'appointments.cancel' | translate }}
          </pb-button>
          <span class="spacer"></span>
          <pb-button variant="stroked" type="button" icon="edit_calendar" (click)="ref.close('edit')">
            {{ 'appointments.change' | translate }}
          </pb-button>
          @if (a.days <= 0) {
            <pb-button variant="stroked" type="button" (click)="ref.close('missed')">
              {{ 'appointments.markMissed' | translate }}
            </pb-button>
            <pb-button variant="flat" type="button" icon="how_to_reg" (click)="ref.close('arrived')">
              {{ 'appointments.markArrived' | translate }}
            </pb-button>
          }
        } @else {
          @if (!treatments().length) {
            <pb-button
              [variant]="finishing ? 'text' : 'stroked'"
              tone="neutral"
              type="button"
              icon="undo"
              (click)="ref.close('booked')"
            >
              {{ 'appointments.backToBooked' | translate }}
            </pb-button>
          }
          <span class="spacer"></span>
          @if (finishing) {
            <pb-button variant="stroked" type="button" icon="event" (click)="ref.close('next')">
              {{ 'appointments.nextVisit' | translate }}
            </pb-button>
          }
        }
      } @else {
        <span class="spacer"></span>
        <pb-button variant="text" tone="neutral" type="button" (click)="ref.close()">
          {{ 'action.dismiss' | translate }}
        </pb-button>
      }
    </mat-dialog-actions>
  `,
  styles: `
    .sheet {
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-3);
      /* The end: room for a last line's descenders, or they bring a scrollbar. */
      padding-block: var(--pb-space-5) var(--pb-space-1) !important;
    }
    .sheet__head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: var(--pb-space-3);
    }
    .sheet__when {
      display: flex;
      flex-direction: column;
      gap: 2px;
      strong {
        color: var(--pb-graphite);
        font-size: 1.375rem;
        font-weight: 800;
        font-feature-settings: var(--pb-font-numeric);
      }
      span {
        color: var(--pb-neutral-500);
        font-size: 0.875rem;
        font-weight: 600;
      }
    }
    .who {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--pb-space-3);
      padding: var(--pb-space-3);
      border-radius: 14px;
      background: var(--pb-neutral-50);
    }
    .who__avatar {
      display: inline-grid;
      flex: 0 0 auto;
      place-items: center;
      inline-size: 40px;
      block-size: 40px;
      border-radius: 12px;
      background: color-mix(in srgb, var(--pb-brand) 12%, var(--pb-surface));
      color: var(--pb-brand-strong);
      font-weight: 800;
    }
    .who__text {
      display: flex;
      flex: 1 1 8rem;
      flex-direction: column;
      gap: 2px;
      min-inline-size: 0;
      strong {
        overflow: hidden;
        color: var(--pb-graphite);
        font-size: 1rem;
        font-weight: 800;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      a,
      small {
        color: var(--pb-neutral-500);
        font-size: 0.75rem;
        font-weight: 600;
      }
      a {
        color: var(--pb-brand-strong);
        text-decoration: none;
        &:hover {
          text-decoration: underline;
        }
      }
    }
    .who__phone {
      color: var(--pb-graphite);
      font-size: 1rem;
      font-weight: 800;
      font-feature-settings: var(--pb-font-numeric);
      letter-spacing: 0.02em;
    }
    .who__open {
      flex: 1 1 100%;
      display: grid;
    }
    .purpose {
      --_tone: var(--pb-brand-strong);
      display: flex;
      align-items: center;
      gap: var(--pb-space-2);
      padding: var(--pb-space-2) var(--pb-space-3);
      border-radius: 12px;
      background: color-mix(in srgb, var(--_tone) 8%, var(--pb-surface));
      color: var(--_tone);
      font-size: 0.875rem;
      font-weight: 700;
      text-decoration: none;
      transition: background-color var(--pb-duration-short) var(--pb-ease-standard);
      &:hover {
        background: color-mix(in srgb, var(--_tone) 14%, var(--pb-surface));
      }
      &[data-kind='labCase'] {
        --_tone: var(--pb-cat-sky-fg);
      }
      &[data-kind='followUp'] {
        --_tone: var(--pb-cat-violet-fg);
      }
    }
    .purpose__go {
      margin-inline-start: auto;
    }
    .dentist {
      display: flex;
      align-items: center;
      gap: var(--pb-space-2);
      margin: 0;
      padding-inline: var(--pb-space-1);
      color: var(--pb-graphite);
      font-size: 0.875rem;
      font-weight: 700;
      pb-icon {
        color: var(--pb-neutral-500);
      }
    }
    .reason {
      margin: 0;
      padding-inline: var(--pb-space-1);
      color: var(--pb-neutral-600);
      font-size: 0.9375rem;
      white-space: pre-line;
    }
    .sheet__actions {
      flex-wrap: wrap;
      gap: var(--pb-space-2);
    }
    .spacer {
      flex: 1 1 auto;
    }
  `,
})
export class AppointmentSheet {
  protected readonly ref =
    inject<MatDialogRef<AppointmentSheet, AppointmentSheetAction | undefined>>(MatDialogRef);
  protected readonly data = inject<AppointmentSheetData>(MAT_DIALOG_DATA);
  private readonly i18n = inject(TranslateService);
  private readonly booking = inject(AppointmentBooking);
  private readonly router = inject(Router);

  protected readonly a = this.data.appointment;

  /**
   * A first visit booked under a name: the file is made from it, and it is
   * tied to that file. One for a lab case or follow-up has its patient there.
   */
  protected readonly canOpenFile =
    inject(AuthService).can('editPatients') &&
    !this.a.patient &&
    !this.a.labCase &&
    !this.a.followUp &&
    (this.a.status === 'booked' || this.a.status === 'arrived');

  /** They came, and have a file to record the work in. */
  protected readonly finishing =
    this.data.canEdit && this.a.status === 'arrived' && !!this.a.patient;
  protected readonly treatments = signal(this.a.treatments);

  protected readonly initial = (this.a.recordedName || '').trim().charAt(0);
  protected readonly tone = computed(() => APPOINTMENT_STATUS_TONES[this.a.status]);
  protected readonly statusLabel = computed(() => APPOINTMENT_STATUS_LABELS[this.a.status]);

  protected readonly range = computed(() =>
    this.i18n.instant('appointments.fromTo', {
      from: formatPersianNumber(this.a.time),
      to: formatPersianNumber(this.a.end),
    }),
  );

  protected readonly day = computed(() => this.booking.dayInWords(this.a.day));

  protected readonly purpose = computed(() => {
    if (this.a.labCase) return labPurpose(this.a.labCase, this.i18n);
    if (this.a.followUp) return followUpPurpose(this.a.followUp.kind, this.i18n);
    return null;
  });

  protected openFile(): void {
    this.ref.close();
    void this.router.navigate(['/patients/new'], { queryParams: { appointment: this.a.id } });
  }

  /** The lab board searched for the name, or the follow-up list on this one row. */
  protected readonly purposeParams = computed(() =>
    this.a.followUp
      ? { q: this.a.recordedName, id: this.a.followUp.id }
      : { q: this.a.recordedName },
  );
}

/**
 * A booking's sheet, wherever the booking is listed — the schedule, a
 * patient's page — and what was picked on it carried out through the book.
 */
export function openAppointmentSheet(
  dialog: MatDialog,
  booking: AppointmentBooking,
  appointment: Appointment,
  canEdit: boolean,
): void {
  dialog
    .open<AppointmentSheet, AppointmentSheetData, AppointmentSheetAction | undefined>(
      AppointmentSheet,
      {
        data: { appointment, canEdit },
        // Room for the tooth chart once there is work to record.
        width: canEdit && appointment.status === 'arrived' ? '640px' : '460px',
        maxWidth: '94vw',
      },
    )
    .afterClosed()
    .subscribe((action) => {
      if (!action) return;
      if (action === 'edit') booking.book({ appointmentId: appointment.id }).subscribe();
      else if (action === 'next') {
        booking
          .book({ patient: appointment.patient, dentistId: appointment.dentist?.id })
          .subscribe();
      }
      else booking.setStatus(appointment, action).subscribe();
    });
}
