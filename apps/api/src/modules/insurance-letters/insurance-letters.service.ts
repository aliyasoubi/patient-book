import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Not, Repository } from 'typeorm';

import { ClinicLetterhead, LETTERHEAD_ID } from './clinic-letterhead.entity';
import { InsuranceLetterTemplate } from './insurance-letter-template.entity';
import { PatientInsuranceLetter } from './patient-insurance-letter.entity';
import type { InsuranceLetterLine } from './insurance-letter-line';
import {
  InsuranceLetterLineDto,
  InsuranceLetterTemplateDto,
  IssueInsuranceLetterDto,
  UpdateInsuranceLetterTemplateDto,
  UpdateLetterheadDto,
} from './dto/insurance-letter.dto';
import { Patient } from '../patients/patient.entity';
import { AuditService } from '../../application/services/audit.service';
import { AppException } from '../../application/errors/app.exception';
import { ErrorCode, loosePersianKey } from '../../domain';

/** A line as stored: every field present, blanks as null. */
function toLine(line: InsuranceLetterLineDto): InsuranceLetterLine {
  return {
    service: line.service,
    tooth: line.tooth || null,
    amount: line.amount,
  };
}

/** Each title once, in the order given. */
function distinct(titles: string[]): string[] {
  return [...new Set(titles)];
}

function fullName(patient: Pick<Patient, 'firstName' | 'lastName'>): string {
  return `${patient.firstName} ${patient.lastName}`.trim();
}

/**
 * The clinic's drafts of the letter a patient takes to their supplementary
 * insurer, and the letters issued from them. A draft is edited like any
 * record, versioned; an issued letter is a copy of what went on paper and is
 * never changed.
 */
@Injectable()
export class InsuranceLettersService {
  constructor(
    @InjectRepository(InsuranceLetterTemplate)
    private readonly templates: Repository<InsuranceLetterTemplate>,
    @InjectRepository(PatientInsuranceLetter)
    private readonly issued: Repository<PatientInsuranceLetter>,
    @InjectRepository(ClinicLetterhead)
    private readonly letterheads: Repository<ClinicLetterhead>,
    private readonly audit: AuditService,
  ) {}

  async listTemplates(): Promise<unknown[]> {
    const rows = await this.templates.find({ order: { createdAt: 'ASC' } });
    return rows.map((t) => this.toTemplate(t));
  }

  async createTemplate(
    dto: InsuranceLetterTemplateDto,
    userId: string | null,
  ): Promise<unknown> {
    return this.templates.manager.transaction(async (manager) => {
      const template = manager.getRepository(InsuranceLetterTemplate).create();
      await this.assign(manager, template, dto);
      const saved = await manager
        .getRepository(InsuranceLetterTemplate)
        .save(template);
      await this.audit.recordRequired(
        {
          userId,
          action: 'create',
          entity: 'insurance_letter_template',
          entityId: saved.id,
          changes: this.content(saved),
        },
        manager,
      );
      return this.toTemplate(saved);
    });
  }

  async updateTemplate(
    id: string,
    { expectedVersion, ...dto }: UpdateInsuranceLetterTemplateDto,
    userId: string | null,
  ): Promise<unknown> {
    return this.templates.manager.transaction(async (manager) => {
      const template = await this.lock(manager, id);
      if (template.version !== expectedVersion) {
        throw AppException.conflict(ErrorCode.InsuranceLetterTemplateModified);
      }
      const before = this.content(template);
      await this.assign(manager, template, dto);
      const saved = await manager
        .getRepository(InsuranceLetterTemplate)
        .save(template);
      await this.audit.recordRequired(
        {
          userId,
          action: 'update',
          entity: 'insurance_letter_template',
          entityId: id,
          changes: { before, after: this.content(saved) },
        },
        manager,
      );
      return this.toTemplate(saved);
    });
  }

  async removeTemplate(id: string, userId: string | null): Promise<void> {
    await this.templates.manager.transaction(async (manager) => {
      const template = await this.lock(manager, id);
      await manager.getRepository(InsuranceLetterTemplate).delete({ id });
      await this.audit.recordRequired(
        {
          userId,
          action: 'delete',
          entity: 'insurance_letter_template',
          entityId: id,
          changes: this.content(template),
        },
        manager,
      );
    });
  }

  /** The letters issued for a patient, newest first. */
  async listForPatient(patientId: string): Promise<unknown[]> {
    const rows = await this.issued.find({
      where: { patientId },
      order: { issuedAt: 'DESC' },
    });
    if (rows.length === 0) return [];
    const patient = await this.patientAsFiled(patientId);
    return rows.map((l) => this.toIssued(l, patient));
  }

  /** One letter as issued, to print again. */
  async findIssued(id: string): Promise<unknown> {
    const letter = await this.issued.findOneBy({ id });
    if (!letter) throw AppException.notFound(ErrorCode.InsuranceLetterNotFound);
    return this.toIssued(letter, await this.patientAsFiled(letter.patientId));
  }

  async letterhead(): Promise<unknown> {
    return this.toLetterhead(
      await this.letterheads.findOneByOrFail({ id: LETTERHEAD_ID }),
    );
  }

