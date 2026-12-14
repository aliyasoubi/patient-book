import { PatientGlance, PatientGlanceSkeleton } from './patient-glance';
import { PatientHistory } from './patient-history';
import { PatientProfile } from './patient-profile';
import { BreakpointObserver } from '@angular/cdk/layout';
import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTabsModule } from '@angular/material/tabs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { catchError, finalize, map, of, Subject, switchMap } from 'rxjs';

import { PatientsService } from './data/patients.service';
import { RecentPatientsService } from './data/recent-patients.service';
import { PatientListContext } from './patient-list-context';
import { AuthService } from '../../core/services/auth.service';
import { InventoryService } from '../../core/services/inventory.service';
import { RegistryKind, RegistryService } from '../../core/services/registry.service';
import { LabService } from '../../core/services/lab.service';
import { PrescriptionsService } from '../../core/services/prescriptions.service';
import { InsuranceLettersService } from '../../core/services/insurance-letters.service';
import { PrintService } from '../../shared/print';
import { PrescriptionSheet } from '../prescriptions/prescription-sheet';
import {
  PrescriptionPrintDialog,
  type PrescriptionPrintDialogData,
  type PrescriptionPrintDialogResult,
} from '../prescriptions/prescription-print-dialog';
import { InsuranceLetterSheet } from '../insurance-letters/insurance-letter-sheet';
import {
  InsuranceLetterPrintDialog,
  type InsuranceLetterPrintDialogData,
  type InsuranceLetterPrintDialogResult,
} from '../insurance-letters/insurance-letter-print-dialog';
import {
  formatJalaliLong,
  JalaliPipe,
  FaDatePipe,
  jalaliStamp,
} from '../../shared/pipes/jalali.pipe';
import {
  formatPersianNumber,
  PersianCountPipe,
  PersianNumberPipe,
} from '../../shared/pipes/persian-number.pipe';
import { ConfirmDialog, ConfirmData } from '../../shared/components/confirm-dialog';
import {
  RegistryCaseDialog,
  RegistryCaseDialogData,
} from '../../shared/components/registry-case-dialog';
import {
  educationLabel,
  genderIcon,
  genderLabel,
  contactOutcomeLabel,
  inventoryUnitLabel,
  labStageLabel,
  labWorkTypeLabel,
  surgeryDoneLabel,
  surgeryKindIcon,
  surgeryKindLabel,
  treatmentColor,
  treatmentIcon,
} from '../../shared/labels';
import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { isHandledByCaller } from '../../core/interceptors/error.interceptor';
import { placedImplantLine } from '../../shared/placed-implant';
import { LoadError } from '../../shared/components/load-error';
import {
  PbAutoHeight,
  PbBanner,
  PbButton,
  PbIcon,
  PbIconButton,
  PbPage,
  PbStatusChip,
  PbSurface,
  ToastService,
} from '../../shared/ui';
import type { DataIssue, Patient, RegistryRef } from './data/patient.model';
import type {
  AuditEntry,
  LabCase,
  PatientInsuranceLetter,
  PatientPrescription,
  PatientPurchase,
  SurgeryQueueItem,
} from '../../core/models/common.model';
import type { StatusTone } from '../../shared/ui';

/** Something printed for the patient: a prescription or an insurance letter. */
type Printed =
  { kind: 'rx'; item: PatientPrescription } | { kind: 'letter'; item: PatientInsuranceLetter };

