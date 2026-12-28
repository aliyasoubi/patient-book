import { ScrollEdges } from '../../shared/ui/scroll-edges';
import { Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { UserService } from '../../core/services/user.service';
import type { UserAccount } from '../../core/models/common.model';
import { PbBanner, PbButton, PbTextField } from '../../shared/ui';

/**
 * Give an account a new password to hand over, for someone who forgot theirs.
 * It signs that account out everywhere, and its owner picks their own at the
 * next sign-in. Shown as typed, since it is read out to them.
 */
@Component({
  selector: 'pb-user-password-dialog',
  standalone: true,
  imports: [ReactiveFormsModule, ScrollEdges, MatDialogModule, TranslatePipe, PbBanner, PbButton, PbTextField],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <h2 mat-dialog-title>{{ 'users.resetTitle' | translate: { name: user.fullName } }}</h2>
      <mat-dialog-content>
        <p class="hint">{{ 'users.resetHint' | translate }}</p>
        @if (formError(); as message) {
          <pb-banner tone="error" size="compact" icon="error" role="alert">{{ message }}</pb-banner>
        }
        <pb-text-field
          [control]="form.controls.password"
          [label]="'users.newPassword' | translate"
          [ltr]="true"
          [maxlength]="128"
          nativeAutocomplete="off"
          [hint]="'users.passwordHint' | translate"
        />
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <pb-button variant="text" type="button" (click)="ref.close()" [disabled]="saving()">
          {{ 'action.cancel' | translate }}
        </pb-button>
        <pb-button
          variant="flat"
          type="submit"
          icon="key"
          [loading]="saving()"
          [loadingText]="'common.saving' | translate"
        >
          {{ 'users.resetConfirm' | translate }}
        </pb-button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    .hint {
      margin: 0 0 var(--pb-space-3);
      font: var(--mat-sys-body-medium);
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class UserPasswordDialog {
  protected readonly ref = inject<MatDialogRef<UserPasswordDialog, boolean>>(MatDialogRef);
  protected readonly user = inject<UserAccount>(MAT_DIALOG_DATA);
  private readonly users = inject(UserService);
  private readonly errors = inject(ApiErrorTranslator);

  protected readonly saving = signal(false);
  protected readonly formError = signal<string | null>(null);
  protected readonly form = new FormGroup({
    password: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(10), Validators.maxLength(128)],
    }),
  });

  protected submit(): void {
    if (this.saving()) return;
    const { password } = this.form.controls;
    if (password.invalid) {
      password.markAsTouched();
      return;
    }
    this.saving.set(true);
    this.formError.set(null);
    this.users.resetPassword(this.user.id, password.value).subscribe({
      next: () => this.ref.close(true),
      error: (error: unknown) => {
        this.saving.set(false);
        this.formError.set(this.errors.translate(error));
      },
    });
  }
}
