import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { Subject, of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { ToastService } from '../../shared/ui';
import { AppointmentBooking } from './appointment-booking';
import type { Appointment } from './data/appointment.model';
import { AppointmentService } from './data/appointment.service';

const visit = (over: Partial<Appointment> = {}): Appointment => ({
  id: 'a1',
  status: 'booked',
  day: '1405/10/01',
  days: 0,
  time: '10:30',
  end: '11:00',
  minutes: 30,
  reason: 'checkup',
  recordedName: 'Walk In',
  mobile: '09120000000',
  patient: null,
  labCase: null,
  followUp: null,
  dentist: null,
  version: 1,
  ...over,
});

const file = { id: 'p1', fileNo: '1001', fullName: 'On File' };

describe('AppointmentBooking', () => {
  const undo = new Subject<void>();
  const toast = { success: vi.fn(() => ({ onAction: () => undo })), error: vi.fn() };
  const api = { update: vi.fn() };
  const dialog = { open: vi.fn() };
  let booking: AppointmentBooking;

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [
        { provide: MatDialog, useValue: dialog },
        { provide: AppointmentService, useValue: api },
        { provide: ToastService, useValue: toast },
        { provide: TranslateService, useValue: { instant: (key: string) => key } },
        { provide: ApiErrorTranslator, useValue: { translate: () => '' } },
      ],
    });
    booking = TestBed.inject(AppointmentBooking);
  });

  /** The form closed having changed `before` into `after`; then its Undo pressed. */
  const changeThenUndo = (before: Appointment, after: Appointment) => {
    dialog.open.mockReturnValue({
      afterClosed: () => of({ kind: 'saved', appointment: after, before }),
    });
    api.update.mockReturnValue(of(before));
    booking.book({ appointmentId: before.id }).subscribe();
    undo.next();
    return api.update.mock.calls.at(-1);
  };

  it('undoes who a visit is for and what it is for, not only its hour', () => {
    const [id, body] = changeThenUndo(
      visit(),
      visit({
        version: 2,
        recordedName: 'On File',
        patient: file,
        followUp: { id: 's1', kind: 'implant', implantRegistryNo: null },
        dentist: { id: 'd1', name: 'Dentist' },
      }),
    )!;
    expect(id).toBe('a1');
    expect(body).toMatchObject({
      time: '10:30',
      patientId: null,
      recordedName: 'Walk In',
      mobile: '09120000000',
      labCaseId: null,
      surgeryId: null,
      dentistId: null,
      expectedVersion: 2,
    });
  });

  it('leaves a file’s own number to the file when it is put back', () => {
    const [, body] = changeThenUndo(
      visit({ patient: file, recordedName: 'On File' }),
      visit({ version: 2, recordedName: 'Walk In', mobile: '09121111111' }),
    )!;
    expect(body).toMatchObject({ patientId: 'p1', recordedName: 'On File', mobile: null });
  });
});
