import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';

import { environment } from '../../../../environments/environment';
import type {
  SmsFailure,
  SmsMessage,
  SmsOptOut,
  SmsRecalls,
  SmsReminders,
  SmsSendResult,
  SmsSettingsInput,
  SmsSetup,
} from './sms.model';

/** Text messages to patients. The server decides who is still due, so none is sent twice. */
@Injectable({ providedIn: 'root' })
export class SmsService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/sms`;

  setup(): Observable<SmsSetup> {
    return this.http.get<SmsSetup>(`${this.base}/setup`);
  }

  /** `check` is why the token could not be tried, when it could not. */
  saveSettings(body: SmsSettingsInput): Observable<SmsSetup & { check: SmsFailure | null }> {
    return this.http.put<SmsSetup & { check: SmsFailure | null }>(`${this.base}/settings`, body);
  }

  saveTemplate(id: string, body: string): Observable<SmsSetup> {
    return this.http.patch<SmsSetup>(`${this.base}/templates/${id}`, { body });
  }

  reminders(inDays: number): Observable<SmsReminders> {
    return this.http.get<SmsReminders>(`${this.base}/reminders`, { params: { inDays } });
  }

  sendReminders(ids: string[]): Observable<SmsSendResult> {
    return this.http.post<SmsSendResult>(`${this.base}/reminders`, { ids });
  }

  recalls(months: number, templateId: string): Observable<SmsRecalls> {
    return this.http.get<SmsRecalls>(`${this.base}/recalls`, { params: { months, templateId } });
  }

  sendRecalls(ids: string[], months: number, templateId: string): Observable<SmsSendResult> {
    return this.http.post<SmsSendResult>(`${this.base}/recalls`, { ids, months, templateId });
  }

  messages(): Observable<SmsMessage[]> {
    return this.http.get<SmsMessage[]>(`${this.base}/messages`);
  }

  optOuts(): Observable<SmsOptOut[]> {
    return this.http.get<SmsOptOut[]>(`${this.base}/opt-outs`);
  }

  /** No more invitations to this patient's number. */
  optOut(patientId: string): Observable<void> {
    return this.http.post<void>(`${this.base}/opt-outs`, { patientId });
  }

  optIn(mobile: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/opt-outs/${mobile}`);
  }
}
