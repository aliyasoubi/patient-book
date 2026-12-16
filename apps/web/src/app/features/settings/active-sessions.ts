import { Component, computed, inject, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { AuthService } from '../../core/services/auth.service';
import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import type { ActiveSession } from '../../core/models/common.model';
import { ConfirmDialog, type ConfirmData } from '../../shared/components/confirm-dialog';
import { jalaliStamp } from '../../shared/pipes/jalali.pipe';
import { PbBanner, PbButton, PbStatusChip, PbSurface, ToastService } from '../../shared/ui';
import { describeDevice, displayIp } from './device';

/**
 * Where the account is signed in — every account, for an administrator — so a
 * computer that should not be signed in can be noticed and signed out.
 */
@Component({
  selector: 'pb-active-sessions',
  standalone: true,
  imports: [MatIconModule, TranslatePipe, PbSurface, PbButton, PbStatusChip, PbBanner],
  templateUrl: './active-sessions.html',
  styleUrl: './active-sessions.scss',
})
export class ActiveSessions {
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly errors = inject(ApiErrorTranslator);
  private readonly dialog = inject(MatDialog);
  private readonly i18n = inject(TranslateService);
  private confirming = false;

  /** Mirrors the API: an administrator is shown every account's sessions. */
  protected readonly everyone = this.auth.can('manageUsers');
  protected readonly failed = signal(false);
  protected readonly ending = signal<string | null>(null);
  private readonly sessions = signal<ActiveSession[] | null>(null);

  /** This browser first, then the most recently used. */
  protected readonly rows = computed(() =>
    [...(this.sessions() ?? [])]
      .sort((a, b) => Number(b.current) - Number(a.current))
      .map((s) => ({
        ...s,
        device: describeDevice(s.userAgent),
        ip: displayIp(s.ip),
        signedIn: jalaliStamp(s.createdAt, this.i18n),
        lastSeen: jalaliStamp(s.lastSeenAt, this.i18n),
      })),
  );

  constructor() {
    this.load();
  }

  /** Public so the account page can show the list again after signing browsers out. */
  load(): void {
    this.failed.set(false);
    this.auth.sessions().subscribe({
      next: (list) => this.sessions.set(list),
      error: () => this.failed.set(true),
    });
  }

  protected end(session: ActiveSession): void {
    if (session.current || this.confirming || this.ending()) return;
    const data: ConfirmData = {
      title: this.i18n.instant('sessions.confirmEndTitle'),
      message: this.i18n.instant('sessions.confirmEndMessage', {
        user: session.user.fullName,
        device:
          describeDevice(session.userAgent).label ?? this.i18n.instant('sessions.unknownDevice'),
        at: jalaliStamp(session.createdAt, this.i18n),
      }),
      confirmLabel: this.i18n.instant('sessions.end'),
      tone: 'warn',
    };
    this.confirming = true;
    this.dialog
      .open(ConfirmDialog, { data, width: '420px', maxWidth: '92vw' })
      .afterClosed()
      .subscribe((confirmed) => {
        this.confirming = false;
        if (confirmed) this.endSession(session.id);
      });
  }

  private endSession(id: string): void {
    this.ending.set(id);
    this.auth.endSession(id).subscribe({
      next: () => {
        this.ending.set(null);
        this.sessions.update((list) => list?.filter((s) => s.id !== id) ?? null);
      },
      error: (error: unknown) => {
        this.ending.set(null);
        this.toast.error(this.errors.translate(error));
      },
    });
  }
}
