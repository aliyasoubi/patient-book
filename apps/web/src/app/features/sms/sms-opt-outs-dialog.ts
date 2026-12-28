import { Component, inject, signal } from '@angular/core';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { isHandledByCaller } from '../../core/interceptors/error.interceptor';
import { PhonePipe } from '../../shared/pipes/phone.pipe';
import { PbButton, ToastService } from '../../shared/ui';
import type { SmsOptOut } from './data/sms.model';
import { SmsService } from './data/sms.service';

/** The numbers that get no invitation, each able to be put back. Closes true when any was. */
@Component({
  selector: 'pb-sms-opt-outs-dialog',
  standalone: true,
  imports: [MatDialogModule, TranslatePipe, PbButton, PhonePipe],
  template: `
    <h2 mat-dialog-title>{{ 'sms.optOuts' | translate }}</h2>
    <mat-dialog-content>
      @if (rows(); as list) {
        <ul class="list">
          @for (row of list; track row.mobile) {
            <li class="row" animate.leave="pb-leave">
              <span class="who">
                <strong>{{ row.name }}</strong>
                <small dir="ltr">{{ row.mobile | phone }}</small>
              </span>
              <pb-button variant="text" [disabled]="busy()" (click)="restore(row)">
                {{ 'sms.optIn' | translate }}
              </pb-button>
            </li>
          } @empty {
            <li class="none">{{ 'sms.optOutsEmpty' | translate }}</li>
          }
        </ul>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <pb-button variant="text" (click)="ref.close(changed)">
        {{ 'action.dismiss' | translate }}
      </pb-button>
    </mat-dialog-actions>
  `,
  styles: `
    .list {
      display: flex;
      flex-direction: column;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .row {
      display: flex;
      align-items: center;
      gap: var(--pb-space-3);
      padding-block: var(--pb-space-2);

      & + & {
        border-block-start: 1px solid var(--pb-neutral-100);
      }
    }

    .who {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-inline-size: 0;
    }

    small,
    .none {
      color: var(--mat-sys-on-surface-variant);
    }

    small {
      align-self: flex-start;
    }
  `,
})
export class SmsOptOutsDialog {
  protected readonly ref = inject<MatDialogRef<SmsOptOutsDialog, boolean>>(MatDialogRef);
  private readonly sms = inject(SmsService);
  private readonly toast = inject(ToastService);
  private readonly errors = inject(ApiErrorTranslator);

  protected readonly rows = signal<SmsOptOut[] | null>(null);
  protected readonly busy = signal(false);
  protected changed = false;

  constructor() {
    this.sms.optOuts().subscribe({
      next: (rows) => this.rows.set(rows),
      error: () => this.ref.close(false),
    });
  }

  protected restore(row: SmsOptOut): void {
    this.busy.set(true);
    this.sms.optIn(row.mobile).subscribe({
      next: () => {
        this.busy.set(false);
        this.changed = true;
        this.rows.update((list) => (list ?? []).filter((r) => r.mobile !== row.mobile));
      },
      error: (error: unknown) => {
        this.busy.set(false);
        if (isHandledByCaller(error)) this.toast.error(this.errors.translate(error));
      },
    });
  }
}