@Component({
  selector: 'pb-patient-detail',
  standalone: true,
  imports: [
    FaDatePipe,
    PatientGlance,
    PatientGlanceSkeleton,
    PatientHistory,
    PatientProfile,
    RouterLink,
    MatMenuModule,
    MatTabsModule,
    MatDialogModule,
    JalaliPipe,
    PersianCountPipe,
    PersianNumberPipe,
    LoadError,
    PbAutoHeight,
    PbButton,
    PbSurface,
    PbBanner,
    PbIcon,
    PbIconButton,
    PbPage,
    PbStatusChip,
    MatIconModule,
    TranslatePipe,
  ],
  templateUrl: './patient-detail.html',
  styleUrl: './patient-detail.scss',
})
export class PatientDetail {
  private readonly service = inject(PatientsService);
  private readonly recent = inject(RecentPatientsService);
  private readonly registry = inject(RegistryService);
  private readonly labService = inject(LabService);
  private readonly inventory = inject(InventoryService);
  private readonly prescriptionsService = inject(PrescriptionsService);
  private readonly lettersService = inject(InsuranceLettersService);
  private readonly printer = inject(PrintService);
  private readonly listContext = inject(PatientListContext);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly toast = inject(ToastService);
  private readonly breakpoints = inject(BreakpointObserver);
  protected readonly auth = inject(AuthService);
  private readonly errors = inject(ApiErrorTranslator);
  private readonly i18n = inject(TranslateService);

  /** Bound from the `:id` route parameter. */
  readonly id = input.required<string>();

  /**
   * M3 primary tabs stretch to fill the row only at compact width; on a wide
   * page they sit start-aligned at their natural width, or three tabs end up
   * 300px each with the labels lost in the middle.
   */
  protected readonly isCompact = toSignal(
    this.breakpoints.observe('(max-width: 700px)').pipe(map((r) => r.matches)),
    { initialValue: false },
  );

  /**
   * Back to the register as it was left — same search, filters, page and
   * sort — when there is one to go back to; a fresh list otherwise (a
   * bookmark, a link from the dashboard's follow-ups).
   */
  protected readonly backLink = computed(() => {
    const url = this.listContext.url();
    return url ? this.router.parseUrl(url) : '/patients';
  });

  protected readonly genderLabel = genderLabel;
  protected readonly genderIcon = genderIcon;
  protected readonly educationLabel = educationLabel;
  protected readonly color = treatmentColor;

  protected readonly loading = signal(true);
  protected readonly patient = signal<Patient | null>(null);
  protected readonly history = signal<AuditEntry[]>([]);
  /**
   * Kept apart from the entries themselves: an empty list means "nothing
   * ever changed" only once a load has actually come back.
   */
  protected readonly historyState = signal<'idle' | 'loading' | 'loaded' | 'failed'>('idle');

  /** The patient's lab work, newest first. */
  protected readonly labCases = signal<LabCase[]>([]);
  /**
   * As with the history: "nothing sent to a lab" is a fact only once the
   * list has come back, not while it loads or after it failed.
   */
  protected readonly labState = signal<'loading' | 'loaded' | 'failed'>('loading');
  protected readonly labStageLabel = labStageLabel;

  protected labWorkTypes(c: LabCase): string {
    return c.workTypes
      .map((type) => this.i18n.instant(labWorkTypeLabel(type)))
      .join(this.i18n.instant('list.separator'));
  }

  /** The patient's follow-ups after surgery, the list's order: open ones first, soonest first. */
  protected readonly followUps = signal<SurgeryQueueItem[]>([]);
  /** As with the lab work: "none" is a fact only once the list has come back. */
  protected readonly followUpsState = signal<'loading' | 'loaded' | 'failed'>('loading');
  protected readonly surgeryKindIcon = surgeryKindIcon;
  protected readonly treatmentIcon = treatmentIcon;
  protected readonly surgeryKindLabel = surgeryKindLabel;
  protected readonly surgeryDoneLabel = surgeryDoneLabel;
  protected readonly contactOutcomeLabel = contactOutcomeLabel;
  protected readonly placedImplantLine = placedImplantLine;

  /** What the patient bought from the stock; the card is there only if they did (or it failed to load). */
  protected readonly purchases = signal<PatientPurchase[]>([]);
  protected readonly unitLabel = inventoryUnitLabel;

  protected readonly documentDate = jalaliStamp;

