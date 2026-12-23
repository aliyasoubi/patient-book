import { NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { DateAdapter } from '@angular/material/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  catchError,
  debounceTime,
  distinctUntilChanged,
  map,
  Observable,
  of,
  Subject,
  switchMap,
} from 'rxjs';

import { PatientsService } from './data/patients.service';
import { HasUnsavedChanges, warnBeforeUnload } from '../../core/guards/unsaved-changes.guard';
import {
  EDUCATION_LEVELS,
  GENDERS,
  educationLabel,
  fieldLabel,
  genderLabel,
  treatmentColor,
  treatmentIcon,
} from '../../shared/labels';
import {
  digitString,
  identifierValue,
  iranianMobile,
  iranianNationalId,
  toLatinDigits,
} from '../../shared/validators';
import type {
  DuplicateQuery,
  DuplicateReason,
  NameSuggestion,
  Patient,
  PatientInput,
  PossibleDuplicate,
  ReferralSource,
  TreatmentType,
} from './data/patient.model';
import type { EducationLevel, Gender } from '../../core/models/common.model';
import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import type { ApiErrorBody } from '../../core/i18n/api-error-code';
import {
  PbFormSkeleton,
  PbBanner,
  PbButton,
  PbDateField,
  PbIcon,
  PbPage,
  PbPageHeader,
  PbFormPreview,
  PbSelectField,
  PbStatusChip,
  PbTextField,
  PbTextareaField,
  ToastService,
} from '../../shared/ui';
import type { SelectOption, TextFieldOption } from '../../shared/ui';
import { adoptUntouched } from '../../shared/form-sync';
import {
  applyPatientDateChanges,
  changedPatientFields,
  mergeTreatments,
  splitName,
} from './patient-form.utils';
import { AppointmentBooking } from '../appointments/appointment-booking';
import type { Appointment } from '../appointments/data/appointment.model';
import { AuthService } from '../../core/services/auth.service';
import { PersianNumberPipe } from '../../shared/pipes/persian-number.pipe';
import { PhonePipe } from '../../shared/pipes/phone.pipe';
import { firstInvalidFocuser, markSubmitted } from '../../shared/ui/form-submitted';

/** Literal keys, so the i18n check can see every one is translated. */
const DUPLICATE_REASON_KEYS: Readonly<Record<DuplicateReason, string>> = {
  nationalId: 'patientForm.duplicates.reason.nationalId',
  name: 'patientForm.duplicates.reason.name',
  mobile: 'patientForm.duplicates.reason.mobile',
};

