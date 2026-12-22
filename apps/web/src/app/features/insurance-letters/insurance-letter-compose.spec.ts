import { TestBed } from '@angular/core/testing';
import { DateAdapter, MAT_DATE_FORMATS, MAT_DATE_LOCALE } from '@angular/material/core';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { JALALI_DATE_FORMATS, JalaliDateAdapter } from '../../core/jalali/jalali-date-adapter';
import type {
  InsuranceLetterTemplate,
  PatientInsuranceLetter,
  Tariff,
} from '../../core/models/common.model';
import { AuthService } from '../../core/services/auth.service';
import { InsuranceLettersService } from '../../core/services/insurance-letters.service';
import { TariffsService } from '../../core/services/tariffs.service';
import { PrintService } from '../../shared/print';
import { PatientsService } from '../patients/data/patients.service';
import { InsuranceLetterCompose } from './insurance-letter-compose';

const template = (over: Partial<InsuranceLetterTemplate>): InsuranceLetterTemplate => ({
  id: 'crown',
  kind: 'invoice',
  title: 'صورتحساب روکش',
  body: 'متن',
  categories: ['عمومی'],
  services: ['روکش'],
  version: 1,
  ...over,
});
const crown = { id: 't1', category: 'عمومی', title: 'روکش', price: 250_000_000, maxPrice: null };

const issued: PatientInsuranceLetter = {
  id: 'letter-1',
  number: 7,
  patientId: 'no-id',
  patientName: 'بیمار دوم',
  nationalId: '0078980501',
  title: 'صورتحساب روکش',
  insurer: 'بیمه دی',
  serviceDate: '1405/09/20',
  body: 'متن',
  lines: [{ service: 'روکش', tooth: '36', amount: 240_000_000 }],
  issuedAt: '2026-12-11T08:00:00Z',
};

/** One patient whose file has a national id, and one whose file has none. */
const files: Record<string, object> = {
  filed: {
    id: 'filed',
    fileNo: '1',
    firstName: 'بیمار',
    lastName: 'اول',
    nationalId: '0064689311',
  },
  'no-id': { id: 'no-id', fileNo: '2', firstName: 'بیمار', lastName: 'دوم', nationalId: null },
  other: { id: 'other', fileNo: '3', firstName: 'بیمار', lastName: 'سوم', nationalId: null },
};

/** The page's own members, which its template reads. */
interface Page {
  letter: InsuranceLetterCompose['letter'];
  form: InsuranceLetterCompose['form'];
  choose(id: string): void;
  pick$: { next(id: string): void };
  submit(output: 'print' | 'pdf'): Promise<void>;
}

async function open(queryParams: Record<string, string>, clinic = '') {
  const issue = vi.fn(() => of(issued));
  const printer = {
    print: vi.fn(() => Promise.resolve()),
    savePdf: vi.fn(() => Promise.resolve()),
  };
  TestBed.configureTestingModule({
    imports: [InsuranceLetterCompose],
    providers: [
      provideRouter([{ path: '**', children: [] }]),
      provideTranslateService(),
      { provide: DateAdapter, useClass: JalaliDateAdapter },
      { provide: MAT_DATE_LOCALE, useValue: 'fa-IR' },
      { provide: MAT_DATE_FORMATS, useValue: JALALI_DATE_FORMATS },
      { provide: ActivatedRoute, useValue: { snapshot: { queryParams } } },
      { provide: AuthService, useValue: { can: () => true, isAuthenticated: () => true } },
      { provide: PrintService, useValue: printer },
      { provide: TariffsService, useValue: { list: () => of([crown as Tariff]) } },
      {
        provide: PatientsService,
        useValue: { get: (id: string) => of(files[id]), suggest: vi.fn() },
      },
      {
        provide: InsuranceLettersService,
        useValue: {
          templates: () =>
            of([
              template({}),
              template({ id: 'plan', kind: 'estimate', title: 'برآورد', services: [] }),
            ]),
          letterhead: () =>
            of({
              name: clinic,
              topMm: 48,
              bottomMm: 26,
              landscapeTopMm: 32,
              landscapeBottomMm: 16,
              version: 1,
            }),
          forPatient: (id: string) => of(id === 'filed' ? [issued] : []),
          issued: () => of(issued),
          issue,
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(InsuranceLetterCompose);
  await fixture.whenStable();
  return { page: fixture.componentInstance as unknown as Page, issue, printer };
}

describe('InsuranceLetterCompose', () => {
  beforeAll(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        disconnect = vi.fn();
      },
    );
    // Not in jsdom.
    Element.prototype.scrollIntoView ??= vi.fn();
  });

  it("fills in the patient's name, national id and last insurer", async () => {
    const { page } = await open({ patient: 'filed' });
    expect(page.letter()).toMatchObject({
      patientName: 'بیمار اول',
      nationalId: '0064689311',
      insurer: 'بیمه دی',
    });
    // The file's own: corrected there, not on a letter.
    expect(page.form.controls.nationalId.disabled).toBe(true);
  });

  it("brings the draft's services and prices, but never over what was typed", async () => {
    const { page } = await open({ patient: 'filed', draft: 'crown' });
    expect(page.letter().title).toBe('صورتحساب روکش');
    expect(page.letter().lines).toEqual([{ service: 'روکش', tooth: null, amount: 250_000_000 }]);

    page.form.controls.lines.at(0).controls.amount.setValue('240,000,000');
    page.form.controls.lines.markAsDirty();
    page.choose('plan');
    expect(page.letter().title).toBe('برآورد');
    expect(page.letter().lines[0].amount).toBe(240_000_000);
  });

  it('puts no day of service on an estimate', async () => {
    const { page } = await open({ draft: 'crown' });
    expect(page.letter().serviceDate).not.toBeNull();
    page.choose('plan');
    expect(page.letter().serviceDate).toBeNull();
  });

  it("starts from an issued letter, whose typed national id is that patient's alone", async () => {
    const { page } = await open({ from: 'letter-1' });
    expect(page.letter()).toMatchObject({
      number: null,
      patientName: 'بیمار دوم',
      nationalId: '0078980501',
      serviceDate: '1405/09/20',
      lines: issued.lines,
    });
    page.pick$.next('other');
    expect(page.letter()).toMatchObject({ patientName: 'بیمار سوم', nationalId: null });
  });

  it('issues nothing until a patient and a draft are chosen', async () => {
    const { page, issue } = await open({});
    await page.submit('print');
    page.choose('crown');
    await page.submit('print');
    expect(issue).not.toHaveBeenCalled();
  });

  it('issues one letter however often the button is pressed', async () => {
    const { page, issue, printer } = await open({ patient: 'filed', draft: 'crown' });
    await Promise.all([page.submit('print'), page.submit('print')]);
    expect(issue).toHaveBeenCalledTimes(1);
    expect(printer.print).toHaveBeenCalledTimes(1);
  });

  it("saves no PDF, and spends no number, before the letterhead has the dentist's name", async () => {
    const blank = await open({ patient: 'filed', draft: 'crown' });
    await blank.page.submit('pdf');
    expect(blank.issue).not.toHaveBeenCalled();

    TestBed.resetTestingModule();
    const filled = await open({ patient: 'filed', draft: 'crown' }, 'دکتر نمونه');
    await filled.page.submit('pdf');
    expect(filled.issue).toHaveBeenCalledTimes(1);
    expect(filled.printer.savePdf).toHaveBeenCalledTimes(1);
  });
});
