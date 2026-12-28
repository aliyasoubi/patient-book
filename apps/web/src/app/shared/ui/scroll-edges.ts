import { DestroyRef, Directive, ElementRef, effect, inject, untracked } from '@angular/core';

@Directive({ selector: 'mat-dialog-content, [pbScrollEdges]' })
export class ScrollEdges {
  constructor() {
    const area = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    inject(DestroyRef).onDestroy(watchScrollEdges(area));
  }
}

/** What scrolls a page's list: the list itself, or the whole page where it is not fitted to the window. */
export function scrollerOf(area: HTMLElement): HTMLElement {
  if (getComputedStyle(area).overflowY === 'auto') return area;
  return area.closest<HTMLElement>('main.page') ?? area;
}

/** Back to the list's first row, as when its next page comes in. */
export function toListTop(area: HTMLElement): void {
  if (scrollerOf(area) === area) area.scrollTop = 0;
  else area.scrollIntoView({ block: 'start' });
}

/**
 * A new question — a filter, a search, another order — is answered from the
 * list's first row, wherever the last answer was left. Reads its signals in
 * `asked`; call it from a constructor.
 */
export function answerFromTop(
  area: () => ElementRef<HTMLElement> | undefined,
  asked: () => unknown,
): void {
  effect(() => {
    asked();
    untracked(() => {
      const list = area()?.nativeElement;
      if (list) list.scrollTop = 0;
    });
  });
}

const SCROLL_KEYS = new Set(['PageDown', 'PageUp', 'Home', 'End', 'ArrowDown', 'ArrowUp', ' ']);

/**
 * A press anywhere plain on a page, or the skip link, leaves the focus on the
 * page itself, which does not scroll where its list does. The list takes the
 * focus as the key goes down, and the browser scrolls that.
 */
export function scrollListByKey(event: KeyboardEvent): void {
  const page = event.currentTarget as HTMLElement;
  if (event.target !== page || !SCROLL_KEYS.has(event.key)) return;
  const list = [...page.querySelectorAll<HTMLElement>('.pb-list-scroll')].find(
    (area) => scrollerOf(area) === area,
  );
  if (!list) return;
  list.tabIndex = -1;
  list.focus({ preventScroll: true });
}

export function watchScrollEdges(area: HTMLElement, onResize?: () => void): () => void {
  const update = () => {
    const maxScroll = area.scrollHeight - area.clientHeight;
    area.classList.toggle('is-scrolled', area.scrollTop > 0);
    area.classList.toggle('has-more-below', maxScroll > 0 && maxScroll - area.scrollTop > 1);
  };

  // Filtering and pagination can replace rows without resizing the viewport.
  const size = new ResizeObserver(() => {
    onResize?.();
    update();
  });
  const watchRows = () => {
    size.disconnect();
    size.observe(area);
    for (const child of area.children) size.observe(child);
  };
  const rows = new MutationObserver(watchRows);
  rows.observe(area, { childList: true });
  watchRows();
  area.addEventListener('scroll', update, { passive: true });
  area.addEventListener('animationend', update);
  return () => {
    area.removeEventListener('scroll', update);
    area.removeEventListener('animationend', update);
    rows.disconnect();
    size.disconnect();
  };
}
