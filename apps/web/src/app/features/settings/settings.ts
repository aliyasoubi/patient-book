import { Component, computed, inject } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

import { AuthService } from '../../core/services/auth.service';
import { Accent, ThemeService, ThemeMode } from '../../core/services/theme.service';
import { Users } from './users';
import { roleLabel } from '../../shared/labels';
import { PbButton, PbIcon, PbPage, PbPageHeader, PbSwitcher } from '../../shared/ui';
import type { SwitcherOption } from '../../shared/ui';

/**
 * Appearance, account and staff management. Backups and the
 * Excel export/reconcile tools are deliberately not here: they are operated from
 * the server's terminal (see the README), not from the clinic's screens.
 */
@Component({
  selector: 'pb-settings',
  standalone: true,
  imports: [PbButton, PbIcon, PbSwitcher, PbPageHeader, TranslatePipe, PbPage, Users],
  templateUrl: './settings.html',
  styleUrl: './settings.scss',
})
export class Settings {
  protected readonly auth = inject(AuthService);
  protected readonly theme = inject(ThemeService);

  protected readonly roleLabel = roleLabel;

  protected readonly modes: readonly SwitcherOption[] = [
    { value: 'system', label: 'settings.automatic', icon: 'device-desktop' },
    { value: 'light', label: 'settings.light', icon: 'sun' },
    { value: 'dark', label: 'settings.dark', icon: 'moon' },
  ];
  protected readonly accents: readonly { value: Accent; label: string }[] = [
    { value: 'orange', label: 'settings.accentOrange' },
    { value: 'sage', label: 'settings.accentSage' },
    { value: 'dusk', label: 'settings.accentDusk' },
  ];
  /** The letter on the person's tile. */
  protected readonly initial = computed(() => (this.auth.user()?.fullName ?? '').trim().charAt(0));

  protected setTheme(mode: ThemeMode): void {
    this.theme.set(mode);
  }
}
