/**
 * Cross-module regression checks. Run only on a migrated, disposable
 * PostgreSQL *_test or *_e2e database with the existing E2E suite.
 */
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import * as bcrypt from 'bcryptjs';
import { addDays, addMonths, format } from 'date-fns-jalali';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { UserRole } from '../src/domain';
import { User, BCRYPT_COST } from '../src/modules/users/user.entity';

type Id = { id: string };
type Patient = Id & { fileNo: string };
/** Who a row is for: a file, or only a name when there is none yet. */
type Who = Id | { patientId: null; recordedName: string };
const fileOf = (who: Who) => ('id' in who ? who.id : null);
type Visit = Id & { version: number; status: string };
type QueueItem = Id & { version: number; followUpStatus: string };
type Range = { appointments: Visit[]; dayOnly: Id[] };
const target = process.env.DB_NAME ?? '';
const safe =
  process.env.NODE_ENV !== 'production' && /_(test|e2e)$/.test(target);
if (!safe)
  console.warn(
    'Practice integrity checks skipped. Set DB_NAME to a disposable *_test or *_e2e database.',
  );
const when = (offset: number) =>
  format(addDays(new Date(), offset), 'yyyy/MM/dd');
const prefix =
  '8' + Date.now().toString().slice(-9) + Math.floor(Math.random() * 1000);
const run = randomUUID().replace(/-/g, '').slice(0, 12);

