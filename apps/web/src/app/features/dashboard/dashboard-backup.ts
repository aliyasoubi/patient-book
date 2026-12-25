import { Component, computed, inject, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';

import { RegistryService } from '../../core/services/registry.service';
import type { BackupStatus } from '../../core/models/common.model';
import { jalaliStamp } from '../../shared/pipes/jalali.pipe';
import { PbBanner } from '../../shared/ui';

/**
 * Tells an administrator that the server's nightly backup has stopped, and
 * from when on the records have no copy. Asked once each time the dashboard
 * opens; closed and out of the way while all is well.
 */
@Component({
  selector: 'pb-dashboard-backup',
  standalone: true,
  imports: [PbBanner],
  host: { class: 'pb-reveal', '[class.is-open]': '!!notice()' },
  template: `
    <div>
      @if (notice(); as text) {
        <pb-banner tone="error" icon="alert-triangle" role="alert" [title]="text.title">
          {{ text.body }}
        </pb-banner>
      }
    </div>
  `,
  styles: `
    /* The full width of the page's column, not only of its own words. */
    :host(.pb-reveal) {
      align-self: stretch;
    }
  `,
})
export class DashboardBackup {
  private readonly i18n = inject(TranslateService);
  private readonly status = signal<BackupStatus | null>(null);

  protected readonly notice = computed(() => {
    this.i18n.currentLang();
    const status = this.status();
    if (!status?.late) return null;
    return {
      title: this.i18n.instant('dashboard.backupLate'),
      body: status.lastGoodAt
        ? this.i18n.instant('dashboard.backupLateSince', {
            when: jalaliStamp(status.lastGoodAt, this.i18n),
          })
        : this.i18n.instant('dashboard.backupLateNever'),
    };
  });

  constructor() {
    inject(RegistryService)
      .backupStatus()
      .subscribe({
        next: (status) => this.status.set(status),
        // Nobody asked for this read. If the server is out of reach, the
        // dashboard's own lists say so.
        error: () => undefined,
      });
  }
}
