import { HttpErrorResponse } from '@angular/common/http';
import {
  afterNextRender,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  type AbstractControl,
  FormControl,
  FormGroup,
  FormRecord,
  ReactiveFormsModule,
  type ValidationErrors,
} from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { map, startWith, type Subscription } from 'rxjs';

import type { ApiErrorBody } from '../../core/i18n/api-error-code';
import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { type HasUnsavedChanges, warnBeforeUnload } from '../../core/guards/unsaved-changes.guard';
import { InventoryService } from '../../core/services/inventory.service';
import type { InventoryCategory, InventoryItem } from '../../core/models/common.model';
import { ConfirmDialog, type ConfirmData } from '../../shared/components/confirm-dialog';
import { EmptyState } from '../../shared/components/empty-state';
import { LoadError } from '../../shared/components/load-error';
import { formatPersianCount, PersianNumberPipe } from '../../shared/pipes/persian-number.pipe';
import {
  INVENTORY_CATEGORIES,
  INVENTORY_CATEGORY_ICONS,
  inventoryCategoryLabel,
  inventoryUnitLabel,
} from '../../shared/labels';
import { toLatinDigits } from '../../shared/validators';
import {
  PbBanner,
  PbButton,
  PbPage,
  PbPageHeader,
  PbSelectField,
  PbStatusChip,
  PbTextField,
  type SelectOption,
  ToastService,
} from '../../shared/ui';
import { carryOver, changedLines, type CountRow } from './stock-sheets';
import { markSubmitted } from '../../shared/ui/form-submitted';
import { PbIcon } from '../../shared/ui/icon/icon';
import { toListTop } from '../../shared/ui/scroll-edges';

type RowGroup = FormGroup<{ counted: FormControl<string>; min: FormControl<string> }>;

/** A whole number, or nothing — a count left blank was not counted. */
function wholeOrBlank(control: AbstractControl<string>): ValidationErrors | null {
  const raw = toLatinDigits(control.value ?? '').trim();
  return !raw || /^\d{1,6}$/.test(raw) ? null : { pattern: true };
}

/** What is to be counted again, at the top of the sheet. */
const staleFirst = (
  items: InventoryItem[],
  stale: ReadonlyMap<string, unknown>,
): InventoryItem[] => [
  ...items.filter((i) => stale.has(i.id)),
  ...items.filter((i) => !stale.has(i.id)),
];

const isCategory = (value: unknown): value is InventoryCategory =>
  INVENTORY_CATEGORIES.includes(value as InventoryCategory);

/**
 * A stocktake, one shelf at a time: each item's count as recorded, a field
 * for what is on the shelf, and its reorder level beside it — the moment
 * someone is looking at the shelf is when that level is best judged. Only
 * what differs is sent, and the whole sheet is saved at once or not at all.
 */
@Component({
  selector: 'pb-inventory-count',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    PbIcon,
    TranslatePipe,
    EmptyState,
    LoadError,
    PersianNumberPipe,
    PbBanner,
    PbButton,
    PbPage,
    PbPageHeader,
    PbSelectField,
    PbStatusChip,
    PbTextField,
  ],
  templateUrl: './inventory-count.html',
  styleUrl: './inventory-count.scss',
})
export class InventoryCount implements HasUnsavedChanges {
  private readonly inventory = inject(InventoryService);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly toast = inject(ToastService);
  private readonly i18n = inject(TranslateService);
  private readonly errors = inject(ApiErrorTranslator);
  private readonly injector = inject(Injector);

  protected readonly categoryIcons = INVENTORY_CATEGORY_ICONS;
  protected readonly categoryLabel = inventoryCategoryLabel;
  protected readonly unitLabel = inventoryUnitLabel;
  protected readonly categoryOptions: SelectOption[] = INVENTORY_CATEGORIES.map((c) => ({
    value: c,
    label: inventoryCategoryLabel(c),
    translate: true,
  }));

