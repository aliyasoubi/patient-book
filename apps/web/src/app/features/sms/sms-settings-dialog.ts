import { Component, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { PbBanner, PbButton, PbSegmentedButton, PbTextField } from '../../shared/ui';
import type { SegmentOption } from '../../shared/ui';
import { toLatinDigits } from '../../shared/validators';
import { showOnFields } from '../inventory/inventory-errors';
import type { SmsFailure, SmsProvider, SmsSetup } from './data/sms.model';
import { SmsService } from './data/sms.service';

/**
 * The clinic's own account with an SMS provider: which, its token and its
 * line. The token goes in and is never shown again; saving tries it, without
 * sending a message.
 */
@Component({
  selector: 'pb-sms-settings-dialog',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    MatDialogModule,
    TranslatePipe,
    PbBanner,
    PbButton,
    PbSegmentedButton,
    PbTextField,
  ],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()">
      <h2 mat-dialog-title>{{ 'smsSettings.title' | translate }}</h2>
      <mat-dialog-content class="form">
        @if (formError(); as message) {
          <pb-banner tone="error" size="compact" icon="error" role="alert">{{ message }}</pb-banner>
        }
        <pb-segmented-button
          [options]="providers"
          [value]="provider()"
          [stretch]="true"
          (valueChange)="pickProvider($event)"
          [ariaLabel]="'smsSettings.provider' | translate"
        />
        <pb-text-field
          [control]="form.controls.token"
          [label]="'smsSettings.token' | translate"
          [hint]="(tokenKept() ? 'smsSettings.tokenKept' : 'smsSettings.tokenHint') | translate"
          type="password"
          nativeAutocomplete="new-password"
          [ltr]="true"
          [maxlength]="400"
        />
        <pb-text-field
          [control]="form.controls.line"
          [label]="'smsSettings.line' | translate"
          [hint]="'smsSettings.lineHint' | translate"
          inputmode="numeric"
          [ltr]="true"
          [maxlength]="15"
        />
        <div class="pair">
          <pb-text-field
            [control]="form.controls.clinicName"
            [label]="'smsSettings.clinicName' | translate"
            [maxlength]="80"
          />
          <pb-text-field
            [control]="form.controls.clinicPhone"
            [label]="'smsSettings.clinicPhone' | translate"
            inputmode="tel"
            [ltr]="true"
            [maxlength]="80"
          />
        </div>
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
          [loadingText]="'smsSettings.checking' | translate"
        >
          {{ 'smsSettings.save' | translate }}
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

    .pair {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
      gap: var(--pb-space-3);
    }
  `,
})
export class SmsSettingsDialog {
  protected readonly ref =
    inject<MatDialogRef<SmsSettingsDialog, SmsSetup & { check: SmsFailure | null }>>(MatDialogRef);
  private readonly setup = inject<SmsSetup>(MAT_DIALOG_DATA);
  private readonly sms = inject(SmsService);
  private readonly errors = inject(ApiErrorTranslator);

  protected readonly providers: SegmentOption[] = [
    { value: 'kavenegar', label: 'smsSettings.kavenegar' },
    { value: 'smsir', label: 'smsSettings.smsir' },
  ];
  protected readonly saving = signal(false);
  protected readonly formError = signal<string | null>(null);

  protected readonly form = new FormGroup({
    provider: new FormControl<SmsProvider>(this.setup.provider ?? 'kavenegar', {
      nonNullable: true,
    }),
    token: new FormControl('', {
      nonNullable: true,
      validators: ({ value }) =>
        String(value).trim() || this.tokenKept() ? null : { required: true },
    }),
    line: new FormControl(this.setup.line, {
      nonNullable: true,
      validators: [Validators.required],
    }),
    clinicName: new FormControl(this.setup.clinicName, {
      nonNullable: true,
      validators: [Validators.required],
    }),
    clinicPhone: new FormControl(this.setup.clinicPhone, {
      nonNullable: true,
      validators: [Validators.required],
    }),
  });
  protected readonly provider = toSignal(this.form.controls.provider.valueChanges, {
    initialValue: this.form.controls.provider.value,
  });

  /** A token is one provider's own: changing provider asks for the new one's. */
  protected tokenKept(): boolean {
    const provider = this.form?.controls.provider.value ?? this.setup.provider;
    return this.setup.hasToken && provider === this.setup.provider;
  }

  protected pickProvider(value: string): void {
    this.form.controls.provider.setValue(value as SmsProvider);
    this.form.controls.token.updateValueAndValidity();
  }

  protected submit(): void {
    if (this.saving()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const raw = this.form.getRawValue();
    const token = raw.token.trim();
    this.saving.set(true);
    this.formError.set(null);
    this.sms
      .saveSettings({
        provider: raw.provider,
        line: toLatinDigits(raw.line).trim(),
        ...(token ? { token } : {}),
        clinicName: raw.clinicName.trim(),
        clinicPhone: toLatinDigits(raw.clinicPhone).trim(),
      })
      .subscribe({
        next: (saved) => this.ref.close(saved),
        error: (error: unknown) => {
          this.saving.set(false);
          this.formError.set(
            showOnFields(error, this.errors, this.form.controls, {
              ERR_SMS_TOKEN_REFUSED: 'token',
              ERR_SMS_TOKEN_REQUIRED: 'token',
            }),
          );
        },
      });
  }
}
