import { Component, computed, inject, input } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';

import { PbIcon } from '../../shared/ui';
import { withoutTitle } from './appointment-labels';
import { AppointmentSetupService } from './data/appointment-setup.service';

/**
 * A dentist at a glance: their initial on their own colour, the same wherever
 * visits are shown or booked. Without one, a grey figure. Always beside the
 * name, or on a button that says it, so it is left out of what is read aloud.
 */
@Component({
  selector: 'pb-dentist-mark',
  standalone: true,
  imports: [PbIcon],
  host: { 'aria-hidden': 'true', '[style.--dentist]': 'color()', '[class.is-free]': 'free()' },
  template: `
    @if (initial()) {
      {{ initial() }}
    } @else {
      <pb-icon name="user" [size]="16" />
    }
  `,
  styles: `
    :host {
      position: relative;
      display: inline-grid;
      flex: 0 0 auto;
      place-items: center;
      inline-size: var(--dentist-mark, 28px);
      block-size: var(--dentist-mark, 28px);
      border-radius: 999px;
      background: var(--dentist);
      color: var(--pb-on-graphite);
      font-size: calc(var(--dentist-mark, 28px) * 0.46);
      font-weight: 800;
      line-height: 1;
    }

    /* Free right now, as a chat app marks who is around. */
    :host(.is-free)::after {
      position: absolute;
      inset-block-end: -1px;
      inset-inline-end: -1px;
      inline-size: 9px;
      block-size: 9px;
      border: 2px solid var(--pb-card);
      border-radius: 999px;
      background: var(--pb-success);
      content: '';
    }
  `,
})
export class DentistMark {
  private readonly setup = inject(AppointmentSetupService);
  private readonly i18n = inject(TranslateService);

  /** `null` for visits nobody was named for. */
  readonly dentist = input.required<{ id: string; name: string } | null>();
  readonly free = input(false);

  protected readonly color = computed(() => this.setup.colorOf(this.dentist()?.id));
  protected readonly initial = computed(() => {
    this.i18n.currentLang();
    return withoutTitle(this.dentist()?.name ?? '', this.i18n).charAt(0);
  });
}