  private readonly fromUrl = inject(ActivatedRoute).snapshot.queryParamMap.get('category');
  protected readonly category = signal<InventoryCategory>(
    isCategory(this.fromUrl) ? this.fromUrl : 'implant',
  );
  protected readonly categoryControl = new FormControl<string>(this.category(), {
    nonNullable: true,
  });
  protected readonly items = signal<InventoryItem[]>([]);
  protected readonly loading = signal(false);
  protected readonly failed = signal(false);
  protected readonly saving = signal(false);
  private readonly scrollArea = viewChild<ElementRef<HTMLElement>>('scrollArea');
  /** The shelf on its way: a newer one picked meanwhile replaces it, not the reverse. */
  private shelfLoad?: Subscription;

  protected readonly form = new FormRecord<RowGroup>({});
  private readonly values = toSignal(
    this.form.valueChanges.pipe(
      startWith(null),
      map(() => this.form.getRawValue() as Record<string, CountRow>),
    ),
    { initialValue: {} as Record<string, CountRow> },
  );
  /** What the sheet would send: the rows that differ from the record. */
  protected readonly changes = computed(() => changedLines(this.items(), this.values()));
  protected readonly changedIds = computed(() => new Set(this.changes().map((l) => l.id)));
  /** Items to count again: they moved after they were counted, with the count typed. */
  protected readonly stale = signal<ReadonlyMap<string, string | null>>(new Map());
  /** The rest of the sheet was saved, with these still to count again. */
  protected readonly restSaved = signal(false);
  protected readonly saveLabel = computed(() => {
    this.i18n.currentLang();
    const n = this.changes().length;
    return n
      ? this.i18n.instant('inventoryCount.saveCount', { count: formatPersianCount(n) })
      : this.i18n.instant('inventoryCount.save');
  });

  constructor() {
    warnBeforeUnload(() => this.hasUnsavedChanges());
    this.categoryControl.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((value) => this.setCategory(value));
    this.load();
  }

  hasUnsavedChanges(): boolean {
    return this.changes().length > 0 && !this.saving();
  }

  protected back(): void {
    void this.router.navigate(['/inventory']);
  }

  /** Another shelf — after asking, if this one has counts not yet saved. */
  private setCategory(value: string): void {
    if (!isCategory(value) || value === this.category()) return;
    const go = () => {
      this.category.set(value);
      this.stale.set(new Map());
      this.load();
    };
    if (!this.hasUnsavedChanges()) return go();
    const data: ConfirmData = {
      title: this.i18n.instant('unsaved.title'),
      message: this.i18n.instant('unsaved.message'),
      confirmLabel: this.i18n.instant('unsaved.leave'),
      cancelLabel: this.i18n.instant('unsaved.stay'),
      tone: 'warn',
    };
    this.dialog
      .open(ConfirmDialog, { data, width: '420px', maxWidth: '92vw' })
      .afterClosed()
      .subscribe((leave) =>
        leave ? go() : this.categoryControl.setValue(this.category(), { emitEvent: false }),
      );
  }

  protected load(): void {
    this.shelfLoad?.unsubscribe();
    this.loading.set(true);
    this.failed.set(false);
    this.shelfLoad = this.inventory.list({ category: this.category() }).subscribe({
      next: (items) => {
        const asked = this.stale();
        const stale = new Map(
          items.flatMap((i) => (asked.has(i.id) ? [[i.id, asked.get(i.id) ?? null] as const] : [])),
        );
        this.fill(staleFirst(items, stale));
        this.stale.set(stale);
        this.loading.set(false);
        this.saving.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.saving.set(false);
        this.failed.set(true);
      },
    });
  }

