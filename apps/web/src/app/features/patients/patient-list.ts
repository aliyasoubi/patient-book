import {
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Params, Router, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import type { PageEvent } from '@angular/material/paginator';
import { MatSortModule, Sort, SortDirection } from '@angular/material/sort';
import { MatTableModule } from '@angular/material/table';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  catchError,
  debounceTime,
  distinctUntilChanged,
  EMPTY,
  map,
  of,
  Subject,
  switchMap,
  tap,
} from 'rxjs';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { PatientsService, PatientQuery } from './data/patients.service';
import { PatientListContext } from './patient-list-context';
import { AuthService } from '../../core/services/auth.service';
import { PageScroll } from '../../core/services/page-scroll.service';
import { JalaliPipe } from '../../shared/pipes/jalali.pipe';
import { formatPersianCount, PersianNumberPipe } from '../../shared/pipes/persian-number.pipe';
import { TreatmentChips } from '../../shared/components/treatment-chips';
import { EmptyState } from '../../shared/components/empty-state';
import { LoadError } from '../../shared/components/load-error';
import {
  EDUCATION_LEVELS,
  GENDERS,
  educationLabel,
  genderIcon,
  genderLabel,
  referralKindIcon,
  treatmentIcon,
} from '../../shared/labels';
import {
  PbFilterButton,
  PbAvatar,
  PbBanner,
  PbButton,
  PbFilterChips,
  PbIconButton,
  PbPage,
  PbPageHeader,
  PbPaginator,
  PbListToolbar,
  PbSearchField,
  PbSelectField,
  PbSurface,
} from '../../shared/ui';
import { answerFromTop, toListTop } from '../../shared/ui/scroll-edges';
import type { FilterChipOption, SelectOption } from '../../shared/ui';
import type { Patient, ReferralSource, TreatmentType } from './data/patient.model';
import type { EducationLevel, Gender } from '../../core/models/common.model';
import { PhonePipe } from '../../shared/pipes/phone.pipe';
import { AgoPipe } from '../../shared/pipes/ago.pipe';
import { PbIcon } from '../../shared/ui/icon/icon';

/**
 * File number, newest first — matches the registry and surgery lists'
 * default ordering, and is what staff scan for first: the newest chart.
 */
interface SortState {
  by: string;
  dir: 'ASC' | 'DESC';
}

const DEFAULT_SORT: SortState = { by: 'fileNo', dir: 'DESC' };
const SORT_ANIMATION = 'patient-sort';

/** The columns with a sort header; anything else in a URL is ignored. */
/** Placeholder rows for a first load: as many as a page usually shows above the fold. */
const SKELETON_ROWS = Array.from({ length: 8 }, (_, n) => ({
  id: `skeleton-${n}`,
  n: n % 4,
  skeleton: true,
}));

const SORT_COLUMNS = ['fileNo', 'lastName', 'birthDate', 'lastVisitAt'];

const DEFAULT_PAGE_SIZE = 25;
const PAGE_SIZES = [10, DEFAULT_PAGE_SIZE, 50, 100];

/**
 * Cards below this width of the list itself, not of the viewport: the rail
 * takes 264px of a desktop window, and a seven-column table squeezed into
 * what is left scrolls sideways.
 */
const CARD_LAYOUT_BELOW = 880;

/** `inactiveMonths` filter choices. Kept as strings — see PbSelectField. */
const INACTIVE_MONTHS_OPTIONS: SelectOption[] = [
  { value: '6', label: 'filter.inactive6m', translate: true },
  { value: '12', label: 'filter.inactive1y', translate: true },
  { value: '24', label: 'filter.inactive2y', translate: true },
  { value: '36', label: 'filter.inactive3y', translate: true },
];

interface Filters {
  gender: Gender | '';
  education: EducationLevel | '';
  treatments: string[];
  hasIssues: boolean;
  hasMedicalHistory: boolean;
  inactiveMonths: number | null;
  /** Only reachable from a statistics-page link; there is no picker in the panel. */
  referralSourceId: string | null;
  includeArchived: boolean;
}

