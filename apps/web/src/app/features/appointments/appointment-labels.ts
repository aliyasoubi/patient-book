import type { TranslateService } from '@ngx-translate/core';

import type { LabWorkType, SurgeryKind } from '../../core/models/common.model';
import { labWorkTypeLabel, surgeryKindIcon, surgeryKindLabel } from '../../shared/labels';
import type { LineIconName, StatusTone } from '../../shared/ui';
import type { AppointmentStatus } from './data/appointment.model';

/** What a visit is booked as, read the same way on the grid, the sheet and the form. */
export interface Purpose {
  kind: 'labCase' | 'followUp';
  icon: LineIconName;
  label: string;
}

/** A lab fitting's purpose: the work and the lab. */
export function labPurpose(
  labCase: { labName?: string | null; workTypes?: readonly LabWorkType[] },
  i18n: TranslateService,
): Purpose {
  const work = (labCase.workTypes ?? []).map((w) => i18n.instant(labWorkTypeLabel(w))).join(i18n.instant('list.separator'));
  return {
    kind: 'labCase',
    icon: 'dental-lab',
    label: i18n.instant('appointments.forLab', { work, lab: labCase.labName ?? '' }),
  };
}

/** «پیگیری ایمپلنت» */
export function followUpPurpose(kind: SurgeryKind | string, i18n: TranslateService): Purpose {
  return {
    kind: 'followUp',
    icon: surgeryKindIcon(kind),
    label: i18n.instant('appointments.forFollowUp', {
      kind: i18n.instant(surgeryKindLabel(kind)),
    }),
  };
}

/** «رضایی» of «دکتر رضایی»: what tells dentists apart where there is room for one word. */
export function withoutTitle(name: string, i18n: TranslateService): string {
  const titles = (i18n.instant('appointments.dentistTitles') as string).split(' ');
  const words = name.trim().split(/\s+/);
  while (words.length > 1 && titles.includes(words[0])) words.shift();
  return words.join(' ');
}

/** Literal keys, so the i18n check sees every one. */
export const APPOINTMENT_STATUS_LABELS: Record<AppointmentStatus, string> = {
  booked: 'appointmentStatus.booked',
  arrived: 'appointmentStatus.arrived',
  missed: 'appointmentStatus.missed',
  cancelled: 'appointmentStatus.cancelled',
};

/** A status's chip colour, the same on the sheet and the patient's page. */
export const APPOINTMENT_STATUS_TONES: Record<AppointmentStatus, StatusTone> = {
  booked: 'primary',
  arrived: 'success',
  missed: 'warning',
  cancelled: 'neutral',
};
