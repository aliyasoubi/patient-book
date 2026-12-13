import { Injectable, afterEveryRender, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRouteSnapshot, ResolveEnd, Router } from '@angular/router';
import { filter } from 'rxjs';

/** How much faster a page already seen comes in. */
const REVISIT_PACE = 3;

/** How long after opening a page its arrivals still count as its entrance: rows land when the data does. */
const ENTRANCE_WINDOW_MS = 2500;

/**
 * A page opened before in this session comes in quickly. The first visit
 * plays its entrance whole: the blocks rising, the rows one after another,
 * the counts counting up. Later visits play the same entrance three times as
 * fast and show the counts as they are, so the desk, opening the same lists
 * all day, is not kept waiting.
 *
 * A page is its route, not its address: every patient's file is one page,
 * and a new search on a page is not a new visit. The shell provides this, so
 * signing out starts the next session afresh.
 */
@Injectable()
export class PageEntrance {
  private readonly seen = new Set<string>();
  private current: string | null = null;
  private host: HTMLElement | null = null;
  private quickUntil = 0;

  private readonly _revisit = signal(false);
  /** Whether the page being shown was opened before in this session. */
  readonly revisit = this._revisit.asReadonly();

  constructor() {
    inject(Router)
      .events.pipe(
        filter((event) => event instanceof ResolveEnd),
        takeUntilDestroyed(),
      )
      .subscribe(({ state }) => {
        const page = pageOf(state.root);
        if (page === this.current) return;
        this.current = page;
        const again = this.seen.has(page);
        this.seen.add(page);
        this._revisit.set(again);
        this.quickUntil = again ? performance.now() + ENTRANCE_WINDOW_MS : 0;
      });

    // After each render, so rows that arrive with the data are caught too,
    // while they still wait out their stagger.
    afterEveryRender(() => this.quicken());
  }

  /** Called by the shell once, with the element the pages are drawn in. */
  attach(host: HTMLElement | null): void {
    this.host = host;
  }

  private quicken(): void {
    if (!this.host || performance.now() > this.quickUntil) return;
    for (const animation of this.host.getAnimations({ subtree: true })) {
      if (animation.playbackRate === 1 && isEntrance(animation)) {
        animation.playbackRate = REVISIT_PACE;
      }
    }
  }
}

/**
 * An entrance is a CSS animation that plays a set number of times: a block
 * rising, a row sliding in, a calendar day popping. That leaves out a loading
 * shimmer or a pulse, which repeat, and a hover, which is a transition.
 */
function isEntrance(animation: Animation): boolean {
  if (typeof CSSAnimation === 'undefined' || !(animation instanceof CSSAnimation)) return false;
  const iterations = animation.effect?.getTiming().iterations;
  return iterations !== undefined && iterations !== Infinity;
}

/** The route's pattern, e.g. `patients/:id`. */
function pageOf(root: ActivatedRouteSnapshot): string {
  const parts: string[] = [];
  for (let route: ActivatedRouteSnapshot | null = root; route; route = route.firstChild) {
    if (route.routeConfig?.path) parts.push(route.routeConfig.path);
  }
  return parts.join('/');
}
