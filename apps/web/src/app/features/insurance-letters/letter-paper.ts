import { Injectable, effect, signal } from '@angular/core';

import { PAPER_MM, type PaperSize } from '../../shared/paper';

/** What this computer's printer holds, not patient data — so `localStorage` is fine here. */
const STORAGE_KEY = 'pb-letter-paper';

/**
 * The paper letters go out on from this computer, remembered between them:
 * its size, and whether the letterhead is drawn or already printed on it.
 */
@Injectable({ providedIn: 'root' })
export class LetterPaper {
  readonly size = signal<PaperSize>('a5-landscape');
  readonly drawn = signal(false);

  constructor() {
    try {
      const [size, head] = (localStorage.getItem(STORAGE_KEY) ?? '').split(' ');
      // The plain «a5» once kept here was never a choice of which way up: the default.
      if (size in PAPER_MM) this.size.set(size as PaperSize);
      this.drawn.set(head === 'drawn');
    } catch {
      // Storage blocked: the defaults, the clinic's own A5 letterhead, on its side.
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
    // Turning A5 the other way up changes nothing about its letterhead.
    if ((size === 'a4') !== (this.size() === 'a4')) this.drawn.set(size === 'a4');
    this.size.set(size);
  }
}