@Component({
  selector: 'pb-patient-form',
  standalone: true,
  imports: [
    NgTemplateOutlet,
    PbFormSkeleton,
    ReactiveFormsModule,
    PbBanner,
    PbStatusChip,
    PbTextField,
    PbTextareaField,
    PbSelectField,
    PbDateField,
    PbButton,
    PbIcon,
    PbPageHeader,
    PbFormPreview,
    TranslatePipe,
    PbPage,
    PersianNumberPipe,
    PhonePipe,
  ],
  templateUrl: './patient-form.html',
  styleUrl: './patient-form.scss',
})
export class PatientForm implements HasUnsavedChanges {
  protected readonly treatmentIcon = treatmentIcon;
  private readonly fb = inject(FormBuilder);
  private readonly focusFirstInvalid = firstInvalidFocuser();
  private readonly auth = inject(AuthService);
  protected readonly canEditClinicalNotes = this.auth.can('editClinicalNotes');
  private readonly service = inject(PatientsService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly dateAdapter = inject<DateAdapter<Date>>(DateAdapter);
  private readonly errors = inject(ApiErrorTranslator);
  private readonly i18n = inject(TranslateService);
  private readonly booking = inject(AppointmentBooking);

  /** Present when editing; absent on `/patients/new`. */
  readonly id = input<string | undefined>(undefined);
  /** `?appointment=`: the first visit this file is made for, booked under a name alone. */
  readonly appointment = input<string | undefined>(undefined);
  protected readonly visit = signal<Appointment | null>(null);
  protected readonly visitWhen = computed(() => {
    const visit = this.visit();
    return visit && this.booking.when(visit);
  });

  protected readonly genderLabel = genderLabel;
  protected readonly educationLabel = educationLabel;
  protected readonly color = treatmentColor;

  protected readonly genderOptions: SelectOption[] = GENDERS.map((g) => ({
    value: g,
    label: genderLabel(g),
    translate: true,
  }));
  protected readonly educationOptions: SelectOption[] = EDUCATION_LEVELS.map((level) => ({
    value: level,
    label: educationLabel(level),
    translate: true,
  }));

  /** Overrides the generic "pattern" wording with one specific to this field. */
  protected readonly homePhoneErrors = computed(() => {
    this.i18n.currentLang();
    return { pattern: this.i18n.instant('field.homePhoneInvalid') };
  });

  protected readonly saving = signal(false);
  protected readonly loading = signal(false);
  protected readonly treatmentTypes = signal<TreatmentType[]>([]);
  protected readonly referralSources = signal<ReferralSource[]>([]);
  protected readonly firstNameSuggestions = signal<NameSuggestion[]>([]);
  protected readonly lastNameSuggestions = signal<NameSuggestion[]>([]);
  protected readonly selectedTreatments = signal<Set<string>>(new Set());
  /** Treatments live outside the reactive form, so their "dirty" is a diff. */
  private readonly loadedTreatments = signal<Set<string>>(new Set());
  /** Set once the save round-trips, so the post-save navigation is not challenged. */
  private saved = false;
  protected readonly original = signal<Patient | null>(null);

  protected readonly isEdit = computed(() => !!this.id());
  /** Whoever opens the file asks for it; after that it is the dentist's to change. */
  protected readonly canEditMedicalHistory = computed(
    () => this.canEditClinicalNotes || !this.isEdit(),
  );
  protected readonly title = computed(() =>
    this.isEdit() ? 'patientForm.editTitle' : 'patientForm.createTitle',
  );
  protected readonly submitLabel = computed(() =>
    this.isEdit() ? 'patientForm.saveLabel' : 'patientForm.createLabel',
  );

  protected readonly form = this.fb.nonNullable.group({
    fileNo: ['', [Validators.required, digitString(1, 18)]],
    firstName: ['', [Validators.required, Validators.maxLength(80)]],
    lastName: ['', [Validators.required, Validators.maxLength(120)]],
    fatherName: [''],
    nationalId: ['', [iranianNationalId]],
    gender: ['unknown' as Gender],
    mobile: ['', [iranianMobile]],
    homePhone: ['', [digitString(4, 15)]],
    birthDate: [null as Date | null],
    occupation: [''],
    education: ['unknown' as EducationLevel],
    referralSourceName: [''],
    medicalHistory: [''],
    homeAddress: [''],
    workAddress: [''],
    firstVisitAt: [null as Date | null],
    lastVisitAt: [null as Date | null],
    notes: [''],
  });

  /** The whole form as it stands, for the preview beside it. */
  protected readonly v = toSignal(this.form.valueChanges.pipe(map(() => this.form.getRawValue())), {
    initialValue: this.form.getRawValue(),
  });

  protected readonly previewName = computed(() =>
    [this.v().firstName, this.v().lastName]
      .map((part) => part.trim())
      .filter(Boolean)
      .join(' '),
  );

  protected readonly previewInitial = computed(() => (this.previewName() || '').charAt(0));

  /** Whole years since the birth date, once there is one. */
  protected readonly previewAge = computed(() => {
    const birth = this.v().birthDate;
    if (!birth) return null;
    const now = new Date();
    let age = now.getFullYear() - birth.getFullYear();
    const beforeBirthday =
      now.getMonth() < birth.getMonth() ||
      (now.getMonth() === birth.getMonth() && now.getDate() < birth.getDate());
    if (beforeBirthday) age--;
    return age >= 0 && age < 130 ? age : null;
  });

  protected readonly selectedTreatmentNames = computed(() => {
    const chosen = this.selectedTreatments();
    return this.treatmentTypes()
      .filter((type) => chosen.has(type.code))
      .map((type) => type.nameFa);
  });

  /** How much of the file is filled in, of the fields a front desk is asked for. */
  protected readonly completeness = computed(() => {
    const v = this.v();
    const filled = [
      v.fileNo,
      v.firstName,
      v.lastName,
      v.fatherName,
      v.nationalId,
      v.gender !== 'unknown',
      v.birthDate,
      v.mobile,
      v.homeAddress,
      v.occupation,
      v.education !== 'unknown',
      v.referralSourceName,
    ].filter(Boolean).length;
    return Math.round((filled / 12) * 100);
  });

  private readonly referralTyped = toSignal(this.form.controls.referralSourceName.valueChanges, {
    initialValue: '',
  });
  private readonly firstNameTyped = toSignal(this.form.controls.firstName.valueChanges, {
    initialValue: '',
  });
  private readonly lastNameTyped = toSignal(this.form.controls.lastName.valueChanges, {
    initialValue: '',
  });

  /** Referral suggestions matching what has been typed so far. */
  protected readonly referralMatches = computed<TextFieldOption[]>(() => {
    const typed = this.referralTyped().trim().toLowerCase();
    const all = this.referralSources();
    const matches = typed ? all.filter((r) => r.name.toLowerCase().includes(typed)) : all;
    return matches
      .slice(0, 12)
      .map((r) => ({ value: r.name, label: r.name, meta: r.patientCount }));
  });

  /**
   * Existing spellings matching what's been typed so far — picking one keeps
   * a new record's spelling consistent with the rest of the book instead of
   * quietly adding a fourth way to spell the same name.
   */
  protected readonly firstNameMatches = computed<TextFieldOption[]>(() =>
    this.nameMatches(this.firstNameTyped(), this.firstNameSuggestions()),
  );
  protected readonly lastNameMatches = computed<TextFieldOption[]>(() =>
    this.nameMatches(this.lastNameTyped(), this.lastNameSuggestions()),
  );

  private nameMatches(typed: string, all: NameSuggestion[]): TextFieldOption[] {
    const needle = typed.trim().toLowerCase();
    // Nothing typed, nothing offered: a list opened on an empty field covers
    // the field's own "required" line when a refused save focuses it.
    if (!needle) return [];
    const matches = all.filter((s) => s.name.toLowerCase().includes(needle));
    return matches.slice(0, 8).map((s) => ({ value: s.name, label: s.name }));
  }

  /**
   * Records already on file that may be the person being registered — same
   * national id, same name, or same mobile. A warning while the form is
   * filled in, never a block: two people can share a name, and a family
   * shares a phone. Debounced to one request per pause in typing, and
   * `switchMap` so a slow answer for an earlier spelling never lands last.
   * A check that failed says so: shown as no matches, it would read as "no
   * file on record", which nobody has checked.
   */
  private readonly duplicateCheck = toSignal(
    this.form.valueChanges.pipe(
      map(() => this.duplicateQuery()),
      debounceTime(400),
      distinctUntilChanged((a, b) => JSON.stringify(a) === JSON.stringify(b)),
      switchMap((query) =>
        query
          ? this.service.possibleDuplicates(query).pipe(
              map((found) => ({ found, failed: false })),
              catchError(() => of({ found: [] as PossibleDuplicate[], failed: true })),
            )
          : of({ found: [] as PossibleDuplicate[], failed: false }),
      ),
    ),
    { initialValue: { found: [] as PossibleDuplicate[], failed: false } },
  );
  protected readonly duplicates = computed(() => this.duplicateCheck().found);
  protected readonly duplicateCheckFailed = computed(() => this.duplicateCheck().failed);

  protected duplicateReasons(d: PossibleDuplicate): string {
    return d.reasons
      .map((r) => this.i18n.instant(DUPLICATE_REASON_KEYS[r]))
      .join(this.i18n.instant('list.separator'));
  }

  /**
   * What is worth asking about. New records only — an edit is of a record
   * already chosen — and whole identifiers only: the API ignores a half-typed
   * number, so there is no point sending one.
   */
  private duplicateQuery(): DuplicateQuery | null {
    if (this.isEdit()) return null;
    const v = this.form.getRawValue();
    const nationalId = toLatinDigits(v.nationalId).replace(/\D/g, '');
    const mobile = toLatinDigits(v.mobile).replace(/\D/g, '');
    const firstName = v.firstName.trim();
    const lastName = v.lastName.trim();
    const named = Boolean(firstName && lastName);
    const query: DuplicateQuery = {
      nationalId: nationalId.length === 10 ? nationalId : undefined,
      mobile: mobile.length === 11 ? mobile : undefined,
      firstName: named ? firstName : undefined,
      lastName: named ? lastName : undefined,
      fatherName: named ? v.fatherName.trim() || undefined : undefined,
    };
    return query.nationalId || query.mobile || named ? query : null;
  }

  /**
   * Loads go through one `switchMap` so navigating straight from one patient's
   * edit page to another's cancels the first request: a slow response for the
   * old id can no longer land after the new one and fill the form with the
   * wrong patient, whose save would then go to the current route's id.
   */
  private readonly load$ = new Subject<string>();

  constructor() {
    warnBeforeUnload(() => this.hasUnsavedChanges());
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
        // Belt and braces on top of switchMap: never accept a record for a
        // route this component has since left.
        if (id !== this.id()) return;
        if (!patient) {
          this.loading.set(false);
          void this.router.navigate(['/patients']);
          return;
        }
        this.applyPatient(patient);
        this.loading.set(false);
      });
    this.service.treatmentTypes().subscribe((types) => this.treatmentTypes.set(types));
    this.service.referralSources().subscribe((sources) => this.referralSources.set(sources));
    this.service.nameSuggestions('firstName').subscribe((s) => this.firstNameSuggestions.set(s));
    this.service.nameSuggestions('lastName').subscribe((s) => this.lastNameSuggestions.set(s));

