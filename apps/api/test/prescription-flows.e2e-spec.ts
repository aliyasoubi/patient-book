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
 * Ready-made prescriptions and the ones printed for a patient, over HTTP
 * against a real database: the dentist keeps the list, the front desk prints
 * from it, and a printed one stays as it was when the list changes. Same
 * guard as clinic-flows: only a throwaway database (`*_e2e`, `*_test`, or
 * CI) is ever written to.
 */
const dbName = process.env.DB_NAME ?? '';
const writable = process.env.CI === 'true' || /(_e2e|_test)$/.test(dbName);
const describeIfWritable = writable ? describe : describe.skip;
if (!writable) {
  console.warn(
    `prescription-flows.e2e-spec: skipped — DB_NAME="${dbName}" is not a throwaway database.`,
  );
}

const runId = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

interface Line {
  drug: string;
  quantity: string | null;
  instruction: string | null;
}

interface TemplateBody {
  id: string;
  title: string;
  lines: Line[];
  version: number;
}

interface IssuedBody {
  id: string;
  title: string;
  lines: Line[];
  issuedAt: string;
}

describeIfWritable('prescription flows (e2e)', () => {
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

  async function addTemplate(
    body: Record<string, unknown>,
  ): Promise<TemplateBody> {
    const res = await as(
      UserRole.Dentist,
      http().post('/api/prescriptions/templates'),
    )
      .send(body)
      .expect(201);
    const saved = res.body as TemplateBody;
    templateIds.push(saved.id);
    return saved;
  }

  async function addPatient(): Promise<string> {
    const res = await as(UserRole.Receptionist, http().post('/api/patients'))
      .send({ fileNo: `9${Date.now()}`, firstName: 'آزمون', lastName: 'نسخه' })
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
      const username = `e2e-rx-${role}-${runId}`;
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
      await db.query(`DELETE FROM prescription_templates WHERE id = ANY($1)`, [
        templateIds,
      ]);
    }
    if (patientIds.length) {
      // Their printed prescriptions go with them (ON DELETE CASCADE).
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

  it('keeps a ready-made prescription, Latin digits on its Latin side', async () => {
    const saved = await addTemplate({
      title: `درمان ريشه ${runId}`,
      lines: [
        {
          drug: 'Cap. Amoxicillin ۵۰۰mg',
          quantity: '۲۰',
          instruction: 'هر ۸ ساعت',
        },
        { drug: 'Amp. Ketorolac', quantity: '1', instruction: '  ' },
      ],
    });
    expect(saved.title).toBe(`درمان ریشه ${runId}`);
    expect(saved.lines).toEqual([
      {
        drug: 'Cap. Amoxicillin 500mg',
        quantity: '20',
        instruction: 'هر ۸ ساعت',
      },
      { drug: 'Amp. Ketorolac', quantity: '1', instruction: null },
    ]);

    // One name, one prescription — spelled with Arabic or Persian letters.
    const twin = await as(
      UserRole.Dentist,
      http().post('/api/prescriptions/templates'),
    )
      .send({ title: `درمان ریشه ${runId}`, lines: [{ drug: 'Amp. X' }] })
      .expect(409);
    expect((twin.body as { code: string }).code).toBe(
      ErrorCode.PrescriptionTemplateTitleTaken,
    );

    // A prescription with no drug on it is not one.
    await as(UserRole.Dentist, http().post('/api/prescriptions/templates'))
      .send({ title: `خالی ${runId}`, lines: [] })
      .expect(400);
  });

  it('lets the front desk read the list but only the dentist change it', async () => {
    const saved = await addTemplate({
      title: `اطفال ${runId}`,
      lines: [{ drug: 'Syr. Ibuprofen', quantity: '1' }],
    });
    for (const role of [UserRole.Receptionist, UserRole.Viewer]) {
      const list = (
        await as(role, http().get('/api/prescriptions/templates')).expect(200)
      ).body as TemplateBody[];
      expect(list.some((t) => t.id === saved.id)).toBe(true);
    }
    await as(
      UserRole.Receptionist,
      http().patch(`/api/prescriptions/templates/${saved.id}`),
    )
      .send({ ...saved, expectedVersion: saved.version })
      .expect(403);

    const changed = (
      await as(
        UserRole.Dentist,
        http().patch(`/api/prescriptions/templates/${saved.id}`),
      )
        .send({
          title: saved.title,
          lines: [...saved.lines, { drug: 'SUSP. Amoxicillin 250mg/5ml' }],
          expectedVersion: saved.version,
        })
        .expect(200)
    ).body as TemplateBody;
    expect(changed.lines).toHaveLength(2);

    // Two edits from the same starting point: the second is refused.
    const stale = await as(
      UserRole.Dentist,
      http().patch(`/api/prescriptions/templates/${saved.id}`),
    )
      .send({
        title: saved.title,
        lines: saved.lines,
        expectedVersion: saved.version,
      })
      .expect(409);
    expect((stale.body as { code: string }).code).toBe(
      ErrorCode.PrescriptionTemplateModified,
    );

    await as(
      UserRole.Dentist,
      http().delete(`/api/prescriptions/templates/${saved.id}`),
    ).expect(204);
    await as(
      UserRole.Dentist,
      http().delete(`/api/prescriptions/templates/${saved.id}`),
    ).expect(404);
  });

  it('records what the front desk prints, newest first, as it was printed', async () => {
    const patientId = await addPatient();
    const url = `/api/prescriptions/patients/${patientId}`;
    const lines = [
      { drug: 'Cap. Novafen', quantity: '10', instruction: 'هر 8 ساعت' },
    ];

    const first = (
      await as(UserRole.Receptionist, http().post(url))
        .send({ title: `جراحی ${runId}`, lines })
        .expect(201)
    ).body as IssuedBody;
    const second = (
      await as(UserRole.Receptionist, http().post(url))
        .send({ title: `آبسه ${runId}`, lines })
        .expect(201)
    ).body as IssuedBody;
    expect(second.lines).toEqual(lines);

    const printed = (await as(UserRole.Viewer, http().get(url)).expect(200))
      .body as IssuedBody[];
    expect(printed.map((p) => p.id)).toEqual([second.id, first.id]);

    // A viewer reads the file but prints nothing into it.
    await as(UserRole.Viewer, http().post(url))
      .send({ title: 'x', lines })
      .expect(403);

    // No such patient: nothing is recorded.
    const missing = await as(
      UserRole.Receptionist,
      http().post(
        '/api/prescriptions/patients/00000000-0000-4000-8000-000000000000',
      ),
    )
      .send({ title: 'x', lines })
      .expect(404);
    expect((missing.body as { code: string }).code).toBe(
      ErrorCode.PatientNotFound,
    );
  });
});
