import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { QUIET } from '../../../core/interceptors/error.interceptor';
import { environment } from '../../../../environments/environment';
import type {
  Appointment,
  AppointmentInput,
  AppointmentLinks,
  AppointmentRange,
  AppointmentStatus,
  VisitTreatmentInput,
} from './appointment.model';

/**
 * The appointment book. A booking for a lab fitting or a follow-up keeps that
 * record's booked day in step on the server, so the lab board and the
 * follow-up list need only reload after a write here. Every change sends the
 * version it was made from and is refused (`ERR_APPOINTMENT_MODIFIED`) if
 * someone else changed the booking first.
 */
@Injectable({ providedIn: 'root' })
export class AppointmentService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/appointments`;

  /** The book from `from` to `to`, Jalali days, both included; `quiet` for one read in the background. */
  range(from: string, to: string, quiet = false): Observable<AppointmentRange> {
    return this.http.get<AppointmentRange>(this.base, {
      params: { from, to },
      context: new HttpContext().set(QUIET, quiet),
    });
  }

  get(id: string): Observable<Appointment> {
    return this.http.get<Appointment>(`${this.base}/${id}`);
  }

  forPatient(patientId: string): Observable<Appointment[]> {
    return this.http.get<Appointment[]>(`${this.base}/patients/${patientId}`);
  }

  links(patientId: string): Observable<AppointmentLinks> {
    return this.http.get<AppointmentLinks>(`${this.base}/patients/${patientId}/links`);
  }

  create(body: AppointmentInput): Observable<Appointment> {
    return this.http.post<Appointment>(this.base, body);
  }

  update(
    id: string,
    body: Partial<AppointmentInput> & { expectedVersion: number },
  ): Observable<Appointment> {
    return this.http.patch<Appointment>(`${this.base}/${id}`, body);
  }

  setStatus(id: string, status: AppointmentStatus, expectedVersion: number): Observable<Appointment> {
    return this.http.post<Appointment>(`${this.base}/${id}/status`, { status, expectedVersion });
  }

  /** Work done at a visit the patient came to; answers with the visit as it now is. */
  addTreatment(id: string, body: VisitTreatmentInput): Observable<Appointment> {
    return this.http.post<Appointment>(`${this.base}/${id}/treatments`, body);
  }

  removeTreatment(id: string, treatmentId: string): Observable<Appointment> {
    return this.http.delete<Appointment>(`${this.base}/${id}/treatments/${treatmentId}`);
  }

  /** The undo of a booking just made: gone, as if never made. */
  remove(id: string, expectedVersion: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/${id}`, {
      params: { expectedVersion: String(expectedVersion) },
    });
  }
}
