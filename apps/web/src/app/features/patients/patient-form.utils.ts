import type { Patient, PatientInput } from './data/patient.model';

export type PatientDateKey = 'birthDate' | 'firstVisitAt' | 'lastVisitAt';

export interface PatientDateControlState {
  value: Date | null;
  dirty: boolean;
}

const PATIENT_DATE_KEYS: PatientDateKey[] = ['birthDate', 'firstVisitAt', 'lastVisitAt'];

/**
 * Add dates to a save payload without destroying imprecise imported values.
 *
 * An edit only owns a date after its control becomes dirty. A pristine empty
 * datepicker can represent an imported year/month value, not a request to
 * clear it. On create, empty dates are simply omitted.
 */
export function applyPatientDateChanges(
  payload: PatientInput,
  isEdit: boolean,
  controls: Record<PatientDateKey, PatientDateControlState>,
  serialize: (value: Date) => string,
): void {
  for (const key of PATIENT_DATE_KEYS) {
    const control = controls[key];
    if (isEdit && !control.dirty) continue;
    if (control.value) payload[key] = serialize(control.value);
    else if (isEdit) payload[key] = null;
  }
}

/**
 * A name booked in one line, split for the two fields: the first word, and the
 * rest. One word alone is taken for the family name. Staff see both filled in
 * and put a two-part first name right.
 */
export function splitName(name: string): { firstName: string; lastName: string } {
  const words = name.trim().split(/\s+/);
  return words.length > 1
    ? { firstName: words[0], lastName: words.slice(1).join(' ') }
    : { firstName: '', lastName: words[0] };
}

/**
 * Which editable fields differ between two versions of a record — the list a
 * conflict message shows so the user knows what someone else changed under
 * them. Keys are `fieldLabel()` keys.
 */
export function changedPatientFields(before: Patient, after: Patient): string[] {
  const view = (p: Patient): Record<string, string | null> => ({
    fileNo: p.fileNo,
    firstName: p.firstName,
    lastName: p.lastName,
    fatherName: p.fatherName,
    nationalId: p.nationalId,
    gender: p.gender,
    mobile: p.mobile,
    homePhone: p.homePhone,
    birthDate: p.birthDate?.jalali ?? null,
    occupation: p.occupation,
    education: p.education,
    referralSourceName: p.referralSource?.name ?? null,
    medicalHistory: p.medicalHistory,
    homeAddress: p.homeAddress,
    workAddress: p.workAddress,
    firstVisitAt: p.firstVisitAt?.jalali ?? null,
    lastVisitAt: p.lastVisitAt?.jalali ?? null,
    notes: p.notes,
    treatments: [...p.treatments.map((t) => t.code)].sort().join(','),
    isArchived: String(p.isArchived),
  });
  const a = view(before);
  const b = view(after);
  return Object.keys(a).filter((key) => a[key] !== b[key]);
}

/**
 * The treatments to show after a save conflict: what was just saved, with this
 * user's own additions and removals (selected against what they loaded)
 * applied on top. Sending their whole selection instead would quietly drop a
 * treatment someone else added, or restore one they removed.
 */
export function mergeTreatments(
  loaded: ReadonlySet<string>,
  selected: ReadonlySet<string>,
  saved: ReadonlySet<string>,
): Set<string> {
  const merged = new Set(saved);
  for (const code of selected) if (!loaded.has(code)) merged.add(code);
  for (const code of loaded) if (!selected.has(code)) merged.delete(code);
  return merged;
}
