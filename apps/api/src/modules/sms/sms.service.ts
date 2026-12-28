import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { addDays, format as formatJalali } from 'date-fns-jalali';
import { EntityManager, Repository } from 'typeorm';

import { QueryRecallsDto, SendRecallsDto, SmsSettingsDto } from './dto/sms.dto';
import { SmsAccount, SmsFailure, SmsGateway } from './sms-gateway';
import { fillText, hasUnknownField, namesVisit } from './sms-text';
import { openToken, sealToken } from './sms-token';
import {
  SmsMessage,
  SmsOptOut,
  SmsSettings,
  SmsStatus,
  SmsTemplate,
} from './sms.entity';
import { AppException } from '../../application/errors/app.exception';
import { AuditService } from '../../application/services/audit.service';
import type { AppConfig } from '../../config/configuration';
import {
  ErrorCode,
  JalaliDate,
  MobileNumber,
  storedDate,
  toPersianDigits,
} from '../../domain';
import { todayIso } from '../labs/lab-stage';
import { inactiveSql, lastSeenSql } from '../patients/patient-query.builder';
import { Patient } from '../patients/patient.entity';

/** Invitations listed, and so sent, at a time: as many calls as a front desk can take. */
const RECALLS_SHOWN = 50;
/** Months before a number invited once is invited again. */
const RECALL_GAP_MONTHS = 6;
const MESSAGES_SHOWN = 200;

type Draft = Pick<
  SmsMessage,
  | 'kind'
  | 'patientId'
  | 'appointmentId'
  | 'visitDay'
  | 'visitTime'
  | 'name'
  | 'mobile'
  | 'body'
>;

/** What came of a batch; `failure` is why, when any did not go. */
export interface SendResult {
  sent: number;
  failed: number;
  unknown: number;
  failure: SmsFailure | null;
}

interface ReminderRow {
  id: string;
  day: Date | string;
  startTime: string;
  recordedName: string;
  mobile: string | null;
  patientId: string | null;
  fileNo: string | null;
  dentist: string | null;
  status: SmsStatus | null;
  failure: SmsFailure | null;
}

interface RecallRow {
  id: string;
  fileNo: string;
  firstName: string;
  lastName: string;
  mobile: string;
  seen: Date | string | null;
}

/** «۱۰:۳۰» */
const clock = (time: string): string => toPersianDigits(time.slice(0, 5));

/** «شنبه ۵ دی» */
const dayInWords = (day: Date | string): string =>
  toPersianDigits(formatJalali(storedDate(day), 'EEEE d MMMM'));

const validMobile = (mobile: string | null): string | null =>
  mobile ? (MobileNumber.tryCreate(mobile)?.value ?? null) : null;

/**
 * Text messages to patients: a reminder of a visit booked, and an invitation
 * to those not seen for long. Staff look the list over and press send;
 * nothing goes out by itself.
 *
 * A message is written down before it is handed to the provider, under one
 * lock and only for those still due, so two desks pressing send at once, or
 * one pressing twice, message nobody twice. One whose fate is unknown counts
 * as sent.
 */
