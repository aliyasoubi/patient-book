import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { differenceInCalendarDays } from 'date-fns-jalali';
import { EntityManager, Repository } from 'typeorm';

import { Appointment } from './appointment.entity';
import {
  holdFollowUp,
  holdLabCase,
  LinkOwner,
  releaseFollowUp,
  releaseLabCase,
} from './appointment-links';
import { assertPatientFree } from './patient-free';
import { clockMinutes, endsByMidnight, formatClock } from './appointment-time';
import { Dentist } from './dentist.entity';
import { VisitTreatment } from './visit-treatment.entity';
import {
  AddVisitTreatmentDto,
  AppointmentStatusDto,
  CreateAppointmentDto,
  MAX_RANGE_DAYS,
  QueryAppointmentsDto,
  UpdateAppointmentDto,
} from './dto/appointment.dto';
import { Patient } from '../patients/patient.entity';
import { TreatmentType } from '../treatments/treatment-type.entity';
import { AuditService } from '../../application/services/audit.service';
import { AppException } from '../../application/errors/app.exception';
import {
  AppointmentStatus,
  ErrorCode,
  FollowUpStatus,
  JalaliDate,
  storedDate,
  SurgeryStatus,
} from '../../domain';

const jalali = (value: Date | string | null): string | null =>
  value ? (JalaliDate.fromStored(value)?.format() ?? null) : null;

/**
 * Booked or arrived: the visit stands, and so does what it was booked for.
 * Missed or cancelled hands the lab fitting or follow-up back to be booked.
 */
const stands = (s: AppointmentStatus): boolean =>
  s === AppointmentStatus.Booked || s === AppointmentStatus.Arrived;

const fullName = (p: Pick<Patient, 'firstName' | 'lastName'>): string =>
  `${p.firstName} ${p.lastName}`.trim();

/** A booking that names a lab case or follow-up for someone else's file. */
const mismatch = (): AppException =>
  AppException.conflict(ErrorCode.AppointmentLinkUnavailable, {
    reason: 'patient',
  });

/**
 * The appointment book. Every write locks the appointment, checks the
 * version it was made from, and keeps the lab case or follow-up it holds in
 * step through `appointment-links.ts`, all in one transaction with its audit
 * entries.
 */
@Injectable()
export class AppointmentsService {
  constructor(
    @InjectRepository(Appointment)
    private readonly appointments: Repository<Appointment>,
    private readonly audit: AuditService,
  ) {}

