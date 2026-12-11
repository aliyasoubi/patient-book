import { Component, input } from '@angular/core';
import { FormArray, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';

import type { PrescriptionLine } from '../../core/models/common.model';
import { PbButton, PbIconButton, PbTextField } from '../../shared/ui';

/** The API takes no more; a longer list is not a prescription the clinic writes. */
export const MAX_LINES = 12;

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
      validators: Validators.maxLength(30),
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
 * drug in Latin, how many, and how to take it. A row moves up a place at a
 * time, which is all a list of a few drugs needs.
 */
@Component({
  selector: 'pb-prescription-lines',
  standalone: true,
  imports: [ReactiveFormsModule, TranslatePipe, PbButton, PbIconButton, PbTextField],
  template: `
    <ol class="lines" [attr.aria-label]="'prescriptionLines.aria' | translate">
      @for (line of lines().controls; track line; let i = $index) {
        <li class="line" animate.enter="pb-enter">
          <span class="line__no" aria-hidden="true">{{ i + 1 }}</span>
          <pb-text-field
            class="line__drug latin-text"
            [control]="line.controls.drug"
            [label]="'prescriptionLines.drug' | translate"
            [maxlength]="120"
            [ltr]="true"
            subscript="dynamic"
          />
          <pb-text-field
            class="line__qty latin-text"
            [control]="line.controls.quantity"
            [label]="'prescriptionLines.quantity' | translate"
            [maxlength]="30"
            [ltr]="true"
            subscript="dynamic"
          />
          <pb-text-field
            class="line__how"
            [control]="line.controls.instruction"
            [label]="'prescriptionLines.instruction' | translate"
            [maxlength]="200"
            subscript="dynamic"
          />
          <div class="line__actions">
            <pb-icon-button
              icon="arrow_upward"
              size="compact"
              [disabled]="i === 0"
              [ariaLabel]="'prescriptionLines.moveUp' | translate: { n: i + 1 }"
              [tooltip]="'prescriptionLines.moveUpShort' | translate"
              (click)="moveUp(i)"
            />
            <pb-icon-button
              icon="close"
              size="compact"
              [disabled]="lines().length === 1"
              [ariaLabel]="'prescriptionLines.remove' | translate: { n: i + 1 }"
              [tooltip]="'prescriptionLines.removeShort' | translate"
              (click)="lines().removeAt(i)"
            />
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
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-2);
    }

    .lines {
      margin: 0;
      padding: 0;
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-2);
    }

    /* The drug, how many and how to take it on one row; on a phone the drug
       takes its own row and the other two share the next. */
    .line {
      display: grid;
      grid-template-columns: 20px minmax(0, 1.4fr) 88px minmax(0, 1.2fr) auto;
      grid-template-areas: 'no drug qty how actions';
      align-items: start;
      gap: 0 var(--pb-space-2);

      @media (max-width: 640px) {
        grid-template-columns: 20px 88px minmax(0, 1fr) auto;
        grid-template-areas:
          'no drug drug actions'
          '. qty how how';
        padding-block-end: var(--pb-space-2);
        border-block-end: 1px solid var(--mat-sys-outline-variant);
      }
    }

    .line__no {
      grid-area: no;
      padding-block-start: 18px;
      font: var(--mat-sys-label-large);
      color: var(--mat-sys-on-surface-variant);
      text-align: center;
    }

    .line__drug {
      grid-area: drug;
    }

    .line__qty {
      grid-area: qty;
    }

    .line__how {
      grid-area: how;
    }

    .line__actions {
      grid-area: actions;
      display: flex;
      padding-block-start: var(--pb-space-2);
    }

    .add {
      align-self: flex-start;
    }
  `,
})
export class PrescriptionLines {
  readonly lines = input.required<FormArray<LineForm>>();

  protected readonly MAX_LINES = MAX_LINES;

  protected add(): void {
    this.lines().push(lineForm());
  }

  protected moveUp(i: number): void {
    const lines = this.lines();
    const line = lines.at(i);
    lines.removeAt(i, { emitEvent: false });
    lines.insert(i - 1, line);
  }
}
