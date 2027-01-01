import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Not, Repository } from 'typeorm';

import { Patient } from './patient.entity';
import { PatientTreatment } from '../treatments/patient-treatment.entity';
import { lockPatientLabCases, refreshLabSearch } from '../labs/lab-search';
import { todayIso } from '../labs/lab-stage';
import { TreatmentType } from '../treatments/treatment-type.entity';
import { ReferralSource } from '../treatments/referral-source.entity';
import {
  CreatePatientDto,
  TreatmentInputDto,
  UpdatePatientDto,
} from './dto/patient.dto';
import { QueryPatientsDto } from './dto/query-patients.dto';
import {
  exactIdentifier,
  identifierQuery,
  PatientQueryBuilder,
  type IdentifierMatch,
} from './patient-query.builder';
import {
  duplicateCriteria,
  duplicateRank,
  duplicateReasons,
  hasCriteria,
  type DuplicateQuery,
  type PossibleDuplicate,
} from './possible-duplicates';
import { PageResult } from '../../presentation/http/dto/pagination.dto';
import { PatientResponse, toPatientResponse } from './patient.mapper';
import { JalaliDate } from '../../domain';
import { searchKey, normalizeForDisplay, loosePersianKey } from '../../domain';
import { classifyReferral } from '../../domain';
import { DatePrecisionEnum } from '../../domain';
import { AuditService } from '../../application/services/audit.service';
import { assertMayWriteClinicalNotes } from '../../application/policies/clinical-notes.policy';
import { AppException } from '../../application/errors/app.exception';
import { ErrorCode } from '../../domain';

