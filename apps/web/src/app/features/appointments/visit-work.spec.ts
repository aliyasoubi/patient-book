import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import { ToastService } from '../../shared/ui';
import { PatientsService } from '../patients/data/patients.service';
import { AppointmentBooking } from './appointment-booking';
import { AppointmentSetupService } from './data/appointment-setup.service';
import type { Appointment, VisitTreatment } from './data/appointment.model';
import { AppointmentService } from './data/appointment.service';
import { VisitWork } from './visit-work';

const visit = {
  id: 'a1',
  status: 'arrived',
  dentist: { id: 'd1', name: 'دکتر الف' },
  treatments: [],
} as unknown as Appointment;

const done = (name: string): VisitTreatment => ({
  id: `t-${name}`,
  treatmentTypeId: 'type',
  name,
  teethFdi: [],
  dentist: null,
});

const type = (code: string) => ({ id: `id-${code}`, code, nameFa: code, icon: '' });

@Component({
  selector: 'pb-test-host',
  imports: [VisitWork],
  template: `<pb-visit-work [appointment]="visit" [canEdit]="canEdit()" [(treatments)]="rows" />`,
})
class Host {
  readonly visit = visit;
  readonly canEdit = signal(true);
  readonly rows = signal<VisitTreatment[]>([]);
}

function open() {
  const undo = new Subject<void>();
  const api = {
    addTreatment: vi.fn(() => of({ ...visit, treatments: [done('composite')] })),
    removeTreatment: vi.fn(() => of({ ...visit, treatments: [] })),
  };
  const changed = new Subject<void>();
  TestBed.configureTestingModule({
    imports: [Host],
    providers: [
      provideTranslateService(),
      { provide: AppointmentService, useValue: api },
      { provide: AppointmentBooking, useValue: { changed } },
      {
        provide: AppointmentSetupService,
        useValue: {
          load: () => undefined,
          dentists: signal([
            { id: 'd1', name: 'دکتر الف', isActive: true },
            { id: 'd2', name: 'دکتر ب', isActive: true },
          ]),
        },
      },
      {
        provide: PatientsService,
        useValue: {
          treatmentTypes: () => of(['implant', 'crown', 'composite', 'scaling'].map(type)),
        },
      },
      { provide: ToastService, useValue: { success: () => ({ onAction: () => undo }) } },
    ],
  });
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const press = (label: string) => {
    const button = [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes(label),
    );
    expect(button, label).toBeDefined();
    button!.click();
    fixture.detectChanges();
  };
  return { fixture, root, api, undo, changed, press };
}

describe('VisitWork', () => {
  it('offers only what is not followed up elsewhere', () => {
    const { root } = open();
    expect(root.textContent).toContain('composite');
    expect(root.textContent).toContain('scaling');
    expect(root.textContent).not.toContain('implant');
    expect(root.textContent).not.toContain('crown');
  });

  it('records the treatment with its teeth and the visit’s dentist, and closes the form', () => {
    const { fixture, root, api, changed, press } = open();
    const reload = vi.fn();
    changed.subscribe(reload);

    press('composite');
    root.querySelector<HTMLButtonElement>('[data-fdi="11"]')!.click();
    fixture.detectChanges();
    press('visitWork.save');

    expect(api.addTreatment).toHaveBeenCalledWith('a1', {
      treatmentTypeId: 'id-composite',
      teethFdi: [11],
      dentistId: 'd1',
    });
    expect(root.querySelector('.pb-reveal')?.classList).not.toContain('is-open');
    expect(root.querySelectorAll('.done__row')).toHaveLength(1);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('asks for no teeth on whole-mouth work, nor sends ones picked for another treatment', () => {
    const { fixture, root, api, press } = open();
    press('composite');
    root.querySelector<HTMLButtonElement>('[data-fdi="11"]')!.click();
    fixture.detectChanges();
    press('scaling');
    expect(root.querySelector('[data-fdi]')).toBeNull();
    press('visitWork.save');
    expect(api.addTreatment).toHaveBeenCalledWith(
      'a1',
      expect.objectContaining({ treatmentTypeId: 'id-scaling', teethFdi: [] }),
    );
  });

  it('puts back work removed by mistake', () => {
    const { fixture, root, api, undo } = open();
    fixture.componentInstance.rows.set([done('composite')]);
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('.done__row button')!.click();
    fixture.detectChanges();
    expect(api.removeTreatment).toHaveBeenCalledWith('a1', 't-composite');

    undo.next();
    expect(api.addTreatment).toHaveBeenCalledWith('a1', {
      treatmentTypeId: 'type',
      teethFdi: [],
      dentistId: null,
    });
  });

  it('only lists the work for someone who may not change it', () => {
    const { fixture, root } = open();
    fixture.componentInstance.rows.set([done('composite')]);
    fixture.componentInstance.canEdit.set(false);
    fixture.detectChanges();
    expect(root.querySelectorAll('.done__row')).toHaveLength(1);
    expect(root.querySelector('button')).toBeNull();
  });
});
