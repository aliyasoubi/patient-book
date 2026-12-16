import {
  ChangeDetectorRef,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  viewChildren,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormArray, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import type { PrescriptionLine } from '../../core/models/common.model';
import { ConfirmDialog, type ConfirmData } from '../../shared/components/confirm-dialog';
import { toLatinDigits } from '../../shared/validators';
import { PbButton, PbIcon, PbIconButton, PbTextField } from '../../shared/ui';
import { isCount } from './prescription-format';

/** The API takes no more; a longer list is not a prescription the clinic writes. */
export const MAX_LINES = 12;
const MAX_QUANTITY_LENGTH = 30;
const INSTRUCTION_SUGGESTIONS = [
  'prescriptionLines.everySixHours',
  'prescriptionLines.everyEightHours',
  'prescriptionLines.everyTwelveHours',
  'prescriptionLines.onceDaily',
  'prescriptionLines.beforeMeals',
  'prescriptionLines.afterMeals',
];

function steppedQuantity(value: string, delta: -1 | 1): string | null {
  const count = toLatinDigits(value.trim());
  if (count && !isCount(count)) return null;
  const next = BigInt(count || '0') + BigInt(delta);
  const text = next.toString();
  return next >= 1n && text.length <= MAX_QUANTITY_LENGTH ? text : null;
}

export type LineForm = FormGroup<{
  drug: FormControl<string>;
  quantity: FormControl<string>;
  instruction: FormControl<string>;
}>;

export function lineForm(line?: PrescriptionLine): LineForm {
  return new FormGroup({
    drug: new FormControl(line?.drug ?? '', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(120)],
    }),
    quantity: new FormControl(line?.quantity ?? '', {
      nonNullable: true,
      validators: Validators.maxLength(MAX_QUANTITY_LENGTH),
    }),
    instruction: new FormControl(line?.instruction ?? '', {
      nonNullable: true,
      validators: Validators.maxLength(200),
    }),
  });
}

export function linesForm(lines: readonly PrescriptionLine[]): FormArray<LineForm> {
  return new FormArray(lines.map((line) => lineForm(line)));
}

/** The lines as the API takes them: trimmed, blanks as null. */
export function linesValue(lines: FormArray<LineForm>): PrescriptionLine[] {
  return lines.getRawValue().map((line) => ({
    drug: line.drug.trim(),
    quantity: line.quantity.trim() || null,
    instruction: line.instruction.trim() || null,
  }));
}

/**
 * The drugs on a prescription, one row each, in the order they print: the
 * drug in Latin, how many, and how to take it.
 */
