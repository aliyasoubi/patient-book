import { Component, input } from '@angular/core';
import { FormArray, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';

import type { InsuranceLetterLine, Tariff } from '../../core/models/common.model';
import { rialInput, rialValid, rialValue } from '../../shared/rial';
import { formatPersianCount } from '../../shared/pipes/persian-number.pipe';
import { PbButton, PbIconButton, PbTextField, type TextFieldOption } from '../../shared/ui';
import { foldKey } from '../tariffs/tariff-sections';

/** The API takes no more: more is more than one visit's work, so two letters. */
export const MAX_LETTER_LINES = 12;

export type LetterLineForm = FormGroup<{
  service: FormControl<string>;
  tooth: FormControl<string>;
  amount: FormControl<string>;
}>;

export function letterLineForm(line?: Partial<InsuranceLetterLine>): LetterLineForm {
  return new FormGroup({
    service: new FormControl(line?.service ?? '', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(160)],
    }),
    tooth: new FormControl(line?.tooth ?? '', {
      nonNullable: true,
      validators: Validators.maxLength(20),
    }),
    amount: new FormControl(rialInput(line?.amount), {
      nonNullable: true,
      validators: [Validators.required, rialValid],
    }),
  });
}

/**
 * A row for each service a draft lists, with its price where the price list
 * has one for it; a range, or a service on no list, waits for the amount
 * charged. One empty row when it lists none.
 */
export function draftLines(
  services: readonly string[],
  tariffs: readonly Tariff[],
): LetterLineForm[] {
  if (services.length === 0) return [letterLineForm()];
  return services.map((service) => {
    const tariff = tariffs.find((t) => foldKey(t.title) === foldKey(service));
    return letterLineForm({ service, amount: tariff ? fixedPrice(tariff) : undefined });
  });
}

/** What a service costs when it has one price, and nothing when it is a range. */
function fixedPrice(tariff: Tariff): number | undefined {
  return tariff.price !== null && tariff.maxPrice === null ? tariff.price : undefined;
}

/** The lines as the API takes them: trimmed, blanks as null, amounts in rials. */
export function letterLinesValue(lines: FormArray<LetterLineForm>): InsuranceLetterLine[] {
  return lines.getRawValue().map((line) => ({
    service: line.service.trim(),
    tooth: line.tooth.trim() || null,
    amount: rialValue(line.amount) ?? 0,
  }));
}

/** What the lines come to, in rials; a line not yet a number counts nothing. */
export function letterTotal(lines: readonly { amount: string | number | null }[]): number {
  return lines.reduce(
    (sum, { amount }) =>
      sum + (typeof amount === 'string' ? (rialValue(amount) ?? 0) : (amount ?? 0)),
    0,
  );
}

/** A tariff's price as the picker shows it beside the service. */
function priceMeta(tariff: Tariff): string | undefined {
  if (tariff.price === null) return undefined;
  const from = formatPersianCount(tariff.price);
  return tariff.maxPrice === null ? from : `${from} – ${formatPersianCount(tariff.maxPrice)}`;
}

/**
 * The services on an insurance letter, one row each: the service, picked
 * from the draft's tariffs or typed, the tooth, and what it cost. Picking a
 * service with one price fills that price in; a range is left for the
 * amount actually charged.
 */