    effect(() => {
      const id = this.id();
      untracked(() => (id ? this.loadPatient(id) : this.prefillNew()));
    });
  }

  private prefillNew(): void {
    // The instance may be reused straight from an edit route; nothing of that
    // record may leak into a new one.
    this.original.set(null);
    this.visit.set(null);
    const visitId = this.appointment();
    if (visitId) this.booking.find(visitId).subscribe((a) => this.fillFromVisit(a));
    // Offer the next number in the practice's own sequence so nobody has to
    // hunt for the last one used.
    this.service.nextFileNo().subscribe(({ fileNo }) => {
      if (!this.form.controls.fileNo.value) {
        this.form.controls.fileNo.setValue(fileNo);
      }
    });
  }

  /** What was asked when the visit was booked is not asked again. */
  private fillFromVisit(a: Appointment | null): void {
    if (!a || a.patient) return;
    this.visit.set(a);
    adoptUntouched(this.form, {
      ...splitName(a.recordedName),
      mobile: a.mobile ?? '',
      // Not for a visit still ahead: they have not been here yet.
      ...(a.days <= 0 ? { firstVisitAt: this.toDate(a.day) } : {}),
    });
  }

  private loadPatient(id: string): void {
    this.loading.set(true);
    this.load$.next(id);
  }

  private applyPatient(p: Patient): void {
    this.original.set(p);
    this.form.patchValue(this.formValues(p));
    const treatments = new Set(p.treatments.map((t) => t.code));
    this.selectedTreatments.set(treatments);
    this.loadedTreatments.set(new Set(treatments));
  }

  /** The record as the form's controls hold it. */
  private formValues(p: Patient) {
    return {
      fileNo: p.fileNo,
      firstName: p.firstName,
      lastName: p.lastName,
      fatherName: p.fatherName ?? '',
      nationalId: p.nationalId ?? '',
      gender: p.gender,
      mobile: p.mobile ?? '',
      homePhone: p.homePhone ?? '',
      birthDate: this.toDate(p.birthDate?.jalali),
      occupation: p.occupation ?? '',
      education: p.education,
      referralSourceName: p.referralSource?.name ?? '',
      medicalHistory: p.medicalHistory ?? '',
      homeAddress: p.homeAddress ?? '',
      workAddress: p.workAddress ?? '',
      firstVisitAt: this.toDate(p.firstVisitAt?.jalali),
      lastVisitAt: this.toDate(p.lastVisitAt?.jalali),
      notes: p.notes ?? '',
    };
  }

  /**
   * A year-only birth date such as `1368` cannot seed a datepicker, which needs
   * a full day. Rather than invent 1 Farvardin, the field is left empty and the
   * original value stays untouched unless the user actually picks a date.
   */
  private toDate(jalali: string | undefined): Date | null {
    if (!jalali || jalali.split('/').length !== 3) return null;
    const parsed = this.dateAdapter.parse(jalali, 'yyyy/MM/dd');
    return parsed && this.dateAdapter.isValid(parsed) ? parsed : null;
  }

  /** A gender chip. */
  protected setGender(value: string): void {
    this.form.controls.gender.setValue(value as Gender);
    this.form.controls.gender.markAsDirty();
  }

  protected toggleTreatment(code: string): void {
    this.selectedTreatments.update((set) => {
      const next = new Set(set);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  }

  protected isSelected(code: string): boolean {
    return this.selectedTreatments().has(code);
  }

  hasUnsavedChanges(): boolean {
    if (this.saved) return false;
    const selected = this.selectedTreatments();
    const loaded = this.loadedTreatments();
    const treatmentsChanged =
      selected.size !== loaded.size || [...selected].some((code) => !loaded.has(code));
    return this.form.dirty || treatmentsChanged;
  }

  protected submit(): void {
    // Never save while a load is in flight: the form would be a mix of the
    // previous record and whatever has been patched in so far.
    if (this.loading()) return;
    if (this.form.invalid || this.saving()) {
      markSubmitted(this.form);
      this.focusFirstInvalid();
      return;
    }

    this.saving.set(true);
    const raw = this.form.getRawValue();
    const blank = (v: string): string | null => (v.trim() ? v.trim() : null);

    // Identifiers go out digit-folded, matching what the validators accepted;
    // the API folds again and is the side that decides what is stored.
    const payload: PatientInput = {
      fileNo: toLatinDigits(raw.fileNo).trim(),
      firstName: raw.firstName.trim(),
      lastName: raw.lastName.trim(),
      fatherName: blank(raw.fatherName),
      nationalId: identifierValue(raw.nationalId),
      gender: raw.gender,
      mobile: identifierValue(raw.mobile),
      homePhone: identifierValue(raw.homePhone),
      occupation: blank(raw.occupation),
      education: raw.education,
      referralSourceName: blank(raw.referralSourceName),
      medicalHistory: blank(raw.medicalHistory),
      homeAddress: blank(raw.homeAddress),
      workAddress: blank(raw.workAddress),
      notes: blank(raw.notes),
      treatments: [...this.selectedTreatments()].map((code) => ({ code })),
    };

    applyPatientDateChanges(
      payload,
      this.isEdit(),
      {
        birthDate: {
          value: raw.birthDate,
          dirty: this.form.controls.birthDate.dirty,
        },
        firstVisitAt: {
          value: raw.firstVisitAt,
          dirty: this.form.controls.firstVisitAt.dirty,
        },
        lastVisitAt: {
          value: raw.lastVisitAt,
          dirty: this.form.controls.lastVisitAt.dirty,
        },
      },
      (value) => this.dateAdapter.toIso8601(value),
    );

    // On edit the loaded record is always here: `submit` refuses to run while
    // a load is in flight, and the load sets `original` before it clears. The
    // guard is belt and braces — an edit must never fall through to a create.
    const original = this.original();
    if (this.isEdit() && !original) {
      this.saving.set(false);
      return;
    }
    const request =
      this.isEdit() && original
        ? this.service.update(this.id()!, { ...payload, expectedVersion: original.version })
        : this.service.create(payload);

    const visit = this.isEdit() ? null : this.visit();
    /** `null`: no visit to tie the file to. */
    const tie = (patient: Patient): Observable<boolean | null> =>
      visit ? this.booking.giveFile(visit.id, patient) : of(null);
    const saved$ = request.pipe(
      switchMap((patient) => tie(patient).pipe(map((tied) => ({ patient, tied })))),
    );
    saved$.subscribe({
      next: ({ patient, tied }) => {
        if (tied === false) {
          this.toast.warning(this.i18n.instant('patientForm.visitNotTied'), { duration: 15000 });
        } else {
          this.toast.success(
            this.isEdit()
              ? this.i18n.instant('patientForm.saved')
              : tied
                ? this.i18n.instant('patientForm.createdForVisit')
                : this.i18n.instant('patientForm.created'),
          );
        }
        this.saved = true;
        void this.router.navigate(['/patients', patient.id]);
      },
      error: (error: unknown) => {
        this.saving.set(false);
        if (this.isConflict(error)) this.onConflict();
        else this.applyServerErrors(error);
      },
    });
  }

  private isConflict(error: unknown): boolean {
    return (
      error instanceof HttpErrorResponse &&
      (error.error as ApiErrorBody | null)?.code === 'ERR_PATIENT_MODIFIED'
    );
  }

  /**
   * Someone else saved this record while it was being edited here. What the
   * user changed stays as typed; every field they left alone now shows what
   * was saved, and treatments merge their own additions and removals onto the
   * saved set — so the retry cannot quietly undo the other edit. The message
   * names what changed, and the next save is made against the saved copy.
   */
  private onConflict(): void {
    const id = this.id();
    if (!id) return;
    this.service.get(id).subscribe({
      next: (current) => {
        const before = this.original();
        const changed = before ? changedPatientFields(before, current) : [];
        this.original.set(current);

        adoptUntouched(this.form, this.formValues(current));
        const saved = new Set(current.treatments.map((t) => t.code));
        this.selectedTreatments.set(
          mergeTreatments(this.loadedTreatments(), this.selectedTreatments(), saved),
        );
        this.loadedTreatments.set(saved);

        const fields = changed
          .map((key) => this.i18n.instant(fieldLabel(key)))
          .join(this.i18n.instant('list.separator'));
        const message = changed.length
          ? this.i18n.instant('patientForm.conflict', { fields })
          : this.i18n.instant('patientForm.conflictNoFields');
        this.toast.warning(message, { duration: 15000 });
      },
      // Most likely archived or deleted meanwhile — a 404 the interceptor leaves to us.
      error: (error: unknown) =>
        this.toast.error(this.errors.translate(error), { duration: 15000 }),
    });
  }

  /**
   * Attach a server rejection to the field that caused it.
   *
   * Driven by the API's error codes and `fieldErrors` map, not by matching on
   * message text — the API sends no prose, and matching translated sentences
   * would break the moment either side was reworded.
   */
  private applyServerErrors(error: unknown): void {
    if (!(error instanceof HttpErrorResponse)) return;
    const body = error.error as ApiErrorBody | null;

    // Per-field validation failures, keyed by the property path the API used.
    if (body?.fieldErrors) {
      for (const [path, failures] of Object.entries(body.fieldErrors)) {
        const control = this.form.get(path);
        const failure = failures[0];
        if (!control || !failure) continue;
        control.setErrors({ server: this.errors.field(path, failure.code, failure.params) });
        markSubmitted(control);
      }
    }

    // Single-code rejections that belong to one specific field.
    const fieldForCode: Partial<Record<string, keyof typeof this.form.controls>> = {
      ERR_FILE_NUMBER_TAKEN: 'fileNo',
      ERR_NATIONAL_ID_CHECKSUM: 'nationalId',
      ERR_NATIONAL_ID_LENGTH: 'nationalId',
      ERR_MOBILE_INVALID: 'mobile',
    };
    const target = body?.code ? fieldForCode[body.code] : undefined;
    const message = this.errors.translate(error);

    if (target) {
      this.form.controls[target].setErrors({ server: message });
      markSubmitted(this.form.controls[target]);
    }
    this.toast.error(message);
  }

  protected cancel(): void {
    const visit = this.visit();
    if (visit) {
      void this.router.navigate(['/appointments'], {
        queryParams: { d: visit.day.replaceAll('/', '-') },
      });
      return;
    }
    const id = this.id();
    void this.router.navigate(id ? ['/patients', id] : ['/patients']);
  }
}