  /**
   * The book from `from` to `to`, by day and hour; and the lab fittings and
   * follow-ups booked for a day in it with no hour yet — written before the
   * book was kept here — so the day shows everyone who is coming.
   */
  async range(
    dto: QueryAppointmentsDto,
  ): Promise<{ appointments: unknown[]; dayOnly: unknown[] }> {
    const from = JalaliDate.parse(dto.from);
    const to = JalaliDate.parse(dto.to);
    const days = differenceInCalendarDays(to.date, from.date);
    if (days < 0 || days >= MAX_RANGE_DAYS) {
      throw AppException.badRequest(ErrorCode.ValidationFailed, {
        field: 'to',
      });
    }
    const params = [from.toIsoDate(), to.toIsoDate()];
    const [rows, labs, followUps] = await Promise.all([
      this.query()
        .where('a.day BETWEEN :from AND :to', {
          from: params[0],
          to: params[1],
        })
        .orderBy('a.day', 'ASC')
        .addOrderBy('a.startTime', 'ASC')
        .addOrderBy('a.createdAt', 'ASC')
        .getMany(),
      this.appointments.query<DayOnlyRow[]>(
        // Cast: the driver leaves an array of an enum type as its raw text.
        `SELECT c.id, c."recordedName", c."appointmentAt" AS day,
                c."workTypes"::text[] AS "workTypes",
                l.name AS "labName", p.id AS "patientId", p."fileNo",
                p."firstName", p."lastName", p.mobile
           FROM lab_cases c
           JOIN labs l ON l.id = c."labId"
           LEFT JOIN patients p ON p.id = c."patientId" AND p."deletedAt" IS NULL
          WHERE c."deletedAt" IS NULL AND c."deliveredAt" IS NULL
            AND c."appointmentAt" BETWEEN $1 AND $2
            AND NOT EXISTS (SELECT 1 FROM lab_case_trips t
                             WHERE t."labCaseId" = c.id AND t."receivedAt" IS NULL)
            AND NOT EXISTS (SELECT 1 FROM appointments a
                             WHERE a."labCaseId" = c.id AND a.status = 'booked')
          ORDER BY c."appointmentAt", c."recordedName"`,
        params,
      ),
      this.appointments.query<DayOnlyRow[]>(
        `SELECT s.id, s."recordedName", s."followUpAppointmentAt" AS day, s.kind,
                p.id AS "patientId", p."fileNo", p."firstName", p."lastName", p.mobile
           FROM surgery_queue s
           LEFT JOIN patients p ON p.id = s."patientId" AND p."deletedAt" IS NULL
          WHERE s."deletedAt" IS NULL
            AND s."followUpStatus" = '${FollowUpStatus.Booked}'
            AND s.status <> '${SurgeryStatus.Cancelled}'
            AND s."followUpAppointmentAt" BETWEEN $1 AND $2
            AND NOT EXISTS (SELECT 1 FROM appointments a
                             WHERE a."surgeryId" = s.id AND a.status = 'booked')
          ORDER BY s."followUpAppointmentAt", s."recordedName"`,
        params,
      ),
    ]);
    return {
      appointments: rows.map((a) => this.toResponse(a)),
      dayOnly: [
        ...labs.map((r) => this.dayOnly(r, 'labCase')),
        ...followUps.map((r) => this.dayOnly(r, 'followUp')),
      ],
    };
  }

  /** One patient's appointments, the latest day first. */
  async forPatient(patientId: string): Promise<unknown[]> {
    const rows = await this.query()
      .where('a."patientId" = :patientId', { patientId })
      .orderBy('a.day', 'DESC')
      .addOrderBy('a.startTime', 'DESC')
      .take(200)
      .getMany();
    return rows.map((a) => this.toResponse(a));
  }

  /**
   * What a booking for this patient could be for: their lab work back at
   * the clinic and not yet booked by an appointment, and their open
   * follow-ups — offered on the booking form, so the visit is booked as
   * what it is. And the dentist of their latest visit, whom the next one is
   * most likely with.
   */
  async links(patientId: string): Promise<{
    labCases: unknown[];
    followUps: unknown[];
    lastDentistId: string | null;
  }> {
    const [labs, followUps, last] = await Promise.all([
      this.appointments.query<
        Array<{
          id: string;
          labName: string;
          workTypes: string[];
          teethFdi: number[];
          appointmentAt: Date | string | null;
        }>
      >(
        `SELECT c.id, l.name AS "labName", c."workTypes"::text[] AS "workTypes",
                c."teethFdi", c."appointmentAt"
           FROM lab_cases c JOIN labs l ON l.id = c."labId"
          WHERE c."patientId" = $1 AND c."deletedAt" IS NULL AND c."deliveredAt" IS NULL
            AND NOT EXISTS (SELECT 1 FROM lab_case_trips t
                             WHERE t."labCaseId" = c.id AND t."receivedAt" IS NULL)
            AND NOT EXISTS (SELECT 1 FROM appointments a
                             WHERE a."labCaseId" = c.id AND a.status = 'booked')
          ORDER BY c."createdAt"`,
        [patientId],
      ),
      this.appointments.query<
        Array<{
          id: string;
          kind: string;
          followUpDate: Date | string;
          followUpStatus: FollowUpStatus;
        }>
      >(
        `SELECT s.id, s.kind, s."followUpDate", s."followUpStatus"
           FROM surgery_queue s
          WHERE s."patientId" = $1 AND s."deletedAt" IS NULL
            AND s."followUpDate" IS NOT NULL
            AND s.status <> '${SurgeryStatus.Cancelled}'
            AND s."followUpStatus" <> '${FollowUpStatus.Declined}'
            AND NOT EXISTS (SELECT 1 FROM appointments a
                             WHERE a."surgeryId" = s.id AND a.status = 'booked')
          ORDER BY s."followUpDate"`,
        [patientId],
      ),
      this.appointments.query<Array<{ dentistId: string }>>(
        `SELECT a."dentistId"
           FROM appointments a
           JOIN dentists d ON d.id = a."dentistId" AND d."isActive"
          WHERE a."patientId" = $1
            AND a.status <> '${AppointmentStatus.Cancelled}'
          ORDER BY a.day DESC, a."startTime" DESC
          LIMIT 1`,
        [patientId],
      ),
    ]);
    return {
      lastDentistId: last[0]?.dentistId ?? null,
      labCases: labs.map((c) => ({
        id: c.id,
        labName: c.labName,
        workTypes: c.workTypes,
        teethFdi: c.teethFdi,
        appointmentAt: jalali(c.appointmentAt),
      })),
      followUps: followUps.map((s) => ({
        id: s.id,
        kind: s.kind,
        followUpDate: jalali(s.followUpDate),
        followUpStatus: s.followUpStatus,
      })),
    };
  }

