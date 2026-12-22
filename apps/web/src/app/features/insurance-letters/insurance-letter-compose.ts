import { NgTemplateOutlet } from '@angular/common';
import {
  Component,
  ElementRef,
  type Signal,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormArray, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { DateAdapter } from '@angular/material/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  EMPTY,
  Subject,
  catchError,
  debounceTime,
  distinctUntilChanged,
  forkJoin,
  map,
  of,
  switchMap,
} from 'rxjs';

import { warnBeforeUnload } from '../../core/guards/unsaved-changes.guard';
import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import type {
  InsuranceLetterKind,
  InsuranceLetterTemplate,
  PatientInsuranceLetter,
  Tariff,
} from '../../core/models/common.model';
import { InsuranceLettersService } from '../../core/services/insurance-letters.service';
import { TariffsService } from '../../core/services/tariffs.service';
import { LoadError } from '../../shared/components/load-error';
import { dropPickOnRetype } from '../../shared/form-sync';
import { PersianNumberPipe } from '../../shared/pipes/persian-number.pipe';
import {
  PbBanner,
  PbButton,
  PbDateField,
  PbFilterChips,
  PbFormSkeleton,
  PbPage,
  PbPageHeader,
  PbTextField,
  type FilterChipOption,
  type TextFieldOption,
} from '../../shared/ui';
import { firstInvalidFocuser, markSubmitted } from '../../shared/ui/form-submitted';
import { rialValue } from '../../shared/rial';
import { iranianNationalId, identifierValue } from '../../shared/validators';
import type { PatientSuggestion } from '../patients/data/patient.model';
import { PatientsService } from '../patients/data/patients.service';
import { foldKey } from '../tariffs/tariff-sections';
import {
  InsuranceLetterLines,
  type LetterLineForm,
  draftLines,
  letterLineForm,
  letterLinesValue,
} from './insurance-letter-lines';
import { InsuranceLetterPreview, type LetterOutput } from './insurance-letter-preview';
import type { SheetLetter } from './insurance-letter-sheet';
import { sortTemplates } from './sort-templates';

interface PickedPatient {
  id: string;
  fileNo: string;
  fullName: string;
  /** The file has a national id, so the letter carries that one. */
  hasNationalId: boolean;
}

/**
 * Write an insurance letter with the page it prints on beside it: pick the
 * patient, whose name and national id fill themselves in; pick the draft for
 * the treatment, whose usual services do too; correct what differs; and
 * print it or save it as a PDF. Either records the letter, which gives it
 * its number.
 *
 * Opened for a patient (`?patient=`), from a draft (`?draft=`), or from a
 * letter already issued that needs a correction (`?from=`).
 */
@Component({
  selector: 'pb-insurance-letter-compose',
  standalone: true,
  imports: [
    NgTemplateOutlet,
    ReactiveFormsModule,
    TranslatePipe,
    PersianNumberPipe,
    LoadError,
    PbBanner,
    PbButton,
    PbDateField,
    PbFilterChips,
    PbFormSkeleton,
    PbPage,
    PbPageHeader,
    PbTextField,
    InsuranceLetterLines,
    InsuranceLetterPreview,
  ],
  templateUrl: './insurance-letter-compose.html',
  styleUrl: './insurance-letter-compose.scss',
})
export class InsuranceLetterCompose {
  /** From the query string: whose file this was opened from. */
  readonly patient = input<string>();

