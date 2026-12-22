import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '../../../environments/environment';
import type {
  ClinicLetterhead,
  InsuranceLetterKind,
  InsuranceLetterLine,
  InsuranceLetterTemplate,
  PatientInsuranceLetter,
} from '../models/common.model';

/** What an insurance letter draft is made of. */
export interface InsuranceLetterTemplateInput {
  kind: InsuranceLetterKind;
  title: string;
  body: string;
  categories: string[];
  services: string[];
}

/** An insurance letter as it is issued. */
export interface InsuranceLetterInput {
  title: string;
  insurer: string | null;
  /** Typed at the desk; the file's own, where it has one, is what prints. */
  nationalId: string | null;
  serviceDate: string | null;
  body: string;
  lines: InsuranceLetterLine[];
}

/**
 * The clinic's insurance letter drafts, and the letters issued for each
 * patient. An issued one is a copy of what went on paper: changing a draft
 * never rewrites it.
 */
@Injectable({ providedIn: 'root' })
export class InsuranceLettersService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiUrl}/insurance-letters`;

  templates(): Observable<InsuranceLetterTemplate[]> {
    return this.http.get<InsuranceLetterTemplate[]>(`${this.url}/templates`);
  }

  createTemplate(body: InsuranceLetterTemplateInput): Observable<InsuranceLetterTemplate> {
    return this.http.post<InsuranceLetterTemplate>(`${this.url}/templates`, body);
  }

  updateTemplate(
    id: string,
    body: InsuranceLetterTemplateInput & { expectedVersion: number },
  ): Observable<InsuranceLetterTemplate> {
    return this.http.patch<InsuranceLetterTemplate>(`${this.url}/templates/${id}`, body);
  }

  removeTemplate(id: string): Observable<void> {
    return this.http.delete<void>(`${this.url}/templates/${id}`);
  }

  /** The letters issued for a patient, newest first. */
  forPatient(patientId: string): Observable<PatientInsuranceLetter[]> {
    return this.http.get<PatientInsuranceLetter[]>(`${this.url}/patients/${patientId}`);
  }

  /** One issued letter, to print again. */
  issued(id: string): Observable<PatientInsuranceLetter> {
    return this.http.get<PatientInsuranceLetter>(`${this.url}/issued/${id}`);
  }

  letterhead(): Observable<ClinicLetterhead> {
    return this.http.get<ClinicLetterhead>(`${this.url}/letterhead`);
  }

  updateLetterhead(
    body: Omit<ClinicLetterhead, 'version'> & { expectedVersion: number },
  ): Observable<ClinicLetterhead> {
    return this.http.patch<ClinicLetterhead>(`${this.url}/letterhead`, body);
  }

  /** Record a letter as it is printed. */
  issue(patientId: string, body: InsuranceLetterInput): Observable<PatientInsuranceLetter> {
    return this.http.post<PatientInsuranceLetter>(`${this.url}/patients/${patientId}`, body);
  }
}
