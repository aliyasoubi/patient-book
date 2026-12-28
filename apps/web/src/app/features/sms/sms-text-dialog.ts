import { Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { PbBanner, PbButton, PbTextareaField } from '../../shared/ui';
import { showOnFields } from '../inventory/inventory-errors';
import type { SmsSetup, SmsTemplate } from './data/sms.model';
import { SmsService } from './data/sms.service';

/** One message's wording, its fields in braces filled in for each patient. */
@Component({
  selector: 'pb-sms-text-dialog',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    MatDialogModule,
    TranslatePipe,
    PbBanner,
    PbButton,
    PbTextareaField,
  ],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()">
      <h2 mat-dialog-title>{{ 'smsText.title' | translate: { name: template.title } }}</h2>
      <mat-dialog-content class="form">
        @if (formError(); as message) {
          <pb-banner tone="error" size="compact" icon="error" role="alert">{{ message }}</pb-banner>
        }
        <pb-textarea-field
          [control]="form.controls.body"
          [label]="'smsText.body' | translate"
          [rows]="6"
          [maxlength]="600"
        />
        <p class="fields">
          {{
            (template.kind === 'reminder' ? 'smsText.fieldsReminder' : 'smsText.fieldsRecall')
              | translate
          }}
        </p>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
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
          {{ 'smsText.save' | translate }}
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

    .fields {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-body-small);
      line-height: 1.9;
    }
  `,
})
export class SmsTextDialog {
  protected readonly ref = inject<MatDialogRef<SmsTextDialog, SmsSetup>>(MatDialogRef);
  protected readonly template = inject<SmsTemplate>(MAT_DIALOG_DATA);
  private readonly sms = inject(SmsService);
  private readonly errors = inject(ApiErrorTranslator);

  protected readonly saving = signal(false);
  protected readonly formError = signal<string | null>(null);
  protected readonly form = new FormGroup({
    body: new FormControl(this.template.body, {
      nonNullable: true,
      validators: [Validators.required],
    }),
  });

  protected submit(): void {
    if (this.saving()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.saving.set(true);
    this.formError.set(null);
    this.sms.saveTemplate(this.template.id, this.form.getRawValue().body).subscribe({
      next: (setup) => this.ref.close(setup),
      error: (error: unknown) => {
        this.saving.set(false);
        this.formError.set(
          showOnFields(error, this.errors, this.form.controls, { ERR_SMS_TEXT_INVALID: 'body' }),
        );
      },
    });
  }
}
