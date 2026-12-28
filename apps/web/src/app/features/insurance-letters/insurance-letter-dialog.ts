import { ScrollEdges } from '../../shared/ui/scroll-edges';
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
import type {
  InsuranceLetterKind,
  InsuranceLetterTemplate,
  Tariff,
} from '../../core/models/common.model';
import {
  PbBanner,
  PbButton,
  PbFilterChips,
  PbSegmentedButton,
  PbTextField,
  PbTextareaField,
  type FilterChipOption,
  type SegmentOption,
} from '../../shared/ui';
import { showOnFields } from '../inventory/inventory-errors';
import { tariffCategories } from '../tariffs/tariff-sections';
import { MAX_LETTER_LINES } from './insurance-letter-lines';

export interface InsuranceLetterDialogData {
  /** The draft being changed; absent when adding one. */
  template?: InsuranceLetterTemplate;
  /** The price list, for the headings and services to pick from. */
  tariffs: readonly Tariff[];
}

/** Each title once, as a chip. */
function chips(titles: readonly string[]): FilterChipOption[] {
  return [...new Set(titles)].map((title) => ({ value: title, label: title }));
}

/** The saved draft, someone else's edit in between, or a request to remove it. */
export type InsuranceLetterDialogResult =
  InsuranceLetterTemplate | 'conflict' | 'delete' | undefined;

/**
 * Add an insurance letter draft, or change one: the heading it prints
 * under, its paragraph, which tariff headings its services come from, and
 * the services listed on a new letter from the start.
 * Saves itself, so a refused save lands on its field.
 */
@Component({
  selector: 'pb-insurance-letter-dialog',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    ScrollEdges,
    MatDialogModule,
    TranslatePipe,
    PbBanner,
    PbButton,
    PbFilterChips,
    PbSegmentedButton,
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
        <pb-segmented-button
          [options]="kinds"
          [value]="kind()"
          (valueChange)="setKind($event)"
          [ariaLabel]="'insuranceLetterForm.kind' | translate"
        />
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
        @if (serviceOptions().length) {
          <section class="categories">
            <h3 class="categories__label">{{ 'insuranceLetterForm.services' | translate }}</h3>
            <pb-filter-chips
              multiple
              [options]="serviceOptions()"
              [selected]="services()"
              (selectedChange)="services.set($event)"
              [ariaLabel]="'insuranceLetterForm.services' | translate"
            />
            <p class="categories__hint" [class.categories__hint--error]="tooMany()">
              {{
                (tooMany()
                  ? 'insuranceLetterForm.servicesTooMany'
                  : 'insuranceLetterForm.servicesHint'
                ) | translate
              }}
            </p>
          </section>
        }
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
          variant="flat"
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
    chips([...tariffCategories(this.data.tariffs), ...(this.template?.categories ?? [])]),
  );

  protected readonly kinds: readonly SegmentOption[] = [
    { value: 'invoice', label: 'insuranceLetters.kindInvoice' },
    { value: 'estimate', label: 'insuranceLetters.kindEstimate' },
  ];
  protected readonly kind = signal<InsuranceLetterKind>(this.template?.kind ?? 'invoice');

  protected readonly services = signal<string[]>([...(this.template?.services ?? [])]);
  /** The chosen headings' services, and those the draft lists that are on no list. */
  protected readonly serviceOptions = computed<FilterChipOption[]>(() => {
    const headings = new Set(this.selected());
    return chips([
      ...this.data.tariffs.filter((t) => headings.has(t.category)).map((t) => t.title),
      ...(this.template?.services ?? []),
      ...this.services(),
    ]);
  });
  protected readonly tooMany = computed(() => this.services().length > MAX_LETTER_LINES);

  protected setKind(kind: string): void {
    this.kind.set(kind as InsuranceLetterKind);
  }

  protected submit(): void {
    if (this.saving()) return;
    this.tried.set(true);
    if (this.form.invalid || this.selected().length === 0 || this.tooMany()) {
      this.form.markAllAsTouched();
      return;
    }
    const raw = this.form.getRawValue();
    const body: InsuranceLetterTemplateInput = {
      kind: this.kind(),
      title: raw.title.trim(),
      body: raw.body.trim(),
      categories: this.selected(),
      services: this.services(),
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
