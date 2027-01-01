import { EntityManager, In, Not } from 'typeorm';

import { Appointment } from './appointment.entity';
import { formatClock, clockMinutes } from './appointment-time';
import { LabCase } from '../labs/lab-case.entity';
import { labStage } from '../labs/lab-stage';
import { LabTrip } from '../labs/lab-trip.entity';
import { SurgeryQueueItem } from '../surgery/surgery-queue-item.entity';
import { followUpState } from '../surgery/follow-up';
import { AppException } from '../../application/errors/app.exception';
import {
  AppointmentStatus,
  ErrorCode,
  FollowUpStatus,
  JalaliDate,
} from '../../domain';

/**
 * How the appointment book and the records it books for stay in step.
 *
 * A lab case keeps the day its fitting is booked for (`appointmentAt`), and a
 * follow-up the day it is booked for (`followUpAppointmentAt`): the board's
 * columns and the follow-up list are drawn from those. While an appointment
 * holding one of them is `booked`, that day is the appointment's day. These
 * are the only functions that write either side of that pair, so the book,
 * the board and the list cannot disagree.
 *
 * Every function runs inside its caller's transaction and locks what it
 * writes; each returns what it changed, for the caller's audit entry.
 */

const iso = (d: Date | string | null): string | null =>
  d ? (JalaliDate.fromStored(d)?.toIsoDate() ?? null) : null;
const jalali = (d: Date | string | null): string | null =>
  d ? (JalaliDate.fromStored(d)?.format() ?? null) : null;

/** What a booked appointment shows on the card it holds. */
export interface HeldAppointment {
  id: string;
  version: number;
  day: string;
  time: string;
  minutes: number;
}

/**
 * The booked appointment holding each of `ids`, for their cards: a lab case's
 * fitting (`labCaseId`) or a follow-up (`surgeryId`).
 */
export async function heldAppointments(
  manager: EntityManager,
  column: 'labCaseId' | 'surgeryId',
  ids: readonly string[],
): Promise<Map<string, HeldAppointment>> {
  if (!ids.length) return new Map();
  const rows = await manager.getRepository(Appointment).find({
    where: { [column]: In([...ids]), status: AppointmentStatus.Booked },
  });
  return new Map(
    rows.map((a) => [
      a[column]!,
      {
        id: a.id,
        version: a.version,
        day: jalali(a.day)!,
        time: formatClock(clockMinutes(a.startTime) ?? 0),
        minutes: a.durationMinutes,
      },
    ]),
  );
}

/** Another booked appointment already holds this case or follow-up. */
async function heldElsewhere(
  manager: EntityManager,
  where: { labCaseId: string } | { surgeryId: string },
  appointmentId: string | undefined,
): Promise<boolean> {
  return manager.getRepository(Appointment).exists({
    where: {
      ...where,
      status: AppointmentStatus.Booked,
      ...(appointmentId ? { id: Not(appointmentId) } : {}),
    },
  });
}

/** Called while holding the source row lock, before archiving it or rewriting its day. */
export async function assertNoHeldVisit(
  manager: EntityManager,
  where: { labCaseId: string } | { surgeryId: string },
): Promise<void> {
  if (await heldElsewhere(manager, where, undefined)) {
    throw AppException.conflict(ErrorCode.SourceHasBooking);
  }
}

/**
 * A held case or follow-up is given a patient, by its own form: called once
 * the patient is known to exist, while holding the source row lock. One that
 * had no file takes the patient's, and its visit with it; a visit already
 * someone's is never handed to another. Returns the visit linked, if any.
 */
export async function relinkHeldVisit(
  manager: EntityManager,
  where: { labCaseId: string } | { surgeryId: string },
  from: string | null,
  to: string | null,
): Promise<string | null> {
  const repo = manager.getRepository(Appointment);
  const held = await repo.findOne({
    where: { ...where, status: AppointmentStatus.Booked },
    lock: { mode: 'pessimistic_write' },
  });
  if (!held) return null;
  if (from || !to || (held.patientId && held.patientId !== to)) {
    throw AppException.conflict(ErrorCode.SourceHasBooking);
  }
  if (held.patientId === to) return null;
  held.patientId = to;
  await repo.save(held);
  return held.id;
}

