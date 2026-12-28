import {
  Component,
  ElementRef,
  afterRenderEffect,
  inject,
  input,
  linkedSignal,
} from '@angular/core';

// Keep each number aligned by place value, including ۹ → ۱۰ and year changes.
// The intervening words retain their own slots when the month or weekday changes.
function dateParts(label: string): string[] {
  const parts: string[] = [];
  const groups = label.split(/([۰-۹0-9]+)/);
  for (let i = 0; i < groups.length; i++) {
    if (i % 2 === 0) parts.push(groups[i]);
    else {
      const digits = Array.from(groups[i]).reverse();
      while (digits.length < 4) digits.push('');
      parts.push(...digits);
    }
  }
  return parts;
}

@Component({
  selector: 'pb-schedule-title',
  template: `
    <span class="visually-hidden">{{ label() }}</span>
    <span class="parts" aria-hidden="true">
      @for (part of roll().parts; track $index) {
        <span class="slot">
          <span class="current">{{ part }}</span>
          @if (roll().before[$index]; as old) {
            @if (old !== part) {
              <span class="outgoing">{{ old }}</span>
            }
          }
        </span>
      }
    </span>
  `,
  styles: `
    :host,
    .parts {
      display: flex;
    }
    .parts {
      white-space: pre;
    }
    .slot {
      position: relative;
      flex: none;
      overflow: clip;
    }
    .current,
    .outgoing {
      display: block;
      inline-size: max-content;
    }
    .current {
      min-block-size: 1lh;
    }
    .outgoing {
      position: absolute;
      inset-block-start: 0;
      inset-inline-start: 0;
      opacity: 0;
    }
    @media (prefers-reduced-motion: no-preference) {
      .slot {
        transition: width 320ms var(--pb-ease-emphasized);
      }
    }
  `,
})
export class ScheduleTitle {
  readonly label = input.required<string>();
  readonly date = input.required<Date>();
  protected readonly roll = linkedSignal<
    { label: string; date: Date },
    { parts: string[]; before: string[]; reverse: boolean }
  >({
    source: () => ({ label: this.label(), date: this.date() }),
    computation: (next, previous) => {
      const before = previous ? dateParts(previous.source.label) : [];
      const parts = dateParts(next.label);
      while (parts.length < before.length) parts.push('');
      return { parts, before, reverse: !!previous && next.date < previous.source.date };
    },
  });

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterRenderEffect((onCleanup) => {
      const { parts, before, reverse } = this.roll();
      const slots = [...host.querySelectorAll<HTMLElement>('.slot')];
      // Observe intrinsic text widths, not the animated wrappers. Fonts can load late.
      const observer = new ResizeObserver((entries) => {
        for (const { target, contentRect } of entries) {
          target.parentElement!.style.width = `${contentRect.width}px`;
        }
      });
      onCleanup(() => observer.disconnect());
      const reduced =
        !before.length || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const delta = reverse ? '-100%' : '100%';
      const timing = { duration: 320, easing: 'cubic-bezier(.2, 0, 0, 1)' };
      slots.forEach((slot, index) => {
        const current = slot.firstElementChild!;
        observer.observe(current);
        if (reduced || parts[index] === before[index]) return;
        current.getAnimations().forEach((animation) => animation.cancel());
        current.animate(
          [
            { transform: `translateY(${delta})`, opacity: 0 },
            { transform: 'none', opacity: 1 },
          ],
          timing,
        );
        slot.querySelector('.outgoing')?.animate(
          [
            { transform: 'none', opacity: 1 },
            { transform: `translateY(calc(-1 * ${delta}))`, opacity: 0 },
          ],
          timing,
        );
      });
    });
  }
}
