import { TestBed } from '@angular/core/testing';
import { DateAdapter, MAT_DATE_FORMATS, MAT_DATE_LOCALE } from '@angular/material/core';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { JALALI_DATE_FORMATS, JalaliDateAdapter } from '../../core/jalali/jalali-date-adapter';
import { AuthService } from '../../core/services/auth.service';
import { PatientsService } from './data/patients.service';
import { PatientForm } from './patient-form';

interface View {
  form: { patchValue(value: Record<string, unknown>): void };
  submit(): void;
}

function open() {
  const service = {
    treatmentTypes: () => of([]),
    referralSources: () => of([]),
    nameSuggestions: () => of([]),
    nextFileNo: () => of({ fileNo: '900001' }),
    possibleDuplicates: () => of([]),
    create: vi.fn(() => of({ id: 'patient-1' })),
  };
  TestBed.configureTestingModule({
    imports: [PatientForm],
    providers: [
      // Saving goes to the new record; any route will do.
      provideRouter([{ path: '**', children: [] }]),
      provideTranslateService(),
      { provide: MAT_DATE_LOCALE, useValue: 'fa-IR' },
      { provide: DateAdapter, useClass: JalaliDateAdapter },
      { provide: MAT_DATE_FORMATS, useValue: JALALI_DATE_FORMATS },
      { provide: PatientsService, useValue: service },
      { provide: AuthService, useValue: { can: () => true } },
    ],
  });
  const fixture = TestBed.createComponent(PatientForm);
  fixture.detectChanges();
  return { service, fixture, view: fixture.componentInstance as unknown as View };
}

describe('PatientForm', () => {
  it('creates the patient once, however often Save is pressed before the form has gone', () => {
    const { service, fixture, view } = open();
    view.form.patchValue({ firstName: 'آزمون', lastName: 'دوبار' });
    fixture.detectChanges();

    view.submit();
    view.submit();
    fixture.detectChanges();

    expect(service.create).toHaveBeenCalledTimes(1);
  });
});
