import { Injectable, effect, signal } from '@angular/core';

export type ThemeMode = 'system' | 'light' | 'dark';

/** The 10 of 60/30/10: the brand orange, or one of two calmer hues. */
export type Accent = 'orange' | 'sage' | 'dusk';
const ACCENTS: readonly Accent[] = ['orange', 'sage', 'dusk'];
const ACCENT_KEY = 'pb.accent';

/**
 * The key the choice has always been kept under: a light or dark picked in
 * Settings before the redesign is still the one shown after it.
 */
const STORAGE_KEY = 'pb.theme';

/**
 * Theme preference. `system` emits no attribute at all, so the stylesheet's
 * `color-scheme: light dark` lets the OS decide; light or dark stamps
 * `data-theme` on the root element to override it. Unset, it follows the
 * device.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly _mode = signal<ThemeMode>(this.read());
  readonly mode = this._mode.asReadonly();
  private readonly _accent = signal<Accent>(this.readAccent());
  readonly accent = this._accent.asReadonly();

  constructor() {
    effect(() => {
      const mode = this._mode();
      const root = document.documentElement;
      if (mode === 'system') root.removeAttribute('data-theme');
      else root.setAttribute('data-theme', mode);
      localStorage.setItem(STORAGE_KEY, mode);
    });
    effect(() => {
      const accent = this._accent();
      applyAccent(accent);
      localStorage.setItem(ACCENT_KEY, accent);
    });
  }

  /**
   * The new accent cross-fades over the whole window, where the browser can
   * do it, rather than every button flipping colour on its own clock.
   */
  setAccent(accent: Accent): void {
    if (accent === this._accent()) return;
    const quiet = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (quiet || !document.startViewTransition) {
      this._accent.set(accent);
      return;
    }
    // The attribute is set here too: the effect would run after the
    // browser has taken its "after" picture.
    document.startViewTransition(() => {
      this._accent.set(accent);
      applyAccent(accent);
    });
  }

  set(mode: ThemeMode): void {
    this._mode.set(mode);
  }

  private readAccent(): Accent {
    const stored = localStorage.getItem(ACCENT_KEY) as Accent | null;
    return stored && ACCENTS.includes(stored) ? stored : 'orange';
  }

  private read(): ThemeMode {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === 'light' || stored === 'dark' ? stored : 'system';
  }
}

/** Orange is the default and needs no attribute; the other two override it. */
function applyAccent(accent: Accent): void {
  const root = document.documentElement;
  if (accent === 'orange') root.removeAttribute('data-accent');
  else root.setAttribute('data-accent', accent);
}