async function lockLabCase(
  manager: EntityManager,
  id: string,
): Promise<LabCase> {
  const c = await manager
    .getRepository(LabCase)
    .findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
  if (!c) throw AppException.notFound(ErrorCode.LabCaseNotFound);
  c.trips = await manager
    .getRepository(LabTrip)
    .find({ where: { labCaseId: id } });
  return c;
}

async function lockFollowUp(
  manager: EntityManager,
  id: string,
): Promise<SurgeryQueueItem> {
  const item = await manager
    .getRepository(SurgeryQueueItem)
    .findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
  if (!item) throw AppException.notFound(ErrorCode.SurgeryItemNotFound);
  return item;
}

/** Whose file a case or follow-up is for, so a booking for it is booked for them. */
export interface LinkOwner {
  patientId: string | null;
  recordedName: string;
}

/**
 * Book a lab case's fitting for `day`. Only work back at the clinic can be
 * fitted, and only one booking holds it; booking it again for another day
 * moves its day, as the board's own booking does.
 */
export async function holdLabCase(
  manager: EntityManager,
  labCaseId: string,
  day: Date,
  appointmentId?: string,
): Promise<{ owner: LinkOwner; changes: Record<string, unknown> | null }> {
  const c = await lockLabCase(manager, labCaseId);
  const stage = labStage(c);
  if (
    (stage !== 'at_clinic' && stage !== 'booked') ||
    (await heldElsewhere(manager, { labCaseId }, appointmentId))
  ) {
    throw AppException.conflict(ErrorCode.AppointmentLinkUnavailable, {
      stage,
    });
  }
  const owner = { patientId: c.patientId, recordedName: c.recordedName };
  if (iso(c.appointmentAt) === iso(day)) return { owner, changes: null };
  await manager
    .getRepository(LabCase)
    .update(labCaseId, { appointmentAt: day });
  await manager
    .getRepository(LabCase)
    .increment({ id: labCaseId }, 'version', 1);
  return {
    owner,
    changes: {
      labCaseId,
      appointmentAt: jalali(day),
      ...(c.appointmentAt ? { changedFrom: jalali(c.appointmentAt) } : {}),
    },
  };
}

/**
 * The fitting booked for `day` is off: the case is back in the clinic column,
 * to be booked again. A case that has moved on since — sent back, fitted, or
 * booked for another day — is left as it is.
 */
export async function releaseLabCase(
  manager: EntityManager,
  labCaseId: string,
  day: Date | string,
): Promise<Record<string, unknown> | null> {
  const c = await manager.getRepository(LabCase).findOne({
    where: { id: labCaseId },
    lock: { mode: 'pessimistic_write' },
  });
  if (!c) return null;
  c.trips = await manager.getRepository(LabTrip).find({ where: { labCaseId } });
  if (labStage(c) !== 'booked' || iso(c.appointmentAt) !== iso(day)) {
    return null;
  }
  await manager
    .getRepository(LabCase)
    .update(labCaseId, { appointmentAt: null });
  await manager
    .getRepository(LabCase)
    .increment({ id: labCaseId }, 'version', 1);
  return { labCaseId, bookingCancelled: jalali(day) };
}

/**
 * Book a follow-up for `day`. An open follow-up is booked by it; one already
 * booked — with no day yet, or another — takes this day. A declined one, or
 * one held by another appointment, is refused.
 */
