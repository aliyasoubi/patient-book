import { Component, computed, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { format } from 'date-fns-jalali';

import type { PatientInsuranceLetter } from '../../core/models/common.model';
import { formatPersianCount } from '../../shared/pipes/persian-number.pipe';
import { letterTotal } from './insurance-letter-lines';

/**
 * An insurance letter as it goes on paper, under the clinic's A5 letterhead:
 * its number and day, whom it is to, the draft's heading, the patient by
 * name and national id, the draft's paragraph, the services with their
 * amounts and total, and room for the dentist's stamp — what a
 * supplementary insurer looks for before it pays.
 *
 * A tooth column is there only when a service names a tooth.
 */
@Component({
  selector: 'pb-insurance-letter-sheet',
  standalone: true,
  imports: [TranslatePipe],
  template: `
    <article class="sheet">
      <header class="sheet__meta">
        <span>{{ 'insuranceLetterSheet.number' | translate }}: {{ letter().number }}</span>
        <span>{{ 'insuranceLetterSheet.date' | translate }}: {{ date() }}</span>
      </header>
      <p class="sheet__to">
        {{ 'insuranceLetterSheet.to' | translate }}:
        {{ letter().insurer || ('insuranceLetterSheet.toDefault' | translate) }}
      </p>
      <h1 class="sheet__title">{{ letter().title }}</h1>
      <p class="sheet__patient">
        <span>
          {{ 'insuranceLetterSheet.patient' | translate }}:
          <strong>{{ patientName() }}</strong>
        </span>
        @if (nationalId()) {
          <span>{{ 'insuranceLetterSheet.nationalId' | translate }}: {{ nationalId() }}</span>
        }
        @if (letter().serviceDate) {
          <span>
            {{ 'insuranceLetterSheet.serviceDate' | translate }}: {{ letter().serviceDate }}
          </span>
        }
      </p>
      <p class="sheet__body">{{ letter().body }}</p>
      <table class="sheet__table">
        <thead>
          <tr>
            <th class="num">{{ 'insuranceLetterSheet.row' | translate }}</th>
            <th>{{ 'insuranceLetterSheet.service' | translate }}</th>
            @if (hasTeeth()) {
              <th class="tooth">{{ 'insuranceLetterSheet.tooth' | translate }}</th>
            }
            <th class="amount">{{ 'insuranceLetterSheet.amount' | translate }}</th>
          </tr>
        </thead>
        <tbody>
          @for (line of letter().lines; track $index) {
            <tr>
              <td class="num">{{ $index + 1 }}</td>
              <td>{{ line.service }}</td>
              @if (hasTeeth()) {
                <td class="tooth">{{ line.tooth }}</td>
              }
              <td class="amount">{{ rials(line.amount) }}</td>
            </tr>
          }
        </tbody>
        <tfoot>
          <tr>
            <th [attr.colspan]="hasTeeth() ? 3 : 2">
              {{ 'insuranceLetterSheet.total' | translate }}
            </th>
            <td class="amount">{{ total() }}</td>
          </tr>
        </tfoot>
      </table>
      <p class="sheet__sign">{{ 'insuranceLetterSheet.signature' | translate }}</p>
    </article>
  `,
  styles: `
    .sheet {
      page: letterhead;
      box-sizing: border-box;
      width: 148mm;
      padding: var(--pb-letterhead-top) var(--pb-letterhead-side) var(--pb-letterhead-bottom);
      direction: rtl;
      color: #000;
      font-family: Vazirmatn, Tahoma, sans-serif;
      font-size: 10.5pt;
      line-height: 1.7;
    }

    .sheet__meta,
    .sheet__patient {
      margin: 0;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 0 6mm;
    }

    .sheet__to {
      margin: 2mm 0 0;
    }

    .sheet__title {
      margin: 4mm 0 3mm;
      font-size: 13pt;
      font-weight: 700;
      text-align: center;
    }

    .sheet__body {
      margin: 2mm 0 3mm;
      text-align: justify;
    }

    .sheet__table {
      width: 100%;
      border-collapse: collapse;
      break-inside: avoid;
    }

    .sheet__table th,
    .sheet__table td {
      padding: 1mm 2mm;
      border: 0.3mm solid #000;
      text-align: right;
      vertical-align: top;
    }

    .sheet__table thead th,
    .sheet__table tfoot th {
      font-weight: 700;
    }

    .sheet__table .num {
      width: 9mm;
      text-align: center;
    }

    .sheet__table .tooth {
      width: 16mm;
      text-align: center;
    }

    .sheet__table .amount {
      width: 32mm;
      text-align: left;
      white-space: nowrap;
    }

    .sheet__sign {
      margin: 8mm 0 0;
      text-align: left;
    }
  `,
})
export class InsuranceLetterSheet {
  readonly patientName = input.required<string>();
  readonly nationalId = input<string | null>(null);
  readonly letter = input.required<PatientInsuranceLetter>();

  /** The Jalali day it was first printed, in ASCII digits the Farsi-Digits face draws Persian. */
  protected readonly date = computed(() => format(new Date(this.letter().issuedAt), 'yyyy/MM/dd'));
  protected readonly hasTeeth = computed(() => this.letter().lines.some((l) => !!l.tooth));
  protected readonly total = computed(() => formatPersianCount(letterTotal(this.letter().lines)));

  protected rials(amount: number): string {
    return formatPersianCount(amount);
  }
}