  /** Read through `manager` to see the booking as a transaction holding its lock does. */
  async findOne(
    id: string,
    manager: EntityManager = this.appointments.manager,
  ): Promise<unknown> {
    const a = await this.query(manager).where('a.id = :id', { id }).getOne();
    if (!a) throw AppException.notFound(ErrorCode.AppointmentNotFound);
    return this.toResponse(a);
  }

  async create(dto: CreateAppointmentDto, userId: string | null) {
    if (dto.labCaseId && dto.surgeryId) {
      throw AppException.badRequest(ErrorCode.ValidationFailed, {
        field: 'surgeryId',
      });
    }
    return this.appointments.manager.transaction(async (manager) => {
      const repo = manager.getRepository(Appointment);
      const a = repo.create({
        status: AppointmentStatus.Booked,
        createdById: userId,
        labCaseId: dto.labCaseId ?? null,
        surgeryId: dto.surgeryId ?? null,
        dentistId: null,
        reason: dto.reason ?? '',
        mobile: dto.mobile ?? null,
      });
      this.schedule(a, dto);
      const held = await this.hold(manager, a);
      await this.assignWho(manager, a, dto, held?.owner);
      await this.assignDentist(manager, a, dto.dentistId);
      await assertPatientFree(manager, a);
      const saved = await repo.save(a);
      await this.audit.recordRequired(
        {
          userId,
          action: 'create',
          entity: 'appointment',
          entityId: saved.id,
          changes: this.content(saved),
        },
        manager,
      );
      await this.auditLink(saved, held?.changes ?? null, userId, manager);
      return this.findOne(saved.id, manager);
    });
  }

