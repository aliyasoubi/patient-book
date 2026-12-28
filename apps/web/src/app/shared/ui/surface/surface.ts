import { Component, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

import { PbIcon } from '../icon/icon';
import { isLineIcon, type LineIconName } from '../icon/line-icons';

/**
 * The rounded panel every page is built from — a form section, a dashboard
 * chart, a detail-page card. Every screen in this app used to define its own
 * `.panel`/`.card`/`.section` CSS for what is visually one pattern; this is
 * that pattern as a single component, so its radius, border, and header
 * layout change in one place.
 *
 * By default an M3 *outlined* card: the page's own `surface` tone with an
 * outline-variant border. `pb-surface--low` is the *tonal* alternative — a
 * container tone and no border — and `pb-surface--elevated` lifts that tone
 * with a shadow, for the one card a screen is built around. One signal each,
 * never two. The looks themselves live in `styles/_surface.scss`.
 */
@Component({
  selector: 'pb-surface',
  standalone: true,
  imports: [MatIconModule, PbIcon],
  template: `
    @if (title()) {
      <header class="pb-surface__header">
        @if (lineIcon(); as line) {
          <pb-icon class="pb-surface__icon" [name]="line" size="1em" />
        } @else if (icon()) {
          <mat-icon class="pb-surface__icon" aria-hidden="true">{{ icon() }}</mat-icon>
        }
        <h2 class="pb-surface__title">{{ title() }}</h2>
        @if (hint()) {
          <span class="pb-surface__hint">{{ hint() }}</span>
        }
      </header>
    }
    @if (description()) {
      <p class="pb-surface__description">{{ description() }}</p>
    }
    <div class="pb-surface__body">
      <ng-content />
    </div>
  `,
  styles: `
    @use '../../../../styles/surface';
    @use '../../../../styles/type';

    :host {
      @include surface.outlined;

      display: block;
      padding: var(--pb-space-4);

      @media (max-width: 700px) {
        padding: var(--pb-space-3);
      }
    }

    :host(.pb-surface--flush) {
      padding: 0;
      overflow: hidden;
    }

    :host(.pb-surface--low) {
      @include surface.tonal;

      /* Keep the 1px border box so a tonal and an outlined card line up. */
      border-color: transparent;
    }

    :host(.pb-surface--elevated) {
      @include surface.elevated;

      border-color: transparent;
    }

    .pb-surface__header {
      display: flex;
      align-items: baseline;
      gap: var(--pb-space-2);
      margin-bottom: var(--pb-space-3);
    }

    :host(.pb-surface--flush) .pb-surface__header {
      margin: var(--pb-space-4) var(--pb-space-4) 0;
    }

    :host(.pb-surface--sticky-header) {
      --header-inset: var(--pb-space-4);

      border-block: 0;
      padding-block: 0;
      box-shadow: none;

      @media (max-width: 700px) {
        --header-inset: var(--pb-space-3);
      }
    }

    :host(.pb-surface--sticky-header) .pb-surface__body {
      isolation: isolate;
    }

    :host(.pb-surface--sticky-header) .pb-surface__header,
    :host(.pb-surface--sticky-header)::after {
      position: sticky;
      z-index: 1;
      margin: 0 calc(-1 * var(--header-inset) - 1px);
    }

    /* Cover only the corners so cards can scroll all the way to the bottom. */
    :host(.pb-surface--sticky-header)::after {
      --corner: var(--mat-sys-corner-large);
      --edge: transparent calc(var(--corner) - 1px), var(--pb-canvas) var(--corner);

      content: '';
      pointer-events: none;
      flex: none;
      inset-block-end: 0;
      block-size: var(--corner);
      margin-block-start: calc(-1 * var(--corner));
      background:
        radial-gradient(circle at 100% 0, var(--edge)) left,
        radial-gradient(circle at 0 0, var(--edge)) right;
      background-size: var(--corner) var(--corner);
      background-repeat: no-repeat;
    }

    :host(.pb-surface--sticky-header) .pb-surface__header {
      inset-block-start: 0;
      padding: var(--header-inset) calc(var(--header-inset) + 1px) var(--pb-space-3);
      background-color: inherit;
      border-radius: inherit;
      box-shadow: var(--column-header-shadow, none);
      clip-path: inset(0 0 -24px);
      transition: box-shadow 200ms var(--pb-ease-standard);
      border-end-start-radius: 0;
      border-end-end-radius: 0;

      &::before {
        content: '';
        position: absolute;
        inset: 0;
        border-radius: inherit;
        box-shadow: 0 0 0 var(--mat-sys-corner-large) var(--pb-canvas);
        clip-path: inset(0 0 50%);
        pointer-events: none;
      }

      @media (prefers-reduced-motion: reduce) {
        transition: none;
      }
    }

    .pb-surface__icon {
      font-size: var(--pb-icon-sm);
      color: var(--mat-sys-primary);
      align-self: center;
    }

    .pb-surface__title {
      margin: 0;
      font: var(--mat-sys-title-medium);
      font-weight: 600;
      color: var(--mat-sys-on-surface);
    }

    .pb-surface__hint {
      margin-inline-start: auto;
      font: var(--mat-sys-body-small);
      color: var(--mat-sys-on-surface-variant);
    }

    .pb-surface__description {
      @include type.supporting-text;

      margin-bottom: var(--pb-space-4);
    }

    :host(.pb-surface--flush) .pb-surface__description {
      margin-inline: var(--pb-space-4);
    }

    :host(.pb-surface--flush) .pb-surface__body {
      padding: var(--pb-space-4);
    }

    /* Fill: the body takes all the height the surface is given (a board column). */
    :host(.pb-surface--fill) {
      display: flex;
      flex-direction: column;
    }

    :host(.pb-surface--fill) .pb-surface__body {
      display: flex;
      flex: 1 1 auto;
      flex-direction: column;
    }
  `,
})
export class PbSurface {
  readonly title = input<string | null>(null);
  readonly icon = input<string | null>(null);
  /** A name from the line-icon set is drawn by `pb-icon`; anything else is a Material Symbol. */
  protected readonly lineIcon = computed((): LineIconName | null => {
    const name = this.icon();
    return name && isLineIcon(name) ? name : null;
  });
  /** A short note at the trailing end of the title row, e.g. "last 12 months". */
  readonly hint = input<string | null>(null);
  /** A sentence or two under the title explaining what the panel is for. */
  readonly description = input<string | null>(null);
}
