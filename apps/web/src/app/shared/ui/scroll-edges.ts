import { DestroyRef, Directive, ElementRef, inject } from '@angular/core';

@Directive({ selector: 'mat-dialog-content, [pbScrollEdges]' })
export class ScrollEdges {
  constructor() {
    const area = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    inject(DestroyRef).onDestroy(watchScrollEdges(area));
  }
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
