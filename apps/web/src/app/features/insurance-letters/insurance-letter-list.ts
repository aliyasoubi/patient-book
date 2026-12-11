import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { forkJoin } from 'rxjs';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { AuthService } from '../../core/services/auth.service';
import { InsuranceLettersService } from '../../core/services/insurance-letters.service';
import { TariffsService } from '../../core/services/tariffs.service';
import type { InsuranceLetterTemplate } from '../../core/models/common.model';
import { ConfirmDialog, ConfirmData } from '../../shared/components/confirm-dialog';
import { EmptyState } from '../../shared/components/empty-state';
import { LoadError } from '../../shared/components/load-error';
import { PbButton, PbIconButton, PbPage, PbPageHeader, PbStatusChip } from '../../shared/ui';
import { sortTemplates } from '../prescriptions/prescription-format';
import { tariffCategories } from '../tariffs/tariff-sections';
import {
  InsuranceLetterDialog,
  type InsuranceLetterDialogData,
  type InsuranceLetterDialogResult,
} from './insurance-letter-dialog';

/** How long a card just saved stays marked: long enough to find it again. */
const SAVED_MARK_MS = 1600;

/**
 * The clinic's drafts of the letter a patient takes to their supplementary
 * insurer, each as it reads: its heading, its paragraph, and the tariff
 * headings its services come from. The dentist keeps them here; the front
 * desk issues letters from them in the patient's file.
 */
@Component({
  selector: 'pb-insurance-letter-list',
  standalone: true,
  imports: [
    MatProgressBarModule,
    TranslatePipe,
    EmptyState,
    LoadError,
    PbButton,
    PbIconButton,
    PbPage,
    PbPageHeader,
    PbStatusChip,
  ],
  templateUrl: './insurance-letter-list.html',
  styleUrl: './insurance-letter-list.scss',
})
export class InsuranceLetterList {
  private readonly letters = inject(InsuranceLettersService);
  private readonly tariffs = inject(TariffsService);
  private readonly dialog = inject(MatDialog);
  private readonly snackBar = inject(MatSnackBar);
  private readonly i18n = inject(TranslateService);
  private readonly errors = inject(ApiErrorTranslator);
  private readonly auth = inject(AuthService);

  protected readonly loading = signal(true);
  protected readonly failed = signal(false);
  private readonly templates = signal<InsuranceLetterTemplate[]>([]);
  protected readonly sorted = computed(() => sortTemplates(this.templates()));
  /** The price list's headings, for a draft to pick its services from. */
  private readonly categories = signal<string[]>([]);
  /** The card just saved, marked for a moment so the eye finds it. */
  protected readonly savedId = signal<string | null>(null);
  private savedTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    this.load();
  }

  protected canEdit(): boolean {
    return this.auth.can('editInsuranceLetters');
  }

  protected load(): void {
    this.loading.set(true);
    this.failed.set(false);
    forkJoin({ templates: this.letters.templates(), tariffs: this.tariffs.list() }).subscribe({
      next: ({ templates, tariffs }) => {
        this.templates.set(templates);
        this.categories.set(tariffCategories(tariffs));
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.failed.set(true);
      },
    });
  }

  protected add(): void {
    this.open({ categories: this.categories() });
  }

  protected edit(template: InsuranceLetterTemplate): void {
    this.open({ template, categories: this.categories() });
  }

  private open(data: InsuranceLetterDialogData): void {
    this.dialog
      .open<InsuranceLetterDialog, InsuranceLetterDialogData, InsuranceLetterDialogResult>(
        InsuranceLetterDialog,
        { data, autoFocus: 'first-tabbable', width: '640px', maxWidth: '94vw' },
      )
      .afterClosed()
      .subscribe((result) => {
        if (!result) return;
        if (result === 'conflict') return this.conflict();
        if (result === 'delete') return this.confirmDelete(data.template!);
        const added = !data.template;
        this.templates.update((rows) =>
          added ? [...rows, result] : rows.map((r) => (r.id === result.id ? result : r)),
        );
        this.markSaved(result.id);
        this.say(added ? 'insuranceLetters.added' : 'insuranceLetters.saved');
      });
  }

  private confirmDelete(template: InsuranceLetterTemplate): void {
    const data: ConfirmData = {
      title: this.i18n.instant('insuranceLetters.deleteTitle'),
      message: this.i18n.instant('insuranceLetters.deleteMessage', { name: template.title }),
      confirmLabel: this.i18n.instant('insuranceLetters.deleteConfirm'),
      tone: 'warn',
    };
    this.dialog
      .open(ConfirmDialog, { data, width: '420px', maxWidth: '92vw' })
      .afterClosed()
      .subscribe((confirmed) => {
        if (!confirmed) return;
        this.letters.removeTemplate(template.id).subscribe({
          next: () => {
            this.templates.update((rows) => rows.filter((r) => r.id !== template.id));
            this.say('insuranceLetters.deleted');
          },
          error: (error: unknown) => {
            this.snackBar.open(this.errors.translate(error), this.i18n.instant('action.dismiss'), {
              duration: 6000,
            });
            if (error instanceof HttpErrorResponse && error.status === 404) this.load();
          },
        });
      });
  }

  private markSaved(id: string): void {
    clearTimeout(this.savedTimer);
    this.savedId.set(id);
    this.savedTimer = setTimeout(() => this.savedId.set(null), SAVED_MARK_MS);
  }

  private say(message: string): void {
    this.snackBar.open(this.i18n.instant(message), this.i18n.instant('action.dismiss'), {
      duration: 4000,
    });
  }

  /** Someone else changed it first: say so, and show the list as it now is. */
  private conflict(): void {
    this.snackBar.open(
      this.i18n.instant('error.insuranceLetterTemplateModified'),
      this.i18n.instant('action.dismiss'),
      { duration: 6000 },
    );
    this.load();
  }
}
