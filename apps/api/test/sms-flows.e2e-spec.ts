import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import * as bcrypt from 'bcryptjs';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { addDays, format as formatJalali, subMonths } from 'date-fns-jalali';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { SmsGateway } from '../src/modules/sms/sms-gateway';
import { BCRYPT_COST, User } from '../src/modules/users/user.entity';
import { ErrorCode, UserRole } from '../src/domain';

/**
 * Text messages over HTTP against a real database, with the provider
 * replaced: no message ever leaves this suite. Same guard as clinic-flows:
 * only a throwaway database (`*_e2e`, `*_test`, or CI) is ever written to.
 */
const dbName = process.env.DB_NAME ?? '';
const writable = process.env.CI === 'true' || /(_e2e|_test)$/.test(dbName);
const describeIfWritable = writable ? describe : describe.skip;

const runId = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const jalali = (date: Date): string => formatJalali(date, 'yyyy/MM/dd');
const randomMobile = (): string =>
  `0999${Math.floor(Math.random() * 1e7)
    .toString()
    .padStart(7, '0')}`;

type Gateway = Pick<SmsGateway, 'send' | 'check'>;
interface ReminderBody {
  rows: Array<{
    id: string;
    mobile: string | null;
    status: string | null;
    failure: string | null;
    body: string;
  }>;
}
interface RecallBody {
  rows: Array<{ id: string; mobile: string; body: string }>;
}
interface SetupBody {
  configured: boolean;
  hasToken: boolean;
  check?: string | null;
  templates: Array<{ id: string; kind: string; title: string; body: string }>;
}

