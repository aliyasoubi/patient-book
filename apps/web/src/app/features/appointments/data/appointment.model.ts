import type { LabWorkType, SurgeryKind } from '../../../core/models/common.model';

/**
 * Where a booking stands: `booked` until the day, then `arrived` or
 * `missed`; `cancelled` when called off beforehand.
 */
export type AppointmentStatus = 'booked' | 'arrived' | 'missed' | 'cancelled';

/** One visit in the appointment book, as the API returns it. */
export interface Appointment {
  id: string;
  status: AppointmentStatus;
  /** Jalali `yyyy/MM/dd`. */
  day: string;
  /** Days from today; negative once past. */
  days: number;
  /** `HH:mm` on the clinic's clock. */
  time: string;
  end: string;
  minutes: number;
  reason: string;
  recordedName: string;
  /** The number given for the booking, or else the file's. */
  mobile: string | null;
  patient: { id: string; fileNo: string; fullName: string; medicalHistory: string | null } | null;
  /** The lab work fitted at this visit. */
  labCase: {
    id: string;
    labName: string | null;
    workTypes: LabWorkType[];
    teethFdi: number[];
  } | null;
  /** The surgery follow-up this visit is. */
  followUp: { id: string; kind: SurgeryKind; implantRegistryNo: string | null } | null;
  /** Who the visit is with, when staff said. */
  dentist: { id: string; name: string } | null;
  /** What was done, once the patient came, in the order it was recorded. */
  treatments: VisitTreatment[];
  version: number;
}

/** One piece of work done at a visit; its patient and day are the visit's. */
export interface VisitTreatment {
  id: string;
  treatmentTypeId: string;
  name: string;
  /** FDI numbers, sorted; empty for work on the whole mouth. */
  teethFdi: number[];
  dentist: { id: string; name: string } | null;
}

export interface VisitTreatmentInput {
  treatmentTypeId: string;
  teethFdi: number[];
  dentistId: string | null;
}

/** A dentist visits are booked with; switched off, only their old visits name them. */
export interface Dentist {
  id: string;
  name: string;
  isActive: boolean;
}

/** What the book is kept by. */
export interface AppointmentSetup {
  /** Dental units: how many visits can run at the same time. */
  units: number;
  dentists: Dentist[];
}

/**
 * A lab fitting or follow-up booked for a day with no hour — written before
 * the book was kept in the app. Shown beside the day's appointments, to be
 * given an hour.
 */
export interface DayOnlyBooking {
  kind: 'labCase' | 'followUp';
  id: string;
  day: string;
  recordedName: string;
  mobile: string | null;
  patient: { id: string; fileNo: string; fullName: string } | null;
  labName?: string;
  workTypes?: LabWorkType[];
  surgeryKind?: SurgeryKind;
}

export interface AppointmentRange {
  appointments: Appointment[];
  dayOnly: DayOnlyBooking[];
}

/** What a booking for a patient could be for. */
export interface AppointmentLinks {
  labCases: {
    id: string;
    labName: string;
    workTypes: LabWorkType[];
    teethFdi: number[];
    appointmentAt: string | null;
  }[];
  followUps: {
    id: string;
    kind: SurgeryKind;
    followUpDate: string;
    followUpStatus: 'open' | 'booked' | 'declined';
  }[];
  /** The dentist of the patient's latest visit, if still working here. */
  lastDentistId: string | null;
}

/** A booking as the form sends it. */
export interface AppointmentInput {
  patientId?: string | null;
  recordedName?: string;
  mobile?: string | null;
  day: string;
  time: string;
  minutes: number;
  reason?: string;
  labCaseId?: string | null;
  surgeryId?: string | null;
  dentistId?: string | null;
}