  /**
   * Another day or hour, a longer visit, a different reason or person, or
   * what it is for. A booking that holds a lab fitting or follow-up moves
   * that record's day with it.
   */
  async update(
    id: string,
    { expectedVersion, ...dto }: UpdateAppointmentDto,
    userId: string | null,
  ) {
    return this.appointments.manager.transaction(async (manager) => {
      const a = await this.lock(manager, id, expectedVersion);
      const before = this.content(a);
      const relinks =
        (dto.labCaseId !== undefined &&
          (dto.labCaseId ?? null) !== a.labCaseId) ||
        (dto.surgeryId !== undefined &&
          (dto.surgeryId ?? null) !== a.surgeryId);
      const linkChanges: Record<string, unknown>[] = [];
      if (relinks && stands(a.status)) {
        const released = await this.release(manager, a);
        if (released) linkChanges.push(released);
      }
      if (dto.labCaseId !== undefined) a.labCaseId = dto.labCaseId ?? null;
      if (dto.surgeryId !== undefined) a.surgeryId = dto.surgeryId ?? null;
      if (a.labCaseId && a.surgeryId) {
        throw AppException.badRequest(ErrorCode.ValidationFailed, {
          field: 'surgeryId',
        });
      }
      this.schedule(a, {
        day: dto.day ?? jalali(a.day)!,
        time: dto.time ?? a.startTime,
        minutes: dto.minutes ?? a.durationMinutes,
      });
      if (dto.reason !== undefined) a.reason = dto.reason ?? '';
      if (dto.mobile !== undefined) a.mobile = dto.mobile ?? null;
      // A move only holds anew what a booking holds: a visit kept or missed
      // is history, and the case or follow-up has moved on from it.
      const held =
        a.status === AppointmentStatus.Booked
          ? await this.hold(manager, a)
          : null;
      if (held?.changes) linkChanges.push(held.changes);
      await this.assignWho(manager, a, dto, held?.owner);
      await this.assignDentist(manager, a, dto.dentistId);
      // Only a change of hour or person: a new note on a visit from before
      // this rule is not the time to refuse it.
      const after = this.content(a);
      if (
        stands(a.status) &&
        (['patientId', 'day', 'time', 'minutes'] as const).some(
          (key) => before[key] !== after[key],
        )
      ) {
        await assertPatientFree(manager, a);
      }
      // Drop the loaded relations: save() would take their ids over the new ones.
      const saved = await manager
        .getRepository(Appointment)
        .save(this.detached(a));
      await this.audit.recordRequired(
        {
          userId,
          action: 'update',
          entity: 'appointment',
          entityId: id,
          changes: { before, after: this.content(saved) },
        },
        manager,
      );
      for (const changes of linkChanges) {
        await this.auditLink(saved, changes, userId, manager);
      }
      return this.findOne(id, manager);
    });
  }

  /**
   * The patient came, did not come, or the booking is called off — and, as
   * the undo of any of those, booked again. Missed or cancelled hands a lab
   * fitting or follow-up back to be booked; booked again takes it back.
   */
  async setStatus(
    id: string,
    { status, expectedVersion }: AppointmentStatusDto,
    userId: string | null,
  ) {
    return this.appointments.manager.transaction(async (manager) => {
      const a = await this.lock(manager, id, expectedVersion);
      const from = a.status;
      if (from === status) return this.findOne(id, manager);
      let linkChanges: Record<string, unknown> | null = null;
      if (from === AppointmentStatus.Arrived) {
        await this.assertNothingDone(manager, id);
      }
      if (stands(from) && !stands(status)) {
        linkChanges = await this.release(manager, a);
      } else if (!stands(from) && stands(status)) {
        linkChanges = (await this.hold(manager, a))?.changes ?? null;
        await assertPatientFree(manager, a);
      }
      a.status = status;
      const saved = await manager
        .getRepository(Appointment)
        .save(this.detached(a));
      await this.audit.recordRequired(
        {
          userId,
          action: 'update',
          entity: 'appointment',
          entityId: id,
          changes: { status, from },
        },
        manager,
      );
      await this.auditLink(saved, linkChanges, userId, manager);
      return this.findOne(id, manager);
    });
  }

  /**
   * Take back a booking just made — the undo of a booking — as if it never
   * was: what it held goes back to be booked. A visit called off is
   * cancelled instead, and stays in the patient's history.
   */
  async remove(
    id: string,
    expectedVersion: number,
    userId: string | null,
  ): Promise<void> {
    await this.appointments.manager.transaction(async (manager) => {
      const a = await this.lock(manager, id, expectedVersion);
      await this.assertNothingDone(manager, id);
      const linkChanges = stands(a.status)
        ? await this.release(manager, a)
        : null;
      await manager.getRepository(Appointment).delete(id);
      await this.audit.recordRequired(
        {
          userId,
          action: 'delete',
          entity: 'appointment',
          entityId: id,
          changes: this.content(a),
        },
        manager,
      );
      await this.auditLink(a, linkChanges, userId, manager);
    });
  }