@Injectable()
export class PatientsService {
  constructor(
    @InjectRepository(Patient) private readonly patients: Repository<Patient>,
    @InjectRepository(ReferralSource)
    private readonly referrals: Repository<ReferralSource>,
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {
    this.queries = new PatientQueryBuilder(this.patients);
  }

  /** Owns how the practice searches; this service owns what happens to records. */
  private readonly queries: PatientQueryBuilder;

  // ── Read ─────────────────────────────────────────────────────────

  /**
   * Paged patient list.
   *
   * Treatments are fetched in a second query for the page's patients rather
   * than joined in. A one-to-many join plus LIMIT forces TypeORM into a
   * distinct-subquery rewrite that both breaks ordering and reads far more
   * rows than the page needs.
   */
  async findAll(dto: QueryPatientsDto): Promise<PageResult<PatientResponse>> {
    const qb = this.queries.build(dto).skip(dto.skip).take(dto.limit);
    const [rows, total] = await qb.getManyAndCount();
    const [cameOn] = await Promise.all([
      this.lastArrivals(rows.map((p) => p.id)),
      this.attachTreatments(rows),
    ]);
    return PageResult.of(
      rows.map((p) => toPatientResponse(p, cameOn.get(p.id) ?? null)),
      total,
      dto,
    );
  }

  /** The ISO day each of these patients last came, by the visits marked «آمد». */
  private async lastArrivals(ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = await this.dataSource.query<
      Array<{ patientId: string; day: string }>
    >(
      `SELECT "patientId", max(day)::text AS day FROM appointments
        WHERE "patientId" = ANY($1) AND status = 'arrived'
        GROUP BY "patientId"`,
      [ids],
    );
    return new Map(rows.map((r) => [r.patientId, r.day]));
  }

  /** Load treatments for an already-paged set of patients, in one query. */
  private async attachTreatments(patients: Patient[]): Promise<void> {
    if (!patients.length) return;
    const links = await this.dataSource.getRepository(PatientTreatment).find({
      where: { patientId: In(patients.map((p) => p.id)) },
      relations: { treatmentType: true },
    });
    const byPatient = new Map<string, PatientTreatment[]>();
    for (const link of links) {
      const list = byPatient.get(link.patientId) ?? [];
      list.push(link);
      byPatient.set(link.patientId, list);
    }
    for (const p of patients) {
      p.treatments = (byPatient.get(p.id) ?? []).sort(
        (a, b) =>
          (a.treatmentType?.sortOrder ?? 0) - (b.treatmentType?.sortOrder ?? 0),
      );
    }
  }

  async findOne(id: string): Promise<PatientResponse> {
    const patient = await this.patients.findOne({
      where: { id },
      relations: {
        referralSource: true,
        treatments: { treatmentType: true },
        implantCases: true,
        orthoCases: true,
      },
      withDeleted: true,
    });
    if (!patient) throw AppException.notFound(ErrorCode.PatientNotFound);
    return this.detailed(patient);
  }

  private async detailed(patient: Patient): Promise<PatientResponse> {
    const cameOn = await this.lastArrivals([patient.id]);
    return toPatientResponse(patient, cameOn.get(patient.id) ?? null, true);
  }

  async findByFileNo(fileNo: string): Promise<PatientResponse> {
    const patient = await this.patients.findOne({
      where: { fileNo },
      relations: { referralSource: true, treatments: { treatmentType: true } },
    });
    if (!patient)
      throw AppException.notFound(ErrorCode.PatientNotFound, { fileNo });
    return this.detailed(patient);
  }

  /**
   * Type-ahead for the search bar. Returns the few best matches only, matched
   * and ranked exactly as the patient list is, so a name that the list finds
   * is never missing from the suggestions just because it was typed in
   * fragments or in a different word order.
   */
  async suggest(
    q: string,
    limit = 8,
  ): Promise<
    Array<
      Pick<PatientResponse, 'id' | 'fileNo' | 'fullName' | 'mobile'> & {
        /** Set when a typed number is this patient's own — the search box opens it on Enter. */
        match: IdentifierMatch | null;
      }
    >
  > {
    const qb = this.queries.suggest(q, limit);
    if (!qb) return [];
    const rows = await qb.getMany();
    const ids = identifierQuery(q);

    return rows.map((p) => ({
      id: p.id,
      fileNo: p.fileNo,
      fullName: `${p.firstName} ${p.lastName}`.trim(),
      mobile: p.mobile,
      match: exactIdentifier(ids, p),
    }));
  }

  /**
   * Distinct first/last-name spellings already on file, for the registration
   * form's autocomplete — folded with {@link loosePersianKey} so visual
   * duplicates ("علي" vs "علی") collapse into one suggestion (the spelling
   * used most often) instead of listing both, which is what nudges new
   * entries toward the spelling already in use rather than adding a third.
   */
  async nameSuggestions(
    field: 'firstName' | 'lastName',
  ): Promise<Array<{ name: string; count: number }>> {
    const rows = await this.patients
      .createQueryBuilder('p')
      .select(`p."${field}"`, 'name')
      .addSelect('COUNT(*)', 'count')
      .where(`p."${field}" != ''`)
      .groupBy(`p."${field}"`)
      .getRawMany<{ name: string; count: string }>();

    const variantsByKey = new Map<
      string,
      Array<{ name: string; count: number }>
    >();
    for (const row of rows) {
      const key = loosePersianKey(row.name);
      if (!key) continue;
      const list = variantsByKey.get(key) ?? [];
      list.push({ name: row.name, count: Number(row.count) });
      variantsByKey.set(key, list);
    }

    return [...variantsByKey.values()]
      .map((variants) => ({
        name: variants.reduce((a, b) => (b.count > a.count ? b : a)).name,
        count: variants.reduce((sum, v) => sum + v.count, 0),
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }

  /**
   * Existing records that may be the person the registration form describes,
   * strongest match first. A warning for the form, never a refusal: two
   * people can share a name, and a family shares a phone.
   */
  async possibleDuplicates(
    query: DuplicateQuery,
    limit = 5,
  ): Promise<PossibleDuplicate[]> {
    const criteria = duplicateCriteria(query);
    if (!hasCriteria(criteria)) return [];
    // Fetched past the cut so the ranking, not row order, picks the few shown.
    const rows = await this.queries.possibleDuplicates(criteria, 50).getMany();
    return rows
      .map((p) => ({ p, reasons: duplicateReasons(criteria, p) }))
      .filter(({ reasons }) => reasons.length > 0)
      .sort((a, b) => duplicateRank(b.reasons) - duplicateRank(a.reasons))
      .slice(0, limit)
      .map(({ p, reasons }) => ({
        id: p.id,
        fileNo: p.fileNo,
        fullName: p.fullName,
        fatherName: p.fatherName,
        archived: p.deletedAt !== null,
        reasons,
      }));
  }

  /** The next unused file number, so staff never have to guess one. */
  async nextFileNo(): Promise<{ fileNo: string }> {
    const row = await this.dataSource.query<Array<{ max: string | null }>>(
      `SELECT max("fileNo"::bigint)::text AS max FROM patients WHERE "fileNo" ~ '^[0-9]+$'`,
    );
    // BigInt, not Number: a file number can be longer than Number keeps exact.
    return { fileNo: String(BigInt(row[0]?.max ?? '0') + 1n) };
  }

  // ── Write ────────────────────────────────────────────────────────

  async create(
    dto: CreatePatientDto,
    userId: string | null,
    role?: string,
  ): Promise<PatientResponse> {
    // Not the medical history: whoever opens the file is the one who asks for
    // it, and a file saved without it reads as a patient with nothing to report.
    assertMayWriteClinicalNotes(role, [[dto.notes, null]]);
    const id = await this.dataSource.transaction(async (manager) => {
      const clash = await manager.findOne(Patient, {
        where: { fileNo: dto.fileNo },
        withDeleted: true,
      });
      if (clash) {
        throw AppException.conflict(ErrorCode.FileNumberTaken, {
          fileNo: dto.fileNo,
        });
      }

      const patient = manager.create(Patient);
      await this.assign(patient, dto, manager.getRepository(ReferralSource));
      patient.createdById = userId;
      patient.updatedById = userId;
      patient.isImported = false;

      const row = await manager.save(Patient, patient);
      if (dto.treatments?.length) {
        await this.syncTreatments(manager, row.id, dto.treatments);
      }

      const created = await this.findPatientForAudit(manager, row.id);
      await this.audit.recordRequired(
        {
          userId,
          action: 'create',
          entity: 'patient',
          entityId: row.id,
          changes: this.snapshot(created),
        },
        manager,
      );
      return row.id;
    });
    return this.findOne(id);
  }

  async update(
    id: string,
    dto: UpdatePatientDto,
    userId: string | null,
    role?: string,
  ): Promise<PatientResponse> {
    await this.dataSource.transaction(async (manager) => {
      // A new file number is written on the patient's lab cases too, and those
      // are locked before the patient, as a booking for one does. Read without
      // a lock: a number changed meanwhile fails the version check below.
      if (
        dto.fileNo &&
        (await manager.existsBy(Patient, { id, fileNo: Not(dto.fileNo) }))
      ) {
        await lockPatientLabCases(manager, id);
      }

      // Row lock first, then the version check inside it. A concurrent update
      // blocks here until this one commits, re-reads the bumped version, and
      // is refused — so the check and the write are atomic, not just adjacent.
      const locked = await manager
        .getRepository(Patient)
        .createQueryBuilder('p')
        .setLock('pessimistic_write')
        .select(['p.id', 'p.version'])
        .where('p.id = :id', { id })
        .getOne();
      if (!locked) throw AppException.notFound(ErrorCode.PatientNotFound);
      // Unconditional: a caller with no version to offer has not read the
      // record it is about to overwrite, and is refused for the same reason.
      if (locked.version !== dto.expectedVersion) {
        throw AppException.conflict(ErrorCode.PatientModified);
      }

      const patient = await this.findPatientForAudit(manager, id, false, false);
      if (!patient) throw AppException.notFound(ErrorCode.PatientNotFound);
      assertMayWriteClinicalNotes(role, [
        [dto.medicalHistory, patient.medicalHistory],
        [dto.notes, patient.notes],
      ]);

      if (dto.fileNo && dto.fileNo !== patient.fileNo) {
        const clash = await manager.findOne(Patient, {
          where: { fileNo: dto.fileNo },
          withDeleted: true,
        });
        if (clash) {
          throw AppException.conflict(ErrorCode.FileNumberTaken, {
            fileNo: dto.fileNo,
          });
        }
      }

      const previousFileNo = patient.fileNo;
      const before = this.snapshot(patient);
      await this.assign(patient, dto, manager.getRepository(ReferralSource));
      patient.updatedById = userId;

      await manager.save(Patient, patient);
      if (patient.fileNo !== previousFileNo) {
        await refreshLabSearch(manager, patient.id, patient.fileNo);
      }
      if (dto.treatments !== undefined) {
        await this.syncTreatments(manager, patient.id, dto.treatments);
      }

      const updated = await this.findPatientForAudit(manager, id);
      await this.audit.recordRequired(
        {
          userId,
          action: 'update',
          entity: 'patient',
          entityId: id,
          changes: this.diff(before, this.snapshot(updated)),
        },
        manager,
      );
    });
    return this.findOne(id);
  }

  /** Archive, never destroy — a dental record is a legal document. */
  async archive(id: string, userId: string | null): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const patient = await this.findPatientForAudit(manager, id, false, false);
      if (!patient) throw AppException.notFound(ErrorCode.PatientNotFound);
      await this.assertNotBooked(manager, id);

      await manager.softDelete(Patient, id);
      await this.audit.recordRequired(
        {
          userId,
          action: 'delete',
          entity: 'patient',
          entityId: id,
          changes: { fileNo: patient.fileNo },
        },
        manager,
      );
    });
  }

  /**
   * A visit still to come is dealt with before its file goes: called off when
   * the patient is not coming, or moved to their other file when this one was
   * a duplicate. Which of the two is staff's to say, so neither is done here.
   */
  private async assertNotBooked(
    manager: EntityManager,
    patientId: string,
  ): Promise<void> {
    const [next] = await manager.query<
      Array<{ day: Date | string; time: string }>
    >(
      `SELECT day, to_char("startTime", 'HH24:MI') AS time
         FROM appointments
        WHERE "patientId" = $1 AND status = 'booked' AND day >= $2
        ORDER BY day, "startTime"
        LIMIT 1`,
      [patientId, todayIso()],
    );
    if (next) {
      throw AppException.conflict(ErrorCode.PatientHasAppointments, {
        day: JalaliDate.fromStored(next.day)!.format(),
        time: next.time,
      });
    }
    const untimed = await manager.query<Array<{ id: string }>>(
      `SELECT c.id FROM lab_cases c
          WHERE c."patientId"=$1 AND c."deletedAt" IS NULL AND c."deliveredAt" IS NULL
            AND c."appointmentAt">=$2
            AND NOT EXISTS (SELECT 1 FROM lab_case_trips t WHERE t."labCaseId"=c.id AND t."receivedAt" IS NULL)
            AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a."labCaseId"=c.id AND a.day=c."appointmentAt" AND a.status='arrived')
        UNION ALL
        SELECT s.id FROM surgery_queue s
          WHERE s."patientId"=$1 AND s."deletedAt" IS NULL AND s.status<>'cancelled'
            AND s."followUpStatus"='booked' AND s."followUpAppointmentAt">=$2
            AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a."surgeryId"=s.id AND a.day=s."followUpAppointmentAt" AND a.status='arrived')
        LIMIT 1`,
      [patientId, todayIso()],
    );
    if (untimed.length)
      throw AppException.conflict(ErrorCode.PatientHasUntimedVisit);
  }

  async restore(id: string, userId: string | null): Promise<PatientResponse> {
    await this.dataSource.transaction(async (manager) => {
      const patient = await this.findPatientForAudit(manager, id, true, false);
      if (!patient) throw AppException.notFound(ErrorCode.PatientNotFound);

      await manager.restore(Patient, id);
      await this.audit.recordRequired(
        {
          userId,
          action: 'restore',
          entity: 'patient',
          entityId: id,
          changes: { fileNo: patient.fileNo },
        },
        manager,
      );
    });
    return this.findOne(id);
  }

  /** Clear a flagged import issue once staff have checked the value. */
  async resolveIssue(
    id: string,
    field: string,
    userId: string | null,
  ): Promise<PatientResponse> {
    await this.dataSource.transaction(async (manager) => {
      // Locked, so the save cannot write back fields a concurrent edit changed.
      const patient = await manager.findOne(Patient, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!patient) throw AppException.notFound(ErrorCode.PatientNotFound);

      patient.dataIssues = (patient.dataIssues ?? []).filter(
        (issue) => issue.field !== field,
      );
      await manager.save(Patient, patient);
      await this.audit.recordRequired(
        {
          userId,
          action: 'update',
          entity: 'patient',
          entityId: id,
          changes: { resolvedIssue: field },
        },
        manager,
      );
    });
    return this.findOne(id);
  }

  // ── Mapping helpers ──────────────────────────────────────────────

  private async findPatientForAudit(
    manager: EntityManager,
    id: string,
  ): Promise<Patient>;
  private async findPatientForAudit(
    manager: EntityManager,
    id: string,
    withDeleted: boolean,
  ): Promise<Patient>;
  private async findPatientForAudit(
    manager: EntityManager,
    id: string,
    withDeleted: boolean,
    required: true,
  ): Promise<Patient>;
  private async findPatientForAudit(
    manager: EntityManager,
    id: string,
    withDeleted: boolean,
    required: false,
  ): Promise<Patient | null>;
  private async findPatientForAudit(
    manager: EntityManager,
    id: string,
    withDeleted = false,
    required = true,
  ): Promise<Patient | null> {
    const patient = await manager.findOne(Patient, {
      where: { id },
      relations: { referralSource: true, treatments: { treatmentType: true } },
      withDeleted,
    });
    if (!patient && required)
      throw AppException.notFound(ErrorCode.PatientNotFound);
    return patient;
  }

  private async assign(
    patient: Patient,
    dto: CreatePatientDto | UpdatePatientDto,
    referrals: Repository<ReferralSource> = this.referrals,
  ): Promise<void> {
    const set = <K extends keyof Patient>(
      key: K,
      value: Patient[K] | undefined,
    ): void => {
      if (value !== undefined) patient[key] = value;
    };

    set('fileNo', dto.fileNo);
    set('firstName', dto.firstName);
    set('lastName', dto.lastName);
    set('fatherName', dto.fatherName);
    set('nationalId', dto.nationalId);
    set('gender', dto.gender);
    set('mobile', dto.mobile);
    set('homePhone', dto.homePhone);
    set('occupation', dto.occupation);
    set('education', dto.education);
    set('medicalHistory', dto.medicalHistory);
    set('homeAddress', dto.homeAddress);
    set('workAddress', dto.workAddress);
    set('notes', dto.notes);

    this.assignDate(patient, 'birthDate', dto.birthDate);
    this.assignDate(patient, 'firstVisitAt', dto.firstVisitAt);
    this.assignDate(patient, 'lastVisitAt', dto.lastVisitAt);

    // A loaded `referralSource` would win over the id on save — TypeORM reads
    // the join column from the relation object — so drop it when the id moves.
    if (
      dto.referralSourceId !== undefined ||
      dto.referralSourceName !== undefined
    ) {
      delete (patient as Partial<Patient>).referralSource;
    }
    if (dto.referralSourceId !== undefined) {
      patient.referralSourceId = dto.referralSourceId;
    } else if (dto.referralSourceName !== undefined) {
      patient.referralSourceId = dto.referralSourceName
        ? (await this.findOrCreateReferral(dto.referralSourceName, referrals))
            .id
        : null;
    }

    patient.buildSearchText();
  }

  private assignDate(
    patient: Patient,
    field: 'birthDate' | 'firstVisitAt' | 'lastVisitAt',
    value: string | null | undefined,
  ): void {
    if (value === undefined) return;
    const rawField =
      field === 'birthDate'
        ? 'birthDateRaw'
        : field === 'firstVisitAt'
          ? 'firstVisitRaw'
          : 'lastVisitRaw';

    if (value === null || value === '') {
      patient[field] = null;
      patient[rawField] = null;
      if (field === 'birthDate') patient.birthDatePrecision = null;
      return;
    }

    const parsed = JalaliDate.parse(value);
    patient[field] = parsed.date;
    patient[rawField] = parsed.format();
    if (field === 'birthDate') {
      patient.birthDatePrecision = parsed.precision as DatePrecisionEnum;
    }
  }

  private async findOrCreateReferral(
    name: string,
    referrals: Repository<ReferralSource> = this.referrals,
  ): Promise<ReferralSource> {
    const normalizedName = searchKey(name);
    const existing = await referrals.findOne({ where: { normalizedName } });
    if (existing) return existing;
    return referrals.save(
      referrals.create({
        name: normalizeForDisplay(name),
        normalizedName,
        kind: classifyReferral(name),
      }),
    );
  }

  /** Synchronize selected treatment tags without erasing dates, notes, or row identity. */
  private async syncTreatments(
    manager: EntityManager,
    patientId: string,
    inputs: TreatmentInputDto[],
  ): Promise<void> {
    const requested = [
      ...new Map(inputs.map((input) => [input.code, input])).values(),
    ];
    const types = await manager.find(TreatmentType);
    const byCode = new Map(types.map((t) => [t.code, t]));

    const unknown = requested
      .map((input) => input.code)
      .filter((code) => !byCode.has(code));
    if (unknown.length) {
      throw AppException.badRequest(ErrorCode.UnknownTreatmentCode, {
        codes: unknown.join(', '),
      });
    }

    const existing = await manager.find(PatientTreatment, {
      where: { patientId },
      relations: { treatmentType: true },
    });
    const existingByType = new Map(
      existing.map((link) => [link.treatmentTypeId, link]),
    );
    const requestedTypeIds = new Set(
      requested.map((input) => byCode.get(input.code)!.id),
    );
    const removedIds = existing
      .filter((link) => !requestedTypeIds.has(link.treatmentTypeId))
      .map((link) => link.id);
    if (removedIds.length) {
      await manager.delete(PatientTreatment, { id: In(removedIds) });
    }

    const rows: PatientTreatment[] = [];
    for (const input of requested) {
      const type = byCode.get(input.code)!;
      const link =
        existingByType.get(type.id) ??
        manager.create(PatientTreatment, {
          patientId,
          treatmentTypeId: type.id,
          performedAt: null,
          performedAtRaw: null,
          notes: null,
        });

      if (input.notes !== undefined) link.notes = input.notes;
      if (input.performedAt !== undefined) {
        if (input.performedAt === null || input.performedAt === '') {
          link.performedAt = null;
          link.performedAtRaw = null;
        } else {
          const parsed = JalaliDate.parse(input.performedAt);
          link.performedAt = parsed.date;
          link.performedAtRaw = parsed.format();
        }
      }
      rows.push(link);
    }
    if (rows.length) await manager.save(PatientTreatment, rows);
  }

  private snapshot(p: Patient): Record<string, unknown> {
    return {
      fileNo: p.fileNo,
      firstName: p.firstName,
      lastName: p.lastName,
      fatherName: p.fatherName,
      nationalId: p.nationalId,
      mobile: p.mobile,
      homePhone: p.homePhone,
      gender: p.gender,
      birthDate: p.birthDateRaw,
      occupation: p.occupation,
      education: p.education,
      educationRaw: p.educationRaw,
      referralSource: p.referralSource
        ? { id: p.referralSource.id, name: p.referralSource.name }
        : null,
      medicalHistory: p.medicalHistory,
      homeAddress: p.homeAddress,
      workAddress: p.workAddress,
      firstVisitAt: p.firstVisitRaw,
      lastVisitAt: p.lastVisitRaw,
      notes: p.notes,
      treatments: (p.treatments ?? [])
        .map((link) => ({
          code: link.treatmentType?.code ?? link.treatmentTypeId,
          performedAt: link.performedAtRaw,
          notes: link.notes,
        }))
        .sort((a, b) => a.code.localeCompare(b.code)),
      dataIssues: p.dataIssues ?? [],
      isArchived: p.deletedAt !== null,
    };
  }

  private diff(
    before: Record<string, unknown>,
    after: Record<string, unknown>,
  ): Record<string, { from: unknown; to: unknown }> {
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const key of Object.keys(after)) {
      if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
        changes[key] = { from: before[key], to: after[key] };
      }
    }
    return changes;
  }
}
