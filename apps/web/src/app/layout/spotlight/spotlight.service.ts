import { Injectable, signal } from '@angular/core';

/** A Mac, where Ctrl+Space switches the keyboard language before the page sees it. */
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * Opens and closes the spotlight search. Anything can ask — the sidebar's
 * search button, the toolbar's field, Ctrl+Space or Ctrl/⌘+K — and the shell
 * draws it once.
 */
@Injectable({ providedIn: 'root' })
export class SpotlightService {
  private readonly _open = signal(false);
  readonly isOpen = this._open.asReadonly();
  /** The shortcut to show, as i18n keys: ⌘K on a Mac, Ctrl+Space elsewhere. */
  readonly shortcutKey = IS_MAC ? 'keys.cmdK' : 'keys.ctrlSpace';
  readonly tooltipKey = IS_MAC ? 'globalSearch.openTooltipMac' : 'globalSearch.openTooltip';

  open(): void {
    this._open.set(true);
  }

  close(): void {
    this._open.set(false);
  }

  toggle(): void {
    this._open.update((open) => !open);
  }
}
