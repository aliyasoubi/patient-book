import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import type { ClinicLetterhead, PatientInsuranceLetter } from '../../core/models/common.model';
import { AuthService } from '../../core/services/auth.service';
import { InsuranceLettersService } from '../../core/services/insurance-letters.service';
import { type PaperSize, paperPx } from '../../shared/paper';
import { PrintService } from '../../shared/print';
import {
  PbBanner,
  PbButton,
  PbIconButton,
  PbSegmentedButton,
  PbSwitch,
  ToastService,
  type SegmentOption,
} from '../../shared/ui';
import { InsuranceLetterSheet, type SheetLetter } from './insurance-letter-sheet';
import { LetterPaper } from './letter-paper';
import { LetterheadDialog } from './letterhead-dialog';

export type LetterOutput = 'print' | 'pdf';

/** Where the preview stands beside the form, and must fit the screen's height with it. */
const BESIDE = 1100;
/** What stands above and below the page there: its controls, the save, the gaps. */
const AROUND = 250;
const SMALLEST_HEIGHT = 380;
/** Stacked under the form, a page wider than this only pushes the save away. */
const WIDEST_STACKED = 560;

/**
 * The letter as it will leave the printer, beside the form that writes it:
 * the very sheet that is printed, scaled to fit, with the paper to put it on
 * — A5 or A4, the letterhead drawn or already on the paper. Prints it, or
 * saves it as a PDF.
 */
@Component({
  selector: 'pb-insurance-letter-preview',
  standalone: true,
  imports: [
    TranslatePipe,
    PbBanner,
    PbButton,
    PbIconButton,
    PbSegmentedButton,
    PbSwitch,
    InsuranceLetterSheet,
  ],
  template: `
    <div class="bar" #bar>
      <pb-segmented-button
        [options]="sizes"
        [value]="paper.size() === 'a4' ? 'a4' : 'a5'"
        (valueChange)="setSize($event === 'a4' ? 'a4' : 'a5-landscape')"
        [ariaLabel]="'insuranceLetterPreview.paperAria' | translate"
      />
      @if (paper.size() !== 'a4') {
        <pb-segmented-button
          [options]="turns"
          [value]="paper.size()"
          (valueChange)="setSize($event)"
          [ariaLabel]="'insuranceLetterPreview.turnAria' | translate"
        />
      }
      <pb-switch [checked]="drawn()" (checkedChange)="setDrawn($event)">
        {{ 'insuranceLetterPreview.drawn' | translate }}
      </pb-switch>
      @if (canEdit() && letterhead()) {
        <pb-icon-button
          class="bar__edit"
          icon="edit"
          size="compact"
          [ariaLabel]="'insuranceLetterPreview.editLetterhead' | translate"
          [tooltip]="'insuranceLetterPreview.editLetterhead' | translate"
          (click)="editLetterhead()"
        />
      }
    </div>

    @if (failed()) {
      <pb-banner tone="error" size="compact" icon="error">
        {{ 'insuranceLetterPreview.letterheadFailed' | translate }}
        <pb-button pbBannerAction variant="text" (click)="loadLetterhead()">
          {{ 'common.retry' | translate }}
        </pb-button>
      </pb-banner>
    } @else if (drawn() && letterhead() && !letterhead()?.name) {
      <pb-banner tone="warning" size="compact" icon="info">
        {{
          (canEdit()
            ? 'insuranceLetterPreview.letterheadBlank'
            : 'insuranceLetterPreview.letterheadBlankStaff'
          ) | translate
        }}
        @if (canEdit()) {
          <pb-button pbBannerAction variant="text" (click)="editLetterhead()">
            {{ 'insuranceLetterPreview.fillLetterhead' | translate }}
          </pb-button>
        }
      </pb-banner>
    }
    @if (overflows()) {
      <pb-banner tone="error" size="compact" icon="error" role="alert">
        {{ 'insuranceLetterPreview.overflows' | translate }}
      </pb-banner>
    }

    <div class="desk" #desk>
      <div
        class="page"
        role="group"
        [attr.aria-label]="'insuranceLetterPreview.aria' | translate"
        [style.width.px]="page().width * scale()"
        [style.height.px]="page().height * scale()"
      >
        <pb-insurance-letter-sheet
          class="page__sheet"
          [style.transform]="'scale(' + scale() + ')'"
          [letter]="letter()"
          [paper]="paper.size()"
          [letterhead]="letterhead()"
          [drawn]="drawn()"
          [guides]="true"
        />
      </div>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-3);
      min-inline-size: 0;
    }

    .bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--pb-space-2) var(--pb-space-3);
      /* Scrolled to with the warning under it, clear of a phone's own bars. */
      scroll-margin-block: 5rem 18rem;
    }

    .bar__edit {
      margin-inline-start: auto;
    }

    .desk {
      display: flex;
      justify-content: center;
    }

    /* White paper in either theme. */
    .page {
      position: relative;
      flex: none;
      overflow: hidden;
      border-radius: 4px;
      background: #fff;
      box-shadow:
        0 0 0 1px color-mix(in srgb, var(--pb-neutral-300) 70%, transparent),
        var(--pb-shadow-md);
      transition:
        width var(--pb-duration-medium) var(--pb-ease-emphasized),
        height var(--pb-duration-medium) var(--pb-ease-emphasized);

      @media (prefers-reduced-motion: reduce) {
        transition: none;
      }
    }

    .page__sheet {
      position: absolute;
      inset-block-start: 0;
      inset-inline-start: 0;
      display: block;
      transform-origin: top right;
    }
  `,
})
export class InsuranceLetterPreview {
  readonly letter = input.required<SheetLetter>();