export async function holdFollowUp(
  manager: EntityManager,
  surgeryId: string,
  day: Date,
  appointmentId?: string,
  contactVersion?: number,
): Promise<{ owner: LinkOwner; changes: Record<string, unknown> | null }> {
  const item = await lockFollowUp(manager, surgeryId);
  if (contactVersion !== undefined && item.version !== contactVersion) {
    throw AppException.conflict(ErrorCode.SurgeryItemModified);
  }
  const state = followUpState(item);
  if (
    state === 'none' ||
    state === 'declined' ||
    (await heldElsewhere(manager, { surgeryId }, appointmentId))
  ) {
    throw AppException.conflict(ErrorCode.AppointmentLinkUnavailable, {
      state,
    });
  }
  const owner = { patientId: item.patientId, recordedName: item.recordedName };
  if (
    item.followUpStatus === FollowUpStatus.Booked &&
    iso(item.followUpAppointmentAt) === iso(day)
  ) {
    return { owner, changes: null };
  }
  const before = item.followUpAppointmentAt;
  item.followUpStatus = FollowUpStatus.Booked;
  item.followUpAppointmentAt = day;
  // Booked, there is no one left to call back.
  item.nextContactAt = null;
  await manager.getRepository(SurgeryQueueItem).save(item);
  return {
    owner,
    changes: {
      surgeryId,
      followUpStatus: FollowUpStatus.Booked,
      followUpAppointmentAt: jalali(day),
      ...(before ? { changedFrom: jalali(before) } : {}),
    },
  };
}

/**
 * The follow-up's appointment is off: it is open again, back in the list of
 * patients to call. One settled otherwise since — declined, or booked for
 * another day — is left as it is.
 */
export async function releaseFollowUp(
  manager: EntityManager,
  surgeryId: string,
  day: Date | string,
): Promise<Record<string, unknown> | null> {
  const item = await manager.getRepository(SurgeryQueueItem).findOne({
    where: { id: surgeryId },
    lock: { mode: 'pessimistic_write' },
  });
  if (
    !item ||
    item.followUpStatus !== FollowUpStatus.Booked ||
    (item.followUpAppointmentAt && iso(item.followUpAppointmentAt) !== iso(day))
  ) {
    return null;
  }
  item.followUpStatus = FollowUpStatus.Open;
  item.followUpAppointmentAt = null;
  await manager.getRepository(SurgeryQueueItem).save(item);
  return { surgeryId, followUpStatus: FollowUpStatus.Open };
}

/**
 * For the lab board and the follow-up list, when they drop a booking
 * themselves: the appointment holding it is called off (`cancel`, the
 * patient had been told), or taken back as never made (`delete`, an undo).
 * Returns the appointments changed, for the caller's audit entry.
 */
export async function dropHeldAppointments(
  manager: EntityManager,
  where: { labCaseId: string } | { surgeryId: string },
  how: 'cancel' | 'delete',
): Promise<string[]> {
  const repo = manager.getRepository(Appointment);
  const held = await repo.find({
    where: { ...where, status: AppointmentStatus.Booked },
    lock: { mode: 'pessimistic_write' },
  });
  for (const a of held) {
    if (how === 'delete') {
      await repo.delete(a.id);
    } else {
      a.status = AppointmentStatus.Cancelled;
      await repo.save(a);
    }
  }
  return held.map((a) => a.id);
}

/**
 * An undo that books the case or follow-up for `day` again — a trip sent by
 * mistake from a booking, a follow-up closed by mistake — books again the
 * appointment that move called off.
 */
export async function restoreHeldAppointment(
  manager: EntityManager,
  where: { labCaseId: string } | { surgeryId: string },
  day: Date | string,
): Promise<string | null> {
  const repo = manager.getRepository(Appointment);
  if (await heldElsewhere(manager, where, undefined)) return null;
  const [cancelled] = await repo.find({
    where: {
      ...where,
      status: AppointmentStatus.Cancelled,
      day: iso(day) as unknown as Date,
    },
    order: { updatedAt: 'DESC' },
    take: 1,
  });
  if (!cancelled) return null;
  cancelled.status = AppointmentStatus.Booked;
  await repo.save(cancelled);
  return cancelled.id;
}

/**
 * The board's own booking moved the case to another day: the appointment
 * holding it moves with it, at the same hour.
 */
export async function moveHeldAppointment(
  manager: EntityManager,
  labCaseId: string,
  day: Date,
): Promise<string | null> {
  const repo = manager.getRepository(Appointment);
  const held = await repo.findOne({
    where: { labCaseId, status: AppointmentStatus.Booked },
    lock: { mode: 'pessimistic_write' },
  });
  if (!held || iso(held.day) === iso(day)) return null;
  held.day = day;
  await repo.save(held);
  return held.id;
}
