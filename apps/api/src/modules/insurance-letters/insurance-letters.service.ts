import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Not, Repository } from 'typeorm';

import { InsuranceLetterTemplate } from './insurance-letter-template.entity';
import { PatientInsuranceLetter } from './patient-insurance-letter.entity';
import type { InsuranceLetterLine } from './insurance-letter-line';
import {
  InsuranceLetterLineDto,
  InsuranceLetterTemplateDto,
  IssueInsuranceLetterDto,
  UpdateInsuranceLetterTemplateDto,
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

/** Each heading once, in the order given. */
function distinct(categories: string[]): string[] {
  return [...new Set(categories)];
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
    return rows.map((l) => this.toIssued(l));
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
        select: { id: true },
      });
      if (!patient) throw AppException.notFound(ErrorCode.PatientNotFound);
      const letters = manager.getRepository(PatientInsuranceLetter);
      const { id } = await letters.save(
        letters.create({
          patientId,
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
      return this.toIssued(saved);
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
  }

  private content(t: InsuranceLetterTemplate): Record<string, unknown> {
    return { title: t.title, body: t.body, categories: t.categories };
  }

  private toTemplate(t: InsuranceLetterTemplate): Record<string, unknown> {
    return {
      id: t.id,
      title: t.title,
      body: t.body,
      categories: t.categories,
      /** Optimistic-concurrency token; send back as `expectedVersion` on update. */
      version: t.version,
    };
  }

  private toIssued(l: PatientInsuranceLetter): Record<string, unknown> {
    return {
      id: l.id,
      number: l.number,
      title: l.title,
      insurer: l.insurer,
      serviceDate: l.serviceDate,
      body: l.body,
      lines: l.lines,
      issuedAt: l.issuedAt,
    };
  }
}