const EMPTY_FILTERS: Filters = {
  gender: '',
  education: '',
  treatments: [],
  hasIssues: false,
  hasMedicalHistory: false,
  inactiveMonths: null,
  referralSourceId: null,
  includeArchived: false,
};

/** The yes/no filters: chips in the panel, and above the list while on. */
const FLAGS = ['hasIssues', 'hasMedicalHistory', 'includeArchived'] as const;

/**
 * Everything that decides what the register shows. All of it lives in the
 * query string, with defaults left out so a plain `/patients` stays plain:
 * a dashboard tile can link straight to "needs review", staff can share a
 * search, and coming back from a patient's page — by the browser's Back or
 * the page's own — lands on the same page of the same sort, not page one.
 */
interface ListState {
  q: string;
  page: number;
  limit: number;
  sort: SortState;
  /** A column the user clicked; without one a search is ranked by relevance. */
  sortChosen: boolean;
  filters: Filters;
}

function positiveInt(value: string | null): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function oneOf<T extends string>(value: string | null, allowed: readonly T[]): T | null {
  return allowed.includes(value as T) ? (value as T) : null;
}

function readUrlState(params: ParamMap): ListState {
  const by = oneOf(params.get('sort'), SORT_COLUMNS);
  const dir = oneOf(params.get('dir'), ['asc', 'desc']);
  const chosen = by !== null && dir !== null;
  return {
    q: params.get('q')?.trim() ?? '',
    page: positiveInt(params.get('page')) ?? 1,
    limit: oneOf(params.get('limit'), PAGE_SIZES.map(String))
      ? Number(params.get('limit'))
      : DEFAULT_PAGE_SIZE,
    sort: chosen ? { by, dir: dir === 'asc' ? 'ASC' : 'DESC' } : DEFAULT_SORT,
    sortChosen: chosen,
    filters: {
      gender: oneOf(params.get('gender'), GENDERS) ?? '',
      education: oneOf(params.get('education'), EDUCATION_LEVELS) ?? '',
      treatments: params.get('treatments')?.split(',').filter(Boolean) ?? [],
      hasIssues: params.get('hasIssues') === 'true',
      hasMedicalHistory: params.get('hasMedicalHistory') === 'true',
      inactiveMonths: positiveInt(params.get('inactiveMonths')),
      referralSourceId: params.get('referralSourceId') || null,
      includeArchived: params.get('includeArchived') === 'true',
    },
  };
}

/** The inverse of {@link readUrlState}; `null` drops a parameter from the URL. */
function urlParams(state: ListState): Params {
  const f = state.filters;
  return {
    q: state.q || null,
    page: state.page > 1 ? state.page : null,
    limit: state.limit !== DEFAULT_PAGE_SIZE ? state.limit : null,
    sort: state.sortChosen ? state.sort.by : null,
    dir: state.sortChosen ? state.sort.dir.toLowerCase() : null,
    gender: f.gender || null,
    education: f.education || null,
    treatments: f.treatments.length ? f.treatments.join(',') : null,
    hasIssues: f.hasIssues ? 'true' : null,
    hasMedicalHistory: f.hasMedicalHistory ? 'true' : null,
    inactiveMonths: f.inactiveMonths,
    referralSourceId: f.referralSourceId,
    includeArchived: f.includeArchived ? 'true' : null,
  };
}

function sameFilters(a: Filters, b: Filters): boolean {
  return (
    a.gender === b.gender &&
    a.education === b.education &&
    a.treatments.length === b.treatments.length &&
    a.treatments.every((code, i) => code === b.treatments[i]) &&
    a.hasIssues === b.hasIssues &&
    a.hasMedicalHistory === b.hasMedicalHistory &&
    a.inactiveMonths === b.inactiveMonths &&
    a.referralSourceId === b.referralSourceId &&
    a.includeArchived === b.includeArchived
  );
}