  /**
   * Work done at a visit. Only one the patient came to, and only with a
   * file: a first visit is given its file before anything is recorded on it.
   */
  async addTreatment(
    id: string,
    dto: AddVisitTreatmentDto,
    userId: string | null,
  ) {
    return this.appointments.manager.transaction(async (manager) => {
      const a = await this.lock(manager, id);
      if (a.status !== AppointmentStatus.Arrived || !a.patientId) {
        throw AppException.conflict(ErrorCode.AppointmentNotArrived);
      }
      const type = await manager.getRepository(TreatmentType).findOne({
        where: { id: dto.treatmentTypeId, isActive: true },
      });
      if (!type) {
        throw AppException.notFound(ErrorCode.NotFound, {
          entity: 'treatment_type',
        });
      }
      // The visit's own dentist is theirs to name even once switched off.
      if (dto.dentistId && dto.dentistId !== a.dentistId) {
        await this.assertDentistActive(manager, dto.dentistId);
      }
      const repo = manager.getRepository(VisitTreatment);
      const saved = await repo.save(
        repo.create({
          appointmentId: id,
          treatmentTypeId: type.id,
          teethFdi: [...(dto.teethFdi ?? [])].sort((x, y) => x - y),
          dentistId: dto.dentistId ?? null,
          createdById: userId,
        }),
      );
      await this.audit.recordRequired(
        {
          userId,
          action: 'update',
          entity: 'appointment',
          entityId: id,
          changes: { treatmentAdded: this.treatmentContent(saved, type.code) },
        },
        manager,
      );
      return this.findOne(id, manager);
    });
  }

  /** Recorded by mistake. The audit entry keeps what it said. */
  async removeTreatment(
    id: string,
    treatmentId: string,
    userId: string | null,
  ) {
    return this.appointments.manager.transaction(async (manager) => {
      await this.lock(manager, id);
      const repo = manager.getRepository(VisitTreatment);
      const t = await repo.findOne({
        where: { id: treatmentId, appointmentId: id },
        relations: { treatmentType: true },
      });
      // Already taken back from another desk: what was asked for is so.
      if (t) {
        await repo.delete(t.id);
        await this.audit.recordRequired(
          {
            userId,
            action: 'update',
            entity: 'appointment',
            entityId: id,
            changes: {
              treatmentRemoved: this.treatmentContent(t, t.treatmentType.code),
            },
          },
          manager,
        );
      }
      return this.findOne(id, manager);
    });
  }

  private treatmentContent(
    t: VisitTreatment,
    code: string,
  ): Record<string, unknown> {
    return { code, teethFdi: t.teethFdi, dentistId: t.dentistId };
  }

  /** A visit with work recorded on it was kept: it is not unmarked or deleted until that is taken back. */
  private async assertNothingDone(
    manager: EntityManager,
    appointmentId: string,
  ): Promise<void> {
    if (
      await manager
        .getRepository(VisitTreatment)
        .exists({ where: { appointmentId } })
    ) {
      throw AppException.conflict(ErrorCode.AppointmentHasTreatments);
    }
  }

  private query(manager: EntityManager = this.appointments.manager) {
    return manager
      .getRepository(Appointment)
      .createQueryBuilder('a')
      .leftJoinAndSelect('a.patient', 'p')
      .leftJoinAndSelect('a.labCase', 'lc')
      .leftJoinAndSelect('lc.lab', 'l')
      .leftJoinAndSelect('a.surgery', 's')
      .leftJoinAndSelect('a.dentist', 'd')
      .leftJoinAndSelect('a.treatments', 'vt')
      .leftJoinAndSelect('vt.treatmentType', 'tt')
      .leftJoinAndSelect('vt.dentist', 'vd');
  }

  private async lock(
    manager: EntityManager,
    id: string,
    /** Left out where nothing of the booking itself changes. */
    expectedVersion?: number,
  ): Promise<Appointment> {
    const a = await manager
      .getRepository(Appointment)
      .findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
    if (!a) throw AppException.notFound(ErrorCode.AppointmentNotFound);
    if (expectedVersion !== undefined && a.version !== expectedVersion) {
      throw AppException.conflict(ErrorCode.AppointmentModified);
    }
    return a;
  }

