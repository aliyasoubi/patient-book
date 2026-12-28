import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import * as bcrypt from 'bcryptjs';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';

import { addDays, addMonths, format as formatJalali } from 'date-fns-jalali';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { BCRYPT_COST, User } from '../src/modules/users/user.entity';
import { HealthController } from '../src/presentation/http/health.controller';
import { ErrorCode, UserRole } from '../src/domain';

/**
 * The handful of flows a clinic actually depends on, run over HTTP against a
 * real database: sign-in, the patient write path with its concurrency and
 * uniqueness rules, role enforcement, and the surgery-list identity check.
 *
 * These tests write. They run in CI (a throwaway database) or against a
 * database whose name ends in `_e2e` / `_test`; anywhere else they are skipped
 * so `npm run test:e2e` can never plant fixture rows in a clinic's records.
 * Locally:
 *
 *   createdb patient_book_e2e
 *   DB_NAME=patient_book_e2e npm run migration:run
 *   DB_NAME=patient_book_e2e npm run test:e2e
 */
const dbName = process.env.DB_NAME ?? '';
const writable = process.env.CI === 'true' || /(_e2e|_test)$/.test(dbName);
const describeIfWritable = writable ? describe : describe.skip;
if (!writable) {
  console.warn(
    `clinic-flows.e2e-spec: skipped — DB_NAME="${dbName}" is not a throwaway database (see the file header).`,
  );
}

/** Unique per run, so a re-run never collides with leftovers from a crashed one. */
const runId = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
/** Digits only, well above any real file number, unique per call. */
let counter = 0;
const nextNumber = (): string =>
  `9${Date.now()}${String(++counter).padStart(3, '0')}`;

interface ErrorBody {
  statusCode: number;
  code: string;
  fieldErrors?: Record<string, Array<{ code: string }>>;
}

