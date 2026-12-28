import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { catchError, EMPTY, map, type Observable, Subject, switchMap } from 'rxjs';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { isHandledByCaller } from '../../core/interceptors/error.interceptor';
import { AuthService } from '../../core/services/auth.service';
import { ConfirmDialog, type ConfirmData } from '../../shared/components/confirm-dialog';
import { EmptyState } from '../../shared/components/empty-state';
import { LoadError } from '../../shared/components/load-error';
import { formatJalaliLong, jalaliStamp } from '../../shared/pipes/jalali.pipe';
import { formatPersianNumber, PersianNumberPipe } from '../../shared/pipes/persian-number.pipe';
import { PhonePipe } from '../../shared/pipes/phone.pipe';
import {
  PbBanner,
  PbButton,
  PbCheckboxField,
  PbFilterChips,
  PbIconButton,
  PbPage,
  PbPageHeader,
  PbSegmentedButton,
  PbStatusChip,
  ToastService,
} from '../../shared/ui';
import type { FilterChipOption, SegmentOption, StatusTone } from '../../shared/ui';
import type {
  SmsFailure,
  SmsRecall,
  SmsReminder,
  SmsSendResult,
  SmsSetup,
  SmsStatus,
} from './data/sms.model';
import { SmsService } from './data/sms.service';
import { SMS_FAILURES, smsParts } from './sms-failure';
import { SmsOptOutsDialog } from './sms-opt-outs-dialog';
import { SmsSettingsDialog } from './sms-settings-dialog';
import { SmsTextDialog } from './sms-text-dialog';

type Tab = 'reminder' | 'recall' | 'sent';

interface Mark {
  tone: StatusTone;
  label: string;
}

/** A line of any of the three lists. */
interface Row {
  id: string;
  name: string;
  detail: string;
  mobile: string | null;
  patientId: string | null;
  fileNo: string | null;
  body: string;
  /** May be ticked and sent. */
  open: boolean;
  mark: Mark | null;
}

/**
 * Text messages to patients: tomorrow's visits to remind of, the patients
 * not seen for long to invite back, and what was sent. The desk looks a list
 * over, sees the message as the patient will, and presses send.
 *
 * Reminders come ticked, since everyone booked should get one; invitations
 * do not, since each is a choice.
 */
@Component({
  selector: 'pb-sms-page',
  standalone: true,
  imports: [
    NgTemplateOutlet,
    RouterLink,
    TranslatePipe,
    EmptyState,
    LoadError,
    PersianNumberPipe,
    PhonePipe,
    PbBanner,
    PbButton,
    PbCheckboxField,
    PbFilterChips,
    PbIconButton,
    PbPage,
    PbPageHeader,
    PbSegmentedButton,
    PbStatusChip,
  ],
  templateUrl: './sms-page.html',
  styleUrl: './sms-page.scss',
})
export class SmsPage {
  private readonly sms = inject(SmsService);
  private readonly auth = inject(AuthService);
  private readonly dialog = inject(MatDialog);
  private readonly toast = inject(ToastService);
  private readonly i18n = inject(TranslateService);
  private readonly errors = inject(ApiErrorTranslator);

  protected readonly tabs: SegmentOption[] = [
    { value: 'reminder', label: 'sms.tab.reminder' },
    { value: 'recall', label: 'sms.tab.recall' },
    { value: 'sent', label: 'sms.tab.sent' },
  ];
  protected readonly days: SegmentOption[] = [
    { value: '0', label: 'sms.day.today' },
    { value: '1', label: 'sms.day.tomorrow' },
    { value: '2', label: 'sms.day.after' },
  ];
  protected readonly spans: SegmentOption[] = [
    { value: '6', label: 'sms.span.half' },
    { value: '12', label: 'sms.span.one' },
    { value: '24', label: 'sms.span.two' },
  ];

  protected readonly tab = signal<Tab>('reminder');
  protected readonly inDays = signal('1');
  protected readonly months = signal('12');
  private readonly recallTemplateId = signal<string | null>(null);

  protected readonly setup = signal<SmsSetup | null>(null);
  protected readonly rows = signal<Row[] | null>(null);
  /** What the list is of, as a heading: the day, or that there are more. */
  protected readonly heading = signal('');
  protected readonly loading = signal(true);
  protected readonly failed = signal(false);
  protected readonly sending = signal(false);
  /** Why some of the last batch did not go. */
  protected readonly problem = signal<string | null>(null);

  private readonly ticked = signal<ReadonlySet<string>>(new Set());
  private readonly shownId = signal<string | null>(null);

  protected readonly canManage = computed(() => this.auth.can('manageSms'));
  protected readonly canWord = computed(() => this.auth.can('editSmsTexts'));

  protected readonly openRows = computed(() => (this.rows() ?? []).filter((r) => r.open));
  protected readonly picked = computed(() =>
    this.openRows().filter((r) => this.ticked().has(r.id)),
  );
  protected readonly allPicked = computed(
    () => this.openRows().length > 0 && this.picked().length === this.openRows().length,
  );
  /** The message shown: of the row last ticked, or the first that will go. */
  protected readonly preview = computed(() => {
    const rows = this.openRows();
    return rows.find((r) => r.id === this.shownId()) ?? this.picked()[0] ?? rows[0] ?? null;
  });
  protected readonly parts = computed(() => smsParts(this.preview()?.body ?? ''));

