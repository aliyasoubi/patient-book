import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import * as bcrypt from 'bcryptjs';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { BCRYPT_COST, User } from '../src/modules/users/user.entity';
import { ErrorCode, UserRole } from '../src/domain';

/**
 * Insurance letter drafts and the letters issued from them, over HTTP
 * against a real database: the dentist words the drafts, the front desk
 * issues letters from them, and an issued letter keeps its number and its
 * words when the draft changes. Same guard as clinic-flows: only a throwaway
 * database (`*_e2e`, `*_test`, or CI) is ever written to.
 */
const dbName = process.env.DB_NAME ?? '';
const writable = process.env.CI === 'true' || /(_e2e|_test)$/.test(dbName);
const describeIfWritable = writable ? describe : describe.skip;
if (!writable) {
  console.warn(
    `insurance-letter-flows.e2e-spec: skipped — DB_NAME="${dbName}" is not a throwaway database.`,
  );
}

const runId = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

interface TemplateBody {
  id: string;
  title: string;
  body: string;
  categories: string[];
  version: number;
}

interface Line {
  service: string;
  tooth: string | null;
  amount: number;
}

interface IssuedBody {
  id: string;
  number: number;
  title: string;
  insurer: string | null;
  serviceDate: string | null;
  body: string;
  lines: Line[];
  issuedAt: string;
}

