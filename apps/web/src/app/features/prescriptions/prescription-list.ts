import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { AuthService } from '../../core/services/auth.service';
import { PrescriptionsService } from '../../core/services/prescriptions.service';
import type { PrescriptionTemplate } from '../../core/models/common.model';
import { ConfirmDialog, ConfirmData } from '../../shared/components/confirm-dialog';
import { EmptyState } from '../../shared/components/empty-state';
import { LoadError } from '../../shared/components/load-error';
import { PbButton, PbIconButton, PbPage, PbPageHeader } from '../../shared/ui';
import {
  PrescriptionDialog,
  type PrescriptionDialogData,
  type PrescriptionDialogResult,
} from './prescription-dialog';
import { quantityLabel, sortTemplates } from './prescription-format';

/** How long a card just saved stays marked: long enough to find it again. */
const SAVED_MARK_MS = 1600;

/**
 * The clinic's ready-made prescriptions, each as it prints: its drugs in
 * order, with how many and how to take them. The dentist keeps them here;
 * the front desk prints them from the patient's file.
 */
@Component({
  selector: 'pb-prescription-list',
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
  ],
  templateUrl: './prescription-list.html',
  styleUrl: './prescription-list.scss',
})
export class PrescriptionList {
  private readonly prescriptions = inject(PrescriptionsService);
  private readonly dialog = inject(MatDialog);
  private readonly snackBar = inject(MatSnackBar);
  private readonly i18n = inject(TranslateService);
  private readonly errors = inject(ApiErrorTranslator);
  private readonly auth = inject(AuthService);

  protected readonly loading = signal(true);
  protected readonly failed = signal(false);
  private readonly templates = signal<PrescriptionTemplate[]>([]);
  protected readonly sorted = computed(() => sortTemplates(this.templates()));
  /** The card just saved, marked for a moment so the eye finds it. */
  protected readonly savedId = signal<string | null>(null);
  private savedTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly quantity = quantityLabel;

  constructor() {
    this.load();
  }

  protected canEdit(): boolean {
    return this.auth.can('editPrescriptions');
  }

  protected load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.prescriptions.templates().subscribe({
      next: (templates) => {
        this.templates.set(templates);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.failed.set(true);
      },
    });
  }

  protected add(): void {
    this.open({});
  }

  protected edit(template: PrescriptionTemplate): void {
    this.open({ template });
  }

  private open(data: PrescriptionDialogData): void {
    this.dialog
      .open<PrescriptionDialog, PrescriptionDialogData, PrescriptionDialogResult>(
        PrescriptionDialog,
        { data, autoFocus: 'first-tabbable', width: '820px', maxWidth: '94vw' },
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
        this.say(added ? 'prescriptions.added' : 'prescriptions.saved');
      });
  }

  private confirmDelete(template: PrescriptionTemplate): void {
    const data: ConfirmData = {
      title: this.i18n.instant('prescriptions.deleteTitle'),
      message: this.i18n.instant('prescriptions.deleteMessage', { name: template.title }),
      confirmLabel: this.i18n.instant('prescriptions.deleteConfirm'),
      tone: 'warn',
    };
    this.dialog
      .open(ConfirmDialog, { data, width: '420px', maxWidth: '92vw' })
      .afterClosed()
      .subscribe((confirmed) => {
        if (!confirmed) return;
        this.prescriptions.removeTemplate(template.id).subscribe({
          next: () => {
            this.templates.update((rows) => rows.filter((r) => r.id !== template.id));
            this.say('prescriptions.deleted');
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
      this.i18n.instant('error.prescriptionTemplateModified'),
      this.i18n.instant('action.dismiss'),
      { duration: 6000 },
    );
    this.load();
  }
}