  /** The day, the hour and the length, checked to end by midnight. */
  private schedule(
    a: Appointment,
    when: { day: string; time: string; minutes: number },
  ): void {
    const start = clockMinutes(when.time);
    if (start === null) {
      throw AppException.badRequest(ErrorCode.ValidationFailed, {
        field: 'time',
      });
    }
    if (!endsByMidnight(start, when.minutes)) {
      throw AppException.badRequest(ErrorCode.AppointmentPastMidnight);
    }
    a.day = JalaliDate.parse(when.day).date;
    a.startTime = formatClock(start);
    a.durationMinutes = when.minutes;
  }

  /**
   * Who the booking is for. A file picked names them; a lab case or
   * follow-up booked without one brings its own; a name typed stays as typed.
   * A file that disagrees with the case's or follow-up's is refused.
   */
  private async assignWho(
    manager: EntityManager,
    a: Appointment,
    dto: Partial<CreateAppointmentDto>,
    owner: LinkOwner | undefined,
  ): Promise<void> {
    if (dto.patientId !== undefined) a.patientId = dto.patientId ?? null;
    if (owner?.patientId) {
      if (a.patientId && a.patientId !== owner.patientId) throw mismatch();
      a.patientId = owner.patientId;
    }
    const patient = a.patientId
      ? await manager.getRepository(Patient).findOne({
          where: { id: a.patientId },
          select: { id: true, firstName: true, lastName: true },
        })
      : null;
    if (a.patientId && !patient) {
      throw AppException.notFound(ErrorCode.PatientNotFound);
    }
    if (dto.recordedName) a.recordedName = dto.recordedName;
    else if (!a.recordedName) {
      a.recordedName = patient
        ? fullName(patient)
        : (owner?.recordedName ?? '');
    }
    if (!a.recordedName) {
      throw AppException.badRequest(ErrorCode.ValidationFailed, {
        field: 'recordedName',
      });
    }
  }

  /**
   * Who the visit is with; left alone when the change does not say. One
   * switched off since stays on a visit already theirs, but takes no new one.
   */
  private async assignDentist(
    manager: EntityManager,
    a: Appointment,
    dentistId: string | null | undefined,
  ): Promise<void> {
    if (dentistId === undefined || dentistId === a.dentistId) return;
    if (dentistId) await this.assertDentistActive(manager, dentistId);
    a.dentistId = dentistId;
  }

  private async assertDentistActive(
    manager: EntityManager,
    id: string,
  ): Promise<void> {
    if (
      !(await manager
        .getRepository(Dentist)
        .exists({ where: { id, isActive: true } }))
    ) {
      throw AppException.notFound(ErrorCode.NotFound, { entity: 'dentist' });
    }
  }

  /** Book what the appointment is for on its day; nothing for a plain visit. */
  private async hold(
    manager: EntityManager,
    a: Appointment,
  ): Promise<{
    owner: LinkOwner;
    changes: Record<string, unknown> | null;
  } | null> {
    if (a.labCaseId) return holdLabCase(manager, a.labCaseId, a.day, a.id);
    if (a.surgeryId) return holdFollowUp(manager, a.surgeryId, a.day, a.id);
    return null;
  }

  /** Hand what the appointment was for back, to be booked again. */
  private release(
    manager: EntityManager,
    a: Appointment,
  ): Promise<Record<string, unknown> | null> {
    if (a.labCaseId) return releaseLabCase(manager, a.labCaseId, a.day);
    if (a.surgeryId) return releaseFollowUp(manager, a.surgeryId, a.day);
    return Promise.resolve(null);
  }

  /** The lab case's or follow-up's own history records the booking that moved it. */
  private async auditLink(
    a: Appointment,
    changes: Record<string, unknown> | null,
    userId: string | null,
    manager: EntityManager,
  ): Promise<void> {
    if (!changes) return;
    const lab = 'labCaseId' in changes;
    await this.audit.recordRequired(
      {
        userId,
        action: 'update',
        entity: lab ? 'lab_case' : 'surgery_queue',
        entityId: String(lab ? changes.labCaseId : changes.surgeryId),
        changes: { ...changes, appointmentId: a.id },
      },
      manager,
    );
  }

