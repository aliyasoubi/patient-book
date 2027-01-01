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
import { AppointmentSetupService } from './data/appointment-setup.service';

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

const file = { id: 'p1', fileNo: '1001', fullName: 'On File', medicalHistory: null };

describe('AppointmentBooking', () => {
  let undo: Subject<void>;
  const toast = { success: vi.fn(() => ({ onAction: () => undo })), error: vi.fn() };
  const api = { update: vi.fn(), get: vi.fn() };
  const dialog = { open: vi.fn() };
  const dentists = [
    { id: 'd1', name: 'One', isActive: true },
    { id: 'd2', name: 'Two', isActive: true },
    { id: 'left', name: 'Left', isActive: false },
  ];
  let booking: AppointmentBooking;

  beforeEach(() => {
    undo = new Subject<void>();
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [
        { provide: MatDialog, useValue: dialog },
        { provide: AppointmentService, useValue: api },
        { provide: AppointmentSetupService, useValue: { dentists: () => dentists } },
        { provide: ToastService, useValue: toast },
        { provide: TranslateService, useValue: { instant: (key: string) => key } },
        { provide: ApiErrorTranslator, useValue: { translate: () => '' } },
      ],
    });
    booking = TestBed.inject(AppointmentBooking);
  });

  it('returns a dragged visit only after the server confirms the toast undo', () => {
    const restored = visit({ version: 3 });
    const response = new Subject<Appointment>();
    const onUndo = vi.fn();
    api.update.mockReturnValueOnce(of(visit({ time: '12:00', version: 2 })))
      .mockReturnValueOnce(response);
    booking.move(visit(), { day: restored.day, time: '12:00' }, onUndo).subscribe();
    undo.next();
    expect(onUndo).not.toHaveBeenCalled();
    response.next(restored);
    expect(onUndo).toHaveBeenCalledExactlyOnceWith(restored);
  });

  it('hands a visit to another dentist, says so, and gives it back on undo', () => {
    const before = visit({ dentist: { id: 'd1', name: 'One' } });
    const handed = visit({ dentist: { id: 'd2', name: 'Two' }, version: 2 });
    api.update.mockReturnValue(of(handed));
    booking.move(before, { day: before.day, time: before.time, dentistId: 'd2' }).subscribe();
    expect(api.update).toHaveBeenCalledWith('a1', {
      day: before.day,
      time: before.time,
      dentistId: 'd2',
      expectedVersion: 1,
    });
    expect(toast.success).toHaveBeenLastCalledWith('appointments.handedDone', expect.anything());
    undo.next();
    expect(api.update.mock.calls.at(-1)?.[1]).toMatchObject({ dentistId: 'd1', expectedVersion: 2 });
  });

  it('offers no undo that would give a visit back to a dentist switched off', () => {
    const before = visit({ dentist: { id: 'left', name: 'Left' } });
    const to = { day: before.day, time: '12:00' };
    api.update.mockReturnValueOnce(of(visit({ dentist: { id: 'd2', name: 'Two' }, version: 2 })));
    booking.move(before, { ...to, dentistId: 'd2' }).subscribe();
    expect(toast.success).toHaveBeenLastCalledWith('appointments.handedDone', {});

    // Still theirs at another hour: that one can be taken back.
    api.update.mockReturnValueOnce(of({ ...before, time: '12:00', version: 2 }));
    booking.move(before, { ...to, dentistId: 'left' }).subscribe();
    expect(toast.success).toHaveBeenLastCalledWith('appointments.movedDone', {
      action: 'appointments.undo',
    });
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

  it('ties a file to the visit as it stands now, and never to one that has another', () => {
    const said: boolean[] = [];
    const give = () => booking.giveFile('a1', file).subscribe((tied) => said.push(tied));

    // Marked as arrived while the file was being filled in.
    api.get.mockReturnValue(of(visit({ status: 'arrived', version: 2 })));
    api.update.mockReturnValue(of(visit({ patient: file, version: 3 })));
    give();
    expect(api.update).toHaveBeenCalledWith('a1', {
      patientId: 'p1',
      recordedName: 'On File',
      expectedVersion: 2,
    });

    api.update.mockClear();
    api.get.mockReturnValue(of(visit({ patient: { ...file, id: 'p2' } })));
    give();
    expect(api.update).not.toHaveBeenCalled();
    expect(said).toEqual([true, false]);
  });
});