@Component({
  selector: 'pb-insurance-letter-lines',
  standalone: true,
  imports: [ReactiveFormsModule, TranslatePipe, PbButton, PbIconButton, PbTextField],
  template: `
    <ol class="lines" [attr.aria-label]="'insuranceLetterLines.aria' | translate">
      @for (line of lines().controls; track line; let i = $index) {
        <li class="line" animate.enter="pb-enter">
          <span class="line__no" aria-hidden="true">{{ i + 1 }}</span>
          <pb-text-field
            class="line__service"
            [control]="line.controls.service"
            [label]="'insuranceLetterLines.service' | translate"
            [options]="optionsFor(line)"
            (optionSelected)="picked(line, $event)"
            [maxlength]="160"
            subscript="dynamic"
          />
          <pb-text-field
            class="line__tooth"
            [control]="line.controls.tooth"
            [label]="'insuranceLetterLines.tooth' | translate"
            [maxlength]="20"
            subscript="dynamic"
          />
          <pb-text-field
            class="line__amount"
            [control]="line.controls.amount"
            [label]="'insuranceLetterLines.amount' | translate"
            inputmode="numeric"
            [grouped]="true"
            [ltr]="true"
            subscript="dynamic"
          />
          <pb-icon-button
            class="line__remove"
            [class.is-disabled]="lines().length === 1"
            icon="close"
            size="compact"
            [disabled]="lines().length === 1"
            [ariaLabel]="'insuranceLetterLines.remove' | translate: { n: i + 1 }"
            [tooltip]="'insuranceLetterLines.removeShort' | translate"
            (click)="remove(i)"
          />
        </li>
      }
    </ol>
    <div class="foot">
      @if (lines().length < MAX_LETTER_LINES) {
        <pb-button variant="text" icon="add" (click)="add()">
          {{ 'insuranceLetterLines.add' | translate }}
        </pb-button>
      }
      <span class="total">
        {{ 'insuranceLetterLines.total' | translate: { total: total() } }}
      </span>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-2);
      container-type: inline-size;
    }

    .lines {
      margin: 0;
      padding: 0;
      list-style: none;
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-2);
    }

    /* Service, tooth and amount on one row; where the form is narrow, on a
       phone or beside the preview, the service takes its own row and the
       other two share the next. */
    .line {
      display: grid;
      grid-template-columns: 20px minmax(0, 1fr) 96px 168px auto;
      grid-template-areas: 'no service tooth amount remove';
      align-items: start;
      gap: 0 var(--pb-space-2);

      @container (max-width: 600px) {
        row-gap: var(--pb-space-2);
        grid-template-columns: 20px 96px minmax(0, 1fr) auto;
        grid-template-areas:
          'no service service remove'
          '. tooth amount amount';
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

    .line__service {
      grid-area: service;
    }

    .line__tooth {
      grid-area: tooth;
    }

    .line__amount {
      grid-area: amount;
    }

    .line__remove {
      grid-area: remove;
      margin-block-start: var(--pb-space-2);
      border-radius: 50%;
      transition: background-color var(--pb-duration-medium) var(--pb-ease-standard);

      &:hover,
      &:focus-within {
        background-color: color-mix(in srgb, var(--pb-danger) 12%, transparent);
        --mat-icon-button-icon-color: var(--pb-danger);
      }

      &.is-disabled:hover {
        background-color: var(--pb-neutral-100);
        cursor: not-allowed;
      }
    }

    .foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: var(--pb-space-2);
    }

    .total {
      margin-inline-start: auto;
      font: var(--mat-sys-title-small);
    }
  `,
})
export class InsuranceLetterLines {
  readonly lines = input.required<FormArray<LetterLineForm>>();
  /** The services the draft offers: its tariff headings' lines, never «زیبایی». */
  readonly tariffs = input.required<readonly Tariff[]>();

  protected readonly MAX_LETTER_LINES = MAX_LETTER_LINES;

  /** The draft's services that match what is typed; all of them before anything is. */
  protected optionsFor(line: LetterLineForm): TextFieldOption[] {
    const typed = foldKey(line.controls.service.value);
    return this.tariffs()
      .filter((t) => !typed || (foldKey(t.title).includes(typed) && foldKey(t.title) !== typed))
      .map((t) => ({ value: t.title, label: t.title, id: t.id, meta: priceMeta(t) }));
  }

  protected picked(line: LetterLineForm, option: TextFieldOption): void {
    const tariff = this.tariffs().find((t) => t.id === option.id);
    const price = tariff && fixedPrice(tariff);
    if (price !== undefined) line.controls.amount.setValue(rialInput(price));
  }

  protected add(): void {
    this.lines().push(letterLineForm());
    this.lines().markAsDirty();
  }

  protected remove(index: number): void {
    this.lines().removeAt(index);
    this.lines().markAsDirty();
  }

  protected total(): string {
    return formatPersianCount(letterTotal(this.lines().getRawValue()));
  }
}