describeIfWritable('insurance letter flows (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  const tokens: Partial<Record<UserRole, string>> = {};

  // Fixture credentials for this run only; never a real account's.
  const password = `E2e!${runId}Pass`;
  const userIds: string[] = [];
  const templateIds: string[] = [];
  const patientIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const as = (role: UserRole, req: request.Test) =>
    req.set('Authorization', `Bearer ${tokens[role]}`);

  const draft = (title: string) => ({
    title,
    body: 'احتراماً، بدین‌وسیله گواهی می‌شود\nخدمات زیر انجام شده است.',
    categories: ['عمومی', 'جراحی', 'عمومی'],
  });

  async function addTemplate(title: string): Promise<TemplateBody> {
    const res = await as(
      UserRole.Dentist,
      http().post('/api/insurance-letters/templates'),
    )
      .send(draft(title))
      .expect(201);
    const saved = res.body as TemplateBody;
    templateIds.push(saved.id);
    return saved;
  }

  async function addPatient(): Promise<string> {
    const res = await as(UserRole.Receptionist, http().post('/api/patients'))
      // Its own prefix and a random tail: the other specs run beside this one
      // and number their patients by the clock too.
      .send({
        fileNo: `7${Date.now()}${Math.floor(Math.random() * 90 + 10)}`,
        firstName: 'آزمون',
        lastName: 'بیمه',
      })
      .expect(201);
    const id = (res.body as { id: string }).id;
    patientIds.push(id);
    return id;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.listen(0);
    db = app.get(DataSource);

    const users = db.getRepository(User);
    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
    for (const role of [
      UserRole.Dentist,
      UserRole.Receptionist,
      UserRole.Viewer,
    ]) {
      const username = `e2e-ins-${role}-${runId}`;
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
  });

  afterAll(async () => {
    if (templateIds.length) {
      await db.query(
        `DELETE FROM insurance_letter_templates WHERE id = ANY($1)`,
        [templateIds],
      );
    }
    if (patientIds.length) {
      // Their letters go with them (ON DELETE CASCADE).
      await db.query(`DELETE FROM patients WHERE id = ANY($1)`, [patientIds]);
    }
    if (userIds.length) {
      await db.query(`DELETE FROM audit_logs WHERE "userId" = ANY($1)`, [
        userIds,
      ]);
      await db.query(`DELETE FROM users WHERE id = ANY($1)`, [userIds]);
    }
    await app.close();
  });

  it('keeps a draft: one paragraph, each tariff heading once', async () => {
    const saved = await addTemplate(`صورتحساب درماني ${runId}`);
    expect(saved.title).toBe(`صورتحساب درمانی ${runId}`);
    expect(saved.body).toBe(
      'احتراماً، بدین‌وسیله گواهی می‌شود خدمات زیر انجام شده است.',
    );
    expect(saved.categories).toEqual(['عمومی', 'جراحی']);

    // One name, one draft — spelled with Arabic or Persian letters.
    const twin = await as(
      UserRole.Dentist,
      http().post('/api/insurance-letters/templates'),
    )
      .send(draft(`صورتحساب درمانی ${runId}`))
      .expect(409);
    expect((twin.body as { code: string }).code).toBe(
      ErrorCode.InsuranceLetterTemplateTitleTaken,
    );

    // A draft that offers no services to pick from is not one.
    await as(UserRole.Dentist, http().post('/api/insurance-letters/templates'))
      .send({ ...draft(`خالی ${runId}`), categories: [] })
      .expect(400);
  });

  it('lets the front desk read the drafts but only the dentist change them', async () => {
    const saved = await addTemplate(`ایمپلنت ${runId}`);
    for (const role of [UserRole.Receptionist, UserRole.Viewer]) {
      const list = (
        await as(role, http().get('/api/insurance-letters/templates')).expect(
          200,
        )
      ).body as TemplateBody[];
      expect(list.some((t) => t.id === saved.id)).toBe(true);
    }
    const edit = {
      title: saved.title,
      body: saved.body,
      categories: ['ایمپلنت', 'عمومی'],
      expectedVersion: saved.version,
    };
    await as(
      UserRole.Receptionist,
      http().patch(`/api/insurance-letters/templates/${saved.id}`),
    )
      .send(edit)
      .expect(403);

    const changed = (
      await as(
        UserRole.Dentist,
        http().patch(`/api/insurance-letters/templates/${saved.id}`),
      )
        .send(edit)
        .expect(200)
    ).body as TemplateBody;
    expect(changed.categories).toEqual(['ایمپلنت', 'عمومی']);

    // Two edits from the same starting point: the second is refused.
    const stale = await as(
      UserRole.Dentist,
      http().patch(`/api/insurance-letters/templates/${saved.id}`),
    )
      .send(edit)
      .expect(409);
    expect((stale.body as { code: string }).code).toBe(
      ErrorCode.InsuranceLetterTemplateModified,
    );

    await as(
      UserRole.Dentist,
      http().delete(`/api/insurance-letters/templates/${saved.id}`),
    ).expect(204);
    await as(
      UserRole.Dentist,
      http().delete(`/api/insurance-letters/templates/${saved.id}`),
    ).expect(404);
  });

  it('numbers each letter the front desk issues and keeps it as printed', async () => {
    const patientId = await addPatient();
    const url = `/api/insurance-letters/patients/${patientId}`;
    const letter = {
      title: `صورتحساب خدمات درمانی ${runId}`,
      insurer: '  ',
      serviceDate: '۱۴۰۵/۰۹/۲۰',
      body: 'احتراماً، خدمات زیر انجام شده است.',
      lines: [
        { service: 'درمان ریشه', tooth: '۳۶', amount: 150_000_000 },
        { service: 'جرم‌گیری', tooth: '', amount: 90_000_000 },
      ],
    };

    const first = (
      await as(UserRole.Receptionist, http().post(url)).send(letter).expect(201)
    ).body as IssuedBody;
    expect(first.insurer).toBeNull();
    expect(first.serviceDate).toBe('1405/09/20');
    expect(first.lines).toEqual([
      { service: 'درمان ریشه', tooth: '36', amount: 150_000_000 },
      { service: 'جرم‌گیری', tooth: null, amount: 90_000_000 },
    ]);
    const second = (
      await as(UserRole.Receptionist, http().post(url))
        .send({ ...letter, insurer: 'بیمه دی', serviceDate: null })
        .expect(201)
    ).body as IssuedBody;
    expect(second.number).toBeGreaterThan(first.number);
    expect(second.insurer).toBe('بیمه دی');

    const issued = (await as(UserRole.Viewer, http().get(url)).expect(200))
      .body as IssuedBody[];
    expect(issued.map((l) => l.id)).toEqual([second.id, first.id]);

    // Not a day on the calendar, a negative amount, or no services at all.
    for (const bad of [
      { serviceDate: '1405/13/40' },
      { lines: [{ service: 'ترمیم', amount: -1 }] },
      { lines: [] },
    ]) {
      await as(UserRole.Receptionist, http().post(url))
        .send({ ...letter, ...bad })
        .expect(400);
    }

    // A viewer reads the file but issues nothing into it.
    await as(UserRole.Viewer, http().post(url)).send(letter).expect(403);

    // No such patient: nothing is recorded.
    const missing = await as(
      UserRole.Receptionist,
      http().post(
        '/api/insurance-letters/patients/00000000-0000-4000-8000-000000000000',
      ),
    )
      .send(letter)
      .expect(404);
    expect((missing.body as { code: string }).code).toBe(
      ErrorCode.PatientNotFound,
    );
  });
});