  /** The prescriptions printed for the patient, newest first. */
  protected readonly prescriptions = signal<PatientPrescription[]>([]);
  /** The insurance letters issued for them, newest first. */
  protected readonly letters = signal<PatientInsuranceLetter[]>([]);
  /**
   * A list that failed to load keeps its card, saying so, with a retry: a
   * missing card means "none", which a failed request has not shown.
   */
  protected readonly purchasesFailed = signal(false);
  protected readonly prescriptionsFailed = signal(false);
  protected readonly lettersFailed = signal(false);
  /** Which of the printed card's two lists could not be read, in words. */
  protected readonly printedFailedMessage = computed(() => {
    const rx = this.prescriptionsFailed();
    const letters = this.lettersFailed();
    if (rx && letters) return 'patientDetail.printedFailed';
    if (rx) return 'patientDetail.prescriptionsFailed';
    if (letters) return 'patientDetail.lettersFailed';
    return null;
  });
  /** Both, newest first, as one list: the card is there only if something was printed (or failed to load). */
  protected readonly printed = computed<Printed[]>(() =>
    [
      ...this.prescriptions().map((item): Printed => ({ kind: 'rx', item })),
      ...this.letters().map((item): Printed => ({ kind: 'letter', item })),
    ].sort((a, b) => b.item.issuedAt.localeCompare(a.item.issuedAt)),
  );

  /** Where the follow-up stands, in the words and colours of its card on the list. */
  protected followUpNote(f: SurgeryQueueItem): string {
    if (f.status === 'cancelled') return this.i18n.instant('surgery.cancelled');
    switch (f.followUpState) {
      case 'booked':
        return f.followUpAppointmentAt
          ? this.i18n.instant('surgery.bookedOn', {
              date: formatJalaliLong(f.followUpAppointmentAt, this.i18n),
            })
          : this.i18n.instant('surgery.bookedNoDate');
      case 'declined':
        return this.i18n.instant('surgery.declinedLabel');
      default:
        return f.followUpDate
          ? this.i18n.instant('patientDetail.followUpOn', {
              date: formatJalaliLong(f.followUpDate.jalali, this.i18n),
            })
          : this.i18n.instant('surgeryForm.noFollowUp');
    }
  }

  /** FDI numbers as the card lists them, in Persian digits. */
  protected followUpTeeth(f: SurgeryQueueItem): string {
    return f.teethFdi
      .map((tooth) => formatPersianNumber(String(tooth)))
      .join(this.i18n.instant('list.separator'));
  }

  protected followUpTone(f: SurgeryQueueItem): StatusTone {
    if (f.status === 'cancelled') return 'neutral';
    switch (f.followUpState) {
      case 'overdue':
        return 'error';
      case 'due':
        return 'warning';
      case 'booked':
        return 'success';
      default:
        return 'neutral';
    }
  }

  protected labStageTone(c: LabCase): StatusTone {
    if (c.stage === 'delivered') return c.partsOutstanding ? 'error' : 'success';
    return c.timeliness === 'overdue' ? 'error' : 'primary';
  }

  /** Grouped for the "details" tab, skipping anything the record does not hold. */
  /** The treatments on file, by name, for the at-a-glance row. */
  protected readonly treatmentNames = computed(() =>
    (this.patient()?.treatments ?? [])
      .slice(0, 3)
      .map((t) => t.nameFa)
      .join(this.i18n.instant('list.separator')),
  );

  /** The letter on the patient's tile. */
  protected initialOf(name: string | null): string {
    return (name ?? '').trim().charAt(0);
  }

  /**
   * One `switchMap` for every load, so going straight from one patient to the
   * next cancels the first request instead of letting a slow response for the
   * old id arrive after the new one and show the wrong patient.
   */
  private readonly load$ = new Subject<string>();

  /**
   * Same shape for the history tab: a slow response for the previous patient
   * must not land under the next one's heading.
   */
  private readonly history$ = new Subject<string>();

  /** Same shape again for the lab work, loaded with the record. */
  private readonly labCases$ = new Subject<string>();

  /** And for the follow-ups. */
  private readonly followUps$ = new Subject<string>();

  /** And for what they bought. */
  private readonly purchases$ = new Subject<string>();

