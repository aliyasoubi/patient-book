import {
  Component,
  computed,
  ElementRef,
  inject,
  input,
  model,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { catchError, finalize, type Observable, of } from 'rxjs';

import { ApiErrorTranslator } from '../../core/i18n/api-error.translator';
import { isHandledByCaller } from '../../core/interceptors/error.interceptor';
import { treatmentIcon } from '../../shared/labels';
import {
  PbButton,
  PbFilterChips,
  PbIcon,
  PbIconButton,
  PbToothPicker,
  ToastService,
} from '../../shared/ui';
import type { FilterChipOption } from '../../shared/ui';
import { teethSummary } from '../../shared/ui/tooth-picker/teeth';
import type { TreatmentType } from '../patients/data/patient.model';
import { PatientsService } from '../patients/data/patients.service';
import { AppointmentBooking } from './appointment-booking';
import { AppointmentSetupService } from './data/appointment-setup.service';
import type { Appointment, VisitTreatment } from './data/appointment.model';
import { AppointmentService } from './data/appointment.service';

/**
 * Written down where it is followed up — implants and extractions as a
 * follow-up, crowns and veneers on the lab board, orthodontics in its book —
 * and not a second time here.
 */
const RECORDED_ELSEWHERE = new Set([
  'implant',
  'extraction',
  'sinus_lift',
  'crown',
  'veneer',
  'orthodontics',
]);

/** Done on the whole mouth: the tooth chart is not asked for. */
const WHOLE_MOUTH = new Set(['scaling', 'bleaching', 'polishing']);

/**
 * What was done at a visit the patient came to: a tap on the treatment, its
 * teeth where it has any, and who did it — the visit's own dentist, unless
 * another is picked. The patient and the day are the visit's.
 */
@Component({
  selector: 'pb-visit-work',
  standalone: true,
  imports: [TranslatePipe, PbButton, PbFilterChips, PbIcon, PbIconButton, PbToothPicker],
  template: `
    <h3 class="title">{{ 'visitWork.title' | translate }}</h3>

    @if (rows().length) {
      <ul class="done">
        @for (row of rows(); track row.t.id) {
          <li class="done__row" animate.enter="pb-enter" animate.leave="pb-leave">
            <pb-icon class="done__check" name="check" [size]="16" [stroke]="2.4" />
            <span class="done__text">
              <strong>{{ row.t.name }}</strong>
              @if (row.detail) {
                <small>{{ row.detail }}</small>
              }
            </span>
            @if (canEdit()) {
              <pb-icon-button
                icon="close"
                size="compact"
                [disabled]="saving()"
                (click)="remove(row.t)"
                [ariaLabel]="'visitWork.remove' | translate: { name: row.t.name }"
              />
            }
          </li>
        }
      </ul>
    }

    @if (canEdit()) {
      <pb-filter-chips
        [options]="options()"
        [selected]="picked() ? [picked()!.id] : []"
        (selectedChange)="pick($event[0])"
        [ariaLabel]="'visitWork.title' | translate"
      />
      <div
        #reveal
        class="pb-reveal"
        [class.is-open]="picked()"
        [inert]="!picked()"
        (transitionend)="showDetails($event)"
      >
        <div class="details">
          @if (asksTeeth()) {
            <pb-tooth-picker
              [selected]="teeth()"
              (selectedChange)="teeth.set($event)"
              [ariaLabel]="'visitWork.teeth' | translate"
            />
          }
          @if (dentists().length > 1) {
            <pb-filter-chips
              [options]="dentists()"
              [selected]="dentistId() ? [dentistId()!] : []"
              (selectedChange)="dentistId.set($event[0] ?? null)"
              [ariaLabel]="'appointments.dentist' | translate"
            />
          }
          <pb-button
            class="save"
            variant="flat"
            type="button"
            icon="check"
            [loading]="saving()"
            (click)="add()"
          >
            {{ 'visitWork.save' | translate }}
          </pb-button>
        </div>
      </div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-3);
      padding-block-start: var(--pb-space-3);
      border-block-start: 1px solid color-mix(in srgb, var(--pb-neutral-300) 55%, transparent);
    }
    .title {
      margin: 0;
      color: var(--pb-graphite);
      font-size: 0.9375rem;
      font-weight: 800;
    }
    .done {
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-2);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .done__row {
      display: flex;
      align-items: center;
      gap: var(--pb-space-2);
      padding: var(--pb-space-2) var(--pb-space-3);
      border-radius: 12px;
      background: var(--pb-well);
    }
    .done__check {
      flex: 0 0 auto;
      color: var(--pb-brand-strong);
    }
    .done__text {
      display: flex;
      flex: 1 1 auto;
      flex-direction: column;
      gap: 2px;
      min-inline-size: 0;
      strong {
        color: var(--pb-graphite);
        font-size: 0.875rem;
        font-weight: 700;
      }
      small {
        color: var(--pb-neutral-500);
        font-size: 0.75rem;
        font-weight: 600;
      }
    }
    /* The whole width, or the chart is drawn for a phone. */
    .pb-reveal {
      align-self: stretch;
    }
    .details {
      display: flex;
      flex-direction: column;
      gap: var(--pb-space-3);
    }
    .save {
      display: grid;
    }
  `,
})
export class VisitWork {
  private readonly api = inject(AppointmentService);
  private readonly booking = inject(AppointmentBooking);
  private readonly setup = inject(AppointmentSetupService);
  private readonly toast = inject(ToastService);
  private readonly errors = inject(ApiErrorTranslator);
  private readonly i18n = inject(TranslateService);

  readonly appointment = input.required<Appointment>();
  readonly canEdit = input(false);
  /** What is recorded, kept by the sheet around it, which acts on it too. */
  readonly treatments = model.required<VisitTreatment[]>();

  private readonly types = toSignal(
    inject(PatientsService)
      .treatmentTypes()
      .pipe(catchError(() => of([] as TreatmentType[]))),
    { initialValue: [] },
  );
  private readonly offered = computed(() =>
    this.types().filter((t) => !RECORDED_ELSEWHERE.has(t.code)),
  );
  protected readonly options = computed<FilterChipOption[]>(() =>
    this.offered().map((t) => ({ value: t.id, label: t.nameFa, icon: treatmentIcon(t.icon) })),
  );

  private readonly reveal = viewChild<ElementRef<HTMLElement>>('reveal');
  protected readonly picked = signal<TreatmentType | null>(null);
  protected readonly teeth = signal<number[]>([]);
  protected readonly dentistId = signal<string | null>(null);
  protected readonly saving = signal(false);

  protected readonly asksTeeth = computed(() => {
    const type = this.picked();
    return !!type && !WHOLE_MOUTH.has(type.code);
  });

  protected readonly dentists = computed<FilterChipOption[]>(() => {
    const own = this.appointment().dentist?.id;
    return this.setup
      .dentists()
      .filter((d) => d.isActive || d.id === own)
      .map((d) => ({ value: d.id, label: d.name }));
  });

  protected readonly rows = computed(() => {
    this.i18n.currentLang();
    return this.treatments().map((t) => ({
      t,
      detail: [teethSummary(t.teethFdi, this.i18n), t.dentist?.name].filter(Boolean).join(' · '),
    }));
  });

  constructor() {
    this.setup.load();
  }

  /** Another treatment starts over; the same one tapped again closes it. */
  protected pick(id: string | undefined): void {
    this.picked.set(this.offered().find((t) => t.id === id) ?? null);
    this.teeth.set([]);
    const own = this.appointment().dentist?.id ?? null;
    // With one dentist at work there is nothing to ask, and nothing to guess.
    this.dentistId.set(own ?? (this.dentists().length === 1 ? this.dentists()[0].value : null));
  }

  /** The chart is taller than what is left of the card: once open, it is brought into view with its button. */
  protected showDetails(event: TransitionEvent): void {
    const el = this.reveal()?.nativeElement;
    if (event.target !== el || event.propertyName !== 'grid-template-rows' || !this.picked())
      return;
    const room = el.closest('mat-dialog-content')?.clientHeight ?? innerHeight;
    // On a phone it is taller than the card: then from its top.
    const block = el.offsetHeight > room ? 'start' : 'nearest';
    el.scrollIntoView({ block, behavior: 'smooth' });
  }

  protected add(): void {
    const type = this.picked();
    if (!type) return;
    this.save(
      this.api.addTreatment(this.appointment().id, {
        treatmentTypeId: type.id,
        teethFdi: this.asksTeeth() ? this.teeth() : [],
        dentistId: this.dentistId(),
      }),
      () => this.picked.set(null),
    );
  }

  protected remove(t: VisitTreatment): void {
    const { id } = this.appointment();
    this.save(this.api.removeTreatment(id, t.id), () => {
      const ref = this.toast.success(this.i18n.instant('visitWork.removed', { name: t.name }), {
        action: this.i18n.instant('appointments.undo'),
      });
      ref.onAction().subscribe(() =>
        this.save(
          this.api.addTreatment(id, {
            treatmentTypeId: t.treatmentTypeId,
            teethFdi: t.teethFdi,
            dentistId: t.dentist?.id ?? null,
          }),
        ),
      );
    });
  }

  private save(request: Observable<Appointment>, done?: () => void): void {
    if (this.saving()) return;
    this.saving.set(true);
    request.pipe(finalize(() => this.saving.set(false))).subscribe({
      next: (a) => {
        this.treatments.set(a.treatments);
        done?.();
        this.booking.changed.next();
      },
      error: (error: unknown) => {
        if (isHandledByCaller(error)) this.toast.error(this.errors.translate(error));
      },
    });
  }
}
