import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormArray, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { DateAdapter } from '@angular/material/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe } from '@ngx-translate/core';
import { forkJoin } from 'rxjs';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { InsuranceLettersService } from '../../core/services/insurance-letters.service';
import { TariffsService } from '../../core/services/tariffs.service';
import type {
  InsuranceLetterTemplate,
  PatientInsuranceLetter,
  Tariff,
} from '../../core/models/common.model';
import { LoadError } from '../../shared/components/load-error';
import {
  PbBanner,
  PbButton,
  PbDateField,
  PbFilterChips,
  PbTextField,
  type FilterChipOption,
  type TextFieldOption,
} from '../../shared/ui';
import { foldKey } from '../tariffs/tariff-sections';
import { sortTemplates } from '../prescriptions/prescription-format';
import {
  InsuranceLetterLines,
  type LetterLineForm,
  letterLineForm,
  letterLinesValue,
} from './insurance-letter-lines';

export interface InsuranceLetterPrintDialogData {
  patientId: string;
  /** Insurers on the patient's earlier letters, newest first: the first is filled in. */
  insurers: readonly string[];
}

/** The letter as recorded in the patient's file, ready to print. */
export type InsuranceLetterPrintDialogResult = PatientInsuranceLetter | undefined;

/**
 * Issue an insurance letter for a patient: pick the draft, say which
 * insurer and which day, list the services from the draft's tariffs — so
 * cosmetic work, which insurers refuse, is not on offer — and print.
 */
