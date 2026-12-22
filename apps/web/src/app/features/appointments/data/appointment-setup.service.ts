import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, tap } from 'rxjs';

import { environment } from '../../../../environments/environment';
import type { AppointmentSetup } from './appointment.model';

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

  load(): void {
    this.keep(this.http.get<AppointmentSetup>(this.base)).subscribe({ error: () => undefined });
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
