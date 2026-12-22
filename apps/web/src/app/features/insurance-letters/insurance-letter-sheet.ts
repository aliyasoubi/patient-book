import {
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { format } from 'date-fns-jalali';

import type {
  ClinicLetterhead,
  InsuranceLetterLine,
  PatientInsuranceLetter,
} from '../../core/models/common.model';
import type { PaperSize } from '../../shared/paper';
import { formatPersianCount } from '../../shared/pipes/persian-number.pipe';
import { letterTotal } from './insurance-letter-lines';

/** A letter as the sheet draws it: issued, or still being written, with no number yet. */
export type SheetLetter = Omit<
  PatientInsuranceLetter,
  'id' | 'patientId' | 'number' | 'issuedAt' | 'lines'
> & {
  number: number | null;
  issuedAt: string | null;
  /** A service not priced yet has no amount, and prints none. */
  lines: (Omit<InsuranceLetterLine, 'amount'> & { amount: number | null })[];
};

/** How far the text may shrink to keep a long letter on its page; smaller is hard to read. */
const SMALLEST_FIT = 0.75;
const FIT_STEP = 0.05;

/**
 * An insurance letter as it goes on paper, A4 or A5 either way up: its number and day,
 * whom it is to, the draft's heading, the patient by name and national id,
 * the draft's paragraph, the services with their amounts and total, and room
 * for the dentist's stamp — what a supplementary insurer looks for before it
 * pays.
 *
 * Under the clinic's letterhead, drawn here (`drawn`) or already on the
 * paper, whose room is then left clear. Always one page: a long list of
 * services sets the text smaller, since an insurer takes no loose second
 * sheet. `overflows` says when even that was not enough.
 *
 * A tooth column is there only when a service names a tooth.
 */
@Component({
  selector: 'pb-insurance-letter-sheet',
  standalone: true,
  imports: [TranslatePipe],
  template: `
    <article
      class="sheet"
      data-page
      [class.sheet--a4]="paper() === 'a4'"
      [class.sheet--landscape]="landscape()"
      [class.sheet--drawn]="drawn()"
      [style.--top.mm]="landscape() ? letterhead()?.landscapeTopMm : letterhead()?.topMm"
      [style.--bottom.mm]="landscape() ? letterhead()?.landscapeBottomMm : letterhead()?.bottomMm"
    >
      <header class="sheet__head">
        @if (drawn()) {
          <div class="sheet__clinic">
            <strong>{{ letterhead()?.name }}</strong>
            <span>{{ letterhead()?.title }}</span>
          </div>
          @if (letterhead()?.licenseNo; as licenseNo) {
            <span class="sheet__license">
              {{ 'insuranceLetterSheet.licenseNo' | translate }}: {{ licenseNo }}
            </span>
          }
        } @else if (guides()) {
          <span class="sheet__guide">{{ 'insuranceLetterSheet.headGuide' | translate }}</span>
        }
      </header>

      <div class="sheet__room" #room>
        <div class="sheet__text" #text>
          <p class="sheet__meta">
            <span>
              {{ 'insuranceLetterSheet.number' | translate }}:
              {{ letter().number ?? ('insuranceLetterSheet.numberLater' | translate) }}
            </span>
            <span>{{ 'insuranceLetterSheet.date' | translate }}: {{ date() }}</span>
          </p>
          <p class="sheet__to">
            {{ 'insuranceLetterSheet.to' | translate }}:
            {{ letter().insurer || ('insuranceLetterSheet.toDefault' | translate) }}
          </p>
          <h1 class="sheet__title">{{ letter().title }}</h1>
          <p class="sheet__patient">
            <span>
              {{ 'insuranceLetterSheet.patient' | translate }}:
              <strong>{{ letter().patientName || blank }}</strong>
            </span>
            @if (letter().nationalId || !letter().patientName) {
              <span>
                {{ 'insuranceLetterSheet.nationalId' | translate }}:
                {{ letter().nationalId || blank }}
              </span>
            }
            @if (letter().serviceDate) {
              <span>
                {{ 'insuranceLetterSheet.serviceDate' | translate }}: {{ letter().serviceDate }}
              </span>
            }
          </p>
          <p class="sheet__body">{{ letter().body }}</p>
          <div class="sheet__end">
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
          </div>
        </div>
      </div>

      <footer class="sheet__foot">
        @if (drawn()) {
          @if (letterhead()?.address; as address) {
            <span>{{ address }}</span>
          }
          @if (letterhead()?.phone; as phone) {
            <!-- Isolated: after Persian words, «021-…» would read back to front. -->
            <span
              >{{ 'insuranceLetterSheet.phone' | translate }}:
              <bdi dir="ltr">{{ phone }}</bdi></span
            >
          }
        } @else if (guides()) {
          <span class="sheet__guide">{{ 'insuranceLetterSheet.footGuide' | translate }}</span>
        }
      </footer>
    </article>
  `,
  styles: `
    .sheet {
      --side: 14mm;
      --size: 10.5pt;

      page: letter-a5-portrait;
      box-sizing: border-box;
      display: grid;
      grid-template-rows: var(--top, 48mm) minmax(0, 1fr) var(--bottom, 26mm);
      width: 148mm;
      /* A hair under the page, so rounding never feeds a second, blank one. */
      height: 209.8mm;
      padding-inline: var(--side);
      overflow: hidden;
      direction: rtl;
      background: #fff;
      color: #000;
      font-family: Vazirmatn, Tahoma, sans-serif;
      font-size: var(--size);
      line-height: 1.7;
    }

    .sheet--a4 {
      --side: 20mm;
      --size: 12.5pt;

      page: letter-a4;
      width: 210mm;
      height: 296.8mm;
    }

    .sheet--landscape {
      page: letter-a5-landscape;
      width: 210mm;
      height: 147.8mm;
    }

    /* Wide but low: the stamp goes beside the services, not under them. */
    .sheet--landscape .sheet__end {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 42mm;
      align-items: start;
      gap: 6mm;
    }

    .sheet--landscape .sheet__sign {
      margin: 0;
      text-align: center;
    }

    .sheet--landscape.sheet--drawn {
      padding-block: 8mm 6mm;
    }

    /* The letterhead drawn here takes the room it needs, no more. */
    .sheet--drawn {
      grid-template-rows: auto minmax(0, 1fr) auto;
      padding-block: 10mm 8mm;
    }

    .sheet__head,
    .sheet__foot {
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 0;
    }

    .sheet--drawn .sheet__head {
      align-items: flex-end;
      justify-content: space-between;
      gap: 6mm;
      margin-block-end: 5mm;
      padding-block-end: 3mm;
      border-block-end: 0.4mm solid #000;
    }

    .sheet--drawn .sheet__foot {
      flex-wrap: wrap;
      gap: 0 8mm;
      margin-block-start: 3mm;
      padding-block-start: 2mm;
      border-block-start: 0.2mm solid #000;
      font-size: 0.82em;
      text-align: center;
    }

    .sheet__clinic {
      display: flex;
      flex-direction: column;
      line-height: 1.5;
    }

    .sheet__clinic strong {
      font-size: 1.5em;
      font-weight: 700;
    }

    .sheet__license {
      flex: none;
      font-size: 0.9em;
    }

    /* On screen only: where the paper's own header and footer are. */
    .sheet__guide {
      display: grid;
      place-items: center;
      width: 100%;
      height: calc(100% - 6mm);
      border: 0.3mm dashed #b8bec9;
      border-radius: 2mm;
      color: #7c8494;
      font-size: 0.9em;
    }

    .sheet__room {
      min-height: 0;
    }

    .sheet__meta,
    .sheet__patient {
      margin: 0;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 0 1.2em;
    }

    .sheet__to {
      margin: 0.5em 0 0;
    }

    .sheet__title {
      margin: 0.9em 0 0.7em;
      font-size: 1.24em;
      font-weight: 700;
      text-align: center;
    }

    .sheet__body {
      margin: 0.5em 0 0.8em;
      text-align: justify;
      overflow-wrap: anywhere;
    }

    .sheet__table {
      width: 100%;
      border-collapse: collapse;
    }

    .sheet__table th,
    .sheet__table td {
      padding: 0.25em 0.5em;
      border: 0.3mm solid #000;
      text-align: right;
      vertical-align: top;
      overflow-wrap: anywhere;
    }

    .sheet__table thead th,
    .sheet__table tfoot th {
      font-weight: 700;
    }

    .sheet__table .num {
      width: 3.4em;
      text-align: center;
      white-space: nowrap;
    }

    .sheet__table .tooth {
      width: 4.4em;
      text-align: center;
    }

    .sheet__table .amount {
      width: 8.6em;
      text-align: left;
      white-space: nowrap;
    }

    .sheet__sign {
      margin: 1.8em 0 0;
      /* Room for the stamp under the line. */
      padding-block-end: 4em;
      text-align: left;
    }
  `,
})
export class InsuranceLetterSheet {
  readonly letter = input.required<SheetLetter>();
  readonly paper = input<PaperSize>('a5-landscape');
  readonly letterhead = input<ClinicLetterhead | null>(null);
  /** Draw the letterhead; otherwise leave its room clear for the paper's own. */
  readonly drawn = input(false);
  /** On screen: show where the paper's own letterhead is. */
  readonly guides = input(false);

  /** The letter does not fit its page, even set small. */
  readonly overflows = signal(false);

  protected readonly landscape = computed(() => this.paper() === 'a5-landscape');
  protected readonly blank = '………………';
  private readonly room = viewChild.required<ElementRef<HTMLElement>>('room');
  private readonly text = viewChild.required<ElementRef<HTMLElement>>('text');

  /** The Jalali day it was first printed, in ASCII digits the Farsi-Digits face draws Persian. */
  protected readonly date = computed(() => {
    const issuedAt = this.letter().issuedAt;
    return format(issuedAt ? new Date(issuedAt) : new Date(), 'yyyy/MM/dd');
  });
  protected readonly hasTeeth = computed(() => this.letter().lines.some((l) => !!l.tooth));
  protected readonly total = computed(() => formatPersianCount(letterTotal(this.letter().lines)));

  constructor() {
    afterRenderEffect(() => {
      // Everything that can change how tall the text or its room is.
      this.letter();
      this.paper();
      this.letterhead();
      this.drawn();
      this.guides();
      this.fit();
    });
    // The face arriving late sets the text in other widths: measure again.
    const refit = (): void => this.fit();
    document.fonts?.addEventListener?.('loadingdone', refit);
    inject(DestroyRef).onDestroy(() => document.fonts?.removeEventListener?.('loadingdone', refit));
  }

  protected rials(amount: number | null): string {
    return amount === null ? '' : formatPersianCount(amount);
  }

  /** Full size where it fits; else the largest that does. */
  private fit(): void {
    const room = this.room().nativeElement.clientHeight;
    const text = this.text().nativeElement;
    let size = 1;
    text.style.fontSize = '';
    while (text.offsetHeight > room && size - FIT_STEP >= SMALLEST_FIT - 0.001) {
      size -= FIT_STEP;
      text.style.fontSize = `${size.toFixed(2)}em`;
    }
    this.overflows.set(text.offsetHeight > room);
  }
}