@Component({
  selector: 'pb-prescription-lines',
  standalone: true,
  imports: [ReactiveFormsModule, TranslatePipe, PbButton, PbIcon, PbIconButton, PbTextField],
  template: `
    <ol class="lines" [attr.aria-label]="'prescriptionLines.aria' | translate">
      @for (line of lines().controls; track line; let i = $index) {
        <li #row class="line" animate.enter="line--enter" animate.leave="line--leave">
          <div class="line__clip">
            <div class="line__body">
              <span class="line__no" aria-hidden="true">
                <span class="line__ordinal" dir="rtl"
                  ><span>{{ i + 1 }}</span
                  ><span>.</span></span
                >
              </span>
              <pb-text-field
                class="line__drug latin-text"
                [control]="line.controls.drug"
                [label]="'prescriptionLines.drug' | translate"
                [maxlength]="120"
                [ltr]="true"
                subscript="dynamic"
              />
              <pb-text-field
                class="line__qty"
                [control]="line.controls.quantity"
                [label]="'prescriptionLines.quantity' | translate"
                [maxlength]="quantityMaxLength"
                subscript="dynamic"
              >
                <span pbTextFieldEnd class="quantity-actions">
                  <pb-icon-button
                    icon="remove"
                    size="compact"
                    [ariaLabel]="'prescriptionLines.decreaseQuantity' | translate: { n: i + 1 }"
                    [disabled]="
                      line.controls.quantity.disabled ||
                      stepQuantity(line.controls.quantity.value, -1) === null
                    "
                    (click)="changeQuantity(line.controls.quantity, -1)"
                  />
                  <pb-icon-button
                    icon="add"
                    size="compact"
                    [ariaLabel]="'prescriptionLines.increaseQuantity' | translate: { n: i + 1 }"
                    [disabled]="
                      line.controls.quantity.disabled ||
                      stepQuantity(line.controls.quantity.value, 1) === null
                    "
                    (click)="changeQuantity(line.controls.quantity, 1)"
                  />
                </span>
              </pb-text-field>
              <pb-text-field
                class="line__how"
                [control]="line.controls.instruction"
                [label]="'prescriptionLines.instruction' | translate"
                [maxlength]="200"
                [options]="instructionSuggestions()"
                [customEntryLabel]="'prescriptionLines.customInstruction' | translate"
                [filterOptionsAsTyped]="true"
                subscript="dynamic"
              />
              <div class="line__actions">
                @if (lines().length > 1) {
                  <div class="line__move" animate.enter="move-in" animate.leave="move-out">
                    <pb-icon-button
                      [ariaLabel]="
                        (i === 0 ? 'prescriptionLines.moveToEnd' : 'prescriptionLines.moveUp')
                          | translate: { n: i + 1 }
                      "
                      [tooltip]="
                        (i === 0
                          ? 'prescriptionLines.moveToEndShort'
                          : 'prescriptionLines.moveUpShort'
                        ) | translate
                      "
                      (click)="moveLine(i)"
                    >
                      <pb-icon [name]="i === 0 ? 'list-arrow-down' : 'arrow-up'" />
                    </pb-icon-button>
                  </div>
                }
                <pb-icon-button
                  icon="close"
                  [disabled]="lines().length === 1"
                  [ariaLabel]="'prescriptionLines.remove' | translate: { n: i + 1 }"
                  [tooltip]="'prescriptionLines.removeShort' | translate"
                  (click)="askRemove(line, i)"
                />
              </div>
            </div>
          </div>
        </li>
      }
    </ol>
    @if (lines().length < MAX_LINES) {
      <pb-button class="add" variant="text" icon="add" (click)="add()">
        {{ 'prescriptionLines.add' | translate }}
      </pb-button>
    }
  `,
  styles: `
    @use '../../../styles/field';

    :host {
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-2);
    }

    .lines {
      margin: 0 0 calc(-1 * var(--pb-space-4));
      padding: 0;
      list-style: none;
      display: flex;
      flex-direction: column;
    }

    /* The drug, how many and how to take it on one row; on a phone the drug
       takes its own row and the other two share the next. */
    .line {
      display: grid;
      grid-template-rows: 1fr;
    }

    .line__clip {
      display: flow-root;
      min-block-size: 0;
    }

    .line__body {
      display: grid;
      margin-block-end: var(--pb-space-4);
      padding-inline-start: var(--pb-space-3);
      grid-template-columns: minmax(0, 1fr) 152px minmax(0, 1fr) auto;
      grid-template-areas:
        'no no no no'
        'drug qty how actions';
      align-items: start;
      gap: 0 var(--pb-space-2);

      @media (max-width: 640px) {
        grid-template-columns: minmax(0, 144px) minmax(0, 1fr) auto;
        grid-template-areas:
          'no no no'
          'drug drug actions'
          'qty how how';
        padding-block-end: var(--pb-space-2);
        border-block-end: 1px solid var(--mat-sys-outline-variant);
      }
    }

    .line__no {
      grid-area: no;
      justify-self: start;
      margin-inline-start: calc(-1 * var(--pb-space-3));
      font-size: 1rem;
      font-weight: 650;
      line-height: 1.25;
      color: var(--mat-sys-on-surface-variant);
    }

    .line__ordinal {
      display: inline-flex;
    }

    .line__drug {
      grid-area: drug;
    }

    .line__qty {
      grid-area: qty;
    }

    .quantity-actions {
      display: flex;
      flex: none;
      margin-inline-end: calc(-1 * var(--pb-space-2));
    }

    .line__how {
      grid-area: how;
    }

    .line__actions {
      grid-area: actions;
      display: flex;
      margin-block-start: calc(
        #{field.$label-font-size * field.$label-line-height} + var(--pb-space-2)
      );

      pb-icon-button {
        --mat-icon-button-state-layer-size: #{field.$box-height};
        --mat-icon-button-icon-size: var(--pb-icon-md);
        --mat-icon-button-container-shape: 12px;
        border-radius: 12px;
        box-shadow: inset 0 0 0 1px var(--mat-sys-outline-variant);
      }
    }

    .line__move {
      display: flex;
      inline-size: calc(#{field.$box-height} + var(--pb-space-1));
    }

    .add {
      align-self: flex-start;
      margin-block-start: var(--pb-space-2);
      margin-inline-start: var(--pb-space-2);
    }

    @media (prefers-reduced-motion: no-preference) {
      .move-in,
      .move-out {
        overflow: clip;
        animation: prescription-move-in var(--pb-duration-medium) var(--pb-ease-emphasized) both;
      }

      .move-out {
        pointer-events: none;
        animation-direction: reverse;
      }

      @keyframes prescription-move-in {
        from {
          inline-size: 0;
          opacity: 0;
        }
      }

      .line--enter {
        animation: prescription-row-in var(--pb-duration-medium) var(--pb-ease-emphasized);
      }

      .line--leave {
        pointer-events: none;
        animation: prescription-row-out var(--pb-duration-medium) var(--pb-ease-standard) both;
      }

      .line--enter > .line__clip,
      .line--leave > .line__clip {
        overflow: clip;
      }

      @keyframes prescription-row-in {
        from {
          grid-template-rows: 0fr;
          opacity: 0;
          translate: 0 -4px;
        }
      }

      @keyframes prescription-row-out {
        to {
          grid-template-rows: 0fr;
          opacity: 0;
          translate: 0 -4px;
        }
      }
    }
  `,
})
export class PrescriptionLines {
  private readonly i18n = inject(TranslateService);
  private readonly injector = inject(Injector);
  private readonly dialog = inject(MatDialog);
  private readonly destroyRef = inject(DestroyRef);
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly rows = viewChildren<ElementRef<HTMLLIElement>>('row');
  private readonly moves = new WeakMap<HTMLLIElement, Animation>();
  readonly lines = input.required<FormArray<LineForm>>();

