import { ScrollEdges } from '../../shared/ui/scroll-edges';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { PbButton, PbTextField } from '../../shared/ui';
import { markSubmitted } from '../../shared/ui/form-submitted';
import type { Dentist } from './data/appointment.model';
import { AppointmentSetupService } from './data/appointment-setup.service';

/** Add a dentist, or rename one. Saves itself, so a taken name is shown on the field. */
@Component({
  selector: 'pb-dentist-name-dialog',
  standalone: true,
  imports: [ReactiveFormsModule, ScrollEdges, MatDialogModule, TranslatePipe, PbButton, PbTextField],
  template: `
    <h2 mat-dialog-title>
      {{ (data ? 'appointments.renameDentist' : 'appointments.addDentist') | translate }}
    </h2>
    <mat-dialog-content>
      <pb-text-field
        [control]="name"
        [label]="'appointments.dentistName' | translate"
        [maxlength]="120"
      />
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <pb-button variant="text" type="button" (click)="ref.close()" [disabled]="saving()">
        {{ 'action.cancel' | translate }}
      </pb-button>
      <pb-button
        variant="flat"
        type="button"
        icon="save"
        (click)="submit()"
        [loading]="saving()"
        [loadingText]="'common.saving' | translate"
      >
        {{ 'appointments.saveDentist' | translate }}
      </pb-button>
    </mat-dialog-actions>
  `,
})
export class DentistNameDialog {
  protected readonly ref = inject<MatDialogRef<DentistNameDialog>>(MatDialogRef);
  /** The dentist being renamed; absent when adding one. */
  protected readonly data = inject<Dentist | null>(MAT_DIALOG_DATA, { optional: true });
  private readonly setup = inject(AppointmentSetupService);
  private readonly errors = inject(ApiErrorTranslator);

  protected readonly saving = signal(false);
  protected readonly name = new FormControl(this.data?.name ?? '', {
    nonNullable: true,
    validators: [Validators.required, Validators.maxLength(120)],
  });

  protected submit(): void {
    const name = this.name.value.trim();
    if (this.name.invalid || !name || this.saving()) {
      markSubmitted(this.name);
      return;
    }
    if (name === this.data?.name) {
      this.ref.close();
      return;
    }
    this.saving.set(true);
    const request = this.data
      ? this.setup.updateDentist(this.data.id, { name })
      : this.setup.addDentist(name);
    request.subscribe({
      next: () => this.ref.close(),
      error: (error: unknown) => {
        this.saving.set(false);
        if (error instanceof HttpErrorResponse) {
          this.name.setErrors({ server: this.errors.translate(error) });
          markSubmitted(this.name);
        }
      },
    });
  }
}
