import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { type Observable, of, Subject, throwError } from 'rxjs';
import { describe, expect, it } from 'vitest';

import { PatientsService } from '../../features/patients/data/patients.service';
import { MedicalNote } from './medical-note';

function show(get: (id: string) => Observable<unknown>, patientId: string | null) {
  TestBed.configureTestingModule({
    imports: [MedicalNote],
    providers: [provideTranslateService(), { provide: PatientsService, useValue: { get } }],
  });
  const fixture = TestBed.createComponent(MedicalNote);
  const root = fixture.nativeElement as HTMLElement;
  const link = (id: string | null) => {
    fixture.componentRef.setInput('patientId', id);
    fixture.detectChanges();
    TestBed.tick();
    fixture.detectChanges();
  };
  link(patientId);
  return { root, link, isOpen: () => root.classList.contains('is-open') };
}

describe('MedicalNote', () => {
  it('shows what the linked patient reported', () => {
    const { root, isOpen } = show(() => of({ medicalHistory: 'دیابت' }), 'a');
    expect(isOpen()).toBe(true);
    expect(root.textContent).toContain('دیابت');
  });

  it('stays closed for no patient, and for one who reported nothing', () => {
    const { link, isOpen } = show(() => of({ medicalHistory: '  ' }), null);
    expect(isOpen()).toBe(false);
    link('a');
    expect(isOpen()).toBe(false);
  });

  it('drops one patient’s history at once when another is linked', () => {
    const slow = new Subject<unknown>();
    const { root, link, isOpen } = show(
      (id) => (id === 'a' ? of({ medicalHistory: 'دیابت' }) : slow),
      'a',
    );
    link('b');
    expect(isOpen()).toBe(false);
    expect(root.textContent).not.toContain('دیابت');
  });

  it('stays closed when the file cannot be read', () => {
    const { isOpen } = show(() => throwError(() => new Error('offline')), 'a');
    expect(isOpen()).toBe(false);
  });
});
