import { ScrollEdges } from '../../shared/ui/scroll-edges';
import { Component, DestroyRef, type Signal, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { catchError, debounceTime, distinctUntilChanged, map, of, switchMap } from 'rxjs';
import {
  type AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  type ValidationErrors,
  Validators,
} from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { InventoryService } from '../../core/services/inventory.service';
import type {
  InventoryItem,
  InventoryItemDetail,
  InventoryLot,
  InventoryMovementKind,
} from '../../core/models/common.model';
import { PatientsService } from '../patients/data/patients.service';
import type { PatientSuggestion } from '../patients/data/patient.model';
import { MedicalNote } from '../../shared/components/medical-note';
import { dropPickOnRetype } from '../../shared/form-sync';
import { formatPersianCount, formatPersianNumber } from '../../shared/pipes/persian-number.pipe';
import { inventoryUnitLabel, TRACEABLE_CATEGORIES } from '../../shared/labels';
import { rialValid, rialValue } from '../../shared/rial';
import { toLatinDigits } from '../../shared/validators';
import { expiryEnd, isPast } from './stock-sheets';
import { formatInventoryExpiry, InventoryExpiryField } from './inventory-expiry';

import {
  PbBanner,
  PbButton,
  PbIconButton,
  PbSelectField,
  PbTextField,
  PbToothPicker,
  type SelectOption,
  type TextFieldOption,
} from '../../shared/ui';
import { showOnFields } from './inventory-errors';
import { fold, MAX_SUGGESTIONS } from './inventory-item-dialog';
import { markSubmitted } from '../../shared/ui/form-submitted';

/** An expiry the API will read — said on the field, before it is sent. */
const readableExpiry = (control: AbstractControl<string>): ValidationErrors | null =>
  !control.value?.trim() || expiryEnd(control.value) ? null : { expiry: true };

export interface InventoryMovementDialogData {
  item: InventoryItem;
  kind: InventoryMovementKind;
}

/** Literal keys per kind, so the i18n check sees every one. */
const COPY: Record<
  InventoryMovementKind,
  { title: string; quantity: string; note: string; confirm: string; icon: string }
> = {
  receive: {
    title: 'inventoryMove.receiveTitle',
    quantity: 'inventoryMove.receiveQuantity',
    note: 'inventoryMove.receiveNote',
    confirm: 'inventoryMove.receiveConfirm',
    icon: 'move_to_inbox',
  },
  use: {
    title: 'inventoryMove.useTitle',
    quantity: 'inventoryMove.useQuantity',
    note: 'inventoryMove.useNote',
    confirm: 'inventoryMove.useConfirm',
    icon: 'outbox',
  },
  discard: {
    title: 'inventoryMove.discardTitle',
    quantity: 'inventoryMove.discardQuantity',
    note: 'inventoryMove.discardNote',
    confirm: 'inventoryMove.discardConfirm',
    icon: 'delete_sweep',
  },
  count: {
    title: 'inventoryMove.countTitle',
    quantity: 'inventoryMove.countQuantity',
    note: 'inventoryMove.countNote',
    confirm: 'inventoryMove.countConfirm',
    icon: 'fact_check',
  },
};

/**
 * One delivery, use, discard or count, filled in already for the common case
 * — one used, one received, the count as recorded — so Enter alone records
 * it. A delivery reads its lot and expiry off the packs, and says who it came
 * from and what it cost when that is to hand. A use or a discard
 * comes out of the first-expiring batch unless another is picked; an implant
 * or a graft names its batch and the patient it went into, which is what a
 * recall is traced through — an implant also its tooth, one implant into one
 * tooth picked on the chart the follow-ups and the lab use, the day's others
 * joining the same follow-up — and a toothbrush, floss or a home bleaching kit
 * names the patient it was sold to, and goes at its price on the tariff list,
 * which is set on the tariff page and never asked here. What is
 * taken out is checked against the shelf
 * here as well as by the API, which has the final word if someone else took
 * the last one meanwhile.
 */
@Component({
  selector: 'pb-inventory-movement-dialog',
  standalone: true,
  imports: [
    MedicalNote,
    InventoryExpiryField,
    ReactiveFormsModule,
    ScrollEdges,
    MatDialogModule,
    MatIconModule,
    TranslatePipe,
    PbBanner,
    PbButton,
    PbIconButton,
    PbSelectField,
    PbTextField,
    PbToothPicker,
  ],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()">
      <h2 mat-dialog-title>{{ copy.title | translate }}</h2>
      <mat-dialog-content class="form">
        <p class="form__item">
          <strong dir="auto">{{ itemLabel }}</strong>
          <span>{{
            'inventoryMove.current' | translate: { count: faNum(item.quantity), unit: unit() }
          }}</span>
          @if (fixedPrice !== null) {
            <span class="form__price">
              {{
                'inventoryMove.salePrice' | translate: { unit: unit(), amount: faCount(fixedPrice) }
              }}
              @if (saleTotal(); as total) {
                · {{ 'inventoryMove.priceTotal' | translate: { amount: total } }}
              }
            </span>
          }
        </p>
        @if (formError(); as message) {
          <pb-banner tone="error" size="compact" icon="error" role="alert">{{ message }}</pb-banner>
        }
        <!-- A sale goes at its tariff price; with none there yet, it waits for one. -->
        @if (unpriced) {
          <div class="form__unpriced">
            <pb-banner tone="warning" size="compact" icon="request_quote" role="alert">
              {{ 'inventoryMove.noTariffPrice' | translate }}
            </pb-banner>
            <!-- A router link leaves the dialog open over the next page: close it too. -->
            <pb-button variant="stroked" icon="request_quote" link="/tariffs" (click)="ref.close()">
              {{ 'inventoryMove.setTariffPrice' | translate }}
            </pb-button>
          </div>
        }
        <!-- Not refused, but rarely meant: said before it is saved. -->
        @if (expiredBatch()) {
          <pb-banner tone="warning" size="compact" icon="event_busy" role="note">
            {{ 'inventoryMove.expiredBatch' | translate }}
          </pb-banner>
        }
        @if (pastExpiry()) {
          <pb-banner tone="warning" size="compact" icon="event_busy" role="note">
            {{ 'inventoryMove.pastExpiry' | translate }}
          </pb-banner>
        }
        <!-- Which batch, when there is a choice to make. -->
        @if (takesOut && lotOptions().length) {
          <pb-select-field
            [control]="form.controls.lotId"
            [options]="lotOptions()"
            [label]="'inventoryMove.lot' | translate"
            [errorMessages]="lotErrors"
          />
        }
        <pb-text-field
          [control]="form.controls.quantity"
          [label]="copy.quantity | translate"
          [hint]="afterHint()"
          [errorMessages]="quantityErrors()"
          inputmode="numeric"
          [ltr]="true"
        />
        @if (kind === 'receive') {
          <pb-text-field
            [control]="form.controls.lotNumber"
            [label]="'inventoryMove.lotNumber' | translate"
            [errorMessages]="traceableErrors"
            [hint]="
              (traceable ? 'inventoryMove.lotNumberTraced' : 'inventoryMove.lotNumberHint')
                | translate
            "
            [maxlength]="60"
            [ltr]="true"
          />
          <pb-inventory-expiry-field
            [control]="form.controls.expiry"
            [label]="'inventoryMove.expiry' | translate"
            [errorMessages]="traceableErrors"
          />
          <pb-text-field
            [control]="form.controls.supplier"
            [label]="'inventoryMove.supplier' | translate"
            [options]="supplierOptions()"
            [maxlength]="120"
          />
        }
        @if (namesPatient) {
          <!-- Typing searches the patient book by name, mobile or file; the
               use is linked only to a patient picked from the list. -->
          <pb-text-field
            [control]="form.controls.patient"
            [label]="'inventoryMove.patient' | translate"
            [hint]="patientHint()"
            [errorMessages]="patientErrors"
            prefixIcon="person_search"
            [maxlength]="160"
            [options]="patientOptions()"
            (optionSelected)="onPatientSelected($event)"
          />
          @if (linkedPatient()) {
            <div class="form__linked">
              <mat-icon aria-hidden="true">link</mat-icon>
              <span dir="auto">{{ linkedPatient()!.fullName }}</span>
              <pb-icon-button
                icon="close"
                size="compact"
                (click)="unlinkPatient()"
                [ariaLabel]="'inventoryMove.unlinkPatient' | translate"
              />
            </div>
          }
          <pb-medical-note [patientId]="linkedPatient()?.id ?? null" />
          @if (isImplant) {
            <!-- The teeth, picked on the chart the follow-ups and the lab use. -->
            <div class="form__teeth">
              <span class="form__label">{{ 'inventoryMove.tooth' | translate }}</span>
              <pb-tooth-picker
                [selected]="teeth()"
                [single]="true"
                (selectedChange)="setTeeth($event)"
                [invalid]="toothError() !== null"
                [ariaLabel]="'inventoryMove.tooth' | translate"
              />
              @if (toothError(); as message) {
                <span class="form__error" role="alert">{{ message }}</span>
              } @else {
                <span class="form__label">{{ 'inventoryMove.toothOne' | translate }}</span>
              }
            </div>
          }
        }
        @if (kind === 'receive') {
          <pb-text-field
            [control]="form.controls.unitPrice"
            [label]="'inventoryMove.buyPrice' | translate: { unit: unit() }"
            [hint]="priceHint()"
            inputmode="numeric"
            [grouped]="true"
            [ltr]="true"
          />
        }
        <pb-text-field
          [control]="form.controls.note"
          [label]="'inventoryMove.note' | translate"
          [hint]="copy.note | translate"
          [maxlength]="300"
        />
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <pb-button variant="text" type="button" (click)="ref.close()" [disabled]="saving()">
          {{ 'action.cancel' | translate }}
        </pb-button>
        <pb-button
          variant="flat"
          type="submit"
          [icon]="copy.icon"
          [disabled]="unpriced"
          [loading]="saving()"
          [loadingText]="'common.saving' | translate"
        >
          {{ copy.confirm | translate }}
        </pb-button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    /* The gap keeps a field's floating label clear of the hint above it. */
    .form {
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-3);
    }
    .form__unpriced {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: var(--pb-space-2);
    }
    .form__teeth {
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-2);
      margin-block-end: var(--pb-space-3);
    }
    .form__label,
    .form__error {
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);
    }
    .form__error {
      color: var(--mat-sys-error);
    }
    .form__linked {
      display: flex;
      align-items: center;
      gap: var(--pb-space-1);
      margin-block-end: var(--pb-space-2);
      color: var(--mat-sys-primary);
      font: var(--mat-sys-body-medium);
    }
    .form__item {
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-1);
      margin: 0 0 var(--pb-space-3);
      color: var(--mat-sys-on-surface-variant);

      strong {
        font: var(--mat-sys-title-small);
        color: var(--mat-sys-on-surface);
      }
    }
    .form__price {
      color: var(--mat-sys-on-surface);
      font-weight: 500;
      font-feature-settings: var(--pb-font-numeric);
    }
  `,
})
export class InventoryMovementDialog {
  protected readonly ref =
    inject<MatDialogRef<InventoryMovementDialog, InventoryItemDetail | undefined>>(MatDialogRef);
  private readonly data = inject<InventoryMovementDialogData>(MAT_DIALOG_DATA);
  private readonly inventory = inject(InventoryService);
  private readonly errors = inject(ApiErrorTranslator);
  private readonly i18n = inject(TranslateService);
  private readonly fb = inject(FormBuilder);
  private readonly patients = inject(PatientsService);

  private readonly destroyRef = inject(DestroyRef);

  protected readonly item = this.data.item;
  protected readonly kind = this.data.kind;
  protected readonly copy = COPY[this.kind];
  protected readonly takesOut = this.kind === 'use' || this.kind === 'discard';
  protected readonly traceable = TRACEABLE_CATEGORIES.includes(this.item.category);
  /** Sold to a patient to take home — switched on the item. */
  private readonly sold = this.item.soldToPatients;
  /**
   * A use that goes to one patient names them, and must: an implant, a
   * membrane, an item sold to patients. Anything else — bone powder among
   * it — asks no one.
   */
  protected readonly namesPatient =
    this.kind === 'use' &&
    (this.item.usedPerPatient ?? (this.item.category === 'implant' || this.sold));
  private readonly isSale = this.kind === 'use' && this.sold;
  /** A sale's price: the item's on the tariff list, shown here and never asked. */
  protected readonly fixedPrice = this.isSale ? (this.item.salePrice ?? null) : null;
  /** A sale of an item with no tariff price yet: it waits until one is set there. */
  protected readonly unpriced = this.isSale && this.fixedPrice === null;
  private readonly mustTrace = this.kind === 'receive' && this.traceable;
  /** An implant handed to a patient also goes into their implant file, by its tooth. */
  protected readonly isImplant = this.item.category === 'implant';
  private readonly mustTooth = this.kind === 'use' && this.isImplant;
  protected readonly faNum = formatPersianNumber;
  protected readonly faCount = formatPersianCount;
  protected readonly itemLabel = [this.item.name, this.item.brand, this.item.spec]
    .filter(Boolean)
    .join(' · ');
  protected readonly saving = signal(false);
  protected readonly formError = signal<string | null>(null);

  /** The batches on the shelf, first-expiring first — read once the dialog opens. */
  protected readonly lots = signal<InventoryLot[]>([]);
  /** What the batch picked, or the shelf, holds: more cannot leave it. */
  private available = this.item.quantity;

  private readonly withinStock = (control: AbstractControl<string>): ValidationErrors | null => {
    const n = Number(toLatinDigits(control.value ?? '').trim());
    return this.takesOut && n > this.available ? { stock: true } : null;
  };

  private readonly quantityValid = (control: AbstractControl<string>): ValidationErrors | null => {
    const raw = toLatinDigits(control.value ?? '').trim();
    if (!/^\d{1,6}$/.test(raw)) return { pattern: true };
    return this.kind !== 'count' && Number(raw) < 1 ? { pattern: true } : null;
  };

  protected readonly form = this.fb.nonNullable.group({
    // An empty choice is first-expiring first, across batches.
    lotId: [''],
    // A count starts from the record, to be corrected; anything else from one.
    // An implant's use is one implant into one tooth: its count is not asked.
    quantity: [
      {
        value: this.kind === 'count' ? String(this.item.quantity) : '1',
        disabled: this.mustTooth,
      },
      [Validators.required, this.quantityValid, this.withinStock],
    ],
    // An implant's or a graft's lot and expiry are what a recall traces.
    lotNumber: [
      '',
      this.mustTrace ? [Validators.required, Validators.maxLength(60)] : Validators.maxLength(60),
    ],
    expiry: [
      '',
      this.mustTrace
        ? [Validators.required, Validators.maxLength(20), readableExpiry]
        : [Validators.maxLength(20), readableExpiry],
    ],
    patient: [
      '',
      [
        ...(this.namesPatient ? [Validators.required] : []),
        Validators.maxLength(160),
        (c: AbstractControl<string>) => this.pickedPatient(c),
      ],
    ],
    tooth: this.fb.nonNullable.control<number[]>([], this.mustTooth ? Validators.required : null),
    /** A delivery's cost; a sale's price comes from the tariff list. */
    unitPrice: ['', rialValid],
    supplier: ['', Validators.maxLength(120)],
    note: ['', Validators.maxLength(300)],
  });

  private readonly quantity = toSignal(this.form.controls.quantity.valueChanges, {
    initialValue: this.form.controls.quantity.value,
  });
  private readonly expiryTyped = toSignal(this.form.controls.expiry.valueChanges, {
    initialValue: '',
  });
  private readonly lotPicked = toSignal(this.form.controls.lotId.valueChanges, {
    initialValue: '',
  });
  private readonly unitPrice = toSignal(this.form.controls.unitPrice.valueChanges, {
    initialValue: this.form.controls.unitPrice.value,
  });

  /** Who deliveries have come from, offered as the name is typed. */
  private readonly suppliers = signal<string[]>([]);
  private readonly supplierTyped = toSignal(this.form.controls.supplier.valueChanges, {
    initialValue: '',
  });
  protected readonly supplierOptions = computed<TextFieldOption[]>(() => {
    const typed = fold(this.supplierTyped());
    return this.suppliers()
      .filter((name) => !typed || fold(name).includes(typed))
      .slice(0, MAX_SUGGESTIONS)
      .map((name) => ({ value: name, label: name }));
  });

  /** At the item's own price, what more than one comes to. */
  protected readonly saleTotal = computed(() => {
    const n = Number(toLatinDigits(this.quantity()).trim());
    return this.fixedPrice !== null && n > 1 ? formatPersianCount(this.fixedPrice * n) : null;
  });

  /** What they all come to, so nobody has to multiply. */
  protected readonly priceHint = computed(() => {
    const total =
      (rialValue(this.unitPrice()) ?? 0) * Number(toLatinDigits(this.quantity()).trim());
    return total
      ? this.i18n.instant('inventoryMove.priceTotal', { amount: formatPersianCount(total) })
      : null;
  });

  /** The patient picked from the book; a name typed and not picked links nothing. */
  protected readonly linkedPatient = signal<PatientSuggestion | null>(null);

  private pickedPatient(control: AbstractControl<string>): ValidationErrors | null {
    const typed = control.value?.trim();
    return typed && !this.linkedPatient() ? { pick: true } : null;
  }

  protected readonly patientErrors = {
    required: this.i18n.instant('inventoryMove.patientRequired'),
    pick: this.i18n.instant('inventoryMove.patientPick'),
  };
  protected readonly lotErrors = { required: this.i18n.instant('inventoryMove.lotPick') };
  /** The teeth picked, as the chart shows them. */
  protected readonly teeth = toSignal(this.form.controls.tooth.valueChanges, {
    initialValue: this.form.controls.tooth.value,
  });
  private readonly toothStatus = toSignal(this.form.controls.tooth.statusChanges, {
    initialValue: this.form.controls.tooth.status,
  });
  private readonly submitted = signal(false);

  /** Said under the chart once a save was tried without a tooth, or the API refused one. */
  protected readonly toothError = computed(() => {
    this.teeth();
    this.toothStatus();
    const errors = this.submitted() ? this.form.controls.tooth.errors : null;
    if (!errors) return null;
    return (
      (errors['server'] as string | undefined) ?? this.i18n.instant('inventoryMove.toothRequired')
    );
  });

  /** The one tooth the implant goes into; the day's others are uses of their own. */
  protected setTeeth(teeth: number[]): void {
    this.form.controls.tooth.setValue(teeth);
    this.form.controls.tooth.markAsDirty();
  }

  private readonly patientMatches: Signal<PatientSuggestion[]> = toSignal(
    this.form.controls.patient.valueChanges.pipe(
      debounceTime(250),
      map((v) => v.trim()),
      distinctUntilChanged(),
      switchMap((q) => {
        // Picking an option writes its value — the id — before the name replaces it.
        const current = this.patientMatches();
        if (current.some((p) => p.id === q)) return of(current);
        if (q.length < 2) return of<PatientSuggestion[]>([]);
        return this.patients.suggest(q).pipe(catchError(() => of<PatientSuggestion[]>([])));
      }),
    ),
    { initialValue: [] as PatientSuggestion[] },
  );

  protected readonly patientOptions = computed<TextFieldOption[]>(() =>
    this.patientMatches().map((p) => ({
      value: p.id,
      label: p.fullName || this.i18n.instant('patient.unnamed'),
      meta: this.i18n.instant('labs.patientFile', { fileNo: formatPersianNumber(p.fileNo) }),
    })),
  );

  protected readonly patientHint = computed(() => {
    const linked = this.linkedPatient();
    if (!linked) {
      return this.i18n.instant(
        this.sold ? 'inventoryMove.patientSoldHint' : 'inventoryMove.patientHint',
      );
    }
    return this.i18n.instant(
      this.isImplant
        ? 'inventoryMove.patientImplantFile'
        : this.sold
          ? 'inventoryMove.patientSold'
          : 'inventoryMove.patientLinked',
      { fileNo: formatPersianNumber(linked.fileNo) },
    );
  });

  protected onPatientSelected(option: TextFieldOption): void {
    const match = this.patientMatches().find((p) => p.id === option.value);
    if (!match) return;
    this.linkedPatient.set(match);
    this.form.controls.patient.setValue(match.fullName, { emitEvent: false });
    this.form.controls.patient.updateValueAndValidity({ emitEvent: false });
  }

  protected unlinkPatient(): void {
    this.linkedPatient.set(null);
    this.form.controls.patient.setValue('');
  }

  protected readonly traceableErrors = {
    required: this.i18n.instant('inventoryMove.lotRequired'),
    expiry: this.i18n.instant('validation.expiry'),
  };

  /** A delivery whose packs say they have already expired: almost always a typo. */
  protected readonly pastExpiry = computed(
    () => this.kind === 'receive' && isPast(this.expiryTyped()),
  );

  /** A use out of a batch past its date — the one picked, or the first to go out. */
  protected readonly expiredBatch = computed(() => {
    if (this.kind !== 'use') return false;
    const lots = this.lots();
    const lot = this.lotPicked() ? lots.find((l) => l.id === this.lotPicked()) : lots[0];
    return lot?.expiryState === 'expired';
  });

  /**
   * «A-100 · انقضا ۲۰۲۷/۰۱ · ۵ مانده», first-expiring first. An implant or a
   * graft always names its box, so it lists even a single batch and has no
   * «first-expiring» choice; anything else offers that first.
   */
  protected readonly lotOptions = computed<SelectOption[]>(() => {
    const lots = this.lots();
    if (this.traceable && lots.length) {
      return lots.map((lot) => ({ value: lot.id, label: this.lotLabel(lot) }));
    }
    if (lots.length < 2) return [];
    return [
      { value: '', label: 'inventoryMove.lotAuto', translate: true },
      ...lots.map((lot) => ({ value: lot.id, label: this.lotLabel(lot) })),
    ];
  });

  constructor() {
    // A name typed over the pick is a new search, and the field asks for a pick again.
    const retyped = dropPickOnRetype(this.form.controls.patient, this.linkedPatient, () =>
      this.linkedPatient.set(null),
    );
    this.destroyRef.onDestroy(() => retyped.unsubscribe());
    if (this.kind === 'receive') {
      // Suggestions are a convenience: without them the field still works.
      this.inventory.suppliers().subscribe({
        next: (names) => this.suppliers.set(names),
        error: () => this.suppliers.set([]),
      });
    }
    if (!this.takesOut) return;
    this.form.controls.lotId.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.recheckStock());
    this.inventory.get(this.item.id).subscribe({
      next: (detail) => {
        this.lots.set(detail.lots);
        // An implant or a graft names its batch: for a use, the first to
        // expire that has not — an expired box is only ever picked by hand;
        // for a discard, the first to expire, expired or not.
        if (this.traceable && detail.lots.length) {
          const first =
            this.kind === 'use'
              ? detail.lots.find((l) => l.expiryState !== 'expired')
              : detail.lots[0];
          this.form.controls.lotId.setValue(first?.id ?? '');
          this.form.controls.lotId.setValidators(Validators.required);
          this.form.controls.lotId.markAsTouched();
        }
        this.recheckStock();
      },
      // Without the batches the use still goes first-expiring first.
      error: () => this.lots.set([]),
    });
  }

  protected unit(): string {
    return this.i18n.instant(inventoryUnitLabel(this.item.unit));
  }

  protected readonly quantityErrors = computed(() => {
    this.quantity();
    return {
      stock: this.i18n.instant('error.inventoryInsufficientStock', {
        available: formatPersianNumber(this.available),
      }),
    };
  });

  /** What the shelf will hold once this is saved, so nobody has to add up. */
  protected readonly afterHint = computed(() => {
    const raw = toLatinDigits(this.quantity()).trim();
    if (!/^\d+$/.test(raw)) return null;
    const n = Number(raw);
    const after =
      this.kind === 'count'
        ? n
        : this.kind === 'receive'
          ? this.item.quantity + n
          : this.item.quantity - n;
    if (after < 0) return null;
    return this.i18n.instant('inventoryMove.after', { count: formatPersianNumber(after) });
  });

  private recheckStock(): void {
    const lotId = this.form.controls.lotId.value;
    this.available = lotId
      ? (this.lots().find((l) => l.id === lotId)?.quantity ?? 0)
      : this.item.quantity;
    this.form.controls.quantity.updateValueAndValidity();
  }

  private lotLabel(lot: InventoryLot): string {
    return [
      lot.lotNumber ?? this.i18n.instant('inventoryMove.noLotNumber'),
      lot.expiry
        ? this.i18n.instant('inventory.expiresOn', {
            date: formatInventoryExpiry(lot.expiry, this.i18n) ?? formatPersianNumber(lot.expiry),
          })
        : null,
      this.i18n.instant('inventoryMove.lotLeft', { count: formatPersianNumber(lot.quantity) }),
    ]
      .filter(Boolean)
      .join(' · ');
  }

  protected submit(): void {
    if (this.saving() || this.unpriced) return;
    this.submitted.set(true);
    if (this.form.invalid) {
      markSubmitted(this.form);
      return;
    }
    const raw = this.form.getRawValue();
    const price = rialValue(raw.unitPrice);
    this.saving.set(true);
    this.formError.set(null);
    this.inventory
      .move(this.item.id, {
        kind: this.kind,
        quantity: Number(toLatinDigits(raw.quantity).trim()),
        ...(this.kind === 'receive'
          ? {
              lotNumber: raw.lotNumber.trim() || null,
              expiry: toLatinDigits(raw.expiry).trim() || null,
              supplier: raw.supplier.trim() || null,
            }
          : {}),
        ...(this.takesOut ? { lotId: raw.lotId || null } : {}),
        ...(this.namesPatient
          ? {
              patientId: this.linkedPatient()?.id ?? null,
              tooth: (this.isImplant && raw.tooth.join(' ')) || null,
            }
          : {}),
        // A sale sends none: the API takes the item's price on the tariff list.
        ...(this.kind === 'receive' && price !== null ? { unitPrice: price } : {}),
        note: raw.note.trim() || null,
      })
      .subscribe({
        next: (saved) => this.ref.close(saved),
        error: (error: unknown) => {
          this.saving.set(false);
          this.formError.set(
            showOnFields(error, this.errors, this.form.controls, {
              ERR_INVENTORY_INSUFFICIENT_STOCK: 'quantity',
              ERR_PATIENT_NOT_FOUND: 'patient',
              ERR_INVENTORY_PATIENT_REQUIRED: 'patient',
              ERR_INVENTORY_LOT_EXPIRED: 'lotId',
              ERR_INVENTORY_TOOTH_REQUIRED: 'tooth',
              ERR_INVENTORY_IMPLANT_ONE_TOOTH: 'tooth',
            }),
          );
        },
      });
  }
}
