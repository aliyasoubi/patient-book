import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl } from '@angular/forms';
import { DateAdapter, MAT_DATE_FORMATS, MAT_DATE_LOCALE } from '@angular/material/core';
import { provideTranslateService } from '@ngx-translate/core';
import { describe, expect, it } from 'vitest';

import { JALALI_DATE_FORMATS, JalaliDateAdapter } from '../../../core/jalali/jalali-date-adapter';
import { PbDateField } from './date-field';

@Component({
  standalone: true,
  imports: [PbDateField],
  template: `<pb-date-field [control]="control" />`,
})
class Host {
  // 1404/01/15, as a stored visit date would load.
  readonly control = new FormControl<Date | null>(new Date(2025, 3, 4));
}

function open() {
  TestBed.configureTestingModule({
    imports: [Host],
    providers: [
      provideTranslateService(),
      { provide: MAT_DATE_LOCALE, useValue: 'fa-IR' },
      { provide: DateAdapter, useClass: JalaliDateAdapter },
      { provide: MAT_DATE_FORMATS, useValue: JALALI_DATE_FORMATS },
    ],
  });
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;
  return { fixture, control: fixture.componentInstance.control, input };
}

describe('PbDateField', () => {
  it('counts a date cleared from the keyboard as a change, so an edit sends it', () => {
    const { control, input } = open();
    input.dispatchEvent(new FocusEvent('focus'));
    input.value = '';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new FocusEvent('blur'));

    expect(control.value).toBeNull();
    expect(control.dirty).toBe(true);
  });

  it('leaves the form untouched when the field is only entered and left', () => {
    const { control, input } = open();
    input.dispatchEvent(new FocusEvent('focus'));
    input.dispatchEvent(new FocusEvent('blur'));

    expect(control.value).toEqual(new Date(2025, 3, 4));
    expect(control.dirty).toBe(false);
  });
});