describeIfWritable('text messages (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let recallId: string;
  let originalBody: string;
  let originalSettings: Record<string, unknown>;
  const tokens = {} as Record<UserRole, string>;
  const userIds: string[] = [];
  const patientIds: string[] = [];
  const mobiles: string[] = [];
  // Fixture credentials for this run only; never a real account's.
  const password = `E2e!${runId}Pass`;

  const send = jest.fn<Gateway['send']>();
  const check = jest.fn<Gateway['check']>();

  const http = () => request(app.getHttpServer());
  const as = (role: UserRole, req: request.Test) =>
    req.set('Authorization', `Bearer ${tokens[role]}`);
  const staff = (req: request.Test) => as(UserRole.Receptionist, req);

  const settings = (over: Record<string, unknown> = {}) => ({
    provider: 'kavenegar',
    line: '۳۰۰۰۱۲۳۴',
    token: `token-${runId}`,
    clinicName: 'مطب آزمون',
    clinicPhone: '02100000000',
    ...over,
  });
  const saveSettings = (body = settings()) =>
    as(UserRole.Admin, http().put('/api/sms/settings')).send(body);

  async function patient(over: Record<string, unknown> = {}) {
    const mobile = randomMobile();
    mobiles.push(mobile);
    const res = await staff(http().post('/api/patients'))
      .send({
        fileNo: `6${Math.floor(Math.random() * 1e9)}`,
        firstName: 'ترانه',
        lastName: 'آزمون',
        mobile,
        ...over,
      })
      .expect(201);
    const { id } = res.body as { id: string };
    patientIds.push(id);
    return { id, mobile };
  }
  const lapsed = (months: number, over: Record<string, unknown> = {}) =>
    patient({ lastVisitAt: jalali(subMonths(new Date(), months)), ...over });

  const book = async (body: Record<string, unknown>) =>
    (
      await staff(http().post('/api/appointments'))
        .send({ day: jalali(addDays(new Date(), 1)), minutes: 30, ...body })
        .expect(201)
    ).body as { id: string; version: number };

  const reminder = async (id: string) =>
    (
      (
        await staff(http().get('/api/sms/reminders'))
          .query({ inDays: 1 })
          .expect(200)
      ).body as ReminderBody
    ).rows.find((r) => r.id === id);
  const remind = (...ids: string[]) =>
    staff(http().post('/api/sms/reminders')).send({ ids });

  const recallRow = async (id: string, months = 12) =>
    (
      (
        await staff(http().get('/api/sms/recalls'))
          .query({ months, templateId: recallId })
          .expect(200)
      ).body as RecallBody
    ).rows.find((r) => r.id === id);
  const invite = (...ids: string[]) =>
    staff(http().post('/api/sms/recalls')).send({
      ids,
      months: 12,
      templateId: recallId,
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SmsGateway)
      .useValue({ send, check } satisfies Gateway)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.listen(0);
    db = app.get(DataSource);
    [originalSettings] = await db.query<Array<Record<string, unknown>>>(
      `SELECT * FROM sms_settings WHERE id = 1`,
    );

    const users = db.getRepository(User);
    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
    for (const role of [
      UserRole.Admin,
      UserRole.Receptionist,
      UserRole.Viewer,
    ]) {
      const username = `e2e-sms-${role}-${runId}`;
      const saved = await users.save(
        users.create({
          username,
          passwordHash,
          fullName: `e2e ${role}`,
          role,
          isActive: true,
          mustChangePassword: false,
        }),
      );
      userIds.push(saved.id);
      const res = await http()
        .post('/api/auth/login')
        .send({ username, password })
        .expect(200);
      tokens[role] = (res.body as { accessToken: string }).accessToken;
    }
    const setup = (await staff(http().get('/api/sms/setup')).expect(200))
      .body as SetupBody;
    const recall = setup.templates.find((t) => t.kind === 'recall')!;
    recallId = recall.id;
    originalBody = recall.body;
  });

  beforeEach(() => {
    check.mockReset().mockResolvedValue(null);
    send.mockReset().mockImplementation((_, messages) =>
      Promise.resolve(
        messages.map((_m, i) => ({
          status: 'sent' as const,
          providerId: String(i + 1),
        })),
      ),
    );
  });

  afterAll(async () => {
    await db.query(`DELETE FROM sms_messages WHERE "createdById" = ANY($1)`, [
      userIds,
    ]);
    await db.query(`DELETE FROM sms_opt_outs WHERE mobile = ANY($1)`, [
      mobiles,
    ]);
    await db.query(`UPDATE sms_templates SET body = $2 WHERE id = $1`, [
      recallId,
      originalBody,
    ]);
    await db.query(
      `UPDATE sms_settings SET provider = $1, line = $2, token = $3,
              "clinicName" = $4, "clinicPhone" = $5 WHERE id = 1`,
      ['provider', 'line', 'token', 'clinicName', 'clinicPhone'].map(
        (k) => originalSettings[k],
      ),
    );
    await db.query(`DELETE FROM appointments WHERE "createdById" = ANY($1)`, [
      userIds,
    ]);
    await db.query(`DELETE FROM patients WHERE id = ANY($1)`, [patientIds]);
    await db.query(`DELETE FROM audit_logs WHERE "userId" = ANY($1)`, [
      userIds,
    ]);
    await db.query(`DELETE FROM users WHERE id = ANY($1)`, [userIds]);
    await app.close();
  });

  it('sends nothing until a provider is connected', async () => {
    await db.query(`UPDATE sms_settings SET provider = NULL, token = NULL`);
    const a = await book({
      recordedName: 'تازه',
      mobile: randomMobile(),
      time: '08:00',
    });
    const refused = await remind(a.id).expect(409);
    expect((refused.body as { code: string }).code).toBe(
      ErrorCode.SmsNotConfigured,
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('is connected by an administrator, whose token never comes back', async () => {
    await staff(http().put('/api/sms/settings')).send(settings()).expect(403);

    check.mockResolvedValue('credentials');
    const bad = await saveSettings().expect(400);
    expect((bad.body as { code: string }).code).toBe(ErrorCode.SmsTokenRefused);

    check.mockResolvedValue(null);
    const saved = await saveSettings().expect(200);
    expect(saved.body).toMatchObject({
      configured: true,
      hasToken: true,
      line: '30001234',
      check: null,
    });
    expect(JSON.stringify(saved.body)).not.toContain(`token-${runId}`);
    const [row] = await db.query<Array<{ token: string }>>(
      `SELECT token FROM sms_settings`,
    );
    expect(row.token).not.toContain(`token-${runId}`);
    const [{ logged }] = await db.query<Array<{ logged: string }>>(
      `SELECT count(*)::text AS logged FROM audit_logs WHERE changes::text LIKE $1`,
      [`%token-${runId}%`],
    );
    expect(logged).toBe('0');

    // Another line, the token left as it is.
    await saveSettings(settings({ token: undefined, line: '30009999' })).expect(
      200,
    );
    expect(check).toHaveBeenLastCalledWith({
      provider: 'kavenegar',
      line: '30009999',
      token: `token-${runId}`,
    });
    // But not carried over to another provider.
    const other = await saveSettings(
      settings({ token: undefined, provider: 'smsir' }),
    ).expect(400);
    expect((other.body as { code: string }).code).toBe(
      ErrorCode.SmsTokenRequired,
    );
  });

  it('reminds of a visit once, and again when it is moved', async () => {
    const p = await patient();
    const a = await book({ patientId: p.id, time: '10:30' });
    const listed = await reminder(a.id);
    expect(listed).toMatchObject({ mobile: p.mobile, status: null });
    expect(listed!.body).toContain('ترانه آزمون');
    expect(listed!.body).toContain('۱۰:۳۰');
    expect(listed!.body).toContain('مطب آزمون');
    expect(listed!.body).not.toMatch(/[{}]/);

    // Two desks at the same moment.
    const both = await Promise.all([remind(a.id), remind(a.id)]);
    expect(both.map((r) => (r.body as { sent: number }).sent).sort()).toEqual([
      0, 1,
    ]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1]).toEqual([
      { ...send.mock.calls[0][1][0], mobile: p.mobile, body: listed!.body },
    ]);
    expect((await reminder(a.id))!.status).toBe('sent');

    await staff(http().patch(`/api/appointments/${a.id}`))
      .send({ time: '12:00', expectedVersion: a.version })
      .expect(200);
    expect((await reminder(a.id))!.status).toBeNull();
    await remind(a.id).expect(200);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('sends a failed one again, but never one that may have gone', async () => {
    const mobile = randomMobile();
    const a = await book({ recordedName: 'ناموفق', mobile, time: '14:00' });
    send.mockResolvedValueOnce([{ status: 'failed', failure: 'credit' }]);
    expect((await remind(a.id).expect(200)).body).toEqual({
      sent: 0,
      failed: 1,
      unknown: 0,
      failure: 'credit',
    });
    expect(await reminder(a.id)).toMatchObject({
      status: 'failed',
      failure: 'credit',
    });

    send.mockResolvedValueOnce([{ status: 'unknown', failure: 'no_answer' }]);
    await remind(a.id).expect(200);
    expect((await reminder(a.id))!.status).toBe('unknown');
    send.mockClear();
    await remind(a.id).expect(200);
    expect(send).not.toHaveBeenCalled();
  });

  it('lists a visit with no mobile, and sends it nothing', async () => {
    const a = await book({ recordedName: 'بی‌شماره', time: '15:00' });
    expect((await reminder(a.id))!.mobile).toBeNull();
    await remind(a.id).expect(200);
    expect(send).not.toHaveBeenCalled();
  });

  it('invites back who has not been seen for long, one to a number, and once', async () => {
    const old = await lapsed(13);
    const recent = await lapsed(2);
    const booked = await lapsed(13);
    await book({ patientId: booked.id, time: '16:00' });
    // The same phone, seen longer ago: the family gets one message.
    const sibling = await lapsed(14, { mobile: old.mobile });

    expect(await recallRow(old.id)).toMatchObject({ mobile: old.mobile });
    for (const p of [recent, booked, sibling]) {
      expect(await recallRow(p.id)).toBeUndefined();
    }

    // Asked for by hand, those not due are still left out.
    const res = await invite(old.id, recent.id, booked.id, sibling.id).expect(
      200,
    );
    expect(res.body).toMatchObject({ sent: 1, failed: 0 });
    expect(send.mock.calls[0][1].map((m) => m.mobile)).toEqual([old.mobile]);

    expect(await recallRow(old.id)).toBeUndefined();
    expect(await recallRow(sibling.id)).toBeUndefined();
    send.mockClear();
    await invite(old.id).expect(200);
    expect(send).not.toHaveBeenCalled();
  });

  it('invites no number that asked not to be, until that is taken back', async () => {
    const p = await lapsed(13);
    await staff(http().post('/api/sms/opt-outs'))
      .send({ patientId: p.id })
      .expect(204);
    expect(await recallRow(p.id)).toBeUndefined();
    await invite(p.id).expect(200);
    expect(send).not.toHaveBeenCalled();
    // A visit of theirs is still reminded of.
    const a = await book({ patientId: p.id, time: '17:00' });
    expect((await reminder(a.id))!.mobile).toBe(p.mobile);
    await staff(http().post(`/api/appointments/${a.id}/status`))
      .send({ status: 'cancelled', expectedVersion: a.version })
      .expect(200);

    await staff(http().delete(`/api/sms/opt-outs/${p.mobile}`)).expect(204);
    expect(await recallRow(p.id)).toBeDefined();
  });

  it('keeps a wording that would reach patients half filled in from being saved', async () => {
    const save = (body: string, role = UserRole.Admin) =>
      as(role, http().patch(`/api/sms/templates/${recallId}`)).send({ body });
    await save('{نام} سلام', UserRole.Receptionist).expect(403);
    await save('{اسم} سلام').expect(400);
    await save('{نام}، نوبت شما {ساعت} است').expect(400);
    await save('{نام} سلام\nلغو۱۱').expect(200);
    const p = await lapsed(13);
    expect((await recallRow(p.id))!.body).toBe('ترانه آزمون سلام\nلغو۱۱');
  });

  it('is not for a viewer', async () => {
    for (const path of ['setup', 'reminders', 'messages', 'opt-outs']) {
      await as(UserRole.Viewer, http().get(`/api/sms/${path}`)).expect(403);
    }
  });
});
