import { Component, computed, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { AuthService } from '../../core/services/auth.service';
import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import type { ActiveSession } from '../../core/models/common.model';
import { jalaliStamp } from '../../shared/pipes/jalali.pipe';
import { PbBanner, PbButton, PbStatusChip, PbSurface } from '../../shared/ui';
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
  private readonly snackBar = inject(MatSnackBar);
  private readonly errors = inject(ApiErrorTranslator);
  private readonly i18n = inject(TranslateService);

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
        signedIn: jalaliStamp(s.createdAt),
        lastSeen: jalaliStamp(s.lastSeenAt),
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
    if (this.ending()) return;
    this.ending.set(session.id);
    this.auth.endSession(session.id).subscribe({
      next: () => {
        this.ending.set(null);
        this.sessions.update((list) => list?.filter((s) => s.id !== session.id) ?? null);
      },
      error: (error: unknown) => {
        this.ending.set(null);
        this.snackBar.open(this.errors.translate(error), this.i18n.instant('action.dismiss'));
      },
    });
  }
}