  /** And for the prescriptions printed for them. */
  private readonly prescriptions$ = new Subject<string>();

  /** And for their insurance letters. */
  private readonly letters$ = new Subject<string>();

  constructor() {
    this.load$
      .pipe(
        switchMap((id) =>
          this.service.get(id).pipe(
            map((patient) => ({ id, patient })),
            catchError(() => of({ id, patient: null })),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe(({ id, patient }) => {
        // Belt and braces on top of switchMap: never show a record for a route
        // this component has since left.
        if (id !== this.id()) return;
        this.loading.set(false);
        if (!patient) {
          void this.router.navigate(['/patients']);
          return;
        }
        this.patient.set(patient);
        this.recent.record(patient);
      });

    this.history$
      .pipe(
        switchMap((id) =>
          this.service.history(id).pipe(
            map((entries) => ({ id, entries, failed: false })),
            catchError(() => of({ id, entries: [] as AuditEntry[], failed: true })),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe(({ id, entries, failed }) => {
        if (id !== this.id()) return;
        this.history.set(entries);
        this.historyState.set(failed ? 'failed' : 'loaded');
      });

    this.followUps$
      .pipe(
        switchMap((id) =>
          this.registry.surgeryQueue({ patientId: id, limit: 50 }).pipe(
            map((result) => ({ id, rows: result.items, failed: false })),
            catchError(() => of({ id, rows: [] as SurgeryQueueItem[], failed: true })),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe(({ id, rows, failed }) => {
        if (id !== this.id()) return;
        this.followUps.set(rows);
        this.followUpsState.set(failed ? 'failed' : 'loaded');
      });

    this.purchases$
      .pipe(
        switchMap((id) =>
          this.inventory.soldTo(id).pipe(
            map((sales) => ({ id, sales, failed: false })),
            catchError(() => of({ id, sales: [] as PatientPurchase[], failed: true })),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe(({ id, sales, failed }) => {
        if (id !== this.id()) return;
        this.purchases.set(sales);
        this.purchasesFailed.set(failed);
      });

    this.prescriptions$
      .pipe(
        switchMap((id) =>
          this.prescriptionsService.forPatient(id).pipe(
            map((printed) => ({ id, printed, failed: false })),
            catchError(() => of({ id, printed: [] as PatientPrescription[], failed: true })),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe(({ id, printed, failed }) => {
        if (id !== this.id()) return;
        this.prescriptions.set(printed);
        this.prescriptionsFailed.set(failed);
      });

    this.letters$
      .pipe(
        switchMap((id) =>
          this.lettersService.forPatient(id).pipe(
            map((issued) => ({ id, issued, failed: false })),
            catchError(() => of({ id, issued: [] as PatientInsuranceLetter[], failed: true })),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe(({ id, issued, failed }) => {
        if (id !== this.id()) return;
        this.letters.set(issued);
        this.lettersFailed.set(failed);
      });

    this.labCases$
      .pipe(
        switchMap((id) =>
          this.labService.list({ patientId: id, limit: 50 }).pipe(
            map((result) => ({ id, cases: result.items, failed: false })),
            catchError(() => of({ id, cases: [] as LabCase[], failed: true })),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe(({ id, cases, failed }) => {
        if (id !== this.id()) return;
        this.labCases.set(cases);
        this.labState.set(failed ? 'failed' : 'loaded');
      });

    // Route inputs are bound after construction, so the id can only be read
    // inside an effect. This also re-fetches when navigating straight from one
    // patient to another, where the component instance is reused.
    effect(() => {
      const id = this.id();
      untracked(() => this.load(id));
    });
  }

  private load(id: string): void {
    this.loading.set(true);
    // A different record from the one on screen: take the old one down rather
    // than leave its buttons live while the new one is in flight. An action
    // taken in that window would pair the new route id with the old patient.
    if (this.patient()?.id !== id) this.patient.set(null);
    this.history.set([]);
    this.historyState.set('idle');
    this.load$.next(id);
    this.loadLabCases();
    this.loadFollowUps();
    this.loadPurchases();
    this.loadPrescriptions();
    this.loadLetters();
  }

  protected loadPurchases(): void {
    this.purchases.set([]);
    this.purchasesFailed.set(false);
    this.purchases$.next(this.id());
  }

  private loadPrescriptions(): void {
    this.prescriptions.set([]);
    this.prescriptionsFailed.set(false);
    this.prescriptions$.next(this.id());
  }

  private loadLetters(): void {
    this.letters.set([]);
    this.lettersFailed.set(false);
    this.letters$.next(this.id());
  }

  /** The printed card's retry: only the list that failed, so the other stays put. */
  protected retryPrinted(): void {
    if (this.prescriptionsFailed()) this.loadPrescriptions();
    if (this.lettersFailed()) this.loadLetters();
  }

  protected loadFollowUps(): void {
    this.followUps.set([]);
    this.followUpsState.set('loading');
    this.followUps$.next(this.id());
  }

  protected loadLabCases(): void {
    this.labCases.set([]);
    this.labState.set('loading');
    this.labCases$.next(this.id());
  }

  /**
   * False once the screen has moved on to another record. A late response
   * for the old one must neither be shown nor acted on here.
   */
  private stillShowing(patientId: string): boolean {
    return this.id() === patientId;
  }

  /**
   * Renders an import flag in the reader's language, from its code. A flag
   * saved before issues carried codes has only the importer's Persian
   * sentence; show that, not a generic "unexpected error".
   */
  protected issueMessage(issue: DataIssue): string {
    if (!issue.code && issue.message) return issue.message;
    return this.errors.forCode(issue.code ?? '', issue.params);
  }

  protected loadHistory(): void {
    if (this.historyState() !== 'idle' || !this.auth.can('viewHistory')) return;
    this.historyState.set('loading');
    this.history$.next(this.id());
  }

  protected retryHistory(): void {
    this.historyState.set('idle');
    this.loadHistory();
  }

  /** Dismiss an import warning once staff have checked the underlying value. */
  protected resolveIssue(field: string): void {
    // The record the warning belongs to, not the route: the two differ while
    // a navigation to another patient is still loading.
    const p = this.patient();
    if (!p) return;
    this.service.resolveIssue(p.id, field).subscribe((patient) => {
      if (!this.stillShowing(patient.id)) return;
      this.patient.set(patient);
      this.toast.success(this.i18n.instant('patient.issueResolved'));
    });
  }

  /** Pick a ready-made prescription, record it in the file, and print it. */
  protected prescribe(): void {
    const p = this.patient();
    if (!p) return;
    this.dialog
      .open<PrescriptionPrintDialog, PrescriptionPrintDialogData, PrescriptionPrintDialogResult>(
        PrescriptionPrintDialog,
        {
          data: { patientId: p.id, medicalHistory: p.medicalHistory },
          autoFocus: 'first-tabbable',
          width: '820px',
          maxWidth: '94vw',
        },
      )
      .afterClosed()
      .subscribe((issued) => {
        if (!issued || !this.stillShowing(p.id)) return;
        this.prescriptions.update((rows) => [issued, ...rows]);
        this.printPrescription(issued);
      });
  }

  /** The same paper again, with the day it was first printed. */
  protected printPrescription(prescription: PatientPrescription): void {
    const p = this.patient();
    if (!p) return;
    void this.printer.print(PrescriptionSheet, {
      patientName: p.fullName,
      issuedAt: prescription.issuedAt,
      lines: prescription.lines,
    });
  }

  /** Issue an insurance letter from a draft, record it in the file, and print it. */
  protected issueLetter(): void {
    const p = this.patient();
    if (!p) return;
    const insurers = [...new Set(this.letters().flatMap((l) => (l.insurer ? [l.insurer] : [])))];
    this.dialog
      .open<
        InsuranceLetterPrintDialog,
        InsuranceLetterPrintDialogData,
        InsuranceLetterPrintDialogResult
      >(InsuranceLetterPrintDialog, {
        data: { patientId: p.id, insurers },
        autoFocus: 'first-tabbable',
        width: '820px',
        maxWidth: '94vw',
      })
      .afterClosed()
      .subscribe((issued) => {
        if (!issued || !this.stillShowing(p.id)) return;
        this.letters.update((rows) => [issued, ...rows]);
        this.printLetter(issued);
      });
  }

  /** The same letter again: its number, its day, its words. */
  protected printLetter(letter: PatientInsuranceLetter): void {
    const p = this.patient();
    if (!p) return;
    void this.printer.print(InsuranceLetterSheet, {
      patientName: p.fullName,
      nationalId: p.nationalId,
      letter,
    });
  }

  protected archive(): void {
    const p = this.patient();
    if (!p) return;
    const data: ConfirmData = {
      title: this.i18n.instant('archive.title'),
      message: this.i18n.instant('archive.message', { name: p.fullName }),
      confirmLabel: this.i18n.instant('archive.confirm'),
      tone: 'warn',
    };
    this.dialog
      .open(ConfirmDialog, { data, width: '420px', maxWidth: '92vw' })
      .afterClosed()
      .subscribe((confirmed) => {
        if (!confirmed) return;
        this.service.archive(p.id).subscribe(() => {
          if (!this.stillShowing(p.id)) return;
          this.toast.success(this.i18n.instant('archive.done'));
          void this.router.navigate(['/patients']);
        });
      });
  }

  protected restore(): void {
    const p = this.patient();
    if (!p) return;
    this.service.restore(p.id).subscribe((patient) => {
      if (!this.stillShowing(patient.id)) return;
      this.patient.set(patient);
      this.toast.success(this.i18n.instant('archive.restored'));
    });
  }

  /** Which register a case is being opened in, so the button cannot fire twice. */
  protected readonly openingCase = signal<RegistryKind | null>(null);

  /**
   * Opens a new ortho or implant پرونده linked to this patient. Nothing is
   * asked: the API gives it the book's next number and the patient's name.
   */
  protected addCase(kind: RegistryKind): void {
    const p = this.patient();
    if (!p || this.openingCase()) return;
    this.openingCase.set(kind);
    this.registry
      .createCase(kind, { patientId: p.id })
      .pipe(finalize(() => this.openingCase.set(null)))
      .subscribe({
        next: (created) => {
          this.toast.success(
            this.i18n.instant(
              kind === 'ortho'
                ? 'patientDetail.orthoCaseCreated'
                : 'patientDetail.implantCaseCreated',
              { number: created.registryNo },
            ),
          );
          if (this.stillShowing(p.id)) this.load(p.id);
        },
        // Most likely a file opened meanwhile (one per patient): say so, and
        // show it. Anything unexpected the interceptor has said already.
        error: (error: unknown) => {
          if (isHandledByCaller(error)) {
            this.toast.error(this.errors.translate(error));
          }
          if (this.stillShowing(p.id)) this.load(p.id);
        },
      });
  }

  /**
   * Corrects one of this patient's register entries. The page only holds the
   * number and status, so the full row is fetched first; the dialog needs the
   * rest to show what it is about to change.
   */
  protected editCase(kind: RegistryKind, ref: RegistryRef): void {
    const p = this.patient();
    if (!p) return;
    this.registry.getCase(kind, ref.id).subscribe((existing) => {
      const data: RegistryCaseDialogData = { mode: 'edit', kind, existing };
      this.openCaseDialog(data, p.id, () => this.i18n.instant('registryForm.saved'));
    });
  }

  private openCaseDialog(
    data: RegistryCaseDialogData,
    patientId: string,
    done: () => string,
  ): void {
    this.dialog
      .open(RegistryCaseDialog, { data, width: '480px', maxWidth: '92vw' })
      .afterClosed()
      .subscribe((saved) => {
        if (!saved) return;
        this.toast.success(done());
        if (this.stillShowing(patientId)) this.load(patientId);
      });
  }
}
