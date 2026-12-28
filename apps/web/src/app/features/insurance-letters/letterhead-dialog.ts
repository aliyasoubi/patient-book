import { ScrollEdges } from '../../shared/ui/scroll-edges';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import type { ClinicLetterhead } from '../../core/models/common.model';
import { InsuranceLettersService } from '../../core/services/insurance-letters.service';
import { PbBanner, PbButton, PbTextField } from '../../shared/ui';
import { toLatinDigits } from '../../shared/validators';
import { showOnFields } from '../inventory/inventory-errors';

/** The API takes no more: past it, A5 has no room left for the letter. */
const MAX_MARGIN_MM = 80;

const millimetres = (value: string): number => Number(toLatinDigits(value).trim());

function marginField(value: number): FormControl<string> {
  return new FormControl(String(value), {
    nonNullable: true,
    validators: [
      Validators.required,
      ({ value: typed }) => {
        const mm = millimetres(String(typed));
        return Number.isInteger(mm) && mm >= 0 && mm <= MAX_MARGIN_MM ? null : { pattern: true };
      },
    ],
  });
}

/**
 * The clinic's letterhead: what is drawn on plain paper and in a PDF, and
 * how much room the paper that comes with it printed needs, either way up —
 * the numbers a test print corrects.
 */
@Component({
  selector: 'pb-letterhead-dialog',
  standalone: true,
  imports: [ReactiveFormsModule, ScrollEdges, MatDialogModule, TranslatePipe, PbBanner, PbButton, PbTextField],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()">
      <h2 mat-dialog-title>{{ 'letterheadForm.title' | translate }}</h2>
      <mat-dialog-content class="form">
        @if (formError(); as message) {
          <pb-banner tone="error" size="compact" icon="error" role="alert">{{ message }}</pb-banner>
        }
        <div class="pair">
          <pb-text-field
            [control]="form.controls.name"
            [label]="'letterheadForm.name' | translate"
            [hint]="'letterheadForm.nameHint' | translate"
            [maxlength]="80"
          />
          <pb-text-field
            [control]="form.controls.licenseNo"
            [label]="'letterheadForm.licenseNo' | translate"
            inputmode="numeric"
            [maxlength]="20"
          />
        </div>
        <pb-text-field
          [control]="form.controls.title"
          [label]="'letterheadForm.jobTitle' | translate"
          [hint]="'letterheadForm.jobTitleHint' | translate"
          [maxlength]="120"
        />
        <pb-text-field
          [control]="form.controls.address"
          [label]="'letterheadForm.address' | translate"
          [maxlength]="200"
        />
        <pb-text-field
          [control]="form.controls.phone"
          [label]="'letterheadForm.phone' | translate"
          [maxlength]="80"
        />
        <section class="paper">
          <h3 class="paper__title">{{ 'letterheadForm.paper' | translate }}</h3>
          <p class="paper__hint">{{ 'letterheadForm.paperHint' | translate }}</p>
          <h4 class="paper__way">{{ 'letterheadForm.landscape' | translate }}</h4>
          <div class="pair">
            <pb-text-field
              [control]="form.controls.landscapeTopMm"
              [label]="'letterheadForm.top' | translate"
              inputmode="numeric"
              [maxlength]="2"
            />
            <pb-text-field
              [control]="form.controls.landscapeBottomMm"
              [label]="'letterheadForm.bottom' | translate"
              inputmode="numeric"
              [maxlength]="2"
            />
          </div>
          <h4 class="paper__way">{{ 'letterheadForm.portrait' | translate }}</h4>
          <div class="pair">
            <pb-text-field
              [control]="form.controls.topMm"
              [label]="'letterheadForm.top' | translate"
              inputmode="numeric"
              [maxlength]="2"
            />
            <pb-text-field
              [control]="form.controls.bottomMm"
              [label]="'letterheadForm.bottom' | translate"
              inputmode="numeric"
              [maxlength]="2"
            />
          </div>
        </section>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <pb-button variant="text" (click)="ref.close()" [disabled]="saving()">
          {{ 'action.cancel' | translate }}
        </pb-button>
        <pb-button
          variant="flat"
          type="submit"
          icon="save"
          [loading]="saving()"
          [loadingText]="'common.saving' | translate"
        >
          {{ 'letterheadForm.save' | translate }}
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

    .pair {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
      gap: var(--pb-space-3);
    }

    .paper {
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-2);
      padding-block-start: var(--pb-space-3);
      border-block-start: 1px dashed var(--pb-neutral-200);
    }

    .paper__title {
      margin: 0;
      font: var(--mat-sys-title-small);
    }

    .paper__way {
      margin: 0;
      font: var(--mat-sys-label-large);
    }

    .paper__hint {
      margin: 0;
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class LetterheadDialog {
  protected readonly ref =
    inject<MatDialogRef<LetterheadDialog, ClinicLetterhead | 'conflict'>>(MatDialogRef);
  private readonly letterhead = inject<ClinicLetterhead>(MAT_DIALOG_DATA);
  private readonly letters = inject(InsuranceLettersService);
  private readonly errors = inject(ApiErrorTranslator);

  protected readonly saving = signal(false);
  protected readonly formError = signal<string | null>(null);
  protected readonly form = new FormGroup({
    name: new FormControl(this.letterhead.name, {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(80)],
    }),
    title: new FormControl(this.letterhead.title, { nonNullable: true }),
    licenseNo: new FormControl(this.letterhead.licenseNo, { nonNullable: true }),
    phone: new FormControl(this.letterhead.phone, { nonNullable: true }),
    address: new FormControl(this.letterhead.address, { nonNullable: true }),
    topMm: marginField(this.letterhead.topMm),
    bottomMm: marginField(this.letterhead.bottomMm),
    landscapeTopMm: marginField(this.letterhead.landscapeTopMm),
    landscapeBottomMm: marginField(this.letterhead.landscapeBottomMm),
  });

  protected submit(): void {
    if (this.saving()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const raw = this.form.getRawValue();
    this.saving.set(true);
    this.formError.set(null);
    this.letters
      .updateLetterhead({
        name: raw.name.trim(),
        title: raw.title.trim(),
        licenseNo: raw.licenseNo.trim(),
        phone: raw.phone.trim(),
        address: raw.address.trim(),
        topMm: millimetres(raw.topMm),
        bottomMm: millimetres(raw.bottomMm),
        landscapeTopMm: millimetres(raw.landscapeTopMm),
        landscapeBottomMm: millimetres(raw.landscapeBottomMm),
        expectedVersion: this.letterhead.version,
      })
      .subscribe({
        next: (saved) => this.ref.close(saved),
        error: (error: unknown) => {
          this.saving.set(false);
          if (
            error instanceof HttpErrorResponse &&
            (error.error as { code?: string } | null)?.code === 'ERR_LETTERHEAD_MODIFIED'
          ) {
            this.ref.close('conflict');
            return;
          }
          this.formError.set(showOnFields(error, this.errors, this.form.controls));
        },
      });
  }
}