  async updateLetterhead(
    { expectedVersion, ...dto }: UpdateLetterheadDto,
    userId: string | null,
  ): Promise<unknown> {
    return this.letterheads.manager.transaction(async (manager) => {
      const letterheads = manager.getRepository(ClinicLetterhead);
      const letterhead = await letterheads.findOneOrFail({
        where: { id: LETTERHEAD_ID },
        lock: { mode: 'pessimistic_write' },
      });
      if (letterhead.version !== expectedVersion) {
        throw AppException.conflict(ErrorCode.LetterheadModified);
      }
      const before = this.letterheadContent(letterhead);
      const saved = await letterheads.save(
        letterheads.merge(letterhead, {
          name: dto.name,
          title: dto.title,
          licenseNo: dto.licenseNo,
          phone: dto.phone,
          address: dto.address,
          topMm: dto.topMm,
          bottomMm: dto.bottomMm,
          landscapeTopMm: dto.landscapeTopMm ?? letterhead.landscapeTopMm,
          landscapeBottomMm:
            dto.landscapeBottomMm ?? letterhead.landscapeBottomMm,
        }),
      );
      await this.audit.recordRequired(
        {
          userId,
          action: 'update',
          entity: 'clinic_letterhead',
          entityId: String(LETTERHEAD_ID),
          changes: { before, after: this.letterheadContent(saved) },
        },
        manager,
      );
      return this.toLetterhead(saved);
    });
  }

  /** Record a letter as it is printed. An archived patient gets none. */
  async issue(
    patientId: string,
    dto: IssueInsuranceLetterDto,
    userId: string | null,
  ): Promise<unknown> {
    return this.issued.manager.transaction(async (manager) => {
      const patient = await manager.getRepository(Patient).findOne({
        where: { id: patientId },
        select: { id: true, firstName: true, lastName: true, nationalId: true },
      });
      if (!patient) throw AppException.notFound(ErrorCode.PatientNotFound);
      const letters = manager.getRepository(PatientInsuranceLetter);
      const { id } = await letters.save(
        letters.create({
          patientId,
          patientName: fullName(patient),
          nationalId: patient.nationalId ?? dto.nationalId ?? null,
          title: dto.title,
          insurer: dto.insurer || null,
          serviceDate: dto.serviceDate || null,
          body: dto.body,
          lines: dto.lines.map(toLine),
          createdById: userId,
        }),
      );
      // Read back for the number the database gave it.
      const saved = await letters.findOneByOrFail({ id });
      await this.audit.recordRequired(
        {
          userId,
          action: 'create',
          entity: 'patient_insurance_letter',
          entityId: saved.id,
          changes: {
            patientId,
            number: saved.number,
            title: saved.title,
            insurer: saved.insurer,
            serviceDate: saved.serviceDate,
            lines: saved.lines,
          },
        },
        manager,
      );
      return this.toIssued(saved, patient);
    });
  }

  /** The patient's name and national id today, an archived one's too. */
  private patientAsFiled(id: string): Promise<Patient | null> {
    return this.issued.manager.getRepository(Patient).findOne({
      where: { id },
      select: { id: true, firstName: true, lastName: true, nationalId: true },
      withDeleted: true,
    });
  }

  private async lock(
    manager: EntityManager,
    id: string,
  ): Promise<InsuranceLetterTemplate> {
    const template = await manager
      .getRepository(InsuranceLetterTemplate)
      .findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
    if (!template) {
      throw AppException.notFound(ErrorCode.InsuranceLetterTemplateNotFound);
    }
    return template;
  }

  private async assign(
    manager: EntityManager,
    template: InsuranceLetterTemplate,
    dto: InsuranceLetterTemplateDto,
  ): Promise<void> {
    const normalizedTitle = loosePersianKey(dto.title);
    const clash = await manager.getRepository(InsuranceLetterTemplate).findOne({
      where: {
        normalizedTitle,
        ...(template.id ? { id: Not(template.id) } : {}),
      },
      select: { id: true },
    });
    if (clash) {
      throw AppException.conflict(ErrorCode.InsuranceLetterTemplateTitleTaken, {
        title: dto.title,
      });
    }
    template.title = dto.title;
    template.normalizedTitle = normalizedTitle;
    template.body = dto.body;
    template.categories = distinct(dto.categories);
    template.kind = dto.kind ?? template.kind ?? 'invoice';
    template.services = dto.services
      ? distinct(dto.services)
      : (template.services ?? []);
  }

  private content(t: InsuranceLetterTemplate): Record<string, unknown> {
    return {
      kind: t.kind,
      title: t.title,
      body: t.body,
      categories: t.categories,
      services: t.services,
    };
  }

  private toTemplate(t: InsuranceLetterTemplate): Record<string, unknown> {
    return {
      id: t.id,
      ...this.content(t),
      /** Optimistic-concurrency token; send back as `expectedVersion` on update. */
      version: t.version,
    };
  }

  private letterheadContent(h: ClinicLetterhead): Record<string, unknown> {
    return {
      name: h.name,
      title: h.title,
      licenseNo: h.licenseNo,
      phone: h.phone,
      address: h.address,
      topMm: h.topMm,
      bottomMm: h.bottomMm,
      landscapeTopMm: h.landscapeTopMm,
      landscapeBottomMm: h.landscapeBottomMm,
    };
  }

  private toLetterhead(h: ClinicLetterhead): Record<string, unknown> {
    return { ...this.letterheadContent(h), version: h.version };
  }

  /** `patient` fills in for a letter from before its name was kept with it. */
  private toIssued(
    l: PatientInsuranceLetter,
    patient: Patient | null,
  ): Record<string, unknown> {
    const kept = l.patientName !== null || !patient;
    return {
      id: l.id,
      number: l.number,
      patientId: l.patientId,
      patientName: kept ? (l.patientName ?? '') : fullName(patient),
      nationalId: kept ? l.nationalId : patient.nationalId,
      title: l.title,
      insurer: l.insurer,
      serviceDate: l.serviceDate,
      body: l.body,
      lines: l.lines,
      issuedAt: l.issuedAt,
    };
  }
}
