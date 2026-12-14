import { Component, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';

import { RouterLink } from '@angular/router';

import { EmptyState } from './empty-state';
import { PersianNumberPipe } from '../pipes/persian-number.pipe';
import { PhonePipe } from '../pipes/phone.pipe';
import { PbIcon } from '../ui/icon/icon';
import type { LineIconName } from '../ui/icon/line-icons';
import { PbIconButton } from '../ui/icon-button/icon-button';
import type { RegistryCase } from '../../core/models/common.model';

/**
 * Shared presentation for the implant and orthodontic registers.
 *
 * Both books number themselves independently of the main patient file, so the
 * register number is shown as its own value alongside the linked patient file.
 * An unlinked row is surfaced, not hidden, so staff can resolve it.
 */
@Component({
  selector: 'pb-registry-table',
  standalone: true,
  imports: [
    MatMenuModule,
    MatTooltipModule,
    RouterLink,
    EmptyState,
    PersianNumberPipe,
    PhonePipe,
    PbIcon,
    PbIconButton,
    MatIconModule,
    TranslatePipe,
  ],
  templateUrl: './registry-table.html',
  styleUrl: './registry-table.scss',
})
export class RegistryTable {
  readonly cases = input.required<RegistryCase[]>();
  readonly icon = input<LineIconName>('tooth-implant');
  readonly emptyTitle = input('');
  readonly emptyHint = input('');
  readonly canEdit = input(false);
  readonly canArchive = input(false);
  /** The rows are archived ones: offer restore instead of edit/archive. */
  readonly archived = input(false);
  /** A first load is in flight: draw the cards to come. */
  readonly loading = input(false);

  protected readonly skeletonCards = Array.from({ length: 12 }, (_, i) => i);

  readonly edit = output<RegistryCase>();
  readonly archive = output<RegistryCase>();
  readonly restore = output<RegistryCase>();

  protected hasActions(): boolean {
    return this.archived() ? this.canArchive() : this.canEdit() || this.canArchive();
  }

  protected patientName(c: RegistryCase): string {
    if (!c.patient) return '';
    return `${c.patient.firstName ?? ''} ${c.patient.lastName ?? ''}`.trim();
  }
}