@Component({
  selector: 'pb-patient-list',
  standalone: true,
  imports: [
    PbFilterButton,
    PhonePipe,
    AgoPipe,
    PbIcon,
    ReactiveFormsModule,
    RouterLink,
    MatTableModule,
    MatSortModule,
    MatMenuModule,
    MatTooltipModule,
    JalaliPipe,
    PersianNumberPipe,
    TreatmentChips,
    EmptyState,
    LoadError,
    PbListToolbar,
    PbSearchField,
    PbSelectField,
    PbButton,
    PbAvatar,
    PbPageHeader,
    PbPage,
    PbBanner,
    PbPaginator,
    PbFilterChips,
    PbIconButton,
    PbSurface,
    MatIconModule,
    TranslatePipe,
  ],
  templateUrl: './patient-list.html',
  styleUrl: './patient-list.scss',
  host: { '[class.is-compact]': 'isCompact()' },
})
export class PatientList {
  private readonly service = inject(PatientsService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly context = inject(PatientListContext);
  private readonly pageScroll = inject(PageScroll);
  private readonly i18n = inject(TranslateService);
  protected readonly auth = inject(AuthService);

  protected readonly genderFilterOptions: SelectOption[] = GENDERS.map((g) => ({
    value: g,
    label: genderLabel(g),
    translate: true,
  }));
  protected readonly educationFilterOptions: SelectOption[] = EDUCATION_LEVELS.map((level) => ({
    value: level,
    label: educationLabel(level),
    translate: true,
  }));
  protected readonly inactiveMonthsOptions = INACTIVE_MONTHS_OPTIONS;

  /** The list's own width, from a ResizeObserver; null until the first measurement. */
  private readonly width = signal<number | null>(null);

  /** Card layout when the list is too narrow for the table — see {@link CARD_LAYOUT_BELOW}. */
  protected readonly isCompact = computed(
    () => (this.width() ?? window.innerWidth) < CARD_LAYOUT_BELOW,
  );

  /** The scroll container for desktop rows or compact cards. */
  private readonly tableWrap = viewChild<ElementRef<HTMLElement>>('tableWrap');
  /** Kept by a passive listener — see {@link PageScroll} for why not read on destroy. */
  private tableScrollTop = 0;

  // Seeded from the URL so the first fetch already carries a linked-in search
  // or filter; the subscription in the constructor keeps them in step after.
  private readonly initial = readUrlState(this.route.snapshot.queryParamMap);

  protected readonly searchControl = new FormControl(this.initial.q, { nonNullable: true });

  protected readonly page = signal(this.initial.page);
  protected readonly limit = signal(this.initial.limit);
  protected readonly sort = signal<SortState>(this.initial.sort);
  /**
   * Whether the column above came from a header click. A search is ranked by
   * relevance until then; a column the user picked stays in force through it.
   */
  private readonly sortChosen = signal(this.initial.sortChosen);
  protected readonly filters = signal<Filters>(this.initial.filters);
  protected readonly filtersOpen = signal(false);

  protected readonly loading = signal(false);
  /** The most recent request failed; whatever rows are shown are stale. */
  protected readonly failed = signal(false);
  protected readonly patients = signal<Patient[]>([]);
  /**
   * The table's rows: the patients, or — on a first load, before there are
   * any — placeholder rows drawn by the same columns, so the skeleton is the
   * table itself and the answer lands in its place.
   */
  protected readonly tableRows = computed<Patient[]>(() =>
    this.loading() && this.patients().length === 0
      ? (SKELETON_ROWS as unknown as Patient[])
      : this.patients(),
  );

  protected isSkel(row: unknown): boolean {
    return (row as { skeleton?: boolean }).skeleton === true;
  }
  protected readonly total = signal(0);
  /**
   * Stays up during a refetch, like the rows it counts: the previous result
   * is still on screen under the progress bar, and dropping the label would
   * shift the header for the length of the request.
   */
  protected readonly countLabel = computed(() => {
    const total = this.total();
    if (total === 0) return null;
    this.i18n.currentLang();
    const count = formatPersianCount(total);
    return this.i18n.instant('count.records', { count });
  });
  protected readonly treatmentTypes = signal<TreatmentType[]>([]);
  protected readonly treatmentFilterOptions = computed<FilterChipOption[]>(() =>
    this.treatmentTypes().map((t) => ({
      value: t.code,
      label: t.nameFa,
      icon: treatmentIcon(t.icon),
    })),
  );

  /**
   * Debounced so typing does not fire a request per keystroke. A new search
   * starts from page 1: results for "Ali" on page 3 say nothing about page 3
   * of "Alireza", and can be empty while matches exist.
   */
  protected readonly debouncedQuery = toSignal(
    this.searchControl.valueChanges.pipe(
      debounceTime(300),
      map((v) => v.trim()),
      distinctUntilChanged(),
      tap(() => this.page.set(1)),
    ),
    { initialValue: this.searchControl.value.trim() },
  );

  /** What the header arrows show: nothing while a search is ranked by relevance. */
  protected readonly headerSort = computed<{ active: string; direction: SortDirection }>(() => {
    if (this.debouncedQuery() && !this.sortChosen()) return { active: '', direction: '' };
    const sort = this.sort();
    // The header names the patient's age, while the API orders by birth date.
    const ascending = sort.by === 'birthDate' ? sort.dir === 'DESC' : sort.dir === 'ASC';
    return { active: sort.by, direction: ascending ? 'asc' : 'desc' };
  });

  /**
   * The referral chip needs a name; the id in the URL means nothing to staff.
   * There is no lookup-by-id endpoint, but the list is a clinic's handful of
   * sources, and `switchMap` drops a lookup the filter has since moved past.
   */
  protected readonly referralSource = toSignal(
    toObservable(computed(() => this.filters().referralSourceId)).pipe(
      switchMap((id) =>
        id
          ? this.service.referralSources().pipe(
              map((all) => all.find((r) => r.id === id) ?? null),
              catchError(() => of<ReferralSource | null>(null)),
            )
          : of<ReferralSource | null>(null),
      ),
    ),
    { initialValue: null as ReferralSource | null },
  );

  /**
   * Only a statistics-page link can set the referral filter, and nothing in the
   * panel would otherwise show why the register is suddenly short — so it
   * stands on its own as a selected chip; deselecting it clears the filter.
   */
  protected readonly referralFilterOption = computed<FilterChipOption[]>(() => {
    this.i18n.currentLang();
    const source = this.referralSource();
    return [
      {
        value: 'referral',
        label: this.i18n.instant('patients.referralFilter', { name: source?.name ?? '…' }),
        icon: source ? referralKindIcon(source.kind) : 'share',
      },
    ];
  });
  protected readonly referralSelected: readonly string[] = ['referral'];

  /** The yes/no questions: chips in the panel, and above the list while on. */
  protected readonly flagFilterOptions: FilterChipOption[] = [
    { value: 'hasIssues', label: 'patients.needsReview', icon: 'error', translate: true },
    {
      value: 'hasMedicalHistory',
      label: 'patients.hasMedicalHistory',
      icon: 'medical_information',
      translate: true,
    },
    {
      value: 'includeArchived',
      label: 'patients.includeArchived',
      icon: 'inventory_2',
      translate: true,
    },
  ];

  protected readonly flagsSelected = computed(() => {
    const f = this.filters();
    return FLAGS.filter((flag) => f[flag]);
  });

  /** The ones that are on, for the chip row above the list. */
  protected readonly activeFlagOptions = computed(() => {
    const on = new Set<string>(this.flagsSelected());
    return this.flagFilterOptions.filter((option) => on.has(option.value));
  });

  /**
   * All three at once: one chip toggled is one new set of filters, one fetch.
   * From the row above the list only the ones that are on are offered, so a
   * flag missing from `selected` is one turned off — or one already off.
   */
  protected setFlags(selected: string[]): void {
    const on = new Set(selected);
    this.filters.update((f) => ({
      ...f,
      hasIssues: on.has('hasIssues'),
      hasMedicalHistory: on.has('hasMedicalHistory'),
      includeArchived: on.has('includeArchived'),
    }));
    this.page.set(1);
  }

  protected readonly columns = computed(() => [
    'fileNo',
    'name',
    'contact',
    'age',
    'treatments',
    'lastVisit',
    'actions',
  ]);

  /**
   * What the «فیلترها» button's badge counts: what is set inside its panel.
   * The referral filter has no place in the panel, only its own chip.
   */
  protected readonly panelFilterCount = computed(
    () => this.activeFilterCount() - (this.filters().referralSourceId ? 1 : 0),
  );

  protected readonly activeFilterCount = computed(() => {
    const f = this.filters();
    return (
      (f.gender ? 1 : 0) +
      (f.education ? 1 : 0) +
      f.treatments.length +
      (f.hasIssues ? 1 : 0) +
      (f.hasMedicalHistory ? 1 : 0) +
      (f.inactiveMonths ? 1 : 0) +
      (f.referralSourceId ? 1 : 0) +
      (f.includeArchived ? 1 : 0)
    );
  });

  /**
   * One persistent subscription, fed by the effect below. `switchMap` cancels
   * the in-flight request when a newer query arrives, so a slow "Ali" request
   * can no longer resolve after a faster "Alireza" one and overwrite it.
   */
  private readonly fetchTrigger$ = new Subject<PatientQuery>();

  /** Bumped by {@link retry} to re-run the current query unchanged. */
  private readonly reloadTick = signal(0);

  constructor() {
    this.service.treatmentTypes().subscribe((types) => this.treatmentTypes.set(types));

    // The list's own width decides table or cards; the rail changes it
    // without the viewport moving, which a media query cannot see.
    const observer = new ResizeObserver(([entry]) => this.width.set(entry.contentRect.width));
    observer.observe(this.host.nativeElement);

    // Native and passive, not a template `(scroll)` binding: that would run
    // change detection on every scrolled frame of a 100-row table.
    effect((onCleanup) => {
      const wrap = this.tableWrap()?.nativeElement;
      if (!wrap) return;
      const onScroll = (): void => {
        this.tableScrollTop = wrap.scrollTop;
      };
      wrap.addEventListener('scroll', onScroll, { passive: true });
      onCleanup(() => wrap.removeEventListener('scroll', onScroll));
    });

    inject(DestroyRef).onDestroy(() => {
      observer.disconnect();
      const url = this.context.url();
      if (url) {
        this.context.leave({ url, page: this.pageScroll.top, table: this.tableScrollTop });
      }
    });

    let restored = false;
    let renderedSort: string | undefined;
    this.fetchTrigger$
      .pipe(
        switchMap((query) =>
          this.service.list(query).pipe(
            map((result) => ({
              result,
              sortKey: query.sortBy ? `${query.sortBy}:${query.sortDir}` : 'relevance',
            })),
            // Keep the previous rows on screen under a banner rather than
            // blanking the register: a blank list reads as "no patients".
            catchError(() => {
              this.loading.set(false);
              this.failed.set(true);
              return EMPTY;
            }),
          ),
        ),
        takeUntilDestroyed(),
      )
      .subscribe(({ result, sortKey }) => {
        const reordered = renderedSort !== undefined && renderedSort !== sortKey;
        if (reordered) this.animateSort();
        renderedSort = sortKey;
        this.patients.set(result.items);
        this.total.set(result.total);
        this.loading.set(false);
        // Back where it was left, once the rows exist to scroll to. The
        // router's own restoration fires before the fetch and moves the
        // window, which is not what scrolls here — see PageScroll.
        if (restored) return;
        restored = true;
        const position = this.context.positionFor(this.router.url);
        if (!position) return;
        afterNextRender(
          () => {
            this.pageScroll.scrollTo(position.page);
            const wrap = this.tableWrap()?.nativeElement;
            if (wrap) wrap.scrollTop = position.table;
          },
          { injector: this.injector },
        );
      });

    // URL → state. The snapshot seeded the initial values; this catches the
    // URL changing under a live component — the global search box submitting
    // while this page is already open, a dashboard link, the Back button.
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      const url = readUrlState(params);
      // Compare with the last *committed* search, not the box: the box may
      // hold keystrokes newer than the URL echo of our own last write.
      if (url.q !== this.debouncedQuery()) this.searchControl.setValue(url.q);
      if (!sameFilters(url.filters, this.filters())) this.filters.set(url.filters);
      if (
        url.sortChosen !== this.sortChosen() ||
        url.sort.by !== this.sort().by ||
        url.sort.dir !== this.sort().dir
      ) {
        this.sort.set(url.sort);
        this.sortChosen.set(url.sortChosen);
      }
      if (url.limit !== this.limit()) this.limit.set(url.limit);
      if (url.page !== this.page()) this.page.set(url.page);
    });