@Injectable()
export class SmsService {
  constructor(
    @InjectRepository(SmsMessage)
    private readonly log: Repository<SmsMessage>,
    private readonly gateway: SmsGateway,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  // -- Setup ----------------------------------------------------------------

  async setup() {
    const [settings, templates] = await Promise.all([
      this.settings(),
      this.log.manager.getRepository(SmsTemplate).find({
        order: { sortOrder: 'ASC' },
      }),
    ]);
    return {
      configured: this.accountOf(settings) !== null,
      provider: settings.provider,
      line: settings.line,
      hasToken: openToken(settings.token, this.secret()) !== null,
      clinicName: settings.clinicName,
      clinicPhone: settings.clinicPhone,
      templates: templates.map((t) => ({
        id: t.id,
        kind: t.kind,
        title: t.title,
        body: t.body,
      })),
    };
  }

  /**
   * The token is tried before it is kept, by asking for the credit: one the
   * provider refuses is refused here. One that could not be tried — the
   * provider is not answering — is kept, and `check` says so.
   */
  async saveSettings(dto: SmsSettingsDto, userId: string) {
    const current = await this.settings();
    const kept =
      current.provider === dto.provider
        ? openToken(current.token, this.secret())
        : null;
    const token = dto.token ?? kept;
    if (!token) throw AppException.badRequest(ErrorCode.SmsTokenRequired);

    const check = await this.gateway.check({
      provider: dto.provider,
      line: dto.line,
      token,
    });
    if (check === 'credentials') {
      throw AppException.badRequest(ErrorCode.SmsTokenRefused);
    }
    await this.log.manager.transaction(async (manager) => {
      const changes = {
        provider: dto.provider,
        line: dto.line,
        clinicName: dto.clinicName,
        clinicPhone: dto.clinicPhone,
      };
      await manager.getRepository(SmsSettings).update(1, {
        ...changes,
        ...(dto.token || !current.token
          ? { token: sealToken(token, this.secret()) }
          : {}),
      });
      await this.audit.recordRequired(
        {
          userId,
          action: 'update',
          entity: 'sms_settings',
          changes: { ...changes, tokenChanged: !!dto.token },
        },
        manager,
      );
    });
    return { ...(await this.setup()), check };
  }

  async saveTemplate(id: string, body: string, userId: string) {
    await this.log.manager.transaction(async (manager) => {
      const repo = manager.getRepository(SmsTemplate);
      const template = await repo.findOneBy({ id });
      if (!template) throw AppException.notFound(ErrorCode.NotFound);
      if (
        hasUnknownField(body) ||
        (template.kind === 'recall' && namesVisit(body))
      ) {
        throw AppException.badRequest(ErrorCode.SmsTextInvalid);
      }
      await repo.update(id, { body });
      await this.audit.recordRequired(
        {
          userId,
          action: 'update',
          entity: 'sms_template',
          entityId: id,
          changes: { before: template.body, after: body },
        },
        manager,
      );
    });
    return this.setup();
  }

  // -- Reminders ------------------------------------------------------------

  /** Everyone booked on the day, those reminded or with no mobile included: the desk calls those. */
  async reminders(inDays: number) {
    const day = JalaliDate.fromDate(addDays(new Date(), inDays))!;
    const manager = this.log.manager;
    const [settings, template, rows] = await Promise.all([
      this.settings(),
      this.reminderTemplate(manager),
      this.reminderRows(manager, 'a.day = $3', [day.toIsoDate()]),
    ]);
    return {
      day: day.format(),
      rows: rows.map((r) => ({
        id: r.id,
        name: r.recordedName,
        patientId: r.patientId,
        fileNo: r.fileNo,
        mobile: validMobile(r.mobile),
        time: r.startTime.slice(0, 5),
        dentist: r.dentist,
        status: r.status,
        failure: r.failure,
        body: this.reminderText(template, settings, r),
      })),
    };
  }

  async sendReminders(ids: string[], userId: string): Promise<SendResult> {
    const settings = await this.settings();
    const account = this.requireAccount(settings);
    return this.send(account, userId, async (manager) => {
      const template = await this.reminderTemplate(manager);
      const rows = await this.reminderRows(manager, 'a.id = ANY($3)', [ids]);
      return rows.flatMap((r): Draft[] => {
        const mobile = validMobile(r.mobile);
        if (!mobile || (r.status && r.status !== 'failed')) return [];
        return [
          {
            kind: 'reminder',
            patientId: r.patientId,
            appointmentId: r.id,
            visitDay: JalaliDate.fromStored(r.day)!.toIsoDate(),
            visitTime: r.startTime,
            name: r.recordedName,
            mobile,
            body: this.reminderText(template, settings, r),
          },
        ];
      });
    });
  }

  /**
   * Visits still to come, by hour, each with its latest reminder for the day
   * and hour it is at now: moved since, it has none.
   */
  private reminderRows(
    manager: EntityManager,
    where: string,
    params: unknown[],
  ): Promise<ReminderRow[]> {
    return manager.query<ReminderRow[]>(
      `SELECT a.id, a.day, a."startTime", a."recordedName",
              COALESCE(a.mobile, p.mobile) AS mobile,
              p.id AS "patientId", p."fileNo", d.name AS dentist,
              m.status, m.failure
         FROM appointments a
         LEFT JOIN patients p ON p.id = a."patientId" AND p."deletedAt" IS NULL
         LEFT JOIN dentists d ON d.id = a."dentistId"
         LEFT JOIN LATERAL (
           SELECT status, failure FROM sms_messages
            WHERE "appointmentId" = a.id AND "visitDay" = a.day
              AND "visitTime" = a."startTime"
            ORDER BY (status = 'failed'), "createdAt" DESC LIMIT 1) m ON true
        WHERE a.status = 'booked' AND ${where}
          AND (a.day > $1 OR (a.day = $1 AND a."startTime" > $2))
        ORDER BY a."startTime", a."createdAt"`,
      [todayIso(), formatJalali(new Date(), 'HH:mm'), ...params],
    );
  }

  private async reminderTemplate(manager: EntityManager): Promise<string> {
    const template = await manager
      .getRepository(SmsTemplate)
      .findOneByOrFail({ kind: 'reminder' });
    return template.body;
  }

  private reminderText(
    body: string,
    settings: SmsSettings,
    r: ReminderRow,
  ): string {
    return fillText(body, {
      name: r.recordedName,
      day: dayInWords(r.day),
      time: clock(r.startTime),
      clinic: settings.clinicName,
      phone: toPersianDigits(settings.clinicPhone),
    });
  }

  // -- Invitations ----------------------------------------------------------

  async recalls({ months, templateId }: QueryRecallsDto) {
    const manager = this.log.manager;
    const [settings, body, rows] = await Promise.all([
      this.settings(),
      this.recallTemplate(manager, templateId),
      this.recallRows(manager, months, RECALLS_SHOWN + 1),
    ]);
    return {
      more: rows.length > RECALLS_SHOWN,
      rows: rows.slice(0, RECALLS_SHOWN).map((r) => ({
        id: r.id,
        name: fullName(r),
        fileNo: r.fileNo,
        mobile: r.mobile,
        lastSeen: r.seen ? JalaliDate.fromStored(r.seen)!.format() : null,
        body: this.recallText(body, settings, r),
      })),
    };
  }

  async sendRecalls(
    { months, templateId, ids }: SendRecallsDto,
    userId: string,
  ): Promise<SendResult> {
    const settings = await this.settings();
    const account = this.requireAccount(settings);
    return this.send(account, userId, async (manager) => {
      const body = await this.recallTemplate(manager, templateId);
      const rows = await this.recallRows(manager, months, ids.length, ids);
      return rows.map((r): Draft => ({
        kind: 'recall',
        patientId: r.id,
        appointmentId: null,
        visitDay: null,
        visitTime: null,
        name: fullName(r),
        mobile: r.mobile,
        body: this.recallText(body, settings, r),
      }));
    });
  }

  /**
   * Not seen for `months` and not booked, one to a number — a family shares a
   * phone — whose number has not been invited lately, asked not to be, or
   * turned out not to take messages. Latest seen first: the likeliest to come.
   */
  private recallRows(
    manager: EntityManager,
    months: number,
    limit: number,
    ids: string[] | null = null,
  ): Promise<RecallRow[]> {
    return manager.query<RecallRow[]>(
      `SELECT * FROM (
         SELECT DISTINCT ON (p.mobile) p.id, p."fileNo", p."firstName",
                p."lastName", p.mobile, ${lastSeenSql('p')} AS seen
           FROM patients p
          WHERE p."deletedAt" IS NULL AND p.mobile ~ '^09[0-9]{9}$'
            AND ${inactiveSql('p', `now() - ($1 || ' months')::interval`, '$2')}
            AND NOT EXISTS (SELECT 1 FROM sms_opt_outs o WHERE o.mobile = p.mobile)
            AND NOT EXISTS (
              SELECT 1 FROM sms_messages m
               WHERE m.mobile = p.mobile AND m.kind = 'recall'
                 AND (m.status <> 'failed' OR m.failure = 'number')
                 AND m."createdAt" > now() - interval '${RECALL_GAP_MONTHS} months')
          ORDER BY p.mobile, seen DESC NULLS LAST, p.id) due
        WHERE $3::uuid[] IS NULL OR due.id = ANY($3)
        ORDER BY seen DESC NULLS LAST, id
        LIMIT $4`,
      [months, todayIso(), ids, limit],
    );
  }

  private async recallTemplate(
    manager: EntityManager,
    id: string,
  ): Promise<string> {
    const template = await manager
      .getRepository(SmsTemplate)
      .findOneBy({ id, kind: 'recall' });
    if (!template) throw AppException.notFound(ErrorCode.NotFound);
    return template.body;
  }

  private recallText(
    body: string,
    settings: SmsSettings,
    r: RecallRow,
  ): string {
    return fillText(body, {
      name: fullName(r),
      clinic: settings.clinicName,
      phone: toPersianDigits(settings.clinicPhone),
    });
  }

  // -- Numbers that get no invitation ---------------------------------------

  async optOuts() {
    const rows = await this.log.manager
      .getRepository(SmsOptOut)
      .find({ order: { createdAt: 'DESC' } });
    return rows.map(({ mobile, name }) => ({ mobile, name }));
  }

  async optOut(patientId: string, userId: string): Promise<void> {
    await this.log.manager.transaction(async (manager) => {
      const patient = await manager.getRepository(Patient).findOne({
        where: { id: patientId },
        select: { id: true, firstName: true, lastName: true, mobile: true },
      });
      if (!patient?.mobile) {
        throw AppException.notFound(ErrorCode.PatientNotFound);
      }
      await manager
        .createQueryBuilder()
        .insert()
        .into(SmsOptOut)
        .values({
          mobile: patient.mobile,
          name: fullName(patient),
          createdById: userId,
        })
        .orIgnore()
        .execute();
      await this.auditOptOut('create', patient.mobile, userId, manager);
    });
  }

  async optIn(mobile: string, userId: string): Promise<void> {
    await this.log.manager.transaction(async (manager) => {
      await manager.getRepository(SmsOptOut).delete({ mobile });
      await this.auditOptOut('delete', mobile, userId, manager);
    });
  }

  private auditOptOut(
    action: 'create' | 'delete',
    mobile: string,
    userId: string,
    manager: EntityManager,
  ): Promise<void> {
    return this.audit.recordRequired(
      { userId, action, entity: 'sms_opt_out', changes: { mobile } },
      manager,
    );
  }

  // -- Sending --------------------------------------------------------------

  async messages() {
    const rows = await this.log.find({
      order: { createdAt: 'DESC' },
      take: MESSAGES_SHOWN,
    });
    return rows.map((m) => ({
      id: m.id,
      kind: m.kind,
      patientId: m.patientId,
      name: m.name,
      mobile: m.mobile,
      body: m.body,
      status: m.status,
      failure: m.failure,
      createdAt: m.createdAt,
    }));
  }

  private async send(
    account: SmsAccount,
    userId: string,
    due: (manager: EntityManager) => Promise<Draft[]>,
  ): Promise<SendResult> {
    const messages = await this.log.manager.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        'sms_send',
      ]);
      const drafts = await due(manager);
      if (!drafts.length) return [];
      const repo = manager.getRepository(SmsMessage);
      const saved = await repo.save(
        drafts.map((d) =>
          repo.create({
            ...d,
            status: 'sending',
            provider: account.provider,
            createdById: userId,
          }),
        ),
      );
      await this.audit.recordRequired(
        {
          userId,
          action: 'create',
          entity: 'sms_message',
          changes: { kind: drafts[0].kind, count: drafts.length },
        },
        manager,
      );
      return saved;
    });

    const result: SendResult = {
      sent: 0,
      failed: 0,
      unknown: 0,
      failure: null,
    };
    if (!messages.length) return result;
    // From here on no transaction is open: what was handed over stays written
    // down whatever happens next.
    const outcomes = await this.gateway.send(account, messages);
    for (const [i, outcome] of outcomes.entries()) {
      const m = messages[i];
      m.status = outcome.status;
      if (outcome.status === 'sent') {
        m.providerId = outcome.providerId;
      } else {
        m.failure = outcome.failure;
        result.failure ??= outcome.failure;
      }
      result[outcome.status] += 1;
    }
    await this.log.save(messages);
    return result;
  }

  private settings(): Promise<SmsSettings> {
    return this.log.manager
      .getRepository(SmsSettings)
      .findOneByOrFail({ id: 1 });
  }

  private requireAccount(settings: SmsSettings): SmsAccount {
    const account = this.accountOf(settings);
    if (!account) throw AppException.conflict(ErrorCode.SmsNotConfigured);
    return account;
  }

  /** Null until everything a message needs is there, its signature included. */
  private accountOf(s: SmsSettings): SmsAccount | null {
    const token = openToken(s.token, this.secret());
    return s.provider && s.line && token && s.clinicName && s.clinicPhone
      ? { provider: s.provider, line: s.line, token }
      : null;
  }

  private secret(): string {
    return this.config.get<AppConfig['jwt']>('jwt')!.refreshSecret;
  }
}

const fullName = (p: { firstName: string; lastName: string }): string =>
  `${p.firstName} ${p.lastName}`.trim();