(safe ? describe : describe.skip)('Practice integrity', () => {
  let app: INestApplication<App> | undefined;
  let db: DataSource;
  let actor: string | undefined;
  let token: string;
  const stock: string[] = [],
    patients: string[] = [],
    surgeries: string[] = [],
    labs: string[] = [],
    cases: string[] = [];
  const http = () => request(app!.getHttpServer());
  const auth = (r: request.Test) => r.set('Authorization', 'Bearer ' + token);
  const post = (url: string, body: object) =>
    auth(http().post('/api/' + url)).send(body);
  const patch = (url: string, body: object) =>
    auth(http().patch('/api/' + url)).send(body);
  const get = async <T>(url: string) =>
    (await auth(http().get('/api/' + url)).expect(200)).body as T;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DataSource);
    if (db.options.database !== target) throw new Error('Unexpected database');
    const username = 'review_' + run;
    const password = randomUUID() + 'x3!';
    const repo = db.getRepository(User);
    const user = await repo.save(
      repo.create({
        username,
        fullName: 'کاربر آزمایشی',
        role: UserRole.Dentist,
        isActive: true,
        mustChangePassword: false,
        passwordHash: await bcrypt.hash(password, BCRYPT_COST),
      }),
    );
    actor = user.id;
    token = (
      (
        await http()
          .post('/api/auth/login')
          .send({ username, password })
          .expect(200)
      ).body as { accessToken: string }
    ).accessToken;
  });

  afterAll(async () => {
    try {
      if (!actor || !safe || db.options.database !== target) return;
      const owner = actor;
      await db.transaction(async (em) => {
        await em.query('DELETE FROM appointments WHERE "createdById"=$1', [
          owner,
        ]);
        await em.query('DELETE FROM lab_cases WHERE id=ANY($1::uuid[])', [
          cases,
        ]);
        await em.query('DELETE FROM labs WHERE id=ANY($1::uuid[])', [labs]);
        await em.query(
          'DELETE FROM follow_up_contacts WHERE "surgeryId"=ANY($1::uuid[])',
          [surgeries],
        );
        await em.query('DELETE FROM surgery_queue WHERE id=ANY($1::uuid[])', [
          surgeries,
        ]);
        await em.query('DELETE FROM inventory_items WHERE id=ANY($1::uuid[])', [
          stock,
        ]);
        await em.query(
          'DELETE FROM ortho_cases WHERE "patientId"=ANY($1::uuid[])',
          [patients],
        );
        await em.query(
          'DELETE FROM implant_cases WHERE "patientId"=ANY($1::uuid[])',
          [patients],
        );
        await em.query('DELETE FROM patients WHERE id=ANY($1::uuid[])', [
          patients,
        ]);
        await em.query('DELETE FROM audit_logs WHERE "userId"=$1', [owner]);
        await em.query('DELETE FROM users WHERE id=$1', [owner]);
      });
    } finally {
      await app?.close();
    }
  });

  async function patient(): Promise<Patient> {
    const data = (
      await post('patients', {
        firstName: 'بیمار',
        lastName: 'آزمایشی',
        fileNo: prefix + patients.length,
        mobile: '09120000000',
        lastVisitAt: format(addMonths(new Date(), -20), 'yyyy/MM/dd'),
      }).expect(201)
    ).body as Patient;
    patients.push(data.id);
    return data;
  }
  async function follow(p: Who, day?: string): Promise<QueueItem> {
    const item = (
      await post('surgery-queue', {
        patientId: fileOf(p),
        recordedName: 'بیمار آزمایشی',
        surgeryDate: format(addMonths(new Date(), -3), 'yyyy/MM/dd'),
        followUpMonths: 3,
        ...(day
          ? { followUpStatus: 'booked', followUpAppointmentAt: day }
          : {}),
      }).expect(201)
    ).body as QueueItem;
    surgeries.push(item.id);
    return item;
  }
  const range = (day: string) =>
    get<Range>('appointments?from=' + day + '&to=' + day);
  const book = async (p: Who, day: string, link: object = {}) =>
    (
      await post('appointments', {
        patientId: fileOf(p),
        ...('id' in p ? {} : { recordedName: p.recordedName }),
        day,
        time: '11:15',
        minutes: 30,
        ...link,
      }).expect(201)
    ).body as Visit;
  const mark = (a: Visit, status: string) =>
    post('appointments/' + a.id + '/status', {
      expectedVersion: a.version,
      status,
    });
  const contact = (s: QueueItem, outcome: string) =>
    post('surgery-queue/' + s.id + '/contacts', { outcome });

  it('a missed linked visit reopens the follow-up', async () => {
    const p = await patient(),
      s = await follow(p);
    const a = await book(p, when(-1), { surgeryId: s.id });
    await mark(a, 'missed').expect(200);
    expect((await get<QueueItem>('surgery-queue/' + s.id)).followUpStatus).toBe(
      'open',
    );
  });
  it('a call form opened before a booking cannot cancel that newer booking', async () => {
    const p = await patient(),
      s = await follow(p);
    const a = await book(p, when(4), { surgeryId: s.id });
    const latest = await get<QueueItem>('surgery-queue/' + s.id);
    expect(latest.version).toBeGreaterThan(s.version);
    // Protect both legacy and version-aware submissions while clients upgrade.
    await contact(s, 'declined').expect(409);
    await post('surgery-queue/' + s.id + '/contacts', {
      outcome: 'declined',
      expectedVersion: s.version,
    }).expect(409);
    expect((await get<Visit>('appointments/' + a.id)).status).toBe('booked');
  });
  it('reopening a booked follow-up calls its visit off, only on the row as it stands', async () => {
    const p = await patient(),
      s = await follow(p);
    const a = await book(p, when(4), { surgeryId: s.id });
    const reopen = (body: object) =>
      patch('surgery-queue/' + s.id, { followUpStatus: 'open', ...body });
    await reopen({}).expect(409);
    await reopen({ expectedVersion: s.version }).expect(409);
    expect((await get<Visit>('appointments/' + a.id)).status).toBe('booked');
    const latest = await get<QueueItem>('surgery-queue/' + s.id);
    await reopen({ expectedVersion: latest.version }).expect(200);
    expect((await get<Visit>('appointments/' + a.id)).status).toBe('cancelled');
  });
  it('an attended surgery visit is absent from the untimed queue', async () => {
    const p = await patient(),
      s = await follow(p),
      d = when(0);
    const a = await book(p, d, { surgeryId: s.id });
    await mark(a, 'arrived').expect(200);
    const day = await range(d);
    expect(day.appointments).toContainEqual(
      expect.objectContaining({ id: a.id, status: 'arrived' }),
    );
    expect(day.dayOnly.map((x) => x.id)).not.toContain(s.id);
  });
  it('an attended fitting is absent from the untimed queue before delivery is charted', async () => {
    const p = await patient(),
      d = when(0);
    const lab = (await post('labs', { name: 'آزمایش ' + run }).expect(201))
      .body as Id;
    labs.push(lab.id);
    const c = (
      await post('lab-cases', {
        patientId: p.id,
        recordedName: 'بیمار آزمایشی',
        labId: lab.id,
        workTypes: ['crown'],
        tripKind: 'impression',
        sentAt: when(-7),
        waitDays: 5,
      }).expect(201)
    ).body as Id;
    cases.push(c.id);
    await post('lab-cases/' + c.id + '/receive', { date: when(-1) }).expect(
      200,
    );
    const a = await book(p, d, { labCaseId: c.id });
    await mark(a, 'arrived').expect(200);
    expect((await range(d)).dayOnly.map((x) => x.id)).not.toContain(c.id);
  });
  it('the clinic cannot mark attendance in the future', async () => {
    const p = await patient(),
      a = await book(p, when(5));
    await mark(a, 'arrived').expect(400);
    expect((await get<Visit>('appointments/' + a.id)).status).toBe('booked');
  });
  async function makeLab(p: Who, withTeeth = false) {
    const lab = (
      await post('labs', { name: 'کارگاه ' + run + ' ' + labs.length }).expect(
        201,
      )
    ).body as Id;
    labs.push(lab.id);
    const c = (
      await post('lab-cases', {
        labId: lab.id,
        patientId: fileOf(p),
        recordedName: 'نام نمونه',
        ...(withTeeth
          ? {
              toothWork: [
                { tooth: 11, workType: 'crown' },
                { tooth: 12, workType: 'laminate' },
              ],
            }
          : { workTypes: ['crown'] }),
        tripKind: 'impression',
        sentAt: when(-5),
        waitDays: 3,
      }).expect(201)
    ).body as Visit;
    cases.push(c.id);
    return c;
  }
  async function received(p: Who) {
    const c = await makeLab(p);
    return (
      await post('lab-cases/' + c.id + '/receive', { date: when(-1) }).expect(
        200,
      )
    ).body as Visit;
  }
  it('correcting a file number updates lab search and retires the old key', async () => {
    const p = await patient(),
      c = await makeLab(p);
    const find = async (q: string) =>
      (await get<{ items: Id[] }>('lab-cases?q=' + q)).items.some(
        (i) => i.id === c.id,
      );
    expect(await find(p.fileNo)).toBe(true);
    const newNo = '7' + p.fileNo.slice(1);
    const f = await get<Visit>('patients/' + p.id);
    await patch('patients/' + p.id, {
      fileNo: newNo,
      expectedVersion: f.version,
    }).expect(200);
    expect([await find(newNo), await find(p.fileNo)]).toEqual([true, false]);
  });
  it('a booked lab cannot be reassigned to a different patient silently', async () => {
    const p = await patient(),
      other = await patient(),
      c = await received(p);
    await book(p, when(3), { labCaseId: c.id });
    const latest = await get<Visit>('lab-cases/' + c.id);
    await patch('lab-cases/' + c.id, {
      patientId: other.id,
      expectedVersion: latest.version,
    }).expect(409);
    expect(await get('lab-cases/' + c.id)).toMatchObject({ patientId: p.id });
  });
  it('a booked case and its visit take the file made for them later, and only that one', async () => {
    const p = await patient(),
      other = await patient();
    const named = { patientId: null, recordedName: 'بیمار آزمایشی' };
    const lab = await received(named);
    const surgery = await follow(named);
    for (const [url, id, link] of [
      ['lab-cases/', lab.id, { labCaseId: lab.id }],
      ['surgery-queue/', surgery.id, { surgeryId: surgery.id }],
    ] as const) {
      const visit = await book(named, when(3), link);
      const give = async (patientId: string) =>
        patch(url + id, {
          patientId,
          expectedVersion: (await get<Visit>(url + id)).version,
        });
      expect((await give(p.id)).status).toBe(200);
      expect(await get('appointments/' + visit.id)).toMatchObject({
        status: 'booked',
        patient: { id: p.id },
      });
      expect((await give(other.id)).status).toBe(409);
    }
  });
  it('an attended fitting not yet delivered can be booked for another', async () => {
    const p = await patient(),
      c = await received(p);
    const a = await book(p, when(0), { labCaseId: c.id });
    const offered = async () =>
      (
        await get<{ labCases: Id[] }>(
          'appointments/patients/' + p.id + '/links',
        )
      ).labCases.map((x) => x.id);
    expect(await offered()).not.toContain(c.id);
    await mark(a, 'arrived').expect(200);
    expect(await offered()).toContain(c.id);
    await book(p, when(5), { labCaseId: c.id });
    expect(await offered()).not.toContain(c.id);
  });
  it('a file number corrected while a fitting is booked fails neither', async () => {
    for (let round = 0; round < 8; round++) {
      const p = await patient(),
        c = await received(p);
      const { version } = await get<Visit>('patients/' + p.id);
      const [, saved] = await Promise.all([
        book(p, when(3), { labCaseId: c.id }),
        patch('patients/' + p.id, {
          fileNo: '6' + p.fileNo.slice(1),
          expectedVersion: version,
        }),
      ]);
      expect(saved.status).toBe(200);
    }
  });
  it('a lab with a live booking must be resolved before archive', async () => {
    const p = await patient(),
      c = await received(p);
    const a = await book(p, when(3), { labCaseId: c.id });
    await auth(http().delete('/api/lab-cases/' + c.id)).expect(409);
    await mark(a, 'cancelled').expect(200);
    await auth(http().delete('/api/lab-cases/' + c.id)).expect(204);
  });
  it('swapping tooth work alone advances the case version', async () => {
    const c = await makeLab(await patient(), true);
    const x = (
      await patch('lab-cases/' + c.id, {
        toothWork: [
          { tooth: 11, workType: 'laminate' },
          { tooth: 12, workType: 'crown' },
        ],
        expectedVersion: c.version,
      }).expect(200)
    ).body as Visit;
    expect(x.version).toBeGreaterThan(c.version);
    await patch('lab-cases/' + c.id, {
      notes: 'old',
      expectedVersion: c.version,
    }).expect(409);
  });
  it('a delivery made after a shelf count was opened cannot be overwritten', async () => {
    const item = (
      await post('inventory/items', {
        category: 'prosthetic',
        name: 'stock-' + run,
        brand: 'Dentium',
        spec: '4x10',
        quantity: 6,
      }).expect(201)
    ).body as Visit;
    stock.push(item.id);
    const delivered = (
      await post('inventory/items/' + item.id + '/movements', {
        kind: 'receive',
        quantity: 4,
      }).expect(200)
    ).body as Visit;
    await post('inventory/items/count', {
      lines: [{ id: item.id, quantity: 5, expectedVersion: item.version }],
    }).expect(409);
    expect(await get('inventory/items/' + item.id)).toMatchObject({
      quantity: 10,
    });
    await post('inventory/items/count', {
      lines: [{ id: item.id, quantity: 9, expectedVersion: delivered.version }],
    }).expect(200);
  });
  for (const register of ['ortho-cases', 'implant-cases']) {
    it(
      register + ' cannot open a new record linked to an archived patient',
      async () => {
        const p = await patient();
        await auth(http().delete('/api/patients/' + p.id)).expect(204);
        await post(register, {
          patientId: p.id,
          recordedName: 'نام ثبت شده',
        }).expect(404);
      },
    );
  }
  it('a day-only fitting requires review before archiving the patient', async () => {
    const p = await patient(),
      c = await received(p);
    await post('lab-cases/' + c.id + '/book', {
      date: when(2),
      expectedVersion: c.version,
    }).expect(200);
    await auth(http().delete('/api/patients/' + p.id)).expect(409);
  });
  it('future day-only work requires a decision before archiving the file', async () => {
    const p = await patient();
    await follow(p, when(3));
    await auth(http().delete('/api/patients/' + p.id)).expect(409);
  });

  it('the same archive guard protects a surgery with a live booking', async () => {
    const p = await patient(),
      s = await follow(p);
    const a = await book(p, when(4), { surgeryId: s.id });
    await auth(http().delete('/api/surgery-queue/' + s.id)).expect(409);
    await mark(a, 'cancelled').expect(200);
    await auth(http().delete('/api/surgery-queue/' + s.id)).expect(204);
  });
  it('a contact alone cannot complete an unscheduled booking', async () => {
    const s = await follow(await patient());
    await contact(s, 'booked').expect(400);
    expect(await get('surgery-queue/' + s.id)).toMatchObject({
      followUpStatus: 'open',
    });
  });
  it('a call can book with no day yet, when it says so', async () => {
    const s = await follow(await patient());
    await post('surgery-queue/' + s.id + '/contacts', {
      outcome: 'booked',
      appointmentAt: null,
      note: 'test',
      expectedVersion: s.version,
    }).expect(201);
    expect(await get('surgery-queue/' + s.id)).toMatchObject({
      followUpStatus: 'booked',
      followUpAppointmentAt: null,
      lastContact: { outcome: 'booked', note: 'test' },
    });
  });
  it('scheduling and recording a contact succeed or fail together', async () => {
    const p = await patient(),
      s = await follow(p);
    const body = {
      patientId: p.id,
      surgeryId: s.id,
      day: when(2),
      time: '13:10',
      minutes: 30,
      contactVersion: s.version,
      contactNote: 'test',
    };
    await post('appointments', {
      ...body,
      contactVersion: s.version + 1,
    }).expect(409);
    expect(await get('surgery-queue/' + s.id)).toMatchObject({
      followUpStatus: 'open',
    });
    await post('appointments', body).expect(201);
    expect(await get('surgery-queue/' + s.id)).toMatchObject({
      followUpStatus: 'booked',
      lastContact: { outcome: 'booked', note: 'test' },
    });
  });
  it('moving an arrived visit into the future is refused', async () => {
    const a = await book(await patient(), when(0));
    const arrived = (await mark(a, 'arrived').expect(200)).body as Visit;
    await patch('appointments/' + a.id, {
      expectedVersion: arrived.version,
      day: when(7),
    }).expect(400);
  });
  it('patient relinking still works on an unbooked case', async () => {
    const c = await makeLab(await patient()),
      other = await patient();
    await patch('lab-cases/' + c.id, {
      expectedVersion: c.version,
      patientId: other.id,
    }).expect(200);
    expect(await get('lab-cases/' + c.id)).toMatchObject({
      patientId: other.id,
    });
  });
});