  /** A copy without the loaded relations, so save() writes the ids as set. */
  private detached(a: Appointment): Appointment {
    const {
      patient,
      labCase,
      surgery,
      dentist,
      treatments,
      createdBy,
      ...row
    } = a;
    void patient;
    void labCase;
    void surgery;
    void dentist;
    void treatments;
    void createdBy;
    return Object.assign(new Appointment(), row);
  }

  private content(a: Appointment): Record<string, unknown> {
    return {
      patientId: a.patientId,
      recordedName: a.recordedName,
      mobile: a.mobile,
      day: jalali(a.day),
      time: formatClock(clockMinutes(a.startTime) ?? 0),
      minutes: a.durationMinutes,
      reason: a.reason,
      status: a.status,
      labCaseId: a.labCaseId,
      surgeryId: a.surgeryId,
      dentistId: a.dentistId,
    };
  }

  private toResponse(a: Appointment): Record<string, unknown> {
    const start = clockMinutes(a.startTime) ?? 0;
    return {
      id: a.id,
      status: a.status,
      day: jalali(a.day),
      // Days from today: negative once past. For «today», «tomorrow».
      days: differenceInCalendarDays(storedDate(a.day), new Date()),
      time: formatClock(start),
      end: formatClock(start + a.durationMinutes),
      minutes: a.durationMinutes,
      reason: a.reason,
      recordedName: a.recordedName,
      // The number given for the booking, or else the file's.
      mobile: a.mobile ?? a.patient?.mobile ?? null,
      patient: a.patient
        ? {
            id: a.patient.id,
            fileNo: a.patient.fileNo,
            fullName: fullName(a.patient),
            // What a dentist must not miss, on the visit as on the file.
            medicalHistory: a.patient.medicalHistory?.trim() || null,
          }
        : null,
      labCase: a.labCase
        ? {
            id: a.labCase.id,
            labName: a.labCase.lab?.name ?? null,
            workTypes: a.labCase.workTypes,
            teethFdi: a.labCase.teethFdi,
          }
        : null,
      followUp: a.surgery
        ? {
            id: a.surgery.id,
            kind: a.surgery.kind,
            implantRegistryNo: a.surgery.implantRegistryNo,
          }
        : null,
      dentist: a.dentist ? { id: a.dentist.id, name: a.dentist.name } : null,
      // What was done, in the order it was recorded.
      treatments: [...(a.treatments ?? [])]
        .sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime())
        .map((t) => ({
          id: t.id,
          treatmentTypeId: t.treatmentTypeId,
          name: t.treatmentType.nameFa,
          teethFdi: t.teethFdi,
          dentist: t.dentist
            ? { id: t.dentist.id, name: t.dentist.name }
            : null,
        })),
      /** Optimistic-concurrency token; send back as `expectedVersion` on every change. */
      version: a.version,
    };
  }

  private dayOnly(
    r: DayOnlyRow,
    kind: 'labCase' | 'followUp',
  ): Record<string, unknown> {
    return {
      kind,
      id: r.id,
      day: jalali(r.day),
      recordedName: r.recordedName,
      mobile: r.mobile,
      patient: r.patientId
        ? {
            id: r.patientId,
            fileNo: r.fileNo,
            fullName: `${r.firstName ?? ''} ${r.lastName ?? ''}`.trim(),
          }
        : null,
      ...(kind === 'labCase'
        ? { labName: r.labName, workTypes: r.workTypes }
        : { surgeryKind: r.kind }),
    };
  }
}

interface DayOnlyRow {
  id: string;
  recordedName: string;
  day: Date | string;
  workTypes?: string[];
  labName?: string;
  kind?: string;
  patientId: string | null;
  fileNo: string | null;
  firstName: string | null;
  lastName: string | null;
  mobile: string | null;
}