  /** The sheet for these items: each as recorded, or as typed where `rows` has it. */
  private fill(items: InventoryItem[], rows: Record<string, CountRow> = {}): void {
    for (const id of Object.keys(this.form.controls)) this.form.removeControl(id);
    for (const item of items) {
      const { counted, min } = rows[item.id] ?? {
        counted: String(item.quantity),
        min: item.minQuantity !== null ? String(item.minQuantity) : '',
      };
      this.form.addControl(
        item.id,
        new FormGroup({
          counted: new FormControl(counted, { nonNullable: true, validators: wholeOrBlank }),
          min: new FormControl(min, { nonNullable: true, validators: wholeOrBlank }),
        }),
      );
    }
    this.items.set(items);
  }

  /** The items asked for again that nobody has counted since, as typed at first. */
  private notRecounted(): Map<string, string | null> {
    const lines = new Map(this.changes().map((l) => [l.id, l]));
    return new Map(
      [...this.stale()].filter(([id, typed]) => {
        const row = this.form.controls[id];
        const line = lines.get(id);
        // Typed again as recorded is counted too, though there is nothing to send.
        return typed === null
          ? !row?.controls.min.dirty && line?.minQuantity === undefined
          : !row?.controls.counted.dirty && line?.quantity === undefined;
      }),
    );
  }

  protected row(id: string): RowGroup {
    return this.form.controls[id];
  }

  /** `+3`, `−2`: what the shelf has against the record, read left to right. */
  protected difference(item: InventoryItem): string | null {
    const raw = toLatinDigits(this.values()[item.id]?.counted ?? '').trim();
    if (!/^\d+$/.test(raw)) return null;
    const diff = Number(raw) - item.quantity;
    return diff > 0 ? `+${diff}` : diff < 0 ? `−${-diff}` : null;
  }

  protected save(): void {
    if (this.saving()) return;
    if (this.form.invalid) {
      markSubmitted(this.form);
      return;
    }
    const lines = this.changes();
    if (!lines.length) return;
    this.saving.set(true);
    this.inventory.count(lines).subscribe({
      next: ({ counted, minimums }) => {
        this.toast.success(
          this.i18n.instant('inventoryCount.saved', {
            counted: formatPersianCount(counted),
            minimums: formatPersianCount(minimums),
          }),
        );
        // Those not counted again are still asked for on the sheet to come.
        const left = this.notRecounted();
        this.stale.set(left);
        this.restSaved.set(left.size > 0);
        this.load();
      },
      // Nothing was saved: the sheet stays as typed, to try again.
      error: (error: unknown) => {
        if (
          error instanceof HttpErrorResponse &&
          (error.error as ApiErrorBody | null)?.code === 'ERR_INVENTORY_ITEM_MODIFIED'
        ) {
          this.catchUp(error);
          return;
        }
        this.saving.set(false);
        this.toast.error(this.errors.translate(error));
      },
    });
  }

  /**
   * Stock moved while the shelf was being counted, and nothing was saved. The
   * shelf is read again under what was typed: only what moved is counted again,
   * from the top of the sheet.
   */
  private catchUp(refused: HttpErrorResponse): void {
    this.shelfLoad?.unsubscribe();
    this.shelfLoad = this.inventory.list({ category: this.category() }).subscribe({
      next: (items) => {
        const { rows, stale } = carryOver(this.items(), items, this.form.getRawValue());
        // Refused before and still not counted again: asked for once more.
        for (const [id, typed] of this.notRecounted()) {
          if (!stale.has(id)) stale.set(id, typed);
        }
        this.fill(staleFirst(items, stale), rows);
        this.stale.set(stale);
        this.restSaved.set(false);
        this.saving.set(false);
        // Every number typed still stands: said, and Save sends them again.
        if (!stale.size) this.toast.error(this.errors.translate(refused));
        else afterNextRender(() => this.toTop(), { injector: this.injector });
      },
      // The sheet stays as typed, to try again.
      error: () => {
        this.saving.set(false);
        this.toast.error(this.errors.translate(refused));
      },
    });
  }

  private toTop(): void {
    const list = this.scrollArea()?.nativeElement;
    if (list) toListTop(list);
  }
}
