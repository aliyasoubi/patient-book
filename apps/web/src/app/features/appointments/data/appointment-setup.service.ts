import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, finalize, tap } from 'rxjs';

import { environment } from '../../../../environments/environment';
import type { AppointmentSetup } from './appointment.model';

/** How many dentist colours there are (`--pb-dentist-1`… in styles.scss). */
const COLORS = 6;

/**
 * What the book is kept by: how many dental units the clinic has, and the
 * dentists visits are booked with. Read afresh whenever the book or the
 * booking form opens; the last answer serves until the new one comes. Until
 * the first, one unit is assumed, so nothing double-booked goes unsaid.
 */
@Injectable({ providedIn: 'root' })
export class AppointmentSetupService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/appointment-setup`;
  private readonly setup = signal<AppointmentSetup>({ units: 1, dentists: [] });

  readonly units = computed(() => this.setup().units);
  /** Every dentist, those switched off included: their old visits still name them. */
  readonly dentists = computed(() => this.setup().dentists);
  readonly activeDentists = computed(() => this.dentists().filter((d) => d.isActive));
  /** The first answer came, or never will: until then the book cannot say whose columns to draw. */
  readonly settled = signal(false);

  /** A dentist's place in the whole list, from 0; after everyone's, for nobody. */
  rankOf(id: string | null | undefined): number {
    const place = this.dentists().findIndex((d) => d.id === id);
    return place < 0 ? this.dentists().length : place;
  }

  /**
   * A dentist's own colour, as a CSS value; a quiet grey for nobody's. It goes
   * by their place in the list, which only ever grows at its end, so switching
   * someone off repaints no one.
   */
  colorOf(id: string | null | undefined): string {
    const rank = this.rankOf(id);
    return rank < this.dentists().length
      ? `var(--pb-dentist-${(rank % COLORS) + 1})`
      : 'var(--pb-neutral-500)';
  }

  load(): void {
    this.keep(this.http.get<AppointmentSetup>(this.base))
      .pipe(finalize(() => this.settled.set(true)))
      .subscribe({ error: () => undefined });
  }

  setUnits(units: number): Observable<AppointmentSetup> {
    return this.keep(this.http.patch<AppointmentSetup>(this.base, { units }));
  }

  addDentist(name: string): Observable<AppointmentSetup> {
    return this.keep(this.http.post<AppointmentSetup>(`${this.base}/dentists`, { name }));
  }

  updateDentist(
    id: string,
    changes: { name?: string; isActive?: boolean },
  ): Observable<AppointmentSetup> {
    return this.keep(this.http.patch<AppointmentSetup>(`${this.base}/dentists/${id}`, changes));
  }

  private keep(request: Observable<AppointmentSetup>): Observable<AppointmentSetup> {
    return request.pipe(tap((setup) => this.setup.set(setup)));
  }
}