  private readonly letters = inject(InsuranceLettersService);
  private readonly tariffs = inject(TariffsService);
  private readonly patients = inject(PatientsService);
  private readonly dates = inject<DateAdapter<Date>>(DateAdapter);
  private readonly errors = inject(ApiErrorTranslator);
  private readonly i18n = inject(TranslateService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly focusFirstInvalid = firstInvalidFocuser();
  private readonly preview = viewChild(InsuranceLetterPreview);
  private readonly drafts = viewChild<ElementRef<HTMLElement>>('drafts');

  protected readonly state = signal<'loading' | 'loaded' | 'failed'>('loading');
  /** Which button is waiting on the save. */
  protected readonly saving = signal<LetterOutput | null>(null);
  protected readonly formError = signal<string | null>(null);
  private saved = false;

  // -- The form -----------------------------------------------------------------

  protected readonly picked = signal<PickedPatient | null>(null);
  protected readonly form = new FormGroup({
    /** Typing searches the patients; only a picked one counts. */
    patient: new FormControl('', {
      nonNullable: true,
      validators: () => (this.picked() ? null : { required: true }),
    }),
    nationalId: new FormControl('', { nonNullable: true, validators: iranianNationalId }),
    insurer: new FormControl('', { nonNullable: true, validators: Validators.maxLength(80) }),
    /** The day it was done and paid: today, as a rule, when the patient asks at the desk. */
    serviceDate: new FormControl<Date | null>(new Date()),
    lines: new FormArray<LetterLineForm>([letterLineForm()]),
  });
  private readonly value = toSignal(
    this.form.valueChanges.pipe(map(() => this.form.getRawValue())),
    { initialValue: this.form.getRawValue() },
  );

  // -- The patient --------------------------------------------------------------

  protected readonly patientErrors = {
    required: this.i18n.instant('insuranceLetterCompose.patientRequired') as string,
  };
  private readonly matches: Signal<PatientSuggestion[]> = toSignal(
    this.form.controls.patient.valueChanges.pipe(
      debounceTime(250),
      map((typed) => typed.trim()),
      distinctUntilChanged(),
      switchMap((typed) => {
        // Picking an option writes its value — the id — before the name replaces it.
        const current = this.matches();
        if (current.some((p) => p.id === typed)) return of(current);
        if (typed.length < 2) return of<PatientSuggestion[]>([]);
        return this.patients.suggest(typed).pipe(catchError(() => of<PatientSuggestion[]>([])));
      }),
    ),
    { initialValue: [] as PatientSuggestion[] },
  );
  protected readonly patientOptions = computed<TextFieldOption[]>(() =>
    this.matches().map((p) => ({
      value: p.id,
      label: p.fullName || this.i18n.instant('patient.unnamed'),
      meta: this.i18n.instant('labs.patientFile', { fileNo: p.fileNo }),
    })),
  );
  private readonly pick$ = new Subject<string>();
  /** The issued letter this one starts from. */
  private copied: PatientInsuranceLetter | null = null;
  /** Insurers on the patient's earlier letters, newest first: the first is filled in. */
  private readonly insurers = signal<readonly string[]>([]);
  protected readonly insurerOptions = computed<TextFieldOption[]>(() => {
    const typed = foldKey(this.value().insurer);
    return this.insurers()
      .filter((i) => !typed || (foldKey(i).includes(typed) && foldKey(i) !== typed))
      .map((i) => ({ value: i, label: i }));
  });

  // -- The draft ----------------------------------------------------------------

  private readonly templates = signal<InsuranceLetterTemplate[]>([]);
  private readonly priceList = signal<Tariff[]>([]);
  protected readonly template = signal<InsuranceLetterTemplate | null>(null);
  protected readonly selected = computed(() => {
    const template = this.template();
    return template ? [template.id] : [];
  });
  /** The drafts by what they are for: work done, then work to be approved. */
  protected readonly groups = computed(() =>
    (['invoice', 'estimate'] as const)
      .map((kind) => ({ kind, label: KIND_LABELS[kind], options: this.draftOptions(kind) }))
      .filter((group) => group.options.length > 0),
  );
  /** Shown once a save was tried with none chosen. */
  private readonly tried = signal(false);
  protected readonly noTemplate = computed(() => this.tried() && !this.template());
  /** The draft's services: only its tariff headings, so never cosmetic work it leaves out. */
  protected readonly services = computed(() => {
    const headings = new Set(this.template()?.categories ?? []);
    return this.priceList().filter((t) => headings.has(t.category));
  });

  /** The letter as it stands, for the page beside the form. */
  protected readonly letter = computed<SheetLetter>(() => {
    const value = this.value();
    const template = this.template();
    return {
      number: null,
      issuedAt: null,
      patientName: this.picked()?.fullName ?? '',
      nationalId: identifierValue(value.nationalId),
      title: template?.title ?? this.i18n.instant('insuranceLetterCompose.titleLater'),
      insurer: value.insurer.trim() || null,
      serviceDate: this.serviceDate(template, value.serviceDate),
      body: template?.body ?? this.i18n.instant('insuranceLetterCompose.bodyLater'),
      lines: value.lines.map((line) => ({
        service: line.service.trim(),
        tooth: line.tooth.trim() || null,
        amount: rialValue(line.amount),
      })),
    };
  });

  constructor() {
    warnBeforeUnload(() => this.hasUnsavedChanges());
    dropPickOnRetype(this.form.controls.patient, this.picked, () => this.unpick());
    this.pick$
      .pipe(
        switchMap((id) =>
          forkJoin({ patient: this.patients.get(id), issued: this.letters.forPatient(id) }).pipe(
            catchError((error: unknown) => {
              this.unpick();
              this.formError.set(this.errors.translate(error));
              return EMPTY;
            }),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe(({ patient, issued }) => {
        const nationalId = patient.nationalId ?? '';
        const copied = this.copied?.patientId === patient.id ? this.copied.nationalId : null;
        this.showPicked({
          id: patient.id,
          fileNo: patient.fileNo,
          fullName: `${patient.firstName} ${patient.lastName}`.trim(),
          hasNationalId: !!nationalId,
        });
        this.fillNationalId(nationalId, copied ?? '');
        this.insurers.set([...new Set(issued.flatMap((l) => (l.insurer ? [l.insurer] : [])))]);
        const insurer = this.form.controls.insurer;
        if (!insurer.dirty) insurer.setValue(this.insurers()[0] ?? '');
      });
    this.load();
  }

  hasUnsavedChanges(): boolean {
    return !this.saved && this.form.dirty;
  }

  protected load(): void {
    const { patient, draft, from } = this.route.snapshot.queryParams as Record<
      string,
      string | undefined
    >;
    this.state.set('loading');
    forkJoin({
      templates: this.letters.templates(),
      tariffs: this.tariffs.list(),
      from: from ? this.letters.issued(from) : of(null),
    }).subscribe({
      next: ({ templates, tariffs, from: issued }) => {
        this.templates.set(sortTemplates(templates));
        this.priceList.set(tariffs);
        if (issued) this.copy(issued);
        else {
          this.choose(draft);
          if (patient) this.pick$.next(patient);
        }
        this.state.set('loaded');
      },
      error: () => this.state.set('failed'),
    });
  }

  /** Start from a letter already issued: everything on it but its number and day. */
  private copy(issued: PatientInsuranceLetter): void {
    this.copied = issued;
    this.template.set(this.templates().find((t) => t.title === issued.title) ?? null);
    this.setLines(issued.lines.map((line) => letterLineForm(line)));
    this.form.patchValue({
      insurer: issued.insurer ?? '',
      serviceDate: issued.serviceDate
        ? this.dates.parse(issued.serviceDate, 'yyyy/MM/dd')
        : new Date(),
    });
    // What it said is kept, not overwritten by the draft or the last letter.
    this.form.controls.insurer.markAsDirty();
    this.form.controls.lines.markAsDirty();
    this.pick$.next(issued.patientId);
  }

  protected onPatientSelected(option: TextFieldOption): void {
    const match = this.matches().find((p) => p.id === option.value);
    if (!match) return;
    // The name at once; the national id, or that there is none, when the file arrives.
    this.showPicked({ ...match, hasNationalId: true });
    this.form.controls.patient.markAsDirty();
    this.fillNationalId('');
    this.pick$.next(match.id);
  }

  private showPicked(patient: PickedPatient): void {
    this.formError.set(null);
    this.picked.set(patient);
    // Silent, so the name that was just picked is not searched for again.
    this.form.controls.patient.setValue(patient.fullName, { emitEvent: false });
  }

  /**
   * The file's own is shown, not edited here: it is corrected in the file.
   * Without one, `typed` starts the field — never what was typed for the
   * patient picked before.
   */
  private fillNationalId(filed: string, typed = ''): void {
    const control = this.form.controls.nationalId;
    control.setValue(filed || typed);
    if (filed) control.disable();
    else control.enable();
  }

  private unpick(): void {
    this.picked.set(null);
    this.insurers.set([]);
    this.fillNationalId('');
  }

  private draftOptions(kind: InsuranceLetterKind): FilterChipOption[] {
    return this.templates()
      .filter((t) => t.kind === kind)
      .map((t) => ({ value: t.id, label: t.title }));
  }

  /** The draft brings its services, unless some were already typed here. */
  protected choose(id: string | undefined): void {
    const template = this.templates().find((t) => t.id === id);
    if (!template) return;
    this.template.set(template);
    if (!this.form.controls.lines.dirty) {
      this.setLines(draftLines(template.services, this.priceList()));
    }
  }

  private setLines(rows: readonly LetterLineForm[]): void {
    const lines = this.form.controls.lines;
    lines.clear();
    rows.forEach((row) => lines.push(row));
  }

  /** An estimate is for work not done yet: it has no day. */
  private serviceDate(template: InsuranceLetterTemplate | null, day: Date | null): string | null {
    return day && template?.kind !== 'estimate' ? this.dates.toIso8601(day) : null;
  }

  protected async submit(output: LetterOutput): Promise<void> {
    if (this.saving()) return;
    const patient = this.picked();
    const template = this.template();
    const preview = this.preview();
    this.tried.set(true);
    if (this.form.invalid || !patient || !template || !preview) {
      markSubmitted(this.form);
      if (this.form.valid) this.drafts()?.nativeElement.scrollIntoView({ block: 'center' });
      else this.focusFirstInvalid();
      return;
    }
    // Held from here, so a second press while the page is readied is no second letter.
    this.saving.set(output);
    if (!(await preview.ready(output))) {
      this.saving.set(null);
      return;
    }
    const { nationalId, insurer, serviceDate } = this.form.getRawValue();
    this.formError.set(null);
    this.letters
      .issue(patient.id, {
        title: template.title,
        insurer: insurer.trim() || null,
        nationalId: identifierValue(nationalId),
        serviceDate: this.serviceDate(template, serviceDate),
        body: template.body,
        lines: letterLinesValue(this.form.controls.lines),
      })
      .subscribe({
        next: (issued) => void this.finish(preview, issued, output),
        error: (error: unknown) => {
          this.saving.set(null);
          this.formError.set(this.errors.translate(error));
        },
      });
  }

  /** Out to the printer or the file, then its own page: a second press is no second letter. */
  private async finish(
    preview: InsuranceLetterPreview,
    issued: PatientInsuranceLetter,
    output: LetterOutput,
  ): Promise<void> {
    this.saved = true;
    await preview.output(issued, output);
    await this.router.navigate(['/insurance-letters', 'issued', issued.id], { replaceUrl: true });
  }

  protected cancel(): void {
    const patient = this.patient();
    void this.router.navigate(patient ? ['/patients', patient] : ['/insurance-letters']);
  }
}

const KIND_LABELS: Readonly<Record<InsuranceLetterKind, string>> = {
  invoice: 'insuranceLetters.kindInvoice',
  estimate: 'insuranceLetters.kindEstimate',
};
