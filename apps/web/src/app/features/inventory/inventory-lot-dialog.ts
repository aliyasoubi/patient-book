import { ScrollEdges } from '../../shared/ui/scroll-edges';
import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, type ValidatorFn, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { InventoryService } from '../../core/services/inventory.service';
import type { InventoryItemDetail, InventoryLot } from '../../core/models/common.model';
import { toLatinDigits } from '../../shared/validators';
import { PbBanner, PbButton, PbTextField } from '../../shared/ui';
import { showOnFields } from './inventory-errors';
import { InventoryExpiryField } from './inventory-expiry';

export interface InventoryLotDialogData {
  itemId: string;
  lot: InventoryLot;
  /** An implant, graft or membrane: what a recall is traced through. */
  traceable: boolean;
}

/**
 * Put right what a batch's packs say — a lot number or an expiry typed wrong
 * on delivery. How many are left is not here: that moves by a movement. On a
 * traceable item what the batch already says can be corrected, not cleared.
 */
@Component({
  selector: 'pb-inventory-lot-dialog',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    ScrollEdges,
    MatDialogModule,
    TranslatePipe,
    InventoryExpiryField,
    PbBanner,
    PbButton,
    PbTextField,
  ],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()">
      <h2 mat-dialog-title>{{ 'inventoryLot.title' | translate }}</h2>
      <mat-dialog-content class="form">
        @if (formError(); as message) {
          <pb-banner tone="error" size="compact" icon="error" role="alert">{{ message }}</pb-banner>
        }
        <pb-text-field
          [control]="form.controls.lotNumber"
          [label]="'inventoryMove.lotNumber' | translate"
          [errorMessages]="requiredErrors"
          [maxlength]="60"
          [ltr]="true"
        />
        <pb-inventory-expiry-field
          [control]="form.controls.expiry"
          [errorMessages]="requiredErrors"
        />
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
          {{ 'inventoryForm.save' | translate }}
        </pb-button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    .form {
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-3);
    }
  `,
})
export class InventoryLotDialog {
  protected readonly ref =
    inject<MatDialogRef<InventoryLotDialog, InventoryItemDetail | undefined>>(MatDialogRef);
  private readonly data = inject<InventoryLotDialogData>(MAT_DIALOG_DATA);
  private readonly inventory = inject(InventoryService);
  private readonly errors = inject(ApiErrorTranslator);
  private readonly i18n = inject(TranslateService);

  protected readonly saving = signal(false);
  protected readonly formError = signal<string | null>(null);
  protected readonly form = inject(FormBuilder).nonNullable.group({
    lotNumber: [
      this.data.lot.lotNumber ?? '',
      this.keeps(this.data.lot.lotNumber, Validators.maxLength(60)),
    ],
    expiry: [
      this.data.lot.expiry ?? '',
      this.keeps(this.data.lot.expiry, Validators.maxLength(20)),
    ],
  });
  protected readonly requiredErrors = {
    required: this.i18n.instant('inventoryMove.lotRequired'),
  };

  /** Required once set, on a traceable batch; one still blank may stay so. */
  private keeps(value: string | null, max: ValidatorFn): ValidatorFn[] {
    return this.data.traceable && value ? [Validators.required, max] : [max];
  }

  protected submit(): void {
    if (this.saving() || this.form.invalid) return;
    const raw = this.form.getRawValue();
    this.saving.set(true);
    this.formError.set(null);
    this.inventory
      .updateLot(this.data.itemId, this.data.lot.id, {
        lotNumber: raw.lotNumber.trim() || null,
        expiry: toLatinDigits(raw.expiry).trim() || null,
      })
      .subscribe({
        next: (saved) => this.ref.close(saved),
        error: (error: unknown) => {
          this.saving.set(false);
          this.formError.set(
            showOnFields(error, this.errors, this.form.controls, {
              ERR_INVENTORY_LOT_EXISTS: 'lotNumber',
            }),
          );
        },
      });
  }
}
