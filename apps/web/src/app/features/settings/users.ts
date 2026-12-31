import { Component, computed, inject, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { ToastService } from '../../shared/ui';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { AuthService } from '../../core/services/auth.service';
import { UserService } from '../../core/services/user.service';
import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import type { UserAccount } from '../../core/models/common.model';
import { roleLabel } from '../../shared/labels';
import { jalaliStamp } from '../../shared/pipes/jalali.pipe';
import {
  PbAvatar,
  PbBanner,
  PbButton,
  PbIconButton,
  PbStatusChip,
  PbSurface,
} from '../../shared/ui';
import { ConfirmDialog, type ConfirmData } from '../../shared/components/confirm-dialog';
import { UserDialog, type UserDialogData } from './user-dialog';
import { UserPasswordDialog } from './user-password-dialog';

/**
 * Who may sign in, for an administrator: give each person their own account,
 * set what their role lets them do, and switch an account off when they
 * leave. Accounts are switched off, never deleted, so the history keeps
 * naming who made each change.
 */
@Component({
  selector: 'pb-users',
  standalone: true,
  imports: [
    TranslatePipe,
    PbAvatar,
    PbBanner,
    PbButton,
    PbIconButton,
    PbStatusChip,
    PbSurface,
  ],
  templateUrl: './users.html',
  styleUrl: './users.scss',
})
export class Users {
  private readonly auth = inject(AuthService);
  private readonly userService = inject(UserService);
  private readonly dialog = inject(MatDialog);
  private readonly toast = inject(ToastService);
  private readonly errors = inject(ApiErrorTranslator);
  private readonly i18n = inject(TranslateService);

  protected readonly roleLabel = roleLabel;
  protected readonly failed = signal(false);
  /** The account whose switch is mid-flight. */
  protected readonly busy = signal<string | null>(null);
  private readonly users = signal<UserAccount[] | null>(null);

  /** Accounts in use first, each group by name as the API sorts it. */
  protected readonly rows = computed(() =>
    [...(this.users() ?? [])]
      .sort((a, b) => Number(b.isActive) - Number(a.isActive))
      .map((u) => ({
        ...u,
        self: u.id === this.auth.user()?.id,
        lastLogin: u.lastLoginAt ? jalaliStamp(u.lastLoginAt) : null,
      })),
  );

  constructor() {
    this.load();
  }

  protected load(): void {
    this.failed.set(false);
    this.userService.list().subscribe({
      next: (list) => this.users.set(list),
      error: () => this.failed.set(true),
    });
  }

  /** Add an account (`null`), or edit one. */
  protected openEdit(user: UserAccount | null): void {
    const data: UserDialogData = { user, self: user?.id === this.auth.user()?.id };
    this.dialog
      .open(UserDialog, { data, width: '440px', maxWidth: '92vw' })
      .afterClosed()
      .subscribe((saved) => {
        if (!saved) return;
        this.say(user ? 'users.saved' : 'users.added', saved);
        this.load();
      });
  }

  protected openPassword(user: UserAccount): void {
    this.dialog
      .open(UserPasswordDialog, { data: user, width: '440px', maxWidth: '92vw' })
      .afterClosed()
      .subscribe((done) => {
        if (!done) return;
        this.say('users.passwordReset', user);
        this.load();
      });
  }

  /** Off is asked first: the account cannot sign in, and is signed out wherever it is. */
  protected changeAccess(user: UserAccount): void {
    if (this.busy() || user.id === this.auth.user()?.id) return;
    if (!user.isActive) {
      this.setActive(user, true);
      return;
    }
    const data: ConfirmData = {
      title: this.i18n.instant('users.disableTitle', { name: user.fullName }),
      message: this.i18n.instant('users.disableHint', { username: user.username }),
      confirmLabel: this.i18n.instant('users.disableButton'),
      tone: 'warn',
    };
    this.dialog
      .open(ConfirmDialog, { data, width: '420px', maxWidth: '92vw' })
      .afterClosed()
      .subscribe((confirmed) => {
        if (confirmed) this.setActive(user, false);
      });
  }

  private setActive(user: UserAccount, isActive: boolean): void {
    this.busy.set(user.id);
    this.userService.update(user.id, { isActive }).subscribe({
      next: () => {
        this.busy.set(null);
        this.say(isActive ? 'users.enabled' : 'users.disabled', user);
        this.load();
      },
      error: (error: unknown) => {
        this.busy.set(null);
        this.toast.error(this.errors.translate(error));
        this.load();
      },
    });
  }

  private say(key: string, user: Pick<UserAccount, 'fullName'>): void {
    this.toast.success(this.i18n.instant(key, { name: user.fullName }));
  }
}
