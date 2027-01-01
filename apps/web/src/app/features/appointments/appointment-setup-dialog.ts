import { ScrollEdges } from '../../shared/ui/scroll-edges';
import { Component, computed, inject, signal } from '@angular/core';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';

import { formatPersianNumber } from '../../shared/pipes/persian-number.pipe';
import { PbButton, PbIconButton, PbSegmentedButton, PbSwitch } from '../../shared/ui';
import type { SegmentOption } from '../../shared/ui';
import type { Dentist } from './data/appointment.model';
import { AppointmentSetupService } from './data/appointment-setup.service';
import { DentistMark } from './dentist-mark';
import { DentistNameDialog } from './dentist-name-dialog';

/** The counts offered at a tap; a clinic already set higher keeps its own beside them. */
const UNITS = [1, 2, 3, 4, 5, 6];

/**
 * What the book is kept by: how many dental units the clinic has, and the
 * dentists visits are booked with. Each change is saved as it is made. A
 * dentist who leaves is switched off, not deleted: their visits still name them.
 */
@Component({
  selector: 'pb-appointment-setup-dialog',
  standalone: true,
  imports: [
    DentistMark,
    ScrollEdges,
    MatDialogModule,
    TranslatePipe,
    PbButton,
    PbIconButton,
    PbSegmentedButton,
    PbSwitch,
  ],
  template: `
    <h2 mat-dialog-title>{{ 'appointments.setup' | translate }}</h2>
    <mat-dialog-content class="setup">
      <section>
        <h3>{{ 'appointments.units' | translate }}</h3>
        <p>{{ 'appointments.unitsHint' | translate }}</p>
        <pb-segmented-button
          [options]="unitOptions()"
          [value]="'' + setup.units()"
          (valueChange)="setUnits($event)"
          [ariaLabel]="'appointments.units' | translate"
          [stretch]="true"
        />
      </section>

      <section>
        <h3>{{ 'appointments.dentists' | translate }}</h3>
        <p>{{ 'appointments.dentistsHint' | translate }}</p>
        <ul class="dentists">
          @for (d of setup.dentists(); track d.id) {
            <li class="dentists__item" [class.is-off]="!d.isActive">
              <pb-dentist-mark [dentist]="d" />
              <span class="dentists__name">{{ d.name }}</span>
              <pb-switch
                [checked]="d.isActive"
                [disabled]="busy() === d.id"
                (checkedChange)="setActive(d, $event)"
              >
                {{ 'appointments.dentistActive' | translate }}
              </pb-switch>
              <pb-icon-button
                icon="edit"
                size="compact"
                (click)="openName(d)"
                [ariaLabel]="'appointments.renameDentist' | translate"
              />
            </li>
          }
        </ul>
        <pb-button variant="text" icon="add" (click)="openName(null)">
          {{ 'appointments.addDentist' | translate }}
        </pb-button>
      </section>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <pb-button variant="text" type="button" mat-dialog-close>
        {{ 'action.dismiss' | translate }}
      </pb-button>
    </mat-dialog-actions>
  `,
  styleUrl: './appointment-setup-dialog.scss',
})
export class AppointmentSetupDialog {
  protected readonly setup = inject(AppointmentSetupService);
  private readonly dialog = inject(MatDialog);

  /** The dentist whose switch is mid-flight. */
  protected readonly busy = signal<string | null>(null);

  protected readonly unitOptions = computed<SegmentOption[]>(() =>
    [...new Set([...UNITS, this.setup.units()])].map((n) => ({
      value: String(n),
      label: formatPersianNumber(n),
    })),
  );

  constructor() {
    this.setup.load();
  }

  protected setUnits(value: string): void {
    // A failure the interceptor has already said; the count shown stays the saved one.
    this.setup.setUnits(Number(value)).subscribe({ error: () => this.setup.load() });
  }

  /** Add a dentist (`null`), or rename one. */
  protected openName(dentist: Dentist | null): void {
    this.dialog.open(DentistNameDialog, { data: dentist, width: '420px', maxWidth: '92vw' });
  }

  /** Off: not offered for new visits. Their old ones keep naming them. */
  protected setActive(dentist: Dentist, isActive: boolean): void {
    this.busy.set(dentist.id);
    this.setup.updateDentist(dentist.id, { isActive }).subscribe({
      next: () => this.busy.set(null),
      error: () => {
        this.busy.set(null);
        this.setup.load();
      },
    });
  }
}
