import { Component, effect, inject, input, signal, viewChild } from '@angular/core';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { Router } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';

import type { PatientInsuranceLetter } from '../../core/models/common.model';
import { AuthService } from '../../core/services/auth.service';
import { InsuranceLettersService } from '../../core/services/insurance-letters.service';
import { LoadError } from '../../shared/components/load-error';
import { PbButton, PbPage, PbPageHeader } from '../../shared/ui';
import { InsuranceLetterPreview, type LetterOutput } from './insurance-letter-preview';

/**
 * A letter already issued, as it stands on paper: to print again, save as a
 * PDF, or — when something on it is wrong, since an issued letter is never
 * changed — to start a new one from.
 */
@Component({
  selector: 'pb-insurance-letter-issued',
  standalone: true,
  imports: [
    MatProgressBarModule,
    TranslatePipe,
    LoadError,
    PbButton,
    PbPage,
    PbPageHeader,
    InsuranceLetterPreview,
  ],
  template: `
    <pb-page width="form">
      <pb-page-header
        [title]="
          letter()
            ? ('insuranceLetterIssued.title' | translate: { number: letter()!.number })
            : ('insuranceLetterIssued.loading' | translate)
        "
        [subtitle]="letter()?.patientName ?? null"
        [backLabel]="'common.patientFile' | translate"
        (back)="back()"
      >
        @if (letter() && canPrint()) {
          <pb-button icon="print" [loading]="busy()" (click)="output('print')">
            {{ 'insuranceLetterIssued.print' | translate }}
          </pb-button>
          <pb-button variant="stroked" icon="download" [disabled]="busy()" (click)="output('pdf')">
            {{ 'insuranceLetterIssued.pdf' | translate }}
          </pb-button>
          <pb-button
            variant="text"
            icon="edit"
            [link]="['/insurance-letters', 'new']"
            [queryParams]="{ from: id() }"
            [collapseBelow]="560"
          >
            {{ 'insuranceLetterIssued.again' | translate }}
          </pb-button>
        }
      </pb-page-header>

      @if (failed()) {
        <pb-load-error
          [message]="'insuranceLetterIssued.loadFailed' | translate"
          (retry)="load(id())"
        />
      } @else if (letter(); as letter) {
        <pb-insurance-letter-preview [letter]="letter" />
      } @else {
        <mat-progress-bar mode="indeterminate" />
      }
    </pb-page>
  `,
})
export class InsuranceLetterIssued {
  /** From the route. */
  readonly id = input.required<string>();

  private readonly letters = inject(InsuranceLettersService);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly preview = viewChild(InsuranceLetterPreview);

  protected readonly letter = signal<PatientInsuranceLetter | null>(null);
  protected readonly failed = signal(false);
  protected readonly busy = signal(false);

  constructor() {
    effect(() => this.load(this.id()));
  }

  protected canPrint(): boolean {
    return this.auth.can('printInsuranceLetters');
  }

  protected load(id: string): void {
    this.failed.set(false);
    this.letters.issued(id).subscribe({
      next: (letter) => this.letter.set(letter),
      error: () => this.failed.set(true),
    });
  }

  protected async output(output: LetterOutput): Promise<void> {
    const letter = this.letter();
    const preview = this.preview();
    if (!letter || !preview || this.busy()) return;
    this.busy.set(true);
    try {
      if (await preview.ready(output)) await preview.output(letter, output);
    } finally {
      this.busy.set(false);
    }
  }

  protected back(): void {
    const patientId = this.letter()?.patientId;
    void this.router.navigate(patientId ? ['/patients', patientId] : ['/insurance-letters']);
  }
}