@Component({
  selector: 'pb-insurance-letter-print-dialog',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    MatDialogModule,
    MatProgressBarModule,
    TranslatePipe,
    LoadError,
    PbBanner,
    PbButton,
    PbDateField,
    PbFilterChips,
    PbTextField,
    InsuranceLetterLines,
  ],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()">
      <h2 mat-dialog-title>{{ 'insuranceLetterPrint.title' | translate }}</h2>
      <mat-dialog-content class="form">
        @if (formError(); as message) {
          <pb-banner tone="error" size="compact" icon="error" role="alert">{{ message }}</pb-banner>
        }
        @switch (state()) {
          @case ('loading') {
            <mat-progress-bar mode="indeterminate" />
          }
          @case ('failed') {
            <pb-load-error
              [message]="'insuranceLetterPrint.loadFailed' | translate"
              (retry)="load()"
            />
          }
          @default {
            @if (options().length === 0) {
              <p class="note">{{ 'insuranceLetterPrint.none' | translate }}</p>
            } @else {
              <pb-filter-chips
                [options]="options()"
                [selected]="chosen() ? [chosen()!.id] : []"
                (selectedChange)="choose($event[0])"
                [ariaLabel]="'insuranceLetterPrint.chooseAria' | translate"
              />
              @if (chosen()) {
                <div class="head" animate.enter="pb-enter">
                  <pb-text-field
                    [control]="form.controls.insurer"
                    [label]="'insuranceLetterPrint.insurer' | translate"
                    [hint]="'insuranceLetterPrint.insurerHint' | translate"
                    [options]="insurerOptions()"
                    [maxlength]="80"
                  />
                  <pb-date-field
                    [control]="form.controls.serviceDate"
                    [label]="'insuranceLetterPrint.serviceDate' | translate"
                    [hint]="'insuranceLetterPrint.serviceDateHint' | translate"
                  />
                </div>
                <pb-insurance-letter-lines
                  [lines]="form.controls.lines"
                  [tariffs]="services()"
                  animate.enter="pb-enter"
                />
              } @else {
                <p class="note">{{ 'insuranceLetterPrint.choose' | translate }}</p>
              }
            }
          }
        }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <pb-button variant="text" (click)="ref.close()" [disabled]="saving()">
          {{ 'action.cancel' | translate }}
        </pb-button>
        <pb-button
          variant="flat"
          type="submit"
          icon="print"
          [disabled]="!chosen()"
          [loading]="saving()"
          [loadingText]="'common.saving' | translate"
        >
          {{ 'insuranceLetterPrint.print' | translate }}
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

    .head {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));
      /* Stacked on a phone, each field's hint keeps clear of the next label. */
      gap: var(--pb-space-2) var(--pb-space-3);
    }

    .note {
      margin: 0;
      font: var(--mat-sys-body-medium);
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class InsuranceLetterPrintDialog {
  protected readonly ref =
    inject<MatDialogRef<InsuranceLetterPrintDialog, InsuranceLetterPrintDialogResult>>(
      MatDialogRef,
    );
  protected readonly data = inject<InsuranceLetterPrintDialogData>(MAT_DIALOG_DATA);
  private readonly letters = inject(InsuranceLettersService);
  private readonly tariffs = inject(TariffsService);
  private readonly dates = inject<DateAdapter<Date>>(DateAdapter);
  private readonly errors = inject(ApiErrorTranslator);

  protected readonly state = signal<'loading' | 'loaded' | 'failed'>('loading');
  private readonly templates = signal<InsuranceLetterTemplate[]>([]);
  private readonly allTariffs = signal<Tariff[]>([]);
  protected readonly options = computed<FilterChipOption[]>(() =>
    sortTemplates(this.templates()).map((t) => ({ value: t.id, label: t.title })),
  );
  protected readonly chosen = signal<InsuranceLetterTemplate | null>(null);
  /** The chosen draft's services: only its tariff headings, so never cosmetic work it leaves out. */
  protected readonly services = computed(() => {
    const headings = new Set(this.chosen()?.categories ?? []);
    return this.allTariffs().filter((t) => headings.has(t.category));
  });

  protected readonly form = new FormGroup({
    insurer: new FormControl(this.data.insurers[0] ?? '', {
      nonNullable: true,
      validators: Validators.maxLength(80),
    }),
    /** The day it was done and paid: today, as a rule, when the patient asks at the desk. */
    serviceDate: new FormControl<Date | null>(new Date()),
    lines: new FormArray<LetterLineForm>([letterLineForm()]),
  });
  protected readonly saving = signal(false);
  protected readonly formError = signal<string | null>(null);

  private readonly insurerTyped = toSignal(this.form.controls.insurer.valueChanges, {
    initialValue: this.form.controls.insurer.value,
  });
  protected readonly insurerOptions = computed<TextFieldOption[]>(() => {
    const typed = foldKey(this.insurerTyped());
    return this.data.insurers
      .filter((i) => !typed || (foldKey(i).includes(typed) && foldKey(i) !== typed))
      .map((i) => ({ value: i, label: i }));
  });

  constructor() {
    this.load();
  }

  protected load(): void {
    this.state.set('loading');
    forkJoin({ templates: this.letters.templates(), tariffs: this.tariffs.list() }).subscribe({
      next: ({ templates, tariffs }) => {
        this.templates.set(templates);
        this.allTariffs.set(tariffs);
        this.state.set('loaded');
      },
      error: () => this.state.set('failed'),
    });
  }

  /** Another draft keeps the services typed so far; only what is offered changes. */
  protected choose(id: string | undefined): void {
    this.chosen.set(this.templates().find((t) => t.id === id) ?? null);
  }

  protected submit(): void {
    const template = this.chosen();
    if (this.saving() || !template) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const { insurer, serviceDate } = this.form.getRawValue();
    this.saving.set(true);
    this.formError.set(null);
    this.letters
      .issue(this.data.patientId, {
        title: template.title,
        insurer: insurer.trim() || null,
        serviceDate: serviceDate ? this.dates.toIso8601(serviceDate) : null,
        body: template.body,
        lines: letterLinesValue(this.form.controls.lines),
      })
      .subscribe({
        next: (issued) => this.ref.close(issued),
        error: (error: unknown) => {
          this.saving.set(false);
          this.formError.set(this.errors.translate(error));
        },
      });
  }
}
