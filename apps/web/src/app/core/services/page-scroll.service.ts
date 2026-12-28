import { Injectable, signal } from '@angular/core';

/**
 * The element that scrolls the page — `main.page` in the shell, not the
 * window. The router's own scroll restoration only knows the window, and the
 * window never moves here; a page that wants to come back to where it was
 * reads and sets its offset through this instead.
 *
 * The offset is kept by a passive listener rather than read on demand: by
 * the time a component is destroyed its DOM has already been detached, and a
 * detached element reports a scroll offset of zero.
 */
@Injectable({ providedIn: 'root' })
export class PageScroll {
  private element: HTMLElement | null = null;
  private gutterObserver?: ResizeObserver;

  /** Current offset of the page, as of its last scroll event. */
  top = 0;
  readonly scrolled = signal(false);

  private readonly onScroll = (): void => {
    this.top = this.element?.scrollTop ?? 0;
    this.scrolled.set(this.top > 0);
  };

  /** Called by the shell once, with the element that owns the page's overflow. */
  attach(element: HTMLElement | null): void {
    this.element?.removeEventListener('scroll', this.onScroll);
    this.gutterObserver?.disconnect();
    this.element = element;
    // Both the shell and its lists reserve the native scrollbar gutter.
    // Overlay scrollbars take no layout space.
    if (element) {
      const updateGutter = () => {
        const gutter = element.offsetWidth - element.clientWidth;
        element.style.setProperty('--page-scrollbar-width', `${gutter}px`);
      };
      updateGutter();
      this.gutterObserver = new ResizeObserver(updateGutter);
      this.gutterObserver.observe(element);
    }
    this.onScroll();
    element?.addEventListener('scroll', this.onScroll, { passive: true });
  }

  scrollTo(top: number): void {
    if (!this.element) return;
    this.element.scrollTop = top;
    this.onScroll();
  }
}