  protected readonly recallTexts = computed<FilterChipOption[]>(() =>
    (this.setup()?.templates ?? [])
      .filter((t) => t.kind === 'recall')
      .map((t) => ({ value: t.id, label: t.title })),
  );
  protected readonly template = computed(() => {
    const templates = this.setup()?.templates ?? [];
    return (
      (this.tab() === 'recall'
        ? templates.find((t) => t.id === this.recallTemplateId())
        : templates.find((t) => t.kind === 'reminder')) ?? null
    );
  });

  private readonly reload = new Subject<void>();

  constructor() {
    this.reload
      .pipe(
        switchMap(() =>
          this.list().pipe(
            catchError(() => {
              this.failed.set(true);
              this.loading.set(false);
              return EMPTY;
            }),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe(({ rows, heading }) => {
        this.rows.set(rows);
        this.heading.set(heading);
        this.loading.set(false);
      });
    this.start();
  }

  protected start(): void {
    this.failed.set(false);
    this.loading.set(true);
    this.sms.setup().subscribe({
      next: (setup) => {
        this.takeSetup(setup);
        this.load();
      },
      error: () => {
        this.failed.set(true);
        this.loading.set(false);
      },
    });
  }

  protected show(tab: string): void {
    this.tab.set(tab as Tab);
    this.problem.set(null);
    this.fresh();
  }

  protected showDay(inDays: string): void {
    this.inDays.set(inDays);
    this.fresh();
  }

  protected showSpan(months: string): void {
    this.months.set(months);
    this.fresh();
  }

  /** Another wording for the same patients: who is ticked stays ticked. */
  protected useText(id: string | undefined): void {
    if (!id || id === this.recallTemplateId()) return;
    this.recallTemplateId.set(id);
    this.load();
  }

  protected isTicked(id: string): boolean {
    return this.ticked().has(id);
  }

  protected tick(id: string, on: boolean): void {
    const next = new Set(this.ticked());
    if (on) next.add(id);
    else next.delete(id);
    this.ticked.set(next);
    this.shownId.set(on ? id : null);
  }

  protected tickAll(on: boolean): void {
    this.ticked.set(new Set(on ? this.openRows().map((r) => r.id) : []));
  }

  // -- Sending --------------------------------------------------------------

  protected send(): void {
    const ids = this.picked().map((r) => r.id);
    if (!ids.length || this.sending()) return;
    if (this.tab() === 'reminder') {
      this.run(this.sms.sendReminders(ids));
      return;
    }
    const templateId = this.recallTemplateId();
    if (!templateId) return;
    this.dialog
      .open<ConfirmDialog, ConfirmData, boolean>(ConfirmDialog, {
        width: '440px',
        maxWidth: '94vw',
        data: {
          title: this.i18n.instant('sms.confirmTitle', { n: formatPersianNumber(ids.length) }),
          message: this.i18n.instant('sms.confirmMessage'),
          confirmLabel: this.i18n.instant('sms.confirmSend'),
        },
      })
      .afterClosed()
      .subscribe((ok) => {
        if (ok) this.run(this.sms.sendRecalls(ids, Number(this.months()), templateId));
      });
  }

  private run(request: Observable<SmsSendResult>): void {
    this.sending.set(true);
    this.problem.set(null);
    request.subscribe({
      next: (result) => {
        this.sending.set(false);
        if (result.sent) {
          this.toast.success(
            this.i18n.instant('sms.sentToast', { n: formatPersianNumber(result.sent) }),
          );
        }
        if (result.unknown) {
          this.problem.set(
            this.i18n.instant('sms.problemUnknown', { n: formatPersianNumber(result.unknown) }),
          );
        } else if (result.failure) {
          this.problem.set(
            this.i18n.instant('sms.problem', {
              n: formatPersianNumber(result.failed),
              why: this.i18n.instant(SMS_FAILURES[result.failure]),
            }),
          );
        }
        this.load();
      },
      error: (error: unknown) => {
        this.sending.set(false);
        // Some may have gone before the answer was lost: the list says which.
        this.load();
        if (isHandledByCaller(error)) this.toast.error(this.errors.translate(error));
      },
    });
  }

  // -- Numbers that get no invitation ---------------------------------------

  protected optOut(row: Row): void {
    this.sms.optOut(row.id).subscribe({
      next: () => {
        this.rows.update((rows) => rows?.filter((r) => r.id !== row.id) ?? null);
        this.toast
          .success(this.i18n.instant('sms.optedOut', { name: row.name }), {
            action: this.i18n.instant('sms.undo'),
          })
          .onAction()
          .subscribe(() => this.sms.optIn(row.mobile!).subscribe(() => this.load()));
      },
      error: (error: unknown) => {
        if (isHandledByCaller(error)) this.toast.error(this.errors.translate(error));
      },
    });
  }

  protected showOptOuts(): void {
    this.dialog
      .open<SmsOptOutsDialog, void, boolean>(SmsOptOutsDialog, {
        width: '440px',
        maxWidth: '94vw',
      })
      .afterClosed()
      .subscribe((changed) => {
        if (changed) this.load();
      });
  }

  // -- Settings and wording -------------------------------------------------

  protected openSettings(): void {
    this.dialog
      .open<SmsSettingsDialog, SmsSetup, SmsSetup & { check: SmsFailure | null }>(
        SmsSettingsDialog,
        { data: this.setup()!, width: '560px', maxWidth: '94vw' },
      )
      .afterClosed()
      .subscribe((saved) => {
        if (!saved) return;
        this.takeSetup(saved);
        this.load();
        if (saved.check) {
          this.toast.warning(
            this.i18n.instant('smsSettings.savedUnchecked', {
              why: this.i18n.instant(SMS_FAILURES[saved.check]),
            }),
          );
        } else {
          this.toast.success(this.i18n.instant('smsSettings.saved'));
        }
      });
  }

  protected editText(): void {
    this.dialog
      .open<SmsTextDialog, unknown, SmsSetup>(SmsTextDialog, {
        data: this.template(),
        width: '560px',
        maxWidth: '94vw',
      })
      .afterClosed()
      .subscribe((setup) => {
        if (!setup) return;
        this.takeSetup(setup);
        this.load();
      });
  }

  // -- Lists ----------------------------------------------------------------

  /** Another list altogether: nothing of the last one stays on screen. */
  private fresh(): void {
    this.rows.set(null);
    this.ticked.set(new Set());
    this.shownId.set(null);
    this.load();
  }

  protected load(): void {
    this.failed.set(false);
    this.loading.set(true);
    this.reload.next();
  }

  private takeSetup(setup: SmsSetup): void {
    this.setup.set(setup);
    this.recallTemplateId.update(
      (id) => id ?? setup.templates.find((t) => t.kind === 'recall')?.id ?? null,
    );
  }

  private list(): Observable<{ rows: Row[]; heading: string }> {
    switch (this.tab()) {
      case 'reminder': {
        const first = this.rows() === null;
        return this.sms.reminders(Number(this.inDays())).pipe(
          map(({ day, rows }) => {
            const list = rows.map((r) => this.reminderRow(r));
            // One that failed stays ticked to go again, unless its number is the trouble.
            const bad = new Set(rows.filter((r) => r.failure === 'number').map((r) => r.id));
            this.ticked.update(
              (was) =>
                new Set(
                  list
                    .filter((r) => r.open && !bad.has(r.id) && (first || was.has(r.id)))
                    .map((r) => r.id),
                ),
            );
            return { rows: list, heading: formatJalaliLong(day, this.i18n) };
          }),
        );
      }
      case 'recall':
        return this.sms.recalls(Number(this.months()), this.recallTemplateId() ?? '').pipe(
          map(({ rows, more }) => ({
            rows: rows.map((r) => this.recallRow(r)),
            heading: more
              ? this.i18n.instant('sms.recallMore', { n: formatPersianNumber(rows.length) })
              : '',
          })),
        );
      case 'sent':
        return this.sms.messages().pipe(
          map((messages) => ({
            rows: messages.map((m) => ({
              id: m.id,
              name: m.name,
              detail: jalaliStamp(m.createdAt, this.i18n),
              mobile: m.mobile,
              patientId: m.patientId,
              fileNo: null,
              body: m.body,
              open: false,
              mark: this.markOf(m.status, m.failure),
            })),
            heading: '',
          })),
        );
    }
  }

  private reminderRow(r: SmsReminder): Row {
    const gone = r.status !== null && r.status !== 'failed';
    return {
      id: r.id,
      name: r.name,
      detail: [formatPersianNumber(r.time), r.dentist].filter(Boolean).join(' · '),
      mobile: r.mobile,
      patientId: r.patientId,
      fileNo: r.fileNo,
      body: r.body,
      open: r.mobile !== null && !gone,
      mark:
        r.mobile === null
          ? { tone: 'warning', label: this.i18n.instant('sms.noMobile') }
          : this.markOf(r.status, r.failure),
    };
  }

  private recallRow(r: SmsRecall): Row {
    return {
      id: r.id,
      name: r.name,
      detail: r.lastSeen
        ? this.i18n.instant('sms.lastSeen', { day: formatJalaliLong(r.lastSeen, this.i18n) })
        : this.i18n.instant('sms.lastSeenUnknown'),
      mobile: r.mobile,
      patientId: r.id,
      fileNo: r.fileNo,
      body: r.body,
      open: true,
      mark: null,
    };
  }

  private markOf(status: SmsStatus | null, failure: SmsFailure | null): Mark | null {
    switch (status) {
      case null:
        return null;
      case 'sent':
        return { tone: 'success', label: this.i18n.instant('sms.status.sent') };
      case 'failed':
        return {
          tone: 'error',
          label: this.i18n.instant('sms.status.failed', {
            why: this.i18n.instant(SMS_FAILURES[failure ?? 'rejected']),
          }),
        };
      default:
        return { tone: 'warning', label: this.i18n.instant('sms.status.unknown') };
    }
  }
}
