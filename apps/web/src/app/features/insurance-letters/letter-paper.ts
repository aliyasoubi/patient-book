import { Injectable, effect, signal } from '@angular/core';

import type { PaperSize } from '../../shared/paper';

/** What this computer's printer holds, not patient data — so `localStorage` is fine here. */
const STORAGE_KEY = 'pb-letter-paper';

/**
 * The paper letters go out on from this computer, remembered between them:
 * its size, and whether the letterhead is drawn or already printed on it.
 */
@Injectable({ providedIn: 'root' })
export class LetterPaper {
  readonly size = signal<PaperSize>('a5');
  readonly drawn = signal(false);

  constructor() {
    try {
      const [size, head] = (localStorage.getItem(STORAGE_KEY) ?? '').split(' ');
      if (size === 'a4' || size === 'a5') this.size.set(size);
      this.drawn.set(head === 'drawn');
    } catch {
      // Storage blocked: the defaults, the clinic's own A5 letterhead.
    }
    effect(() => {
      const value = `${this.size()} ${this.drawn() ? 'drawn' : 'paper'}`;
      try {
        localStorage.setItem(STORAGE_KEY, value);
      } catch {
        // Not remembered, that is all.
      }
    });
  }

  /** The clinic's printed letterhead is A5, so A4 is plain paper until said otherwise. */
  setSize(size: PaperSize): void {
    this.size.set(size);
    this.drawn.set(size === 'a4');
  }
}
