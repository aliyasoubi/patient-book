import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { EMPTY, type Observable, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import type { FollowUpStatus, SurgeryQueueItem } from '../../core/models/common.model';
import { AuthService } from '../../core/services/auth.service';
import { type RecordContactInput, RegistryService } from '../../core/services/registry.service';
import { AppointmentBooking } from '../appointments/appointment-booking';
import type { AppointmentDialogResult } from '../appointments/appointment-dialog';
import { SurgeryList } from './surgery-list';

const row = {
  id: 'row',
  version: 3,
  kind: 'implant',
  status: 'done',
  recordedName: 'بیمار',
  toothPosition: '',
  followUpStatus: 'open',
  followUpState: 'due',
  followUpAppointmentAt: null,
  nextContactAt: null,
  appointment: null,
  patient: null,
  implants: [],
} as unknown as SurgeryQueueItem;

const call: RecordContactInput = {
  expectedVersion: 3,
  outcome: 'booked',
  note: 'بعد از ظهر بهتر است',
  nextContactAt: null,
};

/** `calls`: what the call form closes with, one per opening. */
function open(calls: (RecordContactInput | undefined)[], booked: Observable<AppointmentDialogResult>) {
  const queue = [...calls];
  const dialog = { open: vi.fn((..._: unknown[]) => ({ afterClosed: () => of(queue.shift()) })) };
  const registry = {
    surgeryQueue: () => of({ items: [], total: 0, page: 1, limit: 25, pages: 0 }),
    saveSurgery: vi.fn(() => of({ ...row, version: 4 })),
    recordContact: vi.fn((): Observable<unknown> => of(row)),
    getSurgery: vi.fn(() => of({ ...row, version: 4 })),
  };
  const book = vi.fn(() => booked);
  TestBed.configureTestingModule({
    imports: [SurgeryList],
    providers: [
      provideRouter([]),
      provideTranslateService(),
      { provide: AuthService, useValue: { can: () => true } },
      { provide: RegistryService, useValue: registry },
      { provide: AppointmentBooking, useValue: { book, changed: EMPTY } },
    ],
  }).overrideProvider(MatDialog, { useValue: dialog });
  const list = TestBed.createComponent(SurgeryList).componentInstance as unknown as {
    setStatus(item: SurgeryQueueItem, status: FollowUpStatus): void;
    recordCall(item: SurgeryQueueItem): void;
  };
  /** The data each opening of the call form was given. */
  const openings = () =>
    dialog.open.mock.calls.map(
      ([, config]) => (config as { data: { item: SurgeryQueueItem; draft?: unknown } }).data,
    );
  return { list, registry, book, openings };
}

describe('SurgeryList', () => {
  it('reopens a booked row against the version on screen, as its visit goes with it', () => {
    const { list, registry } = open([], EMPTY);
    list.setStatus({ ...row, followUpStatus: 'booked' }, 'open');
    expect(registry.saveSurgery).toHaveBeenCalledWith('row', {
      followUpStatus: 'open',
      expectedVersion: 3,
    });
  });

  it('goes back to the call as written when the booking form is closed without a booking', () => {
    const { list, registry, book, openings } = open([call, undefined], EMPTY);
    list.recordCall(row);
    expect(book).toHaveBeenCalledWith(
      expect.objectContaining({ contact: { version: 3, note: call.note }, allowNoDay: true }),
    );
    expect(registry.recordContact).not.toHaveBeenCalled();
    expect(openings()).toEqual([
      { item: row, draft: undefined },
      { item: { ...row, version: 4 }, draft: call },
    ]);
  });

  it('saves a call that booked with no day yet, note and all', () => {
    const { list, registry } = open([call], of({ kind: 'noDay' }));
    list.recordCall(row);
    expect(registry.recordContact).toHaveBeenCalledWith('row', { ...call, appointmentAt: null });
    expect(registry.saveSurgery).not.toHaveBeenCalled();
  });

  it('keeps a call refused because the row had changed', () => {
    const later: RecordContactInput = { ...call, outcome: 'no_answer' };
    const { list, registry, openings } = open([later, undefined], EMPTY);
    registry.recordContact.mockReturnValueOnce(
      throwError(
        () => new HttpErrorResponse({ status: 409, error: { code: 'ERR_SURGERY_ITEM_MODIFIED' } }),
      ),
    );
    list.recordCall(row);
    expect(openings()[1]).toEqual({ item: { ...row, version: 4 }, draft: later });
  });
});