describeIfWritable('clinic flows (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let adminToken: string;
  let viewerToken: string;
  let receptionistToken: string;

  const adminUsername = `e2e-admin-${runId}`;
  const viewerUsername = `e2e-viewer-${runId}`;
  const receptionistUsername = `e2e-reception-${runId}`;
  // Fixture credentials for this run only; never a real account's.
  const password = `E2e!${runId}Pass`;
  const userIds: string[] = [];
  const patientIds: string[] = [];
  const referralNames: string[] = [];
  const implantCaseIds: string[] = [];
  const surgeryIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const asAdmin = (req: request.Test) =>
    req.set('Authorization', `Bearer ${adminToken}`);
  const asViewer = (req: request.Test) =>
    req.set('Authorization', `Bearer ${viewerToken}`);
  const asReceptionist = (req: request.Test) =>
    req.set('Authorization', `Bearer ${receptionistToken}`);

  async function login(username: string): Promise<string> {
    const res = await http()
      .post('/api/auth/login')
      .send({ username, password })
      .expect(200);
    return (res.body as { accessToken: string }).accessToken;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    // Listening for the whole suite, on a free port. Left to itself the test
    // client starts the server for a request and closes it after, and a
    // request sent meanwhile is cut off: "socket hang up", in whichever test.
    await app.listen(0);
    db = app.get(DataSource);

    const users = db.getRepository(User);
    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
    for (const [username, role] of [
      [adminUsername, UserRole.Admin],
      [viewerUsername, UserRole.Viewer],
      [receptionistUsername, UserRole.Receptionist],
    ] as const) {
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
    }

    adminToken = await login(adminUsername);
    viewerToken = await login(viewerUsername);
    receptionistToken = await login(receptionistUsername);
  });

  afterAll(async () => {
    // Children before parents; the FKs would only null out, but leaving
    // fixture rows behind is what this block exists to prevent.
    if (surgeryIds.length) {
      await db.query(`DELETE FROM surgery_queue WHERE id = ANY($1)`, [
        surgeryIds,
      ]);
    }
    if (implantCaseIds.length) {
      await db.query(`DELETE FROM implant_cases WHERE id = ANY($1)`, [
        implantCaseIds,
      ]);
    }
    if (patientIds.length) {
      await db.query(
        `DELETE FROM patient_treatments WHERE "patientId" = ANY($1)`,
        [patientIds],
      );
      await db.query(`DELETE FROM patients WHERE id = ANY($1)`, [patientIds]);
    }
    if (referralNames.length) {
      await db.query(`DELETE FROM referral_sources WHERE name = ANY($1)`, [
        referralNames,
      ]);
    }
    if (userIds.length) {
      await db.query(`DELETE FROM audit_logs WHERE "userId" = ANY($1)`, [
        userIds,
      ]);
      await db.query(`DELETE FROM users WHERE id = ANY($1)`, [userIds]);
    }
    await app.close();
  });

  // ── Sign-in ──────────────────────────────────────────────────────

  describe('authentication', () => {
    it('refuses a wrong password with one fixed code and no token', async () => {
      const res = await http()
        .post('/api/auth/login')
        .send({ username: adminUsername, password: `${password}-wrong` })
        .expect(401);

      expect((res.body as ErrorBody).code).toBe(ErrorCode.InvalidCredentials);
      expect(res.body).not.toHaveProperty('accessToken');
    });

    it('stops guessing at one account, and still lets a colleague at the same address in', async () => {
      const guess = (username: string) =>
        http()
          .post('/api/auth/login')
          .send({ username, password: `${password}-guess` });
      const target = `e2e-guessed-${runId}`;
      for (let i = 0; i < 5; i++) await guess(target).expect(401);
      await guess(target).expect(429);
      await guess(target.toUpperCase()).expect(429);

      await http()
        .post('/api/auth/login')
        .send({ username: receptionistUsername, password })
        .expect(200);
    });

    it('issues a token that identifies the user, and refuses requests without one', async () => {
      const me = await asAdmin(http().get('/api/auth/me')).expect(200);
      expect(me.body).toMatchObject({
        username: adminUsername,
        role: UserRole.Admin,
      });

      const anonymous = await http().get('/api/auth/me').expect(401);
      expect((anonymous.body as ErrorBody).code).toBe(ErrorCode.Unauthorized);
    });

    it('lists where an account is signed in, and an administrator ends one at once', async () => {
      const second = await http()
        .post('/api/auth/login')
        .set('User-Agent', 'e2e-second-browser')
        .send({ username: receptionistUsername, password })
        .expect(200);
      const secondToken = (second.body as { accessToken: string }).accessToken;

      type Row = {
        id: string;
        current: boolean;
        userAgent: string | null;
        user: { username: string };
      };
      const mine = (
        await asReceptionist(http().get('/api/auth/sessions')).expect(200)
      ).body as Row[];
      expect(mine.map((r) => r.user.username)).toEqual(
        mine.map(() => receptionistUsername),
      );
      expect(mine.filter((r) => r.current)).toHaveLength(1);
      const other = mine.find((r) => r.userAgent === 'e2e-second-browser')!;
      expect(other.current).toBe(false);

      const all = (await asAdmin(http().get('/api/auth/sessions')).expect(200))
        .body as Row[];
      expect(all.map((r) => r.id)).toContain(other.id);
      const adminsOwn = all.find((r) => r.current)!;

      // Not the receptionist's to end: nothing happens.
      await asReceptionist(
        http().delete(`/api/auth/sessions/${adminsOwn.id}`),
      ).expect(204);
      await asAdmin(http().get('/api/auth/me')).expect(200);

      await asAdmin(http().delete(`/api/auth/sessions/${other.id}`)).expect(
        204,
      );
      const ended = await http()
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${secondToken}`)
        .expect(401);
      expect((ended.body as ErrorBody).code).toBe(ErrorCode.SessionRevoked);
      // The receptionist's other browser carries on.
      await asReceptionist(http().get('/api/auth/me')).expect(200);
    });

    it('names the release to a signed-in client, and to nobody else', async () => {
      const me = await asAdmin(http().get('/api/auth/me')).expect(200);
      expect(me.headers['x-app-version']).toBe(
        process.env.APP_VERSION?.trim() || 'dev',
      );

      const anonymous = await http().get('/api/auth/me').expect(401);
      expect(anonymous.headers).not.toHaveProperty('x-app-version');
      const health = await http().get('/api/health').expect(200);
      expect(health.headers).not.toHaveProperty('x-app-version');
    });
  });

  // ── Backups ──────────────────────────────────────────────────────

  describe('the nightly backup', () => {
    it('is shown to administrators and nobody else', async () => {
      const seen = await asAdmin(http().get('/api/health/backup')).expect(200);
      expect(seen.body).toHaveProperty('lastGoodAt');
      // Not a server, so there is no nightly run to be late.
      expect(seen.body).toMatchObject({ late: false });

      await asReceptionist(http().get('/api/health/backup')).expect(403);
      await http().get('/api/health/backup').expect(401);
    });

    it('is late over 26 hours after the last good one, or after none came', async () => {
      const runner = db.createQueryRunner();
      const server = { get: () => 'production' } as unknown as ConfigService;
      const lateAfter = async (
        lastGoodHours: number | null,
        watchedHours: number,
      ): Promise<boolean> => {
        await runner.query(
          `UPDATE backup_status
              SET "lastGoodAt" = now() - make_interval(hours => $1::int),
                  "watchedSince" = now() - make_interval(hours => $2::int)`,
          [lastGoodHours, watchedHours],
        );
        const health = new HealthController(
          runner as unknown as DataSource,
          server,
        );
        return (await health.backup()).late;
      };

      // Rolled back, so the row is left as the other suites found it.
      await runner.startTransaction();
      try {
        expect(await lateAfter(25, 900)).toBe(false);
        expect(await lateAfter(27, 900)).toBe(true);
        // Never a good one: a night's grace after the upgrade, then late.
        expect(await lateAfter(null, 25)).toBe(false);
        expect(await lateAfter(null, 27)).toBe(true);
      } finally {
        await runner.rollbackTransaction();
        await runner.release();
      }
    });
  });

  // ── Patient write path ───────────────────────────────────────────

  describe('patients', () => {
    it('creates a patient and reads it back, with identifiers stored as ASCII digits', async () => {
      // Typed on a Persian keyboard: the file number and mobile arrive as
      // Persian digits and must be stored — and searchable — as Latin ones.
      const fileNo = nextNumber();
      const persianFileNo = fileNo.replace(/\d/g, (d) =>
        String.fromCharCode(0x06f0 + Number(d)),
      );

      const created = await asAdmin(http().post('/api/patients'))
        .send({
          fileNo: persianFileNo,
          firstName: 'مریم',
          lastName: 'کریمی',
          mobile: '۰۹۱۲۱۲۳۴۵۶۷',
          nationalId: '۰۰۷۸۹۸۰۵۰۱',
        })
        .expect(201);
      const body = created.body as {
        id: string;
        fileNo: string;
        mobile: string;
        nationalId: string;
        version: number;
      };
      patientIds.push(body.id);

      expect(body).toMatchObject({
        fileNo,
        mobile: '09121234567',
        nationalId: '0078980501',
      });
      expect(body.version).toBe(1);

      const fetched = await asAdmin(
        http().get(`/api/patients/${body.id}`),
      ).expect(200);
      expect(fetched.body).toMatchObject({
        id: body.id,
        fileNo,
        fullName: 'مریم کریمی',
      });

      const byFileNo = await asAdmin(
        http().get(`/api/patients/by-file-no/${fileNo}`),
      ).expect(200);
      expect((byFileNo.body as { id: string }).id).toBe(body.id);
    });

    it('refuses a duplicate file number with its own code', async () => {
      const fileNo = nextNumber();
      const first = await asAdmin(http().post('/api/patients'))
        .send({ fileNo, firstName: 'رضا', lastName: 'احمدی' })
        .expect(201);
      patientIds.push((first.body as { id: string }).id);

      const second = await asAdmin(http().post('/api/patients'))
        .send({ fileNo, firstName: 'رضا', lastName: 'احمدی' })
        .expect(409);
      expect((second.body as ErrorBody).code).toBe(ErrorCode.FileNumberTaken);
    });

    it('lets exactly one of two simultaneous creates with the same file number through', async () => {
      // Both requests can pass the service-level check before either commits;
      // the unique index then rejects the loser, and the client must get the
      // same answer it would have got from the check.
      const fileNo = nextNumber();
      const attempt = () =>
        asAdmin(http().post('/api/patients')).send({
          fileNo,
          firstName: 'زهرا',
          lastName: 'موسوی',
        });
      const results = await Promise.all([attempt(), attempt()]);

      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([201, 409]);
      const winner = results.find((r) => r.status === 201)!;
      const loser = results.find((r) => r.status === 409)!;
      patientIds.push((winner.body as { id: string }).id);
      expect((loser.body as ErrorBody).code).toBe(ErrorCode.FileNumberTaken);
    });

    it('refuses a save made from a stale copy, and requires a version at all', async () => {
      const created = await asAdmin(http().post('/api/patients'))
        .send({ fileNo: nextNumber(), firstName: 'سارا', lastName: 'رضایی' })
        .expect(201);
      const { id, version } = created.body as { id: string; version: number };
      patientIds.push(id);

      // First editor saves from the version they loaded.
      const saved = await asAdmin(http().patch(`/api/patients/${id}`))
        .send({ occupation: 'معلم', expectedVersion: version })
        .expect(200);
      expect((saved.body as { version: number }).version).toBe(version + 1);

      // Second editor still holds the old copy: refused, nothing overwritten.
      const stale = await asAdmin(http().patch(`/api/patients/${id}`))
        .send({ occupation: 'پرستار', expectedVersion: version })
        .expect(409);
      expect((stale.body as ErrorBody).code).toBe(ErrorCode.PatientModified);

      const current = await asAdmin(http().get(`/api/patients/${id}`)).expect(
        200,
      );
      expect((current.body as { occupation: string }).occupation).toBe('معلم');

      // A client that sends no version has not read what it would overwrite.
      const missing = await asAdmin(http().patch(`/api/patients/${id}`))
        .send({ occupation: 'پرستار' })
        .expect(400);
      expect((missing.body as ErrorBody).fieldErrors).toHaveProperty(
        'expectedVersion',
      );
    });

    it('moves and clears a referral a patient already has', async () => {
      const [first, second] = [`e2e-ref-a-${runId}`, `e2e-ref-b-${runId}`];
      referralNames.push(first, second);
      const created = await asAdmin(http().post('/api/patients'))
        .send({
          fileNo: nextNumber(),
          firstName: 'نرگس',
          lastName: 'کریمی',
          referralSourceName: first,
        })
        .expect(201);
      const { id } = created.body as { id: string };
      let { version } = created.body as { version: number };
      patientIds.push(id);

      // The loaded relation must not outvote the id the edit sets.
      const edit = async (referralSourceName: string | null) => {
        const res = await asAdmin(http().patch(`/api/patients/${id}`))
          .send({ referralSourceName, expectedVersion: version })
          .expect(200);
        const body = res.body as {
          version: number;
          referralSource: { name: string } | null;
        };
        version = body.version;
        return body.referralSource?.name ?? null;
      };
      expect(await edit(second)).toBe(second);
      expect(await edit(null)).toBeNull();
      expect(await edit(first)).toBe(first);
    });

    it('points a registration at an existing record by national id, name or mobile', async () => {
      const stamp = String(Date.now());
      const nationalId = stamp.slice(-10);
      const mobile = `09${stamp.slice(-9)}`;
      const lastName = `dup-${runId}`;
      const created = await asAdmin(http().post('/api/patients'))
        .send({
          fileNo: nextNumber(),
          firstName: 'پریسا',
          lastName,
          fatherName: 'حسن',
          nationalId,
          mobile,
        })
        .expect(201);
      const { id } = created.body as { id: string };
      patientIds.push(id);

      interface Duplicate {
        id: string;
        archived: boolean;
        reasons: string[];
      }
      const check = async (query: Record<string, string>) => {
        const res = await asAdmin(
          http().get('/api/patients/possible-duplicates').query(query),
        ).expect(200);
        return (res.body as Duplicate[]).filter((d) => d.id === id);
      };

      // Persian digits, as a Persian keyboard types them.
      const toFa = (s: string) =>
        s.replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
      expect(await check({ nationalId: toFa(nationalId) })).toEqual([
        {
          id,
          fileNo: expect.any(String),
          fullName: `پریسا ${lastName}`,
          fatherName: 'حسن',
          archived: false,
          reasons: ['nationalId'],
        },
      ]);
      // Spaced differently, and with a father who agrees — or is not given.
      expect(
        (await check({ firstName: 'پری سا', lastName, fatherName: 'حسن' }))[0]
          ?.reasons,
      ).toEqual(['name']);
      expect(
        await check({ firstName: 'پریسا', lastName, fatherName: 'حسین' }),
      ).toEqual([]);
      expect(
        (await check({ mobile: `+98 ${mobile.slice(1)}` }))[0]?.reasons,
      ).toEqual(['mobile']);
      // Half-typed numbers match nothing.
      expect(await check({ nationalId: nationalId.slice(0, 5) })).toEqual([]);

      await asAdmin(http().delete(`/api/patients/${id}`)).expect(204);
      expect((await check({ nationalId }))[0]?.archived).toBe(true);
    });

    it('finds a patient by a number written any way, and says which number matched', async () => {
      const stamp = String(Date.now());
      const nationalId = stamp.slice(-10);
      const mobile = `09${stamp.slice(-9)}`;
      const created = await asAdmin(http().post('/api/patients'))
        .send({
          fileNo: nextNumber(),
          firstName: 'کاوه',
          lastName: `num-${runId}`,
          nationalId,
          mobile,
        })
        .expect(201);
      const { id, fileNo } = created.body as { id: string; fileNo: string };
      patientIds.push(id);

      const top = async (q: string) => {
        const res = await asAdmin(
          http().get('/api/patients/suggest').query({ q }),
        ).expect(200);
        return (res.body as Array<{ id: string; match: string | null }>)[0];
      };
      expect(await top(fileNo)).toEqual(
        expect.objectContaining({ id, match: 'fileNo' }),
      );
      expect(
        await top(`${nationalId.slice(0, 3)}-${nationalId.slice(3)}`),
      ).toEqual(expect.objectContaining({ id, match: 'nationalId' }));
      // The country code is not part of the stored `09…` form.
      expect(await top(`+98 ${mobile.slice(1, 4)} ${mobile.slice(4)}`)).toEqual(
        expect.objectContaining({ id, match: 'mobile' }),
      );
    });

    it('puts a patient on the recall list once they have been away, not on the day they register', async () => {
      const lastName = `recall-${runId}`;
      const register = async (visit: { lastVisitAt?: string } = {}) => {
        const res = await asAdmin(http().post('/api/patients'))
          .send({
            fileNo: nextNumber(),
            firstName: 'آزمون',
            lastName,
            ...visit,
          })
          .expect(201);
        const { id } = res.body as { id: string };
        patientIds.push(id);
        return id;
      };
      const registeredToday = await register();
      const away = await register({ lastVisitAt: '1400/01/15' });
      // An imported record naming no visit says nothing of when they came.
      const imported = await register();
      await db.query(`UPDATE patients SET "isImported" = true WHERE id = $1`, [
        imported,
      ]);

      const res = await asAdmin(
        http().get('/api/patients').query({ q: lastName, inactiveMonths: 12 }),
      ).expect(200);
      const ids = (res.body as { items: Array<{ id: string }> }).items.map(
        (p) => p.id,
      );
      expect(ids).toEqual(expect.arrayContaining([away, imported]));
      expect(ids).not.toContain(registeredToday);
    });

    it('lets the front desk save a patient but not change clinical notes', async () => {
      const created = await asAdmin(http().post('/api/patients'))
        .send({
          fileNo: nextNumber(),
          firstName: 'زهرا',
          lastName: 'کریمی',
          medicalHistory: 'دیابت',
        })
        .expect(201);
      const { id, version } = created.body as { id: string; version: number };
      patientIds.push(id);

      // The form sends every field back; untouched notes are not a change.
      const saved = await asReceptionist(http().patch(`/api/patients/${id}`))
        .send({
          occupation: 'معلم',
          medicalHistory: 'دیابت',
          notes: '',
          expectedVersion: version,
        })
        .expect(200);
      const next = (saved.body as { version: number }).version;

      for (const change of [{ medicalHistory: 'فشار خون' }, { notes: 'x' }]) {
        const denied = await asReceptionist(http().patch(`/api/patients/${id}`))
          .send({ ...change, expectedVersion: next })
          .expect(403);
        expect((denied.body as ErrorBody).code).toBe(ErrorCode.Forbidden);
      }
      // Opening a file, they write down the history the patient reports; a
      // note on it is still not theirs to write.
      const reported = {
        fileNo: nextNumber(),
        firstName: 'زهرا',
        lastName: 'کریمی',
        medicalHistory: 'حساسیت به پنی‌سیلین',
      };
      await asReceptionist(http().post('/api/patients'))
        .send({ ...reported, notes: 'x' })
        .expect(403);
      const opened = await asReceptionist(http().post('/api/patients'))
        .send(reported)
        .expect(201);
      const file = opened.body as { id: string; medicalHistory: string };
      patientIds.push(file.id);
      expect(file.medicalHistory).toBe('حساسیت به پنی‌سیلین');

      const surgery = await asReceptionist(http().post('/api/surgery-queue'))
        .send({ recordedName: 'زهرا کریمی' })
        .expect(201);
      const { id: surgeryId, version: surgeryVersion } = surgery.body as {
        id: string;
        version: number;
      };
      surgeryIds.push(surgeryId);
      await asReceptionist(http().patch(`/api/surgery-queue/${surgeryId}`))
        .send({ notes: 'درد پس از جراحی', expectedVersion: surgeryVersion })
        .expect(403);

      const stored = (
        await asAdmin(http().get(`/api/patients/${id}`)).expect(200)
      ).body as { occupation: string; medicalHistory: string };
      expect(stored).toMatchObject({
        occupation: 'معلم',
        medicalHistory: 'دیابت',
      });
    });

    it('keeps a viewer read-only', async () => {
      const created = await asAdmin(http().post('/api/patients'))
        .send({ fileNo: nextNumber(), firstName: 'علی', lastName: 'حسینی' })
        .expect(201);
      const { id, version } = created.body as { id: string; version: number };
      patientIds.push(id);

      await asViewer(http().get(`/api/patients/${id}`)).expect(200);

      const patch = await asViewer(http().patch(`/api/patients/${id}`))
        .send({ occupation: 'مهندس', expectedVersion: version })
        .expect(403);
      expect((patch.body as ErrorBody).code).toBe(ErrorCode.Forbidden);

      const post = await asViewer(http().post('/api/patients'))
        .send({ fileNo: nextNumber(), firstName: 'علی', lastName: 'حسینی' })
        .expect(403);
      expect((post.body as ErrorBody).code).toBe(ErrorCode.Forbidden);

      const unchanged = await asAdmin(http().get(`/api/patients/${id}`)).expect(
        200,
      );
      expect(
        (unchanged.body as { occupation: string | null }).occupation,
      ).toBeNull();
    });
  });

  // ── Registers ────────────────────────────────────────────────────

  describe('implant register', () => {
    it('links, relinks and unlinks a case to a patient through an edit', async () => {
      const patient = async (firstName: string): Promise<string> => {
        const res = await asAdmin(http().post('/api/patients'))
          .send({ fileNo: nextNumber(), firstName, lastName: 'رحیمی' })
          .expect(201);
        const id = (res.body as { id: string }).id;
        patientIds.push(id);
        return id;
      };
      const first = await patient('سحر');
      const second = await patient('سمیرا');

      const created = await asAdmin(http().post('/api/implant-cases'))
        .send({
          registryNo: nextNumber(),
          recordedName: 'سحر رحیمی',
          patientId: first,
        })
        .expect(201);
      const { id } = created.body as { id: string };
      implantCaseIds.push(id);

      // Each edit is made from the case as it now stands, as the dialog does.
      const edit = async (patientId: string | null): Promise<void> => {
        const current = await asAdmin(
          http().get(`/api/implant-cases/${id}`),
        ).expect(200);
        await asAdmin(http().patch(`/api/implant-cases/${id}`))
          .send({
            patientId,
            expectedVersion: (current.body as { version: number }).version,
          })
          .expect(200);
        const after = await asAdmin(
          http().get(`/api/implant-cases/${id}`),
        ).expect(200);
        expect(after.body).toMatchObject({
          patientId,
          matchMethod: patientId ? 'manual' : 'unmatched',
        });
      };

      await edit(second);
      await edit(null);
      await edit(first);
    });

    const addPatient = async (firstName: string): Promise<string> => {
      const res = await asAdmin(http().post('/api/patients'))
        .send({ fileNo: nextNumber(), firstName, lastName: 'صالحی' })
        .expect(201);
      const id = (res.body as { id: string }).id;
      patientIds.push(id);
      return id;
    };

    it("opens a case with the book's next number and the patient's name when neither is sent", async () => {
      const patients = [await addPatient('نرگس'), await addPatient('نسرین')];

      // Two at once, for two patients: each gets its own number.
      const created = await Promise.all(
        patients.map((patientId) =>
          asAdmin(http().post('/api/implant-cases'))
            .send({ patientId })
            .expect(201),
        ),
      );
      const cases = created.map(
        (r) => r.body as { id: string; registryNo: string },
      );
      implantCaseIds.push(...cases.map((c) => c.id));

      expect(cases).toEqual([
        expect.objectContaining({
          recordedName: 'نرگس صالحی',
          patientId: patients[0],
          matchMethod: 'manual',
        }),
        expect.objectContaining({
          recordedName: 'نسرین صالحی',
          patientId: patients[1],
          matchMethod: 'manual',
        }),
      ]);
      const [a, b] = cases.map((c) => BigInt(c.registryNo));
      expect(a > b ? a - b : b - a).toBe(1n);
    });

    it('keeps one file per patient: a second is not opened, linked or restored', async () => {
      const patientId = await addPatient('نگار');

      // Two at once, as a double click would send: one file, one refusal.
      const both = await Promise.all(
        [0, 1].map(() =>
          asAdmin(http().post('/api/implant-cases')).send({ patientId }),
        ),
      );
      expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
      const opened = both.find((r) => r.status === 201)!.body as {
        id: string;
        registryNo: string;
      };
      implantCaseIds.push(opened.id);
      expect(both.find((r) => r.status === 409)!.body).toMatchObject({
        code: ErrorCode.ImplantCaseExists,
        params: { registryNo: opened.registryNo },
      });

      // Another file is not linked to them either.
      const other = (
        await asAdmin(http().post('/api/implant-cases'))
          .send({ registryNo: nextNumber(), recordedName: 'نگار صالحی' })
          .expect(201)
      ).body as { id: string; registryNo: string; version: number };
      implantCaseIds.push(other.id);
      const link = () =>
        asAdmin(http().patch(`/api/implant-cases/${other.id}`)).send({
          patientId,
          expectedVersion: other.version,
        });
      expect((await link().expect(409)).body).toMatchObject({
        code: ErrorCode.ImplantCaseExists,
        params: { registryNo: opened.registryNo },
      });

      // An archived file no longer counts — and cannot come back beside the new one.
      await asAdmin(http().delete(`/api/implant-cases/${opened.id}`)).expect(
        204,
      );
      await link().expect(200);
      const restored = await asAdmin(
        http().post(`/api/implant-cases/${opened.id}/restore`),
      ).expect(409);
      expect(restored.body).toMatchObject({
        code: ErrorCode.ImplantCaseExists,
        params: { registryNo: other.registryNo },
      });

      // The database holds to it too, whatever writes past the API.
      await expect(
        db.query(
          `INSERT INTO implant_cases ("registryNo", "patientId") VALUES ($1, $2)`,
          [nextNumber(), patientId],
        ),
      ).rejects.toThrow(/idx_implant_one_per_patient/);
    });

    it('edits, archives and restores a case through the same audited path', async () => {
      const registryNo = nextNumber();
      const created = await asAdmin(http().post('/api/implant-cases'))
        .send({ registryNo, recordedName: 'زهرا موسوی' })
        .expect(201);
      const { id, version } = created.body as { id: string; version: number };
      implantCaseIds.push(id);

      // Correct the name and status; the register number stays the key.
      const edited = await asAdmin(http().patch(`/api/implant-cases/${id}`))
        .send({
          recordedName: 'زهرا موسوی‌نژاد',
          status: 'completed',
          expectedVersion: version,
        })
        .expect(200);
      expect(edited.body).toMatchObject({
        registryNo,
        recordedName: 'زهرا موسوی‌نژاد',
        status: 'completed',
      });

      // Archive is a soft delete: gone from the register, listed under
      // "archived only", and restorable without losing anything.
      await asAdmin(http().delete(`/api/implant-cases/${id}`)).expect(204);
      const gone = await asAdmin(http().get(`/api/implant-cases/${id}`)).expect(
        404,
      );
      expect((gone.body as ErrorBody).code).toBe(
        ErrorCode.RegistryCaseNotFound,
      );

      const archived = await asAdmin(
        http()
          .get('/api/implant-cases')
          .query({ archivedOnly: 'true', q: registryNo }),
      ).expect(200);
      expect((archived.body as { items: Array<{ id: string }> }).items).toEqual(
        expect.arrayContaining([expect.objectContaining({ id })]),
      );

      const restored = await asAdmin(
        http().post(`/api/implant-cases/${id}/restore`),
      ).expect(201);
      expect(restored.body).toMatchObject({
        id,
        recordedName: 'زهرا موسوی‌نژاد',
      });
      await asAdmin(http().get(`/api/implant-cases/${id}`)).expect(200);
    });

    it('keeps a non-clinical role out of archive and restore', async () => {
      // Only a dentist or admin takes an entry out of the register; the
      // viewer fixture stands in for every role below that.
      const created = await asAdmin(http().post('/api/implant-cases'))
        .send({ registryNo: nextNumber(), recordedName: 'رضا' })
        .expect(201);
      const { id } = created.body as { id: string };
      implantCaseIds.push(id);

      const denied = await asViewer(
        http().delete(`/api/implant-cases/${id}`),
      ).expect(403);
      expect((denied.body as ErrorBody).code).toBe(ErrorCode.Forbidden);
    });
  });

  // ── Dashboard ────────────────────────────────────────────────────

  describe('dashboard', () => {
    type Totals = {
      implantCases: number;
      followUpsThisWeek: number;
      followUpsOverdue: number;
    };
    // The register count is a statistic and the follow-ups are work, so the
    // two come from different endpoints; one helper keeps the tests whole.
    const totals = async (): Promise<Totals> => {
      const [work, overview] = await Promise.all([
        asAdmin(http().get('/api/stats/dashboard')).expect(200),
        asAdmin(http().get('/api/stats/overview')).expect(200),
      ]);
      const { followUpsThisWeek, followUpsOverdue } = work.body as Totals;
      const { implantCases } = (
        overview.body as { totals: { implantCases: number } }
      ).totals;
      return { implantCases, followUpsThisWeek, followUpsOverdue };
    };

    it('counts only active register cases and open follow-ups', async () => {
      // Archived is not deleted, so the raw-SQL counts have to exclude
      // `deletedAt` themselves — TypeORM's soft-delete filter does not reach
      // a hand-written query.
      const before = await totals();

      const implant = await asAdmin(http().post('/api/implant-cases'))
        .send({ registryNo: nextNumber(), recordedName: 'سارا رضایی' })
        .expect(201);
      const implantId = (implant.body as { id: string }).id;
      implantCaseIds.push(implantId);

      // A surgery three months ago with the default follow-up: due now.
      const surgery = await asAdmin(http().post('/api/surgery-queue'))
        .send({
          recordedName: 'سارا رضایی',
          surgeryDate: formatJalali(addMonths(new Date(), -3), 'yyyy/MM/dd'),
          followUpMonths: 3,
        })
        .expect(201);
      const surgeryId = (surgery.body as { id: string }).id;
      surgeryIds.push(surgeryId);

      const added = await totals();
      expect(added.implantCases).toBe(before.implantCases + 1);
      expect(added.followUpsThisWeek).toBe(before.followUpsThisWeek + 1);

      await asAdmin(http().delete(`/api/implant-cases/${implantId}`)).expect(
        204,
      );
      await asAdmin(http().delete(`/api/surgery-queue/${surgeryId}`)).expect(
        204,
      );

      const archived = await totals();
      expect(archived.implantCases).toBe(before.implantCases);
      expect(archived.followUpsThisWeek).toBe(before.followUpsThisWeek);
    });

    it('drops a cancelled surgery from the overdue count and list alike', async () => {
      const overdueIds = async (): Promise<string[]> =>
        (
          (
            await asAdmin(
              http().get('/api/surgery-queue?followUp=overdue&limit=100'),
            ).expect(200)
          ).body as { items: Array<{ id: string }> }
        ).items.map((i) => i.id);
      const before = await totals();

      // Due two months ago: its month has passed, so it is overdue.
      const surgery = await asAdmin(http().post('/api/surgery-queue'))
        .send({
          recordedName: 'مینا کاظمی',
          surgeryDate: formatJalali(addMonths(new Date(), -5), 'yyyy/MM/dd'),
          followUpMonths: 3,
        })
        .expect(201);
      const { id, version } = surgery.body as { id: string; version: number };
      surgeryIds.push(id);

      expect((await totals()).followUpsOverdue).toBe(
        before.followUpsOverdue + 1,
      );
      expect(await overdueIds()).toContain(id);

      await asAdmin(http().patch(`/api/surgery-queue/${id}`))
        .send({ status: 'cancelled', expectedVersion: version })
        .expect(200);

      expect((await totals()).followUpsOverdue).toBe(before.followUpsOverdue);
      expect(await overdueIds()).not.toContain(id);
    });

    it("lists the coming week's follow-ups by name, soonest first", async () => {
      const surgery = await asAdmin(http().post('/api/surgery-queue'))
        .send({
          recordedName: 'لیلا حسینی',
          surgeryDate: formatJalali(addMonths(new Date(), -2), 'yyyy/MM/dd'),
          followUpMonths: 2,
        })
        .expect(201);
      const { id } = surgery.body as { id: string };
      surgeryIds.push(id);

      const panel = await asAdmin(http().get('/api/stats/follow-ups')).expect(
        200,
      );
      const rows = panel.body as Array<{
        id: string;
        recordedName: string;
        followUpState: string;
      }>;
      expect(rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id,
            recordedName: 'لیلا حسینی',
            followUpState: 'due',
          }),
        ]),
      );
    });

    it('buckets new patients by Jalali month, not Gregorian', async () => {
      // 22 and 23 September 2025 are the last day of Shahrivar and the first
      // of Mehr; a Gregorian grouping would put both under one label.
      const months = async (): Promise<Record<string, number>> => {
        const body = (
          await asAdmin(http().get('/api/stats/overview')).expect(200)
        ).body as {
          newPatientsByMonth: Array<{ month: string; count: number }>;
        };
        return Object.fromEntries(
          body.newPatientsByMonth.map((m) => [m.month, m.count]),
        );
      };
      const before = await months();

      for (const firstVisitAt of ['1404/06/31', '1404/07/01']) {
        const created = await asAdmin(http().post('/api/patients'))
          .send({
            fileNo: nextNumber(),
            firstName: 'نرگس',
            lastName: 'یوسفی',
            firstVisitAt,
          })
          .expect(201);
        patientIds.push((created.body as { id: string }).id);
      }

      const after = await months();
      expect(after['1404/06']).toBe((before['1404/06'] ?? 0) + 1);
      expect(after['1404/07']).toBe((before['1404/07'] ?? 0) + 1);
    });
  });

  // ── Follow-ups ───────────────────────────────────────────────────

  describe('surgery follow-ups', () => {
    const today = formatJalali(new Date(), 'yyyy/MM/dd');
    const monthsAgo = (n: number): string =>
      formatJalali(addMonths(new Date(), -n), 'yyyy/MM/dd');

    it('falls due today three months after the surgery, and every window that holds today lists it', async () => {
      // Surgery three Jalali months ago at the default three months: the
      // follow-up is today. Today is in "this week", "this month" and
      // "pending"; it is not "overdue" and not "next month".
      const weekBefore = await followUpsThisWeek();
      const created = await asAdmin(http().post('/api/surgery-queue'))
        .send({
          recordedName: 'نرگس یوسفی',
          surgeryDate: monthsAgo(3),
          followUpMonths: 3,
        })
        .expect(201);
      const { id } = created.body as { id: string };
      surgeryIds.push(id);
      expect(created.body).toMatchObject({
        followUpMonths: 3,
        followUpState: 'due',
        followUpDate: { jalali: today },
      });

      for (const window of ['pending', 'week', 'thisMonth'] as const) {
        expect(await listFollowUps(window)).toContain(id);
      }
      for (const window of ['nextMonth', 'overdue'] as const) {
        expect(await listFollowUps(window)).not.toContain(id);
      }
      expect(await followUpsThisWeek()).toBe(weekBefore + 1);
    });

    it('leaves every open window once the patient is booked, lists under booked, and comes back when reopened', async () => {
      const created = await asAdmin(http().post('/api/surgery-queue'))
        .send({
          recordedName: 'نرگس یوسفی',
          surgeryDate: monthsAgo(3),
          followUpMonths: 3,
        })
        .expect(201);
      const { id } = created.body as { id: string };
      surgeryIds.push(id);
      expect(created.body).toMatchObject({ followUpStatus: 'open' });

      // The appointment day is optional: booking without one is a booking.
      const booked = await asAdmin(http().patch(`/api/surgery-queue/${id}`))
        .send({ followUpStatus: 'booked' })
        .expect(200);
      expect(booked.body).toMatchObject({
        followUpState: 'booked',
        followUpStatus: 'booked',
        followUpAppointmentAt: null,
      });
      expect(await listFollowUps('pending')).not.toContain(id);
      expect(await listFollowUps('week')).not.toContain(id);
      expect(await listFollowUps('booked')).toContain(id);
      expect(await listFollowUps('declined')).not.toContain(id);

      // Then the day, once it is known.
      const dated = await asAdmin(http().patch(`/api/surgery-queue/${id}`))
        .send({ followUpAppointmentAt: today })
        .expect(200);
      expect(dated.body).toMatchObject({ followUpAppointmentAt: today });

      // The patient cancels: closed the other way, and the day is gone.
      const declined = await asAdmin(http().patch(`/api/surgery-queue/${id}`))
        .send({ followUpStatus: 'declined' })
        .expect(200);
      expect(declined.body).toMatchObject({
        followUpState: 'declined',
        followUpAppointmentAt: null,
      });
      expect(await listFollowUps('booked')).not.toContain(id);
      expect(await listFollowUps('declined')).toContain(id);

      // The status went the wrong way: reopening puts it straight back.
      await asAdmin(http().patch(`/api/surgery-queue/${id}`))
        .send({ followUpStatus: 'open' })
        .expect(200);
      expect(await listFollowUps('week')).toContain(id);
      expect(await listFollowUps('declined')).not.toContain(id);
    });

    it('undoes a follow-up status only while nobody has saved over it', async () => {
      const created = await asAdmin(http().post('/api/surgery-queue'))
        .send({
          recordedName: 'برگشت پیگیری',
          surgeryDate: monthsAgo(3),
          followUpMonths: 3,
        })
        .expect(201);
      const { id } = created.body as { id: string };
      surgeryIds.push(id);
      const patch = (body: object) =>
        asAdmin(http().patch(`/api/surgery-queue/${id}`)).send(body);

      // Declined by mistake, put right at once: the Undo carries the
      // version its save answered with.
      const declined = await patch({ followUpStatus: 'declined' }).expect(200);
      await patch({
        followUpStatus: 'open',
        expectedVersion: (declined.body as { version: number }).version,
      }).expect(200);

      // Declined again; a colleague books the patient before the Undo is
      // pressed. The Undo is refused and the booking stays.
      const again = await patch({ followUpStatus: 'declined' }).expect(200);
      await patch({
        followUpStatus: 'booked',
        followUpAppointmentAt: today,
      }).expect(200);
      const refused = await patch({
        followUpStatus: 'open',
        expectedVersion: (again.body as { version: number }).version,
      }).expect(409);
      expect(refused.body).toMatchObject({ code: 'ERR_SURGERY_ITEM_MODIFIED' });
      const now = await asAdmin(http().get(`/api/surgery-queue/${id}`)).expect(
        200,
      );
      expect(now.body).toMatchObject({
        followUpStatus: 'booked',
        followUpAppointmentAt: today,
      });
    });

    it('puts back the day to call again when a booking or a decline is undone', async () => {
      const created = await asAdmin(http().post('/api/surgery-queue'))
        .send({
          recordedName: 'برگشت تماس',
          surgeryDate: monthsAgo(3),
          followUpMonths: 3,
        })
        .expect(201);
      const { id } = created.body as { id: string };
      surgeryIds.push(id);
      const patch = (body: object) =>
        asAdmin(http().patch(`/api/surgery-queue/${id}`)).send(body);
      const callback = (row: { body: unknown }) =>
        (row.body as { nextContactAt: { jalali: string } | null })
          .nextContactAt;

      const later = formatJalali(addDays(new Date(), 4), 'yyyy/MM/dd');
      await asAdmin(http().post(`/api/surgery-queue/${id}/contacts`))
        .send({ outcome: 'call_later', nextContactAt: later })
        .expect(201);

      for (const settle of [
        { followUpStatus: 'booked', followUpAppointmentAt: today },
        { followUpStatus: 'declined' },
      ]) {
        const settled = await patch(settle).expect(200);
        expect(callback(settled)).toBeNull();
        const undone = await patch({
          followUpStatus: 'open',
          nextContactAt: later,
          expectedVersion: (settled.body as { version: number }).version,
        }).expect(200);
        expect(undone.body).toMatchObject({ followUpStatus: 'open' });
        expect(callback(undone)?.jalali).toBe(later);
      }

      // A day to call again is an Undo's, so never without its version.
      await patch({ followUpStatus: 'open', nextContactAt: later }).expect(409);
    });

    it('links a follow-up to its patient file, found by its file number', async () => {
      const fileNo = nextNumber();
      const patient = await asAdmin(http().post('/api/patients'))
        .send({
          fileNo,
          firstName: 'پیگیری',
          lastName: 'پرونده‌دار',
          mobile: '09120000071',
        })
        .expect(201);
      const patientId = (patient.body as { id: string }).id;
      patientIds.push(patientId);

      // An extraction has no implant file: the patient is linked directly.
      const created = await asAdmin(http().post('/api/surgery-queue'))
        .send({
          kind: 'extraction',
          recordedName: 'پیگیری پرونده‌دار',
          patientId,
          surgeryDate: monthsAgo(1),
          followUpMonths: 2,
        })
        .expect(201);
      const { id } = created.body as { id: string };
      surgeryIds.push(id);
      expect(created.body).toMatchObject({
        patient: { id: patientId, fileNo, mobile: '09120000071' },
      });

      const list = async (query: Record<string, string>) =>
        (
          (
            await asAdmin(http().get('/api/surgery-queue'))
              .query({ limit: '100', ...query })
              .expect(200)
          ).body as { items: Array<{ id: string }> }
        ).items.map((i) => i.id);
      expect(await list({ q: fileNo })).toEqual([id]);
      expect(await list({ patientId })).toEqual([id]);
      expect(await list({ q: fileNo, unlinkedOnly: 'true' })).toEqual([]);

      // A namesake: the name finds both rows, the id only the one meant.
      const namesake = await asAdmin(http().post('/api/surgery-queue'))
        .send({
          kind: 'extraction',
          recordedName: 'پیگیری پرونده‌دار',
          surgeryDate: monthsAgo(1),
          followUpMonths: 2,
        })
        .expect(201);
      const namesakeId = (namesake.body as { id: string }).id;
      surgeryIds.push(namesakeId);
      const byName = await list({ q: 'پیگیری پرونده‌دار' });
      expect(byName).toEqual(expect.arrayContaining([id, namesakeId]));
      expect(await list({ q: 'پیگیری پرونده‌دار', id: namesakeId })).toEqual([
        namesakeId,
      ]);
      await asAdmin(http().get('/api/surgery-queue'))
        .query({ id: 'not-an-id' })
        .expect(400);

      // Unlinked on the form: the row keeps its name and loses the file.
      const unlinked = await asAdmin(http().patch(`/api/surgery-queue/${id}`))
        .send({
          patientId: null,
          expectedVersion: (created.body as { version: number }).version,
        })
        .expect(200);
      expect((unlinked.body as { patient: unknown }).patient).toBeNull();

      await asAdmin(http().post('/api/surgery-queue'))
        .send({
          recordedName: 'بیمار ناموجود',
          patientId: '00000000-0000-4000-8000-000000000000',
        })
        .expect(404);
    });

    it('takes the implant file’s patient only when the names agree', async () => {
      const patient = await asAdmin(http().post('/api/patients'))
        .send({ fileNo: nextNumber(), firstName: 'کاشت', lastName: 'هم‌نام' })
        .expect(201);
      const patientId = (patient.body as { id: string }).id;
      patientIds.push(patientId);
      const registryNo = nextNumber();
      const file = await asAdmin(http().post('/api/implant-cases'))
        .send({ registryNo, recordedName: 'کاشت هم‌نام', patientId })
        .expect(201);
      implantCaseIds.push((file.body as { id: string }).id);

      const add = async (recordedName: string) => {
        const res = await asAdmin(http().post('/api/surgery-queue'))
          .send({ recordedName, implantRegistryNo: registryNo })
          .expect(201);
        surgeryIds.push((res.body as { id: string }).id);
        return res.body as {
          patient: { id: string } | null;
          hasNameMismatch: boolean;
        };
      };
      expect((await add('کاشت هم‌نام')).patient?.id).toBe(patientId);
      // The same number written under someone else's name: not their file.
      const other = await add('رضا احمدی');
      expect(other.hasNameMismatch).toBe(true);
      expect(other.patient).toBeNull();
    });

    it('records each call, puts the next one off, and settles the follow-up when booked', async () => {
      const patient = await asAdmin(http().post('/api/patients'))
        .send({
          fileNo: nextNumber(),
          firstName: 'تماس',
          lastName: 'پیگیری',
          mobile: '09120000072',
        })
        .expect(201);
      const patientId = (patient.body as { id: string }).id;
      patientIds.push(patientId);
      // Due this month: on today's call list until a call puts it off.
      const created = await asAdmin(http().post('/api/surgery-queue'))
        .send({
          kind: 'extraction',
          recordedName: 'تماس پیگیری',
          patientId,
          surgeryDate: monthsAgo(2),
          followUpMonths: 2,
        })
        .expect(201);
      const { id } = created.body as { id: string };
      surgeryIds.push(id);
      const callsToday = async () =>
        (
          (
            await asAdmin(http().get('/api/surgery-queue'))
              .query({ followUp: 'callsToday', limit: '100' })
              .expect(200)
          ).body as { items: Array<{ id: string }> }
        ).items.map((i) => i.id);
      const call = (body: object) =>
        asAdmin(http().post(`/api/surgery-queue/${id}/contacts`)).send(body);
      expect(await callsToday()).toContain(id);

      // No answer; call again tomorrow. The follow-up stays open and its
      // date stays where it was; only the call moves.
      const tomorrow = formatJalali(addDays(new Date(), 1), 'yyyy/MM/dd');
      const missed = await call({
        outcome: 'no_answer',
        nextContactAt: tomorrow,
      }).expect(201);
      expect(missed.body).toMatchObject({
        followUpStatus: 'open',
        followUpDate: (created.body as { followUpDate: unknown }).followUpDate,
        nextContactAt: { jalali: tomorrow },
        lastContact: {
          outcome: 'no_answer',
          nextContactAt: tomorrow,
          by: expect.any(String),
        },
      });
      expect(await callsToday()).not.toContain(id);

      // Asked to be called back today.
      await call({
        outcome: 'call_later',
        nextContactAt: today,
        note: 'بعد از ظهر',
      }).expect(201);
      expect(await callsToday()).toContain(id);

      // Booked: settled as the card's status would, and nothing left to call.
      const booked = await call({
        outcome: 'booked',
        appointmentAt: today,
      }).expect(201);
      expect(booked.body).toMatchObject({
        followUpStatus: 'booked',
        followUpAppointmentAt: today,
        nextContactAt: null,
        lastContact: { outcome: 'booked' },
      });
      expect(await callsToday()).not.toContain(id);

      // Put off again, then booked from the card's own status: the next
      // call goes with it, as it does when a call books.
      await call({ outcome: 'no_answer', nextContactAt: today }).expect(201);
      const bookedOnCard = await asAdmin(
        http().patch(`/api/surgery-queue/${id}`),
      )
        .send({ followUpStatus: 'booked' })
        .expect(200);
      expect(bookedOnCard.body).toMatchObject({ nextContactAt: null });

      const history = await asAdmin(
        http().get(`/api/surgery-queue/${id}/contacts`),
      ).expect(200);
      expect(
        (history.body as Array<{ outcome: string; note: string | null }>).map(
          (c) => [c.outcome, c.note],
        ),
      ).toEqual([
        ['no_answer', null],
        ['booked', null],
        ['call_later', 'بعد از ظهر'],
        ['no_answer', null],
      ]);

      await asAdmin(
        http().post(
          '/api/surgery-queue/00000000-0000-4000-8000-000000000000/contacts',
        ),
      )
        .send({ outcome: 'no_answer' })
        .expect(404);
      await call({ outcome: 'maybe' }).expect(400);
    });

    it('lists open follow-ups first, soonest first, whatever the surgery order', async () => {
      const add = async (months: number): Promise<string> => {
        const res = await asAdmin(http().post('/api/surgery-queue'))
          .send({
            recordedName: 'ترتیب پیگیری',
            surgeryDate: monthsAgo(months),
            followUpMonths: 1,
          })
          .expect(201);
        const { id } = res.body as { id: string };
        surgeryIds.push(id);
        return id;
      };
      const later = await add(0);
      const sooner = await add(2);
      const settled = await add(3);
      await asAdmin(http().patch(`/api/surgery-queue/${settled}`))
        .send({ followUpStatus: 'booked' })
        .expect(200);

      const res = await asAdmin(http().get('/api/surgery-queue'))
        .query({ q: 'ترتیب پیگیری', limit: 100, sortDir: 'DESC' })
        .expect(200);
      const order = (res.body as { items: Array<{ id: string }> }).items.map(
        (i) => i.id,
      );
      expect(order).toEqual([sooner, later, settled]);
    });

    it('is overdue once its month has passed, and moves when the surgery date moves', async () => {
      const created = await asAdmin(http().post('/api/surgery-queue'))
        .send({
          recordedName: 'رضا احمدی',
          surgeryDate: monthsAgo(5),
          followUpMonths: 2,
        })
        .expect(201);
      const { id, version } = created.body as { id: string; version: number };
      surgeryIds.push(id);
      expect((created.body as { followUpState: string }).followUpState).toBe(
        'overdue',
      );
      expect(await listFollowUps('overdue')).toContain(id);
      expect(await listFollowUps('pending')).toContain(id);

      // The date is derived, so correcting the surgery date recomputes it —
      // two months from today lands in "next month" or later, not this month.
      const moved = await asAdmin(http().patch(`/api/surgery-queue/${id}`))
        .send({ surgeryDate: today, expectedVersion: version })
        .expect(200);
      expect((moved.body as { followUpState: string }).followUpState).toBe(
        'pending',
      );
      expect(await listFollowUps('overdue')).not.toContain(id);
    });

    it('is an extraction or an implant, and an extraction carries no implant fields', async () => {
      const created = await asAdmin(http().post('/api/surgery-queue'))
        .send({
          kind: 'extraction',
          recordedName: 'لیلا حسینی',
          surgeryDate: today,
          followUpMonths: 2,
        })
        .expect(201);
      surgeryIds.push((created.body as { id: string }).id);
      expect(created.body).toMatchObject({
        kind: 'extraction',
        implantRegistryNo: null,
        implantCaseId: null,
        implantBrand: null,
      });
    });

    it('keeps the kind it was added with: an edit cannot turn an extraction into an implant', async () => {
      const created = await asAdmin(http().post('/api/surgery-queue'))
        .send({ kind: 'extraction', recordedName: 'لیلا حسینی' })
        .expect(201);
      const { id } = created.body as { id: string };
      surgeryIds.push(id);

      await asAdmin(http().patch(`/api/surgery-queue/${id}`))
        .send({ kind: 'implant' })
        .expect(400);
      const after = await asAdmin(
        http().get(`/api/surgery-queue/${id}`),
      ).expect(200);
      expect((after.body as { kind: string }).kind).toBe('extraction');
    });

    async function listFollowUps(followUp: string): Promise<string[]> {
      const res = await asAdmin(
        http().get('/api/surgery-queue').query({ followUp, limit: 100 }),
      ).expect(200);
      return (res.body as { items: Array<{ id: string }> }).items.map(
        (i) => i.id,
      );
    }

    async function followUpsThisWeek(): Promise<number> {
      const res = await asAdmin(http().get('/api/stats/dashboard')).expect(200);
      return (res.body as { followUpsThisWeek: number }).followUpsThisWeek;
    }
  });

  // ── Register numbers on the surgery list ─────────────────────────

  describe('surgery register numbers', () => {
    it("offers the implant book's next number, and opens the book entry when it is used", async () => {
      // The next number is one past the book's highest, never a patient's
      // file number. Saving a row with it registers the case, so the book
      // and the list cannot drift apart.
      const highest = nextNumber();
      const seed = await asAdmin(http().post('/api/implant-cases'))
        .send({ registryNo: highest, recordedName: 'کاظم نوری' })
        .expect(201);
      implantCaseIds.push((seed.body as { id: string }).id);

      const next = await asAdmin(
        http().get('/api/surgery-queue/next-registry-no'),
      ).expect(200);
      const { registryNo } = next.body as { registryNo: string };
      // Seventeen digits: past what a JS number holds exactly, so compare as BigInt.
      expect(BigInt(registryNo)).toBe(BigInt(highest) + 1n);

      const surgery = await asAdmin(http().post('/api/surgery-queue'))
        .send({ recordedName: 'کاظم نوری', implantRegistryNo: registryNo })
        .expect(201);
      const body = surgery.body as {
        id: string;
        implantCaseId: string | null;
        hasNameMismatch: boolean;
      };
      surgeryIds.push(body.id);
      expect(body.implantCaseId).not.toBeNull();
      expect(body.hasNameMismatch).toBe(false);
      implantCaseIds.push(body.implantCaseId!);

      const registered = await asAdmin(
        http().get(`/api/implant-cases/${body.implantCaseId}`),
      ).expect(200);
      expect(registered.body).toMatchObject({
        registryNo,
        recordedName: 'کاظم نوری',
      });

      // The book moved on: the next offer is one further along.
      const after = await asAdmin(
        http().get('/api/surgery-queue/next-registry-no'),
      ).expect(200);
      expect(BigInt((after.body as { registryNo: string }).registryNo)).toBe(
        BigInt(registryNo) + 1n,
      );
    });

    it('is written as done, not scheduled: the list records surgeries that happened', async () => {
      const surgery = await asAdmin(http().post('/api/surgery-queue'))
        .send({ recordedName: 'کاظم نوری' })
        .expect(201);
      surgeryIds.push((surgery.body as { id: string }).id);
      expect((surgery.body as { status: string }).status).toBe('completed');
    });
  });

  // ── Surgery list identity check ──────────────────────────────────

  describe('surgery queue', () => {
    it('clears a date only when told to, and leaves it alone when the field is omitted', async () => {
      const created = await asAdmin(http().post('/api/surgery-queue'))
        .send({ recordedName: 'مریم کریمی', surgeryDate: '1404/06/11' })
        .expect(201);
      const { id, version } = created.body as { id: string; version: number };
      surgeryIds.push(id);
      expect(created.body).toMatchObject({
        surgeryDate: { jalali: '1404/06/11' },
      });

      // A PATCH without the field is "don't touch the date".
      const untouched = await asAdmin(http().patch(`/api/surgery-queue/${id}`))
        .send({ notes: 'یادداشت', expectedVersion: version })
        .expect(200);
      expect(untouched.body).toMatchObject({
        surgeryDate: { jalali: '1404/06/11' },
      });

      // An explicit null is "clear it" — what the form sends when the picker
      // was emptied on purpose.
      const cleared = await asAdmin(http().patch(`/api/surgery-queue/${id}`))
        .send({
          surgeryDate: null,
          expectedVersion: (untouched.body as { version: number }).version,
        })
        .expect(200);
      expect((cleared.body as { surgeryDate: unknown }).surgeryDate).toBeNull();
    });

    it('flags a row whose name disagrees with the implant register for that number', async () => {
      const registryNo = nextNumber();
      const implantCase = await asAdmin(http().post('/api/implant-cases'))
        .send({ registryNo, recordedName: 'مریم کریمی' })
        .expect(201);
      implantCaseIds.push((implantCase.body as { id: string }).id);

      // Same number, different person: a reused register number is exactly
      // the mistake the list must surface before anyone is prepped.
      const mismatched = await asAdmin(http().post('/api/surgery-queue'))
        .send({ recordedName: 'رضا احمدی', implantRegistryNo: registryNo })
        .expect(201);
      surgeryIds.push((mismatched.body as { id: string }).id);
      expect(mismatched.body).toMatchObject({
        hasNameMismatch: true,
        registeredName: 'مریم کریمی',
        implantRegistryNo: registryNo,
      });

      const matching = await asAdmin(http().post('/api/surgery-queue'))
        .send({ recordedName: 'مریم کریمی', implantRegistryNo: registryNo })
        .expect(201);
      surgeryIds.push((matching.body as { id: string }).id);
      expect(
        (matching.body as { hasNameMismatch: boolean }).hasNameMismatch,
      ).toBe(false);
    });

    it('follows the register when the case is renamed or renumbered', async () => {
      const registryNo = nextNumber();
      const created = await asAdmin(http().post('/api/implant-cases'))
        .send({ registryNo, recordedName: 'مریم کریمی' })
        .expect(201);
      const caseId = (created.body as { id: string }).id;
      let caseVersion = (created.body as { version: number }).version;
      implantCaseIds.push(caseId);

      const row = await asAdmin(http().post('/api/surgery-queue'))
        .send({ recordedName: 'مریم کریمی', implantRegistryNo: registryNo })
        .expect(201);
      const { id, version } = row.body as { id: string; version: number };
      surgeryIds.push(id);

      const editCase = async (body: Record<string, unknown>) => {
        const res = await asAdmin(http().patch(`/api/implant-cases/${caseId}`))
          .send({ ...body, expectedVersion: caseVersion })
          .expect(200);
        caseVersion = (res.body as { version: number }).version;
      };
      const read = async () =>
        (await asAdmin(http().get(`/api/surgery-queue/${id}`)).expect(200))
          .body as {
          hasNameMismatch: boolean;
          implantRegistryNo: string;
          registeredName: string;
        };
      const listed = async (query: Record<string, string>) =>
        (
          (
            await asAdmin(http().get('/api/surgery-queue'))
              .query(query)
              .expect(200)
          ).body as { items: Array<{ id: string }> }
        ).items.some((i) => i.id === id);

      // The register corrected to another person: the row warns at once,
      // and the mismatch filter finds it, without the row being saved.
      await editCase({ recordedName: 'رضا احمدی' });
      expect(await read()).toMatchObject({
        hasNameMismatch: true,
        registeredName: 'رضا احمدی',
      });
      expect(await listed({ q: registryNo, mismatchedOnly: 'true' })).toBe(
        true,
      );

      // Back to the same name, written with Arabic letters: no warning.
      await editCase({ recordedName: 'مريم كريمي' });
      expect((await read()).hasNameMismatch).toBe(false);
      expect(await listed({ q: registryNo, mismatchedOnly: 'true' })).toBe(
        false,
      );

      // Renumbered: found by the number on its card, not the old one.
      const renumbered = nextNumber();
      await editCase({ registryNo: renumbered });
      expect((await read()).implantRegistryNo).toBe(renumbered);
      expect(await listed({ q: renumbered })).toBe(true);
      expect(await listed({ q: registryNo })).toBe(false);

      // A form opened before the renumber still holds the old number: it is
      // refused, not taken as a move to a new, empty case under that number.
      const stale = await asAdmin(http().patch(`/api/surgery-queue/${id}`))
        .send({ implantRegistryNo: registryNo, expectedVersion: version })
        .expect(409);
      expect((stale.body as ErrorBody).code).toBe(
        ErrorCode.SurgeryItemModified,
      );
    });

    it('follows the register without undoing a surgery edit saved at the same moment', async () => {
      const registryNo = nextNumber();
      const created = await asAdmin(http().post('/api/implant-cases'))
        .send({ registryNo, recordedName: 'مریم کریمی' })
        .expect(201);
      const { id: caseId, version: caseVersion } = created.body as {
        id: string;
        version: number;
      };
      implantCaseIds.push(caseId);
      const row = await asAdmin(http().post('/api/surgery-queue'))
        .send({ recordedName: 'مریم کریمی', implantRegistryNo: registryNo })
        .expect(201);
      const { id } = row.body as { id: string };
      surgeryIds.push(id);

      // A colleague's surgery edit, mid-save: the row is renamed and holds
      // its lock, with the warning its own save worked out against the case
      // as it still reads.
      const colleague = db.createQueryRunner();
      await colleague.connect();
      await colleague.startTransaction();
      try {
        await colleague.query(
          `UPDATE surgery_queue
              SET "recordedName" = 'رضا احمدی', "hasNameMismatch" = true,
                  version = version + 1
            WHERE id = $1`,
          [id],
        );
        // The register renames the case to that same person meanwhile.
        const rename = asAdmin(http().patch(`/api/implant-cases/${caseId}`))
          .send({ recordedName: 'رضا احمدی', expectedVersion: caseVersion })
          .then((res) => res);
        // Let the rename reach the row and wait on the colleague's lock.
        for (let i = 0; i < 50; i++) {
          const [{ waiting }] = await db.query<Array<{ waiting: number }>>(
            `SELECT count(*)::int AS waiting FROM pg_stat_activity
              WHERE wait_event_type = 'Lock' AND datname = current_database()`,
          );
          if (waiting > 0) break;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        await colleague.commitTransaction();
        expect((await rename).status).toBe(200);
      } finally {
        if (colleague.isTransactionActive)
          await colleague.rollbackTransaction();
        await colleague.release();
      }

      // Both now name the same person: no warning. Worked out from the row
      // as it read before the colleague's save, it would still warn.
      const after = await asAdmin(
        http().get(`/api/surgery-queue/${id}`),
      ).expect(200);
      expect(after.body).toMatchObject({
        recordedName: 'رضا احمدی',
        registeredName: 'رضا احمدی',
        hasNameMismatch: false,
      });
    });
  });

  // ── Stale edits on surgery rows and register cases ───────────────

  describe('stale edits', () => {
    const monthsAgo = (n: number): string =>
      formatJalali(addMonths(new Date(), -n), 'yyyy/MM/dd');

    it('refuses a surgery edit made from a stale copy, but not the follow-up status', async () => {
      const created = await asAdmin(http().post('/api/surgery-queue'))
        .send({
          recordedName: 'نسرین صادقی',
          surgeryDate: monthsAgo(4),
          followUpMonths: 3,
        })
        .expect(201);
      const { id, version } = created.body as { id: string; version: number };
      surgeryIds.push(id);

      // Two people open the edit form on the same row. The first saves.
      const saved = await asAdmin(http().patch(`/api/surgery-queue/${id}`))
        .send({ toothPosition: '۶ بالا راست', expectedVersion: version })
        .expect(200);
      expect((saved.body as { version: number }).version).toBe(version + 1);

      // The second still holds the old copy: refused, nothing overwritten.
      const stale = await asAdmin(http().patch(`/api/surgery-queue/${id}`))
        .send({ toothPosition: '۷ پایین چپ', expectedVersion: version })
        .expect(409);
      expect((stale.body as ErrorBody).code).toBe(
        ErrorCode.SurgeryItemModified,
      );

      // A form edit with no version at all is refused for the same reason.
      await asAdmin(http().patch(`/api/surgery-queue/${id}`))
        .send({ toothPosition: '۷ پایین چپ' })
        .expect(409);

      // The status on the card says only where the follow-up stands with the
      // patient: it goes through on a row someone has edited since the list
      // was loaded.
      const booked = await asAdmin(http().patch(`/api/surgery-queue/${id}`))
        .send({ followUpStatus: 'booked' })
        .expect(200);
      expect(booked.body).toMatchObject({
        toothPosition: '۶ بالا راست',
        followUpState: 'booked',
      });
    });

    it('refuses a register-case edit made from a stale copy, or with no version', async () => {
      const created = await asAdmin(http().post('/api/implant-cases'))
        .send({ registryNo: nextNumber(), recordedName: 'کامران جعفری' })
        .expect(201);
      const { id, version } = created.body as { id: string; version: number };
      implantCaseIds.push(id);

      await asAdmin(http().patch(`/api/implant-cases/${id}`))
        .send({ recordedName: 'کامران جعفری‌نیا', expectedVersion: version })
        .expect(200);

      const stale = await asAdmin(http().patch(`/api/implant-cases/${id}`))
        .send({ recordedName: 'کامران جعفرزاده', expectedVersion: version })
        .expect(409);
      expect((stale.body as ErrorBody).code).toBe(
        ErrorCode.RegistryCaseModified,
      );
      // Without a version the DTO itself refuses it.
      await asAdmin(http().patch(`/api/implant-cases/${id}`))
        .send({ recordedName: 'کامران جعفرزاده' })
        .expect(400);

      const current = await asAdmin(
        http().get(`/api/implant-cases/${id}`),
      ).expect(200);
      expect((current.body as { recordedName: string }).recordedName).toBe(
        'کامران جعفری‌نیا',
      );
    });

    it('lets only one of two simultaneous saves from the same copy through', async () => {
      // Sent together, not one after the other: the row lock is what decides.
      const created = await asAdmin(http().post('/api/surgery-queue'))
        .send({ recordedName: 'پریسا نادری' })
        .expect(201);
      const { id, version } = created.body as { id: string; version: number };
      surgeryIds.push(id);

      const results = await Promise.all(
        ['یادداشت اول', 'یادداشت دوم'].map((notes) =>
          asAdmin(http().patch(`/api/surgery-queue/${id}`)).send({
            notes,
            expectedVersion: version,
          }),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    });
  });
});
