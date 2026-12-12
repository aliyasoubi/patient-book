import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '../../../environments/environment';
import type {
  PatientPrescription,
  PrescriptionLine,
  PrescriptionTemplate,
} from '../models/common.model';

/** What a prescription is made of, ready-made or printed. */
export interface PrescriptionInput {
  title: string;
  lines: PrescriptionLine[];
}

/**
 * The clinic's ready-made prescriptions, and the ones printed for each
 * patient. A printed one is a copy of what went on paper: changing a
 * ready-made one never rewrites it.
 */
@Injectable({ providedIn: 'root' })
export class PrescriptionsService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiUrl}/prescriptions`;

  templates(): Observable<PrescriptionTemplate[]> {
    return this.http.get<PrescriptionTemplate[]>(`${this.url}/templates`);
  }

  createTemplate(body: PrescriptionInput): Observable<PrescriptionTemplate> {
    return this.http.post<PrescriptionTemplate>(`${this.url}/templates`, body);
  }

  updateTemplate(
    id: string,
    body: PrescriptionInput & { expectedVersion: number },
  ): Observable<PrescriptionTemplate> {
    return this.http.patch<PrescriptionTemplate>(`${this.url}/templates/${id}`, body);
  }

  removeTemplate(id: string): Observable<void> {
    return this.http.delete<void>(`${this.url}/templates/${id}`);
  }

  /** What was printed for a patient, newest first. */
  forPatient(patientId: string): Observable<PatientPrescription[]> {
    return this.http.get<PatientPrescription[]>(`${this.url}/patients/${patientId}`);
  }

  /** Record a prescription as it is printed. */
  issue(patientId: string, body: PrescriptionInput): Observable<PatientPrescription> {
    return this.http.post<PatientPrescription>(`${this.url}/patients/${patientId}`, body);
  }
}
