export type SmsProvider = 'kavenegar' | 'smsir';
export type SmsKind = 'reminder' | 'recall';
export type SmsStatus = 'sending' | 'sent' | 'failed' | 'unknown';

/** Why the provider did not take a message, or a token. */
export type SmsFailure =
  'credentials' | 'credit' | 'line' | 'text' | 'number' | 'unreachable' | 'no_answer' | 'rejected';

export interface SmsTemplate {
  id: string;
  kind: SmsKind;
  title: string;
  /** With its fields still open: «{نام}». */
  body: string;
}

export interface SmsSetup {
  /** Everything a message needs is there. */
  configured: boolean;
  provider: SmsProvider | null;
  line: string;
  /** Whether a token is kept; the token itself never comes back. */
  hasToken: boolean;
  clinicName: string;
  clinicPhone: string;
  templates: SmsTemplate[];
}

export interface SmsSettingsInput {
  provider: SmsProvider;
  line: string;
  /** Left out, the one already kept stays. */
  token?: string;
  clinicName: string;
  clinicPhone: string;
}

/** A visit to remind of, its message as it will read. */
export interface SmsReminder {
  id: string;
  name: string;
  patientId: string | null;
  fileNo: string | null;
  mobile: string | null;
  time: string;
  dentist: string | null;
  /** Of the reminder already sent for this day and hour, if any. */
  status: SmsStatus | null;
  failure: SmsFailure | null;
  body: string;
}

export interface SmsReminders {
  /** Jalali. */
  day: string;
  rows: SmsReminder[];
}

/** A patient to invite back, their message as it will read. */
export interface SmsRecall {
  id: string;
  name: string;
  fileNo: string;
  mobile: string;
  /** Jalali; null for a file with no visit on it. */
  lastSeen: string | null;
  body: string;
}

export interface SmsRecalls {
  /** There are more than were listed. */
  more: boolean;
  rows: SmsRecall[];
}

export interface SmsMessage {
  id: string;
  kind: SmsKind;
  patientId: string | null;
  name: string;
  mobile: string;
  body: string;
  status: SmsStatus;
  failure: SmsFailure | null;
  createdAt: string;
}

export interface SmsSendResult {
  sent: number;
  failed: number;
  unknown: number;
  failure: SmsFailure | null;
}

export interface SmsOptOut {
  mobile: string;
  name: string;
}
