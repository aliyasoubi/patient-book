import { Component, computed, inject, signal } from '@angular/core';
import { FormArray, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe } from '@ngx-translate/core';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { PrescriptionsService } from '../../core/services/prescriptions.service';
import type { PatientPrescription, PrescriptionTemplate } from '../../core/models/common.model';
import { LoadError } from '../../shared/components/load-error';
import { PbBanner, PbButton, PbFilterChips, type FilterChipOption } from '../../shared/ui';
import { PrescriptionLines, type LineForm, linesForm, linesValue } from './prescription-lines';
import { sortTemplates } from './prescription-format';

export interface PrescriptionPrintDialogData {
  patientId: string;
  /** Shown above the choice, as on the patient's page: what not to prescribe into. */
  medicalHistory: string | null;
}

/** The prescription as recorded in the patient's file, ready to print. */
export type PrescriptionPrintDialogResult = PatientPrescription | undefined;

/**
 * Print a ready-made prescription for a patient: pick it, change a line for
 * this patient if need be — the ready-made one stays as it is — and print.
 * The patient's medical history sits on top, where the choice is made.
 */
@Component({
  selector: 'pb-prescription-print-dialog',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    MatDialogModule,
    MatProgressBarModule,
    TranslatePipe,
    LoadError,
    PbBanner,
    PbButton,
    PbFilterChips,
    PrescriptionLines,
  ],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()">
      <h2 mat-dialog-title>{{ 'prescriptionPrint.title' | translate }}</h2>
      <mat-dialog-content class="form">
        @if (data.medicalHistory) {
          <pb-banner
            tone="warning"
            size="compact"
            icon="medical_information"
            role="note"
            [title]="'patientDetail.medicalHistory' | translate"
          >
            {{ data.medicalHistory }}
          </pb-banner>
        }
        @if (formError(); as message) {
          <pb-banner tone="error" size="compact" icon="error" role="alert">{{ message }}</pb-banner>
        }
        @switch (state()) {
          @case ('loading') {
            <mat-progress-bar mode="indeterminate" />
          }
          @case ('failed') {
            <pb-load-error
              [message]="'prescriptionPrint.loadFailed' | translate"
              (retry)="load()"
            />
          }
          @default {
            @if (options().length === 0) {
              <p class="note">{{ 'prescriptionPrint.none' | translate }}</p>
            } @else {
              <pb-filter-chips
                [options]="options()"
                [selected]="chosen() ? [chosen()!.id] : []"
                (selectedChange)="choose($event[0])"
                [ariaLabel]="'prescriptionPrint.chooseAria' | translate"
              />
              @if (lines(); as lines) {
                <p class="note">{{ 'prescriptionPrint.editHint' | translate }}</p>
                <pb-prescription-lines [lines]="lines" animate.enter="pb-enter" />
              } @else {
                <p class="note">{{ 'prescriptionPrint.choose' | translate }}</p>
              }
            }
          }
        }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <pb-button variant="text" (click)="ref.close()" [disabled]="saving()">
          {{ 'action.cancel' | translate }}
        </pb-button>
        <pb-button
          variant="flat"
          type="submit"
          icon="print"
          [disabled]="!lines()"
          [loading]="saving()"
          [loadingText]="'common.saving' | translate"
        >
          {{ 'prescriptionPrint.print' | translate }}
        </pb-button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    .form {
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-3);
    }

    .note {
      margin: 0;
      font: var(--mat-sys-body-medium);
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class PrescriptionPrintDialog {
  protected readonly ref =
    inject<MatDialogRef<PrescriptionPrintDialog, PrescriptionPrintDialogResult>>(MatDialogRef);
  protected readonly data = inject<PrescriptionPrintDialogData>(MAT_DIALOG_DATA);
  private readonly prescriptions = inject(PrescriptionsService);
  private readonly errors = inject(ApiErrorTranslator);

  protected readonly state = signal<'loading' | 'loaded' | 'failed'>('loading');
  private readonly templates = signal<PrescriptionTemplate[]>([]);
  protected readonly options = computed<FilterChipOption[]>(() =>
    sortTemplates(this.templates()).map((t) => ({ value: t.id, label: t.title })),
  );
  protected readonly chosen = signal<PrescriptionTemplate | null>(null);
  /** The chosen one's lines, to change for this patient; null until one is chosen. */
  protected readonly lines = signal<FormArray<LineForm> | null>(null);
  /** Holds the lines so the form submits through Angular, not as a page load. */
  protected readonly form = new FormGroup({ lines: new FormArray<LineForm>([]) });
  protected readonly saving = signal(false);
  protected readonly formError = signal<string | null>(null);

  constructor() {
    this.load();
  }

  protected load(): void {
    this.state.set('loading');
    this.prescriptions.templates().subscribe({
      next: (templates) => {
        this.templates.set(templates);
        this.state.set('loaded');
      },
      error: () => this.state.set('failed'),
    });
  }

  /** Tapping another one starts again from its own lines; tapping the chosen one again clears it. */
  protected choose(id: string | undefined): void {
    const template = this.templates().find((t) => t.id === id) ?? null;
    const lines = template ? linesForm(template.lines) : null;
    this.chosen.set(template);
    this.form.setControl('lines', lines ?? new FormArray<LineForm>([]));
    this.lines.set(lines);
  }

  protected submit(): void {
    const template = this.chosen();
    const lines = this.lines();
    if (this.saving() || !template || !lines) return;
    if (lines.invalid) {
      lines.markAllAsTouched();
      return;
    }
    this.saving.set(true);
    this.formError.set(null);
    this.prescriptions
      .issue(this.data.patientId, { title: template.title, lines: linesValue(lines) })
      .subscribe({
        next: (issued) => this.ref.close(issued),
        error: (error: unknown) => {
          this.saving.set(false);
          this.formError.set(this.errors.translate(error));
        },
      });
  }
}
