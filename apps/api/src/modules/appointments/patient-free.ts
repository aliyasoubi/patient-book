import { EntityManager } from 'typeorm';

import { Appointment } from './appointment.entity';
import { clockMinutes, formatClock } from './appointment-time';
import { AppException } from '../../application/errors/app.exception';
import { ErrorCode, JalaliDate } from '../../domain';

/**
 * Refuses an hour the same patient already has another visit in. Two people
 * at once is the book's business and only warned of; one person in two places
 * is a slip — the same call taken twice, at two desks. The lock has those two
 * wait for each other rather than both find the hour free.
 */
export async function assertPatientFree(
  manager: EntityManager,
  a: Appointment,
): Promise<void> {
  if (!a.patientId) return;
  await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    `patient_visits:${a.patientId}`,
  ]);
  const start = clockMinutes(a.startTime) ?? 0;
  const [other] = await manager.query<Array<{ startTime: string }>>(
    `SELECT o."startTime"
       FROM (SELECT id, "startTime", "durationMinutes",
                    EXTRACT(EPOCH FROM "startTime") / 60 AS start
               FROM appointments
              WHERE "patientId" = $1 AND day = $2
                AND status IN ('booked', 'arrived')) o
      WHERE o.id IS DISTINCT FROM $3::uuid
        AND o.start < $5 AND o.start + o."durationMinutes" > $4
      ORDER BY o.start
      LIMIT 1`,
    [
      a.patientId,
      JalaliDate.fromStored(a.day)!.toIsoDate(),
      a.id ?? null,
      start,
      start + a.durationMinutes,
    ],
  );
  if (other) {
    throw AppException.conflict(ErrorCode.AppointmentPatientBusy, {
      time: formatClock(clockMinutes(other.startTime) ?? 0),
    });
  }
}
