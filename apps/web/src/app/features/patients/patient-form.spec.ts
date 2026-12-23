import { TestBed } from '@angular/core/testing';
import { DateAdapter, MAT_DATE_FORMATS, MAT_DATE_LOCALE } from '@angular/material/core';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { JALALI_DATE_FORMATS, JalaliDateAdapter } from '../../core/jalali/jalali-date-adapter';
import { AuthService } from '../../core/services/auth.service';
import { AppointmentBooking } from '../appointments/appointment-booking';
import type { Appointment } from '../appointments/data/appointment.model';
import { PatientsService } from './data/patients.service';
import { PatientForm } from './patient-form';

interface View {
  form: {
    patchValue(value: Record<string, unknown>): void;
    getRawValue(): Record<string, unknown>;
  };
  submit(): void;
}

const visit: Appointment = {
  id: 'a1',
  status: 'arrived',
  day: '1405/10/02',
  days: 0,
  time: '10:30',
  end: '11:00',
  minutes: 30,
  reason: '',
  recordedName: 'آزمون نوبت اول',
  mobile: '09120000000',
  patient: null,
  labCase: null,
  followUp: null,
  dentist: null,
  version: 1,
};

function open(from?: Appointment) {
  const booking = {
    find: vi.fn(() => of(from ?? null)),
    when: () => '',
    giveFile: vi.fn(() => of(true)),
  };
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
      { provide: AppointmentBooking, useValue: booking },
    ],
  });
  const fixture = TestBed.createComponent(PatientForm);
  if (from) fixture.componentRef.setInput('appointment', from.id);
  fixture.detectChanges();
  return { service, booking, fixture, view: fixture.componentInstance as unknown as View };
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

  it('is filled in from the first visit it is made for, and ties the file to it', () => {
    const { service, booking, view } = open(visit);
    expect(view.form.getRawValue()).toMatchObject({
      firstName: 'آزمون',
      lastName: 'نوبت اول',
      mobile: '09120000000',
      firstVisitAt: expect.any(Date),
    });

    view.submit();
    expect(service.create).toHaveBeenCalledWith(
      expect.objectContaining({ mobile: '09120000000', firstVisitAt: expect.any(String) }),
    );
    expect(booking.giveFile).toHaveBeenCalledWith('a1', { id: 'patient-1' });
  });

  it('sets no first visit for one still ahead, and leaves alone a visit with a file', () => {
    expect(open({ ...visit, days: 3 }).view.form.getRawValue()).toMatchObject({
      lastName: 'نوبت اول',
      firstVisitAt: null,
    });
    TestBed.resetTestingModule();
    const { booking, view } = open({
      ...visit,
      patient: { id: 'p1', fileNo: '1001', fullName: 'آزمون نوبت اول' },
    });
    view.form.patchValue({ firstName: 'آزمون', lastName: 'دیگر' });
    view.submit();
    expect(booking.giveFile).not.toHaveBeenCalled();
  });
});
