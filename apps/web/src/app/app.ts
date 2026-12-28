import { DOCUMENT } from '@angular/common';
import { Component, DestroyRef, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';

import { PbToastHost } from './shared/ui/toast/toast-host';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, PbToastHost],
  template: '<router-outlet /><pb-toast-host />',
  styles: ':host { display: block; height: 100%; }',
})
export class App {
  constructor() {
    const doc = inject(DOCUMENT);
    const fades = new WeakMap<Element, Animation>();
    // Scroll doesn't bubble. Capture also covers overlays outside the app root.
    const reveal = (event: Event) => {
      const target = event.target === doc ? doc.scrollingElement : event.target;
      if (!(target instanceof Element) || !target.animate) return;

      const current = fades.get(target);
      if (current && current.playState !== 'finished') {
        if (Number(current.currentTime) > 100) current.currentTime = 100;
        return;
      }

      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      // Animate the host variable because native scrollbar thumbs don't support transitions.
      fades.set(target, target.animate([
        { '--pb-thumb-alpha': reduced ? '18%' : '0%', easing: 'ease-out' },
        { '--pb-thumb-alpha': '18%', offset: 0.08 },
        { '--pb-thumb-alpha': '18%', offset: 0.76, easing: 'ease-in-out' },
        { '--pb-thumb-alpha': reduced ? '18%' : '0%' },
      ], 1250));
    };
    doc.addEventListener('scroll', reveal, { capture: true, passive: true });
    inject(DestroyRef).onDestroy(() => doc.removeEventListener('scroll', reveal, true));
  }
}
