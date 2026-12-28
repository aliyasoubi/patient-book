import { Component, inject, input } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { TranslatePipe } from '@ngx-translate/core';
import { catchError, map, of, startWith, switchMap } from 'rxjs';

import { PatientsService } from '../../features/patients/data/patients.service';
import { PbBanner } from '../ui';

/**
 * What a dentist must not miss — allergies, illness, medication — on a form
 * where work for a patient is written down, as on their file and their visit.
 * Read from the file when a patient is linked; closed, taking no room, when
 * there is none or they reported nothing.
 *
 * Between items further apart than the usual gap, set `--pb-reveal-gap` to
 * that gap (see `.pb-reveal`).
 */
@Component({
  selector: 'pb-medical-note',
  standalone: true,
  imports: [PbBanner, TranslatePipe],
  host: { class: 'pb-reveal', '[class.is-open]': '!!history()' },
  template: `
    <div>
      @if (history(); as text) {
        <pb-banner
          tone="warning"
          size="compact"
          icon="medical_information"
          role="note"
          [title]="'patientDetail.medicalHistory' | translate"
        >
          {{ text }}
        </pb-banner>
      }
    </div>
  `,
  styles: `
    :host(.pb-reveal) {
      align-self: stretch;
    }
  `,
})
export class MedicalNote {
  private readonly patients = inject(PatientsService);

  readonly patientId = input.required<string | null>();

  protected readonly history = toSignal(
    toObservable(this.patientId).pipe(
      switchMap((id) =>
        id
          ? this.patients.get(id).pipe(
              map((p) => p.medicalHistory?.trim() || null),
              // The one before is gone at once: never beside another's name.
              startWith(null),
              // The failure itself is said by the error interceptor.
              catchError(() => of(null)),
            )
          : of(null),
      ),
    ),
    { initialValue: null },
  );
}
