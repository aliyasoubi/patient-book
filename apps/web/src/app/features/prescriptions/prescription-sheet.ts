import { Component, computed, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { format } from 'date-fns-jalali';

import type { PrescriptionLine } from '../../core/models/common.model';

import { isCount, quantityLabel } from './prescription-format';

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

/**
 * A prescription as it goes on paper: the clinic's A5 letterhead is already
 * printed, so this is only what goes under it — the patient's name and the
 * day, «Rx», and the drugs numbered I, II, III as the practice writes them,
 * each with how to take it beneath.
 *
 * The drugs print in a Latin face so «500mg» keeps its Latin digits; the
 * Persian lines are in Vazirmatn like the app.
 *
 * The margins that keep it clear of the letterhead's header and footer are
 * `--pb-letterhead-*` in styles.scss, shared with the insurance letter.
 */
@Component({
  selector: 'pb-prescription-sheet',
  standalone: true,
  imports: [TranslatePipe],
  template: `
    <article class="sheet">
      <header class="sheet__head">
        <span>
          {{ 'prescriptionSheet.patient' | translate }}:
          <strong>{{ patientName() }}</strong>
        </span>
        <span>
          {{ 'prescriptionSheet.date' | translate }}:
          <span class="sheet__date">{{ date() }}</span>
        </span>
      </header>
      <p class="sheet__rx" dir="ltr">{{ 'prescriptionSheet.rx' | translate }}</p>
      <ol class="sheet__lines">
        @for (line of lines(); track $index) {
          <li class="line">
            <span class="line__no" dir="ltr">{{ roman($index) }}.</span>
            <span class="line__drug" dir="ltr">{{ line.drug }}</span>
            <span class="line__qty" [class.line__qty--words]="isWords(line.quantity)" dir="auto">
              {{ quantity(line.quantity) }}
            </span>
            @if (line.instruction) {
              <span class="line__how" dir="rtl">{{ line.instruction }}</span>
            }
          </li>
        }
      </ol>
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
      font-size: 11pt;
      line-height: 1.6;
    }

    .sheet__head {
      display: flex;
      justify-content: space-between;
      gap: 6mm;
    }

    .sheet__rx {
      margin: 6mm 0 3mm;
      font:
        700 14pt Arial,
        Helvetica,
        sans-serif;
      text-align: left;
    }

    .sheet__lines {
      margin: 0;
      padding: 0;
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: 3.5mm;
    }

    .line {
      display: grid;
      grid-template-columns: 10mm minmax(0, 1fr) auto;
      grid-template-areas:
        'no drug qty'
        '. how how';
      column-gap: 3mm;
      direction: ltr;
      break-inside: avoid;
    }

    .line__no,
    .line__drug,
    .line__qty {
      font:
        12pt Arial,
        Helvetica,
        sans-serif;
    }

    .line__no {
      grid-area: no;
    }

    .line__drug {
      grid-area: drug;
    }

    .line__qty {
      grid-area: qty;
    }

    .line__qty--words {
      font-family: Vazirmatn, Tahoma, sans-serif;
      font-size: 11pt;
    }

    .line__how {
      grid-area: how;
      text-align: right;
    }
  `,
})
export class PrescriptionSheet {
  readonly patientName = input.required<string>();
  /** When it was printed first (ISO): a reprint carries the same day. */
  readonly issuedAt = input.required<string>();
  readonly lines = input.required<readonly PrescriptionLine[]>();

  /** The Jalali day in ASCII digits; the Farsi-Digits face draws them Persian. */
  protected readonly date = computed(() => format(new Date(this.issuedAt()), 'yyyy/MM/dd'));

  protected roman(i: number): string {
    return ROMAN[i] ?? String(i + 1);
  }

  protected readonly quantity = quantityLabel;

  protected isWords(quantity: string | null): boolean {
    return !!quantity && !isCount(quantity);
  }
}
