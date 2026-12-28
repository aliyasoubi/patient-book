import { ScrollEdges } from '../../shared/ui/scroll-edges';
import { Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';
import type { Observable } from 'rxjs';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { UserService } from '../../core/services/user.service';
import type { UserAccount, UserRole } from '../../core/models/common.model';
import { roleLabel } from '../../shared/labels';
import { PbBanner, PbButton, PbSelectField, PbTextField } from '../../shared/ui';
import type { SelectOption } from '../../shared/ui';
import { showOnFields } from '../inventory/inventory-errors';

export interface UserDialogData {
  /** The account being edited; absent when adding one. */
  user: UserAccount | null;
  /** Your own account: an administrator cannot demote themself. */
  self: boolean;
}

/** The API's own rule, so a bad name is caught before it is sent. */
const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{3,64}$/;
const ROLES: UserRole[] = ['receptionist', 'dentist', 'admin', 'viewer'];

/**
 * Add an account, or change one's name, username or role. A new account gets
 * a password to hand over, which its owner replaces at the first sign-in.
 */
@Component({
  selector: 'pb-user-dialog',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    ScrollEdges,
    MatDialogModule,
    TranslatePipe,
    PbBanner,
    PbButton,
    PbSelectField,
    PbTextField,
  ],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <h2 mat-dialog-title>{{ (user ? 'users.editTitle' : 'users.addTitle') | translate }}</h2>
      <mat-dialog-content class="user-form">
        @if (formError(); as message) {
          <pb-banner tone="error" size="compact" icon="error" role="alert">{{ message }}</pb-banner>
        }
        <pb-text-field
          [control]="form.controls.fullName"
          [label]="'users.fullName' | translate"
          [maxlength]="120"
        />
        <pb-text-field
          [control]="form.controls.username"
          [label]="'users.username' | translate"
          [ltr]="true"
          [maxlength]="64"
          nativeAutocomplete="off"
          [errorMessages]="{ pattern: ('users.usernamePattern' | translate) }"
        />
        <pb-select-field
          [control]="form.controls.role"
          [options]="roleOptions"
          [label]="'users.role' | translate"
          [hint]="data.self ? ('users.ownRoleHint' | translate) : null"
        />
        @if (!user) {
          <pb-text-field
            [control]="form.controls.password"
            [label]="'users.password' | translate"
            [ltr]="true"
            [maxlength]="128"
            nativeAutocomplete="off"
            [hint]="'users.passwordHint' | translate"
          />
        }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <pb-button variant="text" type="button" (click)="ref.close()" [disabled]="saving()">
          {{ 'action.cancel' | translate }}
        </pb-button>
        <pb-button
          variant="flat"
          type="submit"
          icon="save"
          [loading]="saving()"
          [loadingText]="'common.saving' | translate"
        >
          {{ 'users.save' | translate }}
        </pb-button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    .user-form {
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-1);
    }
  `,
})
export class UserDialog {
  protected readonly ref = inject<MatDialogRef<UserDialog, UserAccount | undefined>>(MatDialogRef);
  protected readonly data = inject<UserDialogData>(MAT_DIALOG_DATA);
  private readonly users = inject(UserService);
  private readonly errors = inject(ApiErrorTranslator);

  protected readonly user = this.data.user;
  protected readonly saving = signal(false);
  protected readonly formError = signal<string | null>(null);

  protected readonly roleOptions: SelectOption[] = ROLES.map((role) => ({
    value: role,
    label: roleLabel(role),
    translate: true,
  }));

  protected readonly form = new FormGroup({
    fullName: new FormControl(this.user?.fullName ?? '', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(120)],
    }),
    username: new FormControl(this.user?.username ?? '', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(USERNAME_PATTERN)],
    }),
    role: new FormControl<string>(this.user?.role ?? 'receptionist', { nonNullable: true }),
    password: new FormControl('', {
      nonNullable: true,
      validators: this.user
        ? []
        : [Validators.required, Validators.minLength(10), Validators.maxLength(128)],
    }),
  });

  constructor() {
    if (this.data.self) this.form.controls.role.disable();
  }

  protected submit(): void {
    if (this.saving()) return;
    const fullName = this.form.controls.fullName.value.trim();
    this.form.controls.fullName.setValue(fullName);
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const input = {
      fullName,
      username: this.form.controls.username.value.trim(),
      role: this.form.controls.role.value as UserRole,
    };
    const request: Observable<UserAccount> = this.user
      ? this.users.update(
          this.user.id,
          this.data.self ? { fullName, username: input.username } : input,
        )
      : this.users.create({ ...input, password: this.form.controls.password.value });

    this.saving.set(true);
    this.formError.set(null);
    request.subscribe({
      next: (saved) => this.ref.close(saved),
      error: (error: unknown) => {
        this.saving.set(false);
        this.formError.set(
          showOnFields(error, this.errors, this.form.controls, { ERR_USERNAME_TAKEN: 'username' }),
        );
      },
    });
  }
}
