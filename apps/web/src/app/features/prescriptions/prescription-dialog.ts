import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { FormArray, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import {
  PrescriptionsService,
  type PrescriptionInput,
} from '../../core/services/prescriptions.service';
import type { PrescriptionTemplate } from '../../core/models/common.model';
import { PbBanner, PbButton, PbTextField } from '../../shared/ui';
import { showOnFields } from '../inventory/inventory-errors';
import { PrescriptionLines, lineForm, linesForm, linesValue } from './prescription-lines';

export interface PrescriptionDialogData {
  /** The prescription being changed; absent when adding one. */
  template?: PrescriptionTemplate;
}

/** The saved prescription, someone else's edit in between, or a request to remove it. */
export type PrescriptionDialogResult = PrescriptionTemplate | 'conflict' | 'delete' | undefined;

/**
 * Add a ready-made prescription, or change one: its name, as it is picked
 * when printing, and its drugs in the order they print. Saves itself, so a
 * refused save lands on its field.
 */
@Component({
  selector: 'pb-prescription-dialog',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    MatDialogModule,
    TranslatePipe,
    PbBanner,
    PbButton,
    PbTextField,
    PrescriptionLines,
  ],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()">
      <h2 mat-dialog-title>
        {{ (template ? 'prescriptionForm.editTitle' : 'prescriptionForm.createTitle') | translate }}
      </h2>
      <mat-dialog-content class="form">
        @if (formError(); as message) {
          <pb-banner tone="error" size="compact" icon="error" role="alert">{{ message }}</pb-banner>
        }
        <pb-text-field
          [control]="title"
          [label]="'prescriptionForm.title' | translate"
          [hint]="'prescriptionForm.titleHint' | translate"
          [maxlength]="80"
        />
        <pb-prescription-lines [lines]="lines" />
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        @if (template) {
          <pb-button
            class="delete"
            variant="text"
            tone="danger"
            icon="delete"
            [disabled]="saving()"
            (click)="ref.close('delete')"
          >
            {{ 'prescriptionForm.delete' | translate }}
          </pb-button>
        }
        <pb-button variant="text" (click)="ref.close()" [disabled]="saving()">
          {{ 'action.cancel' | translate }}
        </pb-button>
        <pb-button
          variant="flat"
          type="submit"
          icon="save"
          [loading]="saving()"
          [loadingText]="'common.saving' | translate"
        >
          {{ 'prescriptionForm.save' | translate }}
        </pb-button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    .form {
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-3);
      scrollbar-gutter: stable;

      &::-webkit-scrollbar {
        inline-size: var(--pb-space-2);
      }

      &::-webkit-scrollbar-thumb {
        border-width: 2px;
      }
    }
    /* Away from Save, at the start of the row: removing is not the next step. */
    .delete {
      margin-inline-end: auto;
    }
  `,
})
export class PrescriptionDialog {
  protected readonly ref =
    inject<MatDialogRef<PrescriptionDialog, PrescriptionDialogResult>>(MatDialogRef);
  private readonly data = inject<PrescriptionDialogData>(MAT_DIALOG_DATA);
  private readonly prescriptions = inject(PrescriptionsService);
  private readonly errors = inject(ApiErrorTranslator);

  protected readonly template = this.data.template ?? null;
  protected readonly saving = signal(false);
  protected readonly formError = signal<string | null>(null);

  protected readonly title = new FormControl(this.template?.title ?? '', {
    nonNullable: true,
    validators: [Validators.required, Validators.maxLength(80)],
  });
  /** A new prescription starts with one empty row to type the first drug into. */
  protected readonly lines = this.template
    ? linesForm(this.template.lines)
    : new FormArray([lineForm()]);
  protected readonly form = new FormGroup({ title: this.title, lines: this.lines });

  protected submit(): void {
    if (this.saving()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const body: PrescriptionInput = {
      title: this.title.value.trim(),
      lines: linesValue(this.lines),
    };
    this.saving.set(true);
    this.formError.set(null);
    const request = this.template
      ? this.prescriptions.updateTemplate(this.template.id, {
          ...body,
          expectedVersion: this.template.version,
        })
      : this.prescriptions.createTemplate(body);
    request.subscribe({
      next: (saved) => this.ref.close(saved),
      error: (error: unknown) => {
        this.saving.set(false);
        if (
          error instanceof HttpErrorResponse &&
          (error.error as { code?: string } | null)?.code === 'ERR_PRESCRIPTION_TEMPLATE_MODIFIED'
        ) {
          this.ref.close('conflict');
          return;
        }
        this.formError.set(
          showOnFields(
            error,
            this.errors,
            { title: this.title },
            { ERR_PRESCRIPTION_TEMPLATE_TITLE_TAKEN: 'title' },
          ),
        );
      },
    });
  }
}
