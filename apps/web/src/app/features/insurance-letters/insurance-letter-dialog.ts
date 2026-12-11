import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import {
  InsuranceLettersService,
  type InsuranceLetterTemplateInput,
} from '../../core/services/insurance-letters.service';
import type { InsuranceLetterTemplate } from '../../core/models/common.model';
import {
  PbBanner,
  PbButton,
  PbFilterChips,
  PbTextField,
  PbTextareaField,
  type FilterChipOption,
} from '../../shared/ui';
import { showOnFields } from '../inventory/inventory-errors';

export interface InsuranceLetterDialogData {
  /** The draft being changed; absent when adding one. */
  template?: InsuranceLetterTemplate;
  /** The tariff headings to pick the services from, as the price list has them. */
  categories: readonly string[];
}

/** The saved draft, someone else's edit in between, or a request to remove it. */
export type InsuranceLetterDialogResult =
  InsuranceLetterTemplate | 'conflict' | 'delete' | undefined;

/**
 * Add an insurance letter draft, or change one: the heading it prints
 * under, its paragraph, and which tariff headings its services come from.
 * Saves itself, so a refused save lands on its field.
 */
@Component({
  selector: 'pb-insurance-letter-dialog',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    MatDialogModule,
    TranslatePipe,
    PbBanner,
    PbButton,
    PbFilterChips,
    PbTextField,
    PbTextareaField,
  ],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()">
      <h2 mat-dialog-title>
        {{
          (template ? 'insuranceLetterForm.editTitle' : 'insuranceLetterForm.createTitle')
            | translate
        }}
      </h2>
      <mat-dialog-content class="form">
        @if (formError(); as message) {
          <pb-banner tone="error" size="compact" icon="error" role="alert">{{ message }}</pb-banner>
        }
        <pb-text-field
          [control]="form.controls.title"
          [label]="'insuranceLetterForm.title' | translate"
          [hint]="'insuranceLetterForm.titleHint' | translate"
          [maxlength]="80"
        />
        <pb-textarea-field
          [control]="form.controls.body"
          [label]="'insuranceLetterForm.body' | translate"
          [hint]="'insuranceLetterForm.bodyHint' | translate"
          [rows]="4"
          [maxlength]="1000"
        />
        <section class="categories">
          <h3 class="categories__label">{{ 'insuranceLetterForm.categories' | translate }}</h3>
          <pb-filter-chips
            multiple
            [options]="options()"
            [selected]="selected()"
            (selectedChange)="selected.set($event)"
            [ariaLabel]="'insuranceLetterForm.categories' | translate"
          />
          <p class="categories__hint" [class.categories__hint--error]="noneChosen()">
            {{
              (noneChosen()
                ? 'insuranceLetterForm.categoriesRequired'
                : 'insuranceLetterForm.categoriesHint'
              ) | translate
            }}
          </p>
        </section>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        @if (template) {
          <pb-button
            class="delete"
            variant="text"
            tone="danger"
            icon="delete"
            [disabled]="saving()"
            (click)="ref.close('delete')"
          >
            {{ 'insuranceLetterForm.delete' | translate }}
          </pb-button>
        }
        <pb-button variant="text" (click)="ref.close()" [disabled]="saving()">
          {{ 'action.cancel' | translate }}
        </pb-button>
        <pb-button
          variant="text"
          type="submit"
          icon="save"
          [loading]="saving()"
          [loadingText]="'common.saving' | translate"
        >
          {{ 'insuranceLetterForm.save' | translate }}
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

    .categories {
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-2);
    }

    .categories__label {
      margin: 0;
      font: var(--mat-sys-title-small);
    }

    .categories__hint {
      margin: 0;
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);

      &--error {
        color: var(--mat-sys-error);
      }
    }

    /* Away from Save, at the start of the row: removing is not the next step. */
    .delete {
      margin-inline-end: auto;
    }
  `,
})
export class InsuranceLetterDialog {
  protected readonly ref =
    inject<MatDialogRef<InsuranceLetterDialog, InsuranceLetterDialogResult>>(MatDialogRef);
  private readonly data = inject<InsuranceLetterDialogData>(MAT_DIALOG_DATA);
  private readonly letters = inject(InsuranceLettersService);
  private readonly errors = inject(ApiErrorTranslator);

  protected readonly template = this.data.template ?? null;
  protected readonly saving = signal(false);
  protected readonly formError = signal<string | null>(null);

  protected readonly form = new FormGroup({
    title: new FormControl(this.template?.title ?? '', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(80)],
    }),
    body: new FormControl(this.template?.body ?? '', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(1000)],
    }),
  });

  protected readonly selected = signal<string[]>([...(this.template?.categories ?? [])]);
  /** Shown once Save was tried with none: a draft with no services to pick from is not one. */
  private readonly tried = signal(false);
  protected readonly noneChosen = computed(() => this.tried() && this.selected().length === 0);

  /** The price list's headings, and any the draft names that the list no longer has. */
  protected readonly options = computed<FilterChipOption[]>(() =>
    [...new Set([...this.data.categories, ...(this.template?.categories ?? [])])].map((c) => ({
      value: c,
      label: c,
    })),
  );

  protected submit(): void {
    if (this.saving()) return;
    this.tried.set(true);
    if (this.form.invalid || this.selected().length === 0) {
      this.form.markAllAsTouched();
      return;
    }
    const raw = this.form.getRawValue();
    const body: InsuranceLetterTemplateInput = {
      title: raw.title.trim(),
      body: raw.body.trim(),
      categories: this.selected(),
    };
    this.saving.set(true);
    this.formError.set(null);
    const request = this.template
      ? this.letters.updateTemplate(this.template.id, {
          ...body,
          expectedVersion: this.template.version,
        })
      : this.letters.createTemplate(body);
    request.subscribe({
      next: (saved) => this.ref.close(saved),
      error: (error: unknown) => {
        this.saving.set(false);
        if (
          error instanceof HttpErrorResponse &&
          (error.error as { code?: string } | null)?.code ===
            'ERR_INSURANCE_LETTER_TEMPLATE_MODIFIED'
        ) {
          this.ref.close('conflict');
          return;
        }
        this.formError.set(
          showOnFields(
            error,
            this.errors,
            { title: this.form.controls.title },
            { ERR_INSURANCE_LETTER_TEMPLATE_TITLE_TAKEN: 'title' },
          ),
        );
      },
    });
  }
}