  protected readonly paper = inject(LetterPaper);
  private readonly letters = inject(InsuranceLettersService);
  private readonly printer = inject(PrintService);
  private readonly dialog = inject(MatDialog);
  private readonly toast = inject(ToastService);
  private readonly i18n = inject(TranslateService);
  private readonly auth = inject(AuthService);
  private readonly injector = inject(Injector);

  protected readonly sizes: readonly SegmentOption[] = [
    { value: 'a5', label: 'insuranceLetterPreview.a5' },
    { value: 'a4', label: 'insuranceLetterPreview.a4' },
  ];
  /** Which way A5 is fed. */
  protected readonly turns: readonly SegmentOption[] = [
    { value: 'a5-landscape', label: 'insuranceLetterPreview.landscape' },
    { value: 'a5-portrait', label: 'insuranceLetterPreview.portrait' },
  ];
  /**
   * A PDF is on its way, whose letterhead is always drawn. Kept apart from
   * the paper's own setting: left on there, the next print on the clinic's
   * letterhead paper would carry two.
   */
  private readonly forPdf = signal(false);
  protected readonly drawn = computed(() => this.forPdf() || this.paper.drawn());
  protected readonly letterhead = signal<ClinicLetterhead | null>(null);
  protected readonly failed = signal(false);

  private readonly sheet = viewChild.required(InsuranceLetterSheet);
  /** Too long for one page, even set small: not to be printed. */
  protected readonly overflows = computed(() => this.sheet().overflows());

  private readonly bar = viewChild.required<ElementRef<HTMLElement>>('bar');
  private readonly desk = viewChild.required<ElementRef<HTMLElement>>('desk');
  protected readonly page = computed(() => paperPx(this.paper.size()));
  private readonly room = signal({ width: 0, height: 0 });
  protected readonly scale = computed(() => {
    const { width, height } = this.room();
    const page = this.page();
    return Math.min(width / page.width, height / page.height) || 0.5;
  });

  constructor() {
    this.loadLetterhead();
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const desk = this.desk().nativeElement;
      const measure = (): void => {
        const beside = window.innerWidth >= BESIDE;
        this.room.set({
          width: beside ? desk.clientWidth : Math.min(desk.clientWidth, WIDEST_STACKED),
          height: beside ? Math.max(SMALLEST_HEIGHT, window.innerHeight - AROUND) : Infinity,
        });
      };
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(desk);
      window.addEventListener('resize', measure);
      destroyRef.onDestroy(() => {
        observer.disconnect();
        window.removeEventListener('resize', measure);
      });
    });
  }

  protected canEdit(): boolean {
    return this.auth.can('editInsuranceLetters');
  }

  protected setSize(size: string): void {
    this.forPdf.set(false);
    this.paper.setSize(size as PaperSize);
  }

  protected setDrawn(drawn: boolean): void {
    this.forPdf.set(false);
    this.paper.drawn.set(drawn);
  }

  protected loadLetterhead(): void {
    this.failed.set(false);
    this.letters.letterhead().subscribe({
      next: (letterhead) => this.letterhead.set(letterhead),
      error: () => this.failed.set(true),
    });
  }

  protected editLetterhead(): void {
    this.dialog
      .open<LetterheadDialog, ClinicLetterhead, ClinicLetterhead | 'conflict'>(LetterheadDialog, {
        data: this.letterhead()!,
        autoFocus: 'first-tabbable',
        width: '620px',
        maxWidth: '94vw',
      })
      .afterClosed()
      .subscribe((saved) => {
        if (!saved) return;
        if (saved === 'conflict') {
          this.toast.error(this.i18n.instant('error.letterheadModified'));
          this.loadLetterhead();
          return;
        }
        this.letterhead.set(saved);
        this.toast.success(this.i18n.instant('letterheadForm.saved'));
      });
  }

  /**
   * Ready the page for `output` and say whether the letter can go out on it.
   * A PDF goes on no letterhead paper, so its letterhead is always drawn —
   * here too, so the file is what the preview shows — and one never filled in
   * holds it back: no insurer takes a letter without the dentist's name. The
   * banner that says why is brought into view.
   */
  async ready(output: LetterOutput): Promise<boolean> {
    this.forPdf.set(output === 'pdf');
    // Its room may have changed: once it is drawn, and measured, again.
    await new Promise<void>((done) => afterNextRender(() => done(), { injector: this.injector }));
    const ready = !this.overflows() && (output === 'print' || !!this.letterhead()?.name);
    if (!ready) this.bar().nativeElement.scrollIntoView({ block: 'nearest' });
    return ready;
  }

  /** Send an issued letter to the printer, or save it as a PDF. */
  async output(letter: PatientInsuranceLetter, output: LetterOutput): Promise<void> {
    const paper = this.paper.size();
    const inputs = {
      letter,
      paper,
      letterhead: this.letterhead(),
      drawn: this.drawn(),
    };
    if (output === 'print') return this.printer.print(InsuranceLetterSheet, inputs);
    try {
      await this.printer.savePdf(
        InsuranceLetterSheet,
        inputs,
        paper,
        `insurance-letter-${letter.number}.pdf`,
      );
    } catch {
      this.toast.error(this.i18n.instant('insuranceLetterPreview.pdfFailed'));
    } finally {
      this.forPdf.set(false);
    }
  }
}
