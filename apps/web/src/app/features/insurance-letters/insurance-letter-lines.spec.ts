import { FormArray } from '@angular/forms';
import { describe, expect, it } from 'vitest';

import type { Tariff } from '../../core/models/common.model';
import {
  draftLines,
  letterLineForm,
  letterLinesValue,
  letterTotal,
} from './insurance-letter-lines';

describe('letterLinesValue', () => {
  it('sends the services trimmed, a blank tooth as null, amounts in rials', () => {
    const lines = new FormArray([letterLineForm(), letterLineForm()]);
    lines.at(0).setValue({ service: ' درمان ریشه ', tooth: ' 36 ', amount: '۱۵۰٬۰۰۰٬۰۰۰' });
    lines.at(1).setValue({ service: 'جرم‌گیری', tooth: '  ', amount: '90,000,000' });

    expect(letterLinesValue(lines)).toEqual([
      { service: 'درمان ریشه', tooth: '36', amount: 150_000_000 },
      { service: 'جرم‌گیری', tooth: null, amount: 90_000_000 },
    ]);
  });

  it('will not send a line without its service or amount', () => {
    const line = letterLineForm();
    expect(line.invalid).toBe(true);
    line.setValue({ service: 'ترمیم', tooth: '', amount: 'دویست' });
    expect(line.controls.amount.invalid).toBe(true);
  });
});

describe('letterTotal', () => {
  it('adds the amounts, typed or stored', () => {
    expect(letterTotal([{ amount: '150,000,000' }, { amount: '۹۰٬۰۰۰٬۰۰۰' }])).toBe(240_000_000);
    expect(letterTotal([{ amount: 150_000_000 }, { amount: 90_000_000 }])).toBe(240_000_000);
  });

  // The total under the form follows the typing; a half-typed amount is not yet one.
  it('counts nothing for an amount not yet a number', () => {
    expect(letterTotal([{ amount: '' }, { amount: '12x' }, { amount: '1,000' }])).toBe(1_000);
  });
});

describe('draftLines', () => {
  const tariff = (title: string, price: number | null, maxPrice: number | null = null): Tariff =>
    ({ id: title, category: 'عمومی', title, price, maxPrice }) as Tariff;

  it("lists the draft's services, each with the price it has on the list", () => {
    const rows = draftLines(
      ['روکش', 'اندو تخصصی', 'فیکسچر ایمپلنت'],
      [tariff('روكش', 250_000_000), tariff('اندو تخصصی', 140_000_000, 160_000_000)],
    );
    expect(rows.map((row) => row.getRawValue())).toEqual([
      // Found though the list spells it with an Arabic ك.
      { service: 'روکش', tooth: '', amount: '250,000,000' },
      // A range waits for what was charged; so does a service on no list.
      { service: 'اندو تخصصی', tooth: '', amount: '' },
      { service: 'فیکسچر ایمپلنت', tooth: '', amount: '' },
    ]);
  });

  it('starts with an empty row for a draft that lists none', () => {
    expect(draftLines([], []).map((row) => row.controls.service.value)).toEqual(['']);
  });
});
