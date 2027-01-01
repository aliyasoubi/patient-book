import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Observable, of, throwError } from 'rxjs';
import { describe, expect, it } from 'vitest';

import type { AppointmentSetup } from './appointment.model';
import { AppointmentSetupService } from './appointment-setup.service';

const dentists = (active: boolean[]) =>
  active.map((isActive, i) => ({ id: `d${i + 1}`, name: `Dr ${i + 1}`, isActive }));

function serviceFor(answer: () => Observable<AppointmentSetup>): AppointmentSetupService {
  TestBed.configureTestingModule({
    providers: [{ provide: HttpClient, useValue: { get: answer } }],
  });
  return TestBed.inject(AppointmentSetupService);
}

describe('AppointmentSetupService', () => {
  it('keeps each dentist’s colour when another is switched off', () => {
    let active = [true, true, true];
    const service = serviceFor(() => of({ units: 2, dentists: dentists(active) }));
    service.load();
    const third = service.colorOf('d3');
    expect(new Set(['d1', 'd2', 'd3'].map((id) => service.colorOf(id))).size).toBe(3);

    active = [true, false, true];
    service.load();
    expect(service.colorOf('d3')).toBe(third);
  });

  it('has a colour of no dentist’s for nobody, and for one it does not know', () => {
    const service = serviceFor(() => of({ units: 2, dentists: dentists([true]) }));
    service.load();
    expect(service.colorOf(null)).toBe(service.colorOf('stranger'));
    expect(service.colorOf(null)).not.toBe(service.colorOf('d1'));
  });

  it('settles on an answer, and on a failure too, so the book is not held back', () => {
    const service = serviceFor(() => throwError(() => new Error('down')));
    expect(service.settled()).toBe(false);
    service.load();
    expect(service.settled()).toBe(true);
  });
});