    answerFromTop(this.tableWrap, () => [this.debouncedQuery(), this.filters()]);

    // Any change to query, paging, sorting or filters refetches. Resetting to
    // page 1 happens in the handlers, not here, so paging itself does not loop.
    effect(() => {
      this.reloadTick();
      const query = this.buildQuery(
        this.debouncedQuery(),
        this.page(),
        this.limit(),
        this.sort(),
        this.sortChosen(),
        this.filters(),
      );
      untracked(() => {
        this.loading.set(true);
        this.failed.set(false);
        this.fetchTrigger$.next(query);
      });
    });

    // State → URL, so the browser Back button works and the search is
    // shareable between staff. Writing the same URL again is a no-op for the
    // router, which is what stops this and the subscription above looping.
    // `replaceUrl`: paging through the register is one history entry, not
    // one per page.
    effect(() => {
      const queryParams = urlParams({
        q: this.debouncedQuery(),
        page: this.page(),
        limit: this.limit(),
        sort: this.sort(),
        sortChosen: this.sortChosen(),
        filters: this.filters(),
      });
      untracked(() => {
        const tree = this.router.createUrlTree([], { relativeTo: this.route, queryParams });
        // What the address bar will show — recorded here rather than read
        // back from the router, whose URL is not yet this one during the
        // first activation and never re-emits for a write of the same URL.
        this.context.url.set(this.router.serializeUrl(tree));
        void this.router.navigateByUrl(tree, { replaceUrl: true });
      });
    });
  }

  private buildQuery(
    q: string,
    page: number,
    limit: number,
    sort: SortState,
    sortChosen: boolean,
    filters: Filters,
  ): PatientQuery {
    return {
      q: q || undefined,
      page,
      limit,
      // No column means the API ranks a search by relevance.
      sortBy: q && !sortChosen ? undefined : sort.by,
      sortDir: sort.dir,
      gender: filters.gender || undefined,
      education: filters.education || undefined,
      treatments: filters.treatments.length ? filters.treatments : undefined,
      hasIssues: filters.hasIssues || undefined,
      hasMedicalHistory: filters.hasMedicalHistory || undefined,
      inactiveMonths: filters.inactiveMonths ?? undefined,
      referralSourceId: filters.referralSourceId ?? undefined,
      includeArchived: filters.includeArchived || undefined,
    };
  }

  protected retry(): void {
    this.reloadTick.update((n) => n + 1);
  }

  protected onSortChange(event: Sort): void {
    if (!event.direction) {
      this.sort.set(DEFAULT_SORT);
      this.sortChosen.set(false);
    } else {
      const ascending =
        event.active === 'birthDate' ? event.direction === 'desc' : event.direction === 'asc';
      this.sort.set({ by: event.active, dir: ascending ? 'ASC' : 'DESC' });
      this.sortChosen.set(true);
    }
    this.page.set(1);
  }

  private animateSort(): void {
    const wrap = this.tableWrap()?.nativeElement;
    if (!wrap) return;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const rows = () => Array.from(wrap.querySelectorAll<HTMLElement>('[data-patient-id]'));
    const positions = new Map<string, number>();

    if (!reducedMotion.matches && wrap.scrollTop === 0) {
      for (const row of rows()) {
        positions.set(row.dataset['patientId']!, row.getBoundingClientRect().top);
      }
    }

    afterNextRender(
      () => {
        wrap.scrollTop = 0;
        const current = rows();
        for (const row of current) {
          row
            .getAnimations()
            .find((animation) => animation.id === SORT_ANIMATION)
            ?.cancel();
        }
        if (reducedMotion.matches) return;
        const bottom = wrap.getBoundingClientRect().bottom;
        const transitions: { row: HTMLElement; frames: Keyframe[] }[] = [];
        for (const row of current) {
          const top = row.getBoundingClientRect().top;
          if (top >= bottom) break;
          const previous = positions.get(row.dataset['patientId']!);
          const offset = previous === undefined ? null : previous - top;
          if (offset !== null && Math.abs(offset) < 1) continue;
          // Nearby rows glide into place. Rows from another page or much
          // farther down simply fade in, so they never fly across the table.
          if (offset !== null && Math.abs(offset) <= 80) {
            transitions.push({
              row,
              frames: [{ translate: `0 ${offset}px` }, { translate: '0 0' }],
            });
          } else {
            const opacity = Number(getComputedStyle(row).opacity);
            transitions.push({ row, frames: [{ opacity: opacity * 0.45 }, { opacity }] });
          }
        }
        for (const { row, frames } of transitions) {
          row.animate(frames, {
            id: SORT_ANIMATION,
            duration: 240,
            easing: 'cubic-bezier(0.35, 0, 0.25, 1)',
          });
        }
      },
      { injector: this.injector },
    );
  }

  protected onPage(event: PageEvent): void {
    const wrap = this.tableWrap()?.nativeElement;
    if (wrap) toListTop(wrap);
    this.page.set(event.pageIndex + 1);
    this.limit.set(event.pageSize);
  }

  protected updateFilter<K extends keyof Filters>(key: K, value: Filters[K]): void {
    this.filters.update((f) => ({ ...f, [key]: value }));
    this.page.set(1);
  }

  /** `PbSelectField` speaks strings; the inactive-months filter is a number. */
  protected readonly inactiveMonthsValue = computed(() => {
    const months = this.filters().inactiveMonths;
    return months ? String(months) : '';
  });

  protected updateInactiveMonths(value: string): void {
    this.updateFilter('inactiveMonths', value ? Number(value) : null);
  }

  protected clearFilters(): void {
    this.filters.set({ ...EMPTY_FILTERS });
    this.page.set(1);
  }

  protected clearSearch(): void {
    this.searchControl.setValue('');
  }

  protected issueTooltip(count: number): string {
    return this.i18n.instant('patients.issueCount', { count });
  }

  protected callLabel(name: string): string {
    return this.i18n.instant('action.callPerson', { name });
  }

  protected emptyHint(): string {
    return this.searchControl.value || this.activeFilterCount() > 0
      ? this.i18n.instant('patients.emptyHintFiltered')
      : this.i18n.instant('patients.emptyHintNone');
  }

  /**
   * Exposed as methods rather than maps because a `*matRowDef` local is `any`.
   */
  protected readonly genderLabel = genderLabel;
  protected readonly genderIcon = genderIcon;

  /** The letter on a patient's tile: the first of their name. */
  protected initialOf(name: string | null): string {
    return (name ?? '').trim().charAt(0);
  }

  /**
   * Bound to the table so a refetch that returns the same patients updates
   * the rows in place rather than tearing every one down and back up.
   */
  protected trackById(_index: number, item: { id: string }): string {
    return item.id;
  }
}