  protected readonly MAX_LINES = MAX_LINES;
  protected readonly quantityMaxLength = MAX_QUANTITY_LENGTH;
  protected readonly stepQuantity = steppedQuantity;
  protected readonly instructionSuggestions = computed(() => {
    this.i18n.currentLang();
    return INSTRUCTION_SUGGESTIONS.map((key) => {
      const label = this.i18n.instant(key);
      return { label, value: label };
    });
  });

  protected changeQuantity(control: FormControl<string>, delta: -1 | 1): void {
    const next = steppedQuantity(control.value, delta);
    if (control.disabled || next === null) return;
    control.setValue(next);
    control.markAsDirty();
  }

  protected add(): void {
    this.lines().push(lineForm());
  }

  protected askRemove(line: LineForm, position: number): void {
    if (this.lines().length < 2) return;
    if (!Object.values(line.getRawValue()).some((value) => value.trim())) {
      this.removeLine(line);
      return;
    }

    const data: ConfirmData = {
      title: this.i18n.instant('prescriptionLines.removeTitle', { n: position + 1 }),
      message: this.i18n.instant('prescriptionLines.removeMessage'),
      confirmLabel: this.i18n.instant('prescriptionLines.removeShort'),
      tone: 'warn',
    };
    this.dialog
      .open(ConfirmDialog, { data, width: '420px', maxWidth: '92vw' })
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((confirmed) => {
        if (confirmed) this.removeLine(line);
      });
  }

  private removeLine(line: LineForm): void {
    const lines = this.lines();
    const index = lines.controls.indexOf(line);
    if (lines.length < 2 || index < 0) return;
    lines.removeAt(index);
    this.changeDetector.markForCheck();
  }

  protected moveLine(i: number): void {
    const lines = this.lines();
    if (lines.length < 2) return;

    const rows = this.rows().map((ref) => ref.nativeElement);
    const focused = rows[i]?.ownerDocument.activeElement;
    const restoreFocus = focused instanceof HTMLElement && rows[i]?.contains(focused);
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const before = new Map(rows.map((row) => [row, row.getBoundingClientRect().top] as const));
    for (const row of rows) this.moves.get(row)?.cancel();

    const line = lines.at(i);
    const destination = i === 0 ? lines.length - 1 : i - 1;
    lines.removeAt(i, { emitEvent: false });
    lines.insert(destination, line);

    afterNextRender(
      () => {
        if (restoreFocus && focused.isConnected) focused.focus({ preventScroll: true });
        if (reduceMotion) return;
        const positions = rows.map((row) => ({
          row,
          offset: (before.get(row) ?? 0) - row.getBoundingClientRect().top,
        }));
        for (const { row, offset } of positions) {
          if (Math.abs(offset) < 1) continue;
          this.moves.set(
            row,
            row.animate([{ transform: `translateY(${offset}px)` }, { transform: 'none' }], {
              duration: 300,
              easing: 'cubic-bezier(0.2, 0, 0, 1)',
            }),
          );
        }
      },
      { injector: this.injector },
    );
  }
}
