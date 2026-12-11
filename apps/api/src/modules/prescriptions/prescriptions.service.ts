import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Not, Repository } from 'typeorm';

import { PrescriptionTemplate } from './prescription-template.entity';
import { PatientPrescription } from './patient-prescription.entity';
import type { PrescriptionLine } from './prescription-line';
import {
  PrescriptionBodyDto,
  PrescriptionLineDto,
  UpdatePrescriptionTemplateDto,
} from './dto/prescription.dto';
import { Patient } from '../patients/patient.entity';
import { AuditService } from '../../application/services/audit.service';
import { AppException } from '../../application/errors/app.exception';
import { ErrorCode, loosePersianKey } from '../../domain';

/** A line as stored: every field present, blanks as null. */
function toLine(line: PrescriptionLineDto): PrescriptionLine {
  return {
    drug: line.drug,
    quantity: line.quantity || null,
    instruction: line.instruction || null,
  };
}

/**
 * The clinic's ready-made prescriptions, and the ones printed for each
 * patient. A ready-made one is edited like any record, versioned; a printed
 * one is a copy of what went on paper and is never changed.
 */
@Injectable()
export class PrescriptionsService {
  constructor(
    @InjectRepository(PrescriptionTemplate)
    private readonly templates: Repository<PrescriptionTemplate>,
    @InjectRepository(PatientPrescription)
    private readonly issued: Repository<PatientPrescription>,
    private readonly audit: AuditService,
  ) {}

  /** Every ready-made prescription; the page puts them in alphabetical order. */
  async listTemplates(): Promise<unknown[]> {
    const rows = await this.templates.find({ order: { createdAt: 'ASC' } });
    return rows.map((t) => this.toTemplate(t));
  }

  async createTemplate(
    dto: PrescriptionBodyDto,
    userId: string | null,
  ): Promise<unknown> {
    return this.templates.manager.transaction(async (manager) => {
      const template = manager.getRepository(PrescriptionTemplate).create();
      await this.assign(manager, template, dto);
      const saved = await manager
        .getRepository(PrescriptionTemplate)
        .save(template);
      await this.audit.recordRequired(
        {
          userId,
          action: 'create',
          entity: 'prescription_template',
          entityId: saved.id,
          changes: { title: saved.title, lines: saved.lines },
        },
        manager,
      );
      return this.toTemplate(saved);
    });
  }

  async updateTemplate(
    id: string,
    { expectedVersion, ...dto }: UpdatePrescriptionTemplateDto,
    userId: string | null,
  ): Promise<unknown> {
    return this.templates.manager.transaction(async (manager) => {
      const template = await this.lock(manager, id);
      if (template.version !== expectedVersion) {
        throw AppException.conflict(ErrorCode.PrescriptionTemplateModified);
      }
      const before = { title: template.title, lines: template.lines };
      await this.assign(manager, template, dto);
      const saved = await manager
        .getRepository(PrescriptionTemplate)
        .save(template);
      await this.audit.recordRequired(
        {
          userId,
          action: 'update',
          entity: 'prescription_template',
          entityId: id,
          changes: {
            before,
            after: { title: saved.title, lines: saved.lines },
          },
        },
        manager,
      );
      return this.toTemplate(saved);
    });
  }

  async removeTemplate(id: string, userId: string | null): Promise<void> {
    await this.templates.manager.transaction(async (manager) => {
      const template = await this.lock(manager, id);
      await manager.getRepository(PrescriptionTemplate).delete({ id });
      await this.audit.recordRequired(
        {
          userId,
          action: 'delete',
          entity: 'prescription_template',
          entityId: id,
          changes: { title: template.title, lines: template.lines },
        },
        manager,
      );
    });
  }

  /** What was printed for a patient, newest first. */
  async listForPatient(patientId: string): Promise<unknown[]> {
    const rows = await this.issued.find({
      where: { patientId },
      order: { issuedAt: 'DESC' },
    });
    return rows.map((p) => this.toIssued(p));
  }

  /** Record a prescription as it is printed. An archived patient gets none. */
  async issue(
    patientId: string,
    dto: PrescriptionBodyDto,
    userId: string | null,
  ): Promise<unknown> {
    return this.issued.manager.transaction(async (manager) => {
      const patient = await manager.getRepository(Patient).findOne({
        where: { id: patientId },
        select: { id: true },
      });
      if (!patient) throw AppException.notFound(ErrorCode.PatientNotFound);
      const saved = await manager.getRepository(PatientPrescription).save(
        manager.getRepository(PatientPrescription).create({
          patientId,
          title: dto.title,
          lines: dto.lines.map(toLine),
          createdById: userId,
        }),
      );
      await this.audit.recordRequired(
        {
          userId,
          action: 'create',
          entity: 'patient_prescription',
          entityId: saved.id,
          changes: { patientId, title: saved.title },
        },
        manager,
      );
      return this.toIssued(saved);
    });
  }

  private async lock(
    manager: EntityManager,
    id: string,
  ): Promise<PrescriptionTemplate> {
    const template = await manager.getRepository(PrescriptionTemplate).findOne({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!template) {
      throw AppException.notFound(ErrorCode.PrescriptionTemplateNotFound);
    }
    return template;
  }

  private async assign(
    manager: EntityManager,
    template: PrescriptionTemplate,
    dto: PrescriptionBodyDto,
  ): Promise<void> {
    const normalizedTitle = loosePersianKey(dto.title);
    const clash = await manager.getRepository(PrescriptionTemplate).findOne({
      where: {
        normalizedTitle,
        ...(template.id ? { id: Not(template.id) } : {}),
      },
      select: { id: true },
    });
    if (clash) {
      throw AppException.conflict(ErrorCode.PrescriptionTemplateTitleTaken, {
        title: dto.title,
      });
    }
    template.title = dto.title;
    template.normalizedTitle = normalizedTitle;
    template.lines = dto.lines.map(toLine);
  }

  private toTemplate(t: PrescriptionTemplate): Record<string, unknown> {
    return {
      id: t.id,
      title: t.title,
      lines: t.lines,
      /** Optimistic-concurrency token; send back as `expectedVersion` on update. */
      version: t.version,
    };
  }

  private toIssued(p: PatientPrescription): Record<string, unknown> {
    return {
      id: p.id,
      title: p.title,
      lines: p.lines,
      issuedAt: p.issuedAt,
    };
  }
}
