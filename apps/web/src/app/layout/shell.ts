import { BreakpointObserver, Breakpoints } from '@angular/cdk/layout';
import {
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { MatMenuModule } from '@angular/material/menu';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatToolbarModule } from '@angular/material/toolbar';
import { filter, map, startWith } from 'rxjs';
import { TranslatePipe } from '@ngx-translate/core';

import { AuthService } from '../core/services/auth.service';
import { PageScroll } from '../core/services/page-scroll.service';
import { ThemeService } from '../core/services/theme.service';
import { GlobalSearch } from './global-search';
import { roleLabel } from '../shared/labels';
import type { UserRole } from '../core/models/common.model';
import { AppVersion } from '../core/version/app-version';
import { PbAvatar, PbButton, PbIconButton, PbLogo } from '../shared/ui';

export interface NavItem {
  path: string;
  label: string;
  icon: string;
  /** Shown in the mobile bottom bar; the rest live behind the menu. */
  primary: boolean;
  roles?: UserRole[];
}

/**
 * Stable translation keys are resolved by the template at runtime.
 */
function navItems(): NavItem[] {
  return [
    {
      path: '/dashboard',
      label: 'nav.dashboard',
      icon: 'dashboard',
      primary: true,
    },
    { path: '/patients', label: 'nav.patients', icon: 'groups', primary: true },
    {
      path: '/surgery',
      label: 'nav.surgery',
      icon: 'event_available',
      primary: true,
    },
    // Behind "more" on a phone: the bottom bar already holds four.
    {
      path: '/labs',
      label: 'nav.labs',
      icon: 'science',
      primary: false,
    },
    {
      path: '/implants',
      label: 'nav.implants',
      icon: 'deployed_code',
      primary: true,
    },
    {
      path: '/ortho',
      label: 'nav.ortho',
      icon: 'straighten',
      primary: false,
    },
    {
      path: '/inventory',
      label: 'nav.inventory',
      icon: 'inventory',
      primary: false,
    },
    // What the front desk quotes: services, and what is sold to take home.
    {
      path: '/tariffs',
      label: 'nav.tariffs',
      icon: 'request_quote',
      primary: false,
    },
    // The ready-made prescriptions: kept by the dentist, printed from a
    // patient's file, so the page itself is opened now and then.
    {
      path: '/prescriptions',
      label: 'nav.prescriptions',
      icon: 'medication',
      primary: false,
    },
    {
      path: '/insurance-letters',
      label: 'nav.insuranceLetters',
      icon: 'receipt_long',
      primary: false,
    },
    // The practice's numbers: looked at now and then, not worked from, so
    // it sits at the end with settings rather than among the registers.
    {
      path: '/stats',
      label: 'nav.stats',
      icon: 'bar_chart',
      primary: false,
    },
    {
      path: '/settings',
      label: 'nav.settings',
      icon: 'settings',
      primary: false,
    },
  ];
}

@Component({
  selector: 'pb-shell',
  standalone: true,
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    MatSidenavModule,
    MatToolbarModule,
    MatListModule,
    MatMenuModule,
    GlobalSearch,
    PbAvatar,
    PbLogo,
    MatIconModule,
    TranslatePipe,
    PbIconButton,
    PbButton,
  ],
  templateUrl: './shell.html',
  styleUrl: './shell.scss',
})
export class Shell {
  private readonly breakpoints = inject(BreakpointObserver);
  private readonly router = inject(Router);
  private readonly pageScroll = inject(PageScroll);
  protected readonly auth = inject(AuthService);
  protected readonly appVersion = inject(AppVersion);
  // Injected only to apply the stored preference on boot — its constructor is
  // what stamps the theme onto the document. The shell never reads it; display
  // mode is picked in settings, so there is exactly one place in the app that
  // changes how it looks.
  private readonly theme = inject(ThemeService);

  /**
   * Three layouts, not two: a phone gets a bottom bar, a tablet gets a
   * collapsible drawer, and a desktop gets a permanent rail. Driven off the CDK
   * so it tracks the same breakpoints the stylesheet does.
   */
  protected readonly isHandset = toSignal(
    this.breakpoints.observe([Breakpoints.Handset]).pipe(map((r) => r.matches)),
    { initialValue: false },
  );

  protected readonly isDesktop = toSignal(
    this.breakpoints.observe('(min-width: 1024px)').pipe(map((r) => r.matches)),
    { initialValue: true },
  );

  protected readonly drawerOpen = signal(false);

  /** The page on screen, without its query. */
  private readonly path = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => this.router.url.split(/[?#]/)[0]),
      startWith(this.router.url.split(/[?#]/)[0]),
    ),
    { initialValue: '' },
  );

  /**
   * The patient register carries a search of its own that does everything
   * the top bar's does and more, so there the top bar's folds to a button.
   * The registry and surgery lists search their own books, not patients, and
   * keep the full field. The list itself, at any query — not a patient's page
   * beneath it.
   */
  protected readonly onPatientList = computed(() => this.path() === '/patients');

  private readonly page = viewChild<ElementRef<HTMLElement>>('page');

  constructor() {
    effect(() => this.pageScroll.attach(this.page()?.nativeElement ?? null));

    // A new page opens at its top. The router's own reset moves the window,
    // which never scrolls here, so without this a page opened at the offset
    // the last one was left at. A new query on the same page — a search, a
    // filter — keeps its place; the patient list puts its saved offset back
    // after this, once its rows are in.
    effect(() => {
      this.path();
      untracked(() => this.pageScroll.scrollTo(0));
    });
  }

  protected readonly navItems = computed(() =>
    navItems().filter((item) => {
      if (!item.roles) return true;
      const role = this.auth.role();
      return role !== null && item.roles.includes(role);
    }),
  );

  protected readonly primaryNav = computed(() => this.navItems().filter((i) => i.primary));

  /**
   * On a phone, whether the page on screen is one of the sections behind
   * «more» — so the bar still marks where you are on the lab board, in the
   * stock or in settings, rather than nothing at all.
   */
  protected readonly moreActive = computed(() => {
    const path = this.path();
    return this.navItems().some(
      (item) => !item.primary && (path === item.path || path.startsWith(`${item.path}/`)),
    );
  });

  protected readonly roleLabel = computed(() => roleLabel(this.auth.role()));

  protected toggleDrawer(): void {
    this.drawerOpen.update((open) => !open);
  }

  protected closeDrawer(): void {
    this.drawerOpen.set(false);
  }

  protected logout(): void {
    this.auth.logout();
  }
}
