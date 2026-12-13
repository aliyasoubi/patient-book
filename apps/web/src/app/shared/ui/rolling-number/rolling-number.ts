import { Component, input, linkedSignal } from '@angular/core';

import { formatPersianCount } from '../../pipes/persian-number.pipe';

interface RollingDigits {
  formatted: string;
  direction: number;
  digits: { glyph: string; place: number }[];
}

/** A Persian count whose changed digits roll up or down in place. */
@Component({
  selector: 'pb-rolling-number',
  standalone: true,
  host: { '[style.--roll-offset]': "roll().direction < 0 ? '-100%' : '100%'" },
  template: `
    <span class="visually-hidden">{{ roll().formatted }}</span>
    <span class="rolling" dir="ltr" aria-hidden="true">
      @for (digit of roll().digits; track digit.place) {
        <span class="slot">
          @for (glyph of [digit.glyph]; track glyph) {
            <span
              class="glyph"
              [animate.enter]="roll().direction ? 'roll-in' : []"
              animate.leave="roll-out"
              >{{ glyph }}</span
            >
          }
        </span>
      }
    </span>
  `,
  styles: `
    .rolling {
      display: inline-flex;
      font-variant-numeric: tabular-nums;
    }

    .slot {
      display: inline-grid;
      overflow: clip;
    }

    .glyph {
      grid-area: 1 / 1;
    }

    @media (prefers-reduced-motion: no-preference) {
      .roll-in {
        animation: roll-in var(--pb-duration-medium) var(--pb-ease-emphasized);
      }

      .roll-out {
        animation: roll-out var(--pb-duration-medium) var(--pb-ease-emphasized) both;
      }

      @keyframes roll-in {
        from {
          transform: translateY(var(--roll-offset));
        }
      }

      @keyframes roll-out {
        to {
          transform: translateY(calc(-1 * var(--roll-offset)));
        }
      }
    }
  `,
})
export class PbRollingNumber {
  readonly value = input.required<number>();

  protected readonly roll = linkedSignal<number, RollingDigits>({
    source: this.value,
    computation: (value, previous) => {
      const formatted = formatPersianCount(value);
      return {
        formatted,
        direction: previous ? Math.sign(value - previous.source) : 0,
        digits: Array.from(formatted, (glyph, index) => ({
          glyph,
          place: formatted.length - index,
        })),
      };
    },
  });
}
