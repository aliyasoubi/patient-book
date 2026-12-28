import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import * as bcrypt from 'bcryptjs';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { addDays, addMonths, format as formatJalali } from 'date-fns-jalali';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { BCRYPT_COST, User } from '../src/modules/users/user.entity';
import { ErrorCode, UserRole } from '../src/domain';

/**
 * The appointment book over HTTP against a real database: bookings made,
 * moved and marked, and the lab board and follow-up list kept in step with
 * the bookings that hold their work. Same guard as clinic-flows: only a
 * throwaway database (`*_e2e`, `*_test`, or CI) is ever written to.
 */
const dbName = process.env.DB_NAME ?? '';
const writable = process.env.CI === 'true' || /(_e2e|_test)$/.test(dbName);
const describeIfWritable = writable ? describe : describe.skip;
if (!writable) {
  console.warn(
    `appointment-flows.e2e-spec: skipped — DB_NAME="${dbName}" is not a throwaway database.`,
  );
}

const runId = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const jalali = (date: Date): string => formatJalali(date, 'yyyy/MM/dd');
const inDays = (n: number): string => jalali(addDays(new Date(), n));

interface AppointmentBody {
  id: string;
  version: number;
  status: 'booked' | 'arrived' | 'missed' | 'cancelled';
  day: string;
  time: string;
  end: string;
  minutes: number;
  recordedName: string;
  mobile: string | null;
  patient: {
    id: string;
    fileNo: string;
    fullName: string;
    medicalHistory: string | null;
  } | null;
  labCase: { id: string; labName: string } | null;
  followUp: { id: string; kind: string } | null;
  dentist: { id: string; name: string } | null;
  treatments: Array<{
    id: string;
    name: string;
    teethFdi: number[];
    dentist: { id: string; name: string } | null;
  }>;
}
interface SetupBody {
  units: number;
  dentists: Array<{ id: string; name: string; isActive: boolean }>;
}
interface RangeBody {
  appointments: AppointmentBody[];
  dayOnly: Array<{ kind: 'labCase' | 'followUp'; id: string; day: string }>;
}
interface LabCaseBody {
  id: string;
  version: number;
  stage: string;
  appointmentAt: string | null;
  appointment: { id: string; day: string; time: string } | null;
}
interface SurgeryBody {
  id: string;
  version: number;
  followUpStatus: 'open' | 'booked' | 'declined';
  followUpAppointmentAt: string | null;
  appointment: { id: string; day: string; time: string } | null;
}

describeIfWritable('appointment flows (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let staffToken: string;
  let viewerToken: string;
  let dentistToken: string;
  let labId: string;
  let patientId: string;

  const staffUsername = `e2e-appt-reception-${runId}`;
  const viewerUsername = `e2e-appt-viewer-${runId}`;
  const dentistUsername = `e2e-appt-dentist-${runId}`;
  // Fixture credentials for this run only; never a real account's.
  const password = `E2e!${runId}Pass`;
  const userIds: string[] = [];
  const caseIds: string[] = [];
  const surgeryIds: string[] = [];
  const patientIds: string[] = [];
  const dentistIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const asStaff = (req: request.Test) =>
    req.set('Authorization', `Bearer ${staffToken}`);
  const asViewer = (req: request.Test) =>
    req.set('Authorization', `Bearer ${viewerToken}`);

  const asDentist = (req: request.Test) =>
    req.set('Authorization', `Bearer ${dentistToken}`);

  async function login(username: string): Promise<string> {
    const res = await http()
      .post('/api/auth/login')
      .send({ username, password })
      .expect(200);
    return (res.body as { accessToken: string }).accessToken;
  }

  const book = async (body: Record<string, unknown>, status = 201) =>
    (await asStaff(http().post('/api/appointments')).send(body).expect(status))
      .body as AppointmentBody & { code?: string };

  const setStatus = async (a: AppointmentBody, status: string) =>
    (
      await asStaff(http().post(`/api/appointments/${a.id}/status`))
        .send({ status, expectedVersion: a.version })
        .expect(200)
    ).body as AppointmentBody;

  const labCase = async (id: string): Promise<LabCaseBody> =>
    (await asStaff(http().get(`/api/lab-cases/${id}`)).expect(200))
      .body as LabCaseBody;

  const followUp = async (id: string): Promise<SurgeryBody> =>
    (await asStaff(http().get(`/api/surgery-queue/${id}`)).expect(200))
      .body as SurgeryBody;

  /** Lab work for the run's patient that is back at the clinic, waiting to be booked. */
  async function caseBackAtClinic(): Promise<LabCaseBody> {
    const opened = await asStaff(http().post('/api/lab-cases'))
      .send({
        patientId,
        recordedName: 'نگار آزمون',
        labId,
        workTypes: ['crown'],
        tripKind: 'impression',
        sentAt: inDays(-7),
        waitDays: 5,
      })
      .expect(201);
    const id = (opened.body as { id: string }).id;
    caseIds.push(id);
    await asStaff(http().post(`/api/lab-cases/${id}/receive`))
      .send({ date: inDays(-1) })
      .expect(200);
    return labCase(id);
  }

  /** A follow-up for the run's patient, due this month. */
  async function dueFollowUp(): Promise<SurgeryBody> {
    const res = await asStaff(http().post('/api/surgery-queue'))
      .send({
        patientId,
        recordedName: 'نگار آزمون',
        surgeryDate: jalali(addMonths(new Date(), -3)),
        followUpMonths: 3,
      })
      .expect(201);
    const id = (res.body as { id: string }).id;
    surgeryIds.push(id);
    return followUp(id);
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
    for (const [username, role] of [
      [staffUsername, UserRole.Receptionist],
      [viewerUsername, UserRole.Viewer],
      [dentistUsername, UserRole.Dentist],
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
    staffToken = await login(staffUsername);
    viewerToken = await login(viewerUsername);
    dentistToken = await login(dentistUsername);

    const lab = await asStaff(http().post('/api/labs'))
      .send({ name: `لابراتوار نوبت ${runId}` })
      .expect(201);
    labId = (lab.body as { id: string }).id;

    const fileNo = `9${Date.now().toString().slice(-9)}`;
    const patient = await asStaff(http().post('/api/patients'))
      .send({
        fileNo,
        firstName: 'نگار',
        lastName: 'آزمون',
        mobile: '09120000000',
      })
      .expect(201);
    patientId = (patient.body as { id: string }).id;
    patientIds.push(patientId);
  });

  afterAll(async () => {
    await db.query(
      `DELETE FROM visit_treatments WHERE "appointmentId" IN
         (SELECT id FROM appointments WHERE "patientId" = ANY($1))`,
      [patientIds],
    );
    await db.query(
      `DELETE FROM appointments WHERE "createdById" = ANY($1) OR "patientId" = ANY($2)`,
      [userIds, patientIds],
    );
    if (caseIds.length) {
      await db.query(`DELETE FROM lab_cases WHERE id = ANY($1)`, [caseIds]);
    }
    if (labId) await db.query(`DELETE FROM labs WHERE id = $1`, [labId]);
    if (dentistIds.length) {
      await db.query(`DELETE FROM dentists WHERE id = ANY($1)`, [dentistIds]);
    }
    if (surgeryIds.length) {
      await db.query(
        `DELETE FROM follow_up_contacts WHERE "surgeryId" = ANY($1)`,
        [surgeryIds],
      );
      await db.query(`DELETE FROM surgery_queue WHERE id = ANY($1)`, [
        surgeryIds,
      ]);
    }
    if (patientIds.length) {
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

  it('books a first visit with no file, and lists it on its day', async () => {
    const a = await book({
      recordedName: 'تماس‌گیرنده تازه',
      mobile: '۰۹۱۲۳۴۵۶۷۸۹',
      day: inDays(3),
      time: '۱۰:۳۰',
      minutes: 45,
      reason: 'معاینه',
    });
    expect(a).toMatchObject({
      status: 'booked',
      day: inDays(3),
      time: '10:30',
      end: '11:15',
      mobile: '09123456789',
      patient: null,
    });

    const range = (
      await asViewer(http().get('/api/appointments'))
        .query({ from: inDays(0), to: inDays(6) })
        .expect(200)
    ).body as RangeBody;
    expect(range.appointments.map((x) => x.id)).toContain(a.id);
  });

  it('shows on the visit the medical history on their file', async () => {
    const file = await asStaff(http().post('/api/patients'))
      .send({
        fileNo: `8${Date.now().toString().slice(-9)}`,
        firstName: 'هما',
        lastName: 'آزمون',
        medicalHistory: 'دیابت',
      })
      .expect(201);
    const { id } = file.body as { id: string };
    patientIds.push(id);

    const day = inDays(4);
    const warned = await book({
      patientId: id,
      day,
      time: '09:00',
      minutes: 30,
    });
    const healthy = await book({ patientId, day, time: '09:30', minutes: 30 });
    const { appointments } = (
      await asStaff(http().get('/api/appointments'))
        .query({ from: day, to: day })
        .expect(200)
    ).body as RangeBody;
    const history = (a: AppointmentBody) =>
      appointments.find((x) => x.id === a.id)?.patient?.medicalHistory;
    expect(history(warned)).toBe('دیابت');
    expect(history(healthy)).toBeNull();
  });

  it('takes a visit marked «آمد» as their last, and leaves out of recall who is booked', async () => {
    // A name of this run's own, so the list holds only its two patients.
    const lastName = `فراخوان${runId}`;
    const register = async (firstName: string, lastVisitAt: string) => {
      const res = await asStaff(http().post('/api/patients'))
        .send({
          fileNo: `7${Date.now().toString().slice(-9)}`,
          firstName,
          lastName,
          lastVisitAt,
        })
        .expect(201);
      const { id } = res.body as { id: string };
      patientIds.push(id);
      return id;
    };
    const away = await register('دیرآمده', '1400/01/15');
    const other = await register('همراه', '1401/02/20');

    type Row = { id: string; lastVisitAt: { jalali: string } | null };
    const list = async (query: Record<string, unknown>) =>
      (
        (
          await asStaff(http().get('/api/patients'))
            .query({ q: lastName, ...query })
            .expect(200)
        ).body as { items: Row[] }
      ).items;
    const recall = async () =>
      (await list({ inactiveMonths: 12 })).map((p) => p.id);
    const lastVisit = async () =>
      (
        (await asStaff(http().get(`/api/patients/${away}`)).expect(200))
          .body as Row
      ).lastVisitAt?.jalali;
    expect(await recall()).toContain(away);

    // Coming tomorrow: nobody to call. Called off: call them again.
    const planned = await book({
      patientId: away,
      day: inDays(1),
      time: '09:00',
      minutes: 30,
    });
    expect(await recall()).not.toContain(away);
    await setStatus(planned, 'cancelled');
    expect(await recall()).toContain(away);

    // Came today: the file, the list and its order all say so.
    const today = await book({
      patientId: away,
      day: inDays(0),
      time: '09:00',
      minutes: 30,
    });
    expect(await lastVisit()).toBe('1400/01/15');
    const came = await setStatus(today, 'arrived');
    expect(await lastVisit()).toBe(inDays(0));
    expect(await recall()).toEqual([other]);
    const sorted = await list({ sortBy: 'lastVisitAt', sortDir: 'DESC' });
    expect(sorted.map((p) => [p.id, p.lastVisitAt?.jalali])).toEqual([
      [away, inDays(0)],
      [other, '1401/02/20'],
    ]);

    // Marked by mistake: undone, the file is as it was.
    const undone = await setStatus(came, 'booked');
    expect(await lastVisit()).toBe('1400/01/15');
    await setStatus(undone, 'missed');
    expect(await recall()).toContain(away);

    // The dashboard's tile counts the list it opens.
    const everyone = (
      await asStaff(http().get('/api/patients'))
        .query({ inactiveMonths: 12, limit: 1 })
        .expect(200)
    ).body as { total: number };
    const tiles = (
      await asStaff(http().get('/api/stats/dashboard')).expect(200)
    ).body as { inactiveOverYear: number };
    expect(tiles.inactiveOverYear).toBe(everyone.total);
  });

  it('refuses a visit past midnight, a nameless booking and a viewer', async () => {
    const late = await book(
      { recordedName: 'دیر', day: inDays(1), time: '23:30', minutes: 60 },
      400,
    );
    expect(late.code).toBe(ErrorCode.AppointmentPastMidnight);
    await book({ day: inDays(1), time: '10:00', minutes: 30 }, 400);
    await asViewer(http().post('/api/appointments'))
      .send({ recordedName: 'x', day: inDays(1), time: '10:00', minutes: 30 })
      .expect(403);
  });

  it('refuses one patient two visits at once, and takes one straight after the other', async () => {
    const day = inDays(33);
    const first = await book({ patientId, day, time: '10:00', minutes: 60 });

    const clash = await book(
      { patientId, day, time: '10:30', minutes: 60 },
      409,
    );
    expect(clash).toMatchObject({
      code: ErrorCode.AppointmentPatientBusy,
      params: { time: '10:00' },
    });
    // Someone else at the same hour is the clinic's to decide.
    await book({
      recordedName: 'هم‌زمان',
      day,
      time: '10:30',
      minutes: 60,
    });

    const next = await book({ patientId, day, time: '11:00', minutes: 30 });
    // Longer in its own hour is no clash with itself; into the next one it is.
    const patch = (body: Record<string, unknown>) =>
      asStaff(http().patch(`/api/appointments/${first.id}`)).send({
        ...body,
        expectedVersion: first.version,
      });
    await patch({ minutes: 90 }).expect(409);

    // Called off, its hour is free; put back, it is refused once taken.
    const off = await setStatus(first, 'cancelled');
    await book({ patientId, day, time: '10:00', minutes: 30 });
    await asStaff(http().post(`/api/appointments/${first.id}/status`))
      .send({ status: 'booked', expectedVersion: off.version })
      .expect(409);
    expect(next.status).toBe('booked');
  });

  it('refuses two desks booking one patient at the same moment', async () => {
    const body = { patientId, day: inDays(34), time: '10:00', minutes: 60 };
    const answers = await Promise.all([
      asStaff(http().post('/api/appointments')).send(body),
      asStaff(http().post('/api/appointments')).send(body),
    ]);
    expect(answers.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('does not archive a patient who is still booked', async () => {
    const file = await asStaff(http().post('/api/patients'))
      .send({
        fileNo: `7${Date.now().toString().slice(-9)}`,
        firstName: 'آرش',
        lastName: 'آزمون',
      })
      .expect(201);
    const { id } = file.body as { id: string };
    patientIds.push(id);
    const day = inDays(5);
    const visit = await book({
      patientId: id,
      day,
      time: '09:00',
      minutes: 30,
    });

    const refused = await asDentist(
      http().delete(`/api/patients/${id}`),
    ).expect(409);
    expect(refused.body).toMatchObject({
      code: ErrorCode.PatientHasAppointments,
      params: { day, time: '09:00' },
    });

    await setStatus(visit, 'cancelled');
    await asDentist(http().delete(`/api/patients/${id}`)).expect(204);
  });

  it('takes the name from the file, and refuses a change made from an old copy', async () => {
    const a = await book({
      patientId,
      day: inDays(2),
      time: '09:00',
      minutes: 30,
    });
    expect(a.recordedName).toBe('نگار آزمون');
    expect(a.mobile).toBe('09120000000');

    const moved = (
      await asStaff(http().patch(`/api/appointments/${a.id}`))
        .send({ time: '11:00', expectedVersion: a.version })
        .expect(200)
    ).body as AppointmentBody;
    expect(moved.time).toBe('11:00');

    const stale = await asStaff(http().patch(`/api/appointments/${a.id}`))
      .send({ time: '12:00', expectedVersion: a.version })
      .expect(409);
    expect((stale.body as { code: string }).code).toBe(
      ErrorCode.AppointmentModified,
    );

    const listed = (
      await asStaff(
        http().get(`/api/appointments/patients/${patientId}`),
      ).expect(200)
    ).body as AppointmentBody[];
    expect(listed.map((x) => x.id)).toContain(a.id);
  });

  it('books a lab fitting: the board follows the booking, and a missed visit hands it back', async () => {
    const c = await caseBackAtClinic();
    expect(c.stage).toBe('at_clinic');

    const links = (
      await asStaff(
        http().get(`/api/appointments/patients/${patientId}/links`),
      ).expect(200)
    ).body as { labCases: Array<{ id: string; workTypes: string[] }> };
    // The work comes as a list, not as the text Postgres stores it in.
    expect(links.labCases).toContainEqual(
      expect.objectContaining({ id: c.id, workTypes: ['crown'] }),
    );

    const a = await book({
      patientId,
      labCaseId: c.id,
      day: inDays(4),
      time: '17:00',
      minutes: 30,
    });
    expect(a.labCase?.id).toBe(c.id);
    let after = await labCase(c.id);
    expect(after).toMatchObject({
      stage: 'booked',
      appointmentAt: inDays(4),
      appointment: { id: a.id, time: '17:00' },
    });

    // One booking holds the fitting at a time.
    const second = await book(
      {
        patientId,
        labCaseId: c.id,
        day: inDays(5),
        time: '10:00',
        minutes: 30,
      },
      409,
    );
    expect(second.code).toBe(ErrorCode.AppointmentLinkUnavailable);

    // Moving the appointment moves the board's day.
    const moved = (
      await asStaff(http().patch(`/api/appointments/${a.id}`))
        .send({ day: inDays(6), expectedVersion: a.version })
        .expect(200)
    ).body as AppointmentBody;
    after = await labCase(c.id);
    expect(after.appointmentAt).toBe(inDays(6));

    // Missed: back in the clinic column, to be booked again; undone, booked again.
    const missed = await setStatus(moved, 'missed');
    after = await labCase(c.id);
    expect(after.stage).toBe('at_clinic');
    const rebooked = await setStatus(missed, 'booked');
    after = await labCase(c.id);
    expect(after.appointmentAt).toBe(inDays(6));

    // Sent back to the lab from the booking: the appointment is called off.
    await asStaff(http().post(`/api/lab-cases/${c.id}/send`))
      .send({ kind: 'resin', waitDays: 5 })
      .expect(200);
    const off = (
      await asStaff(http().get(`/api/appointments/${rebooked.id}`)).expect(200)
    ).body as AppointmentBody;
    expect(off.status).toBe('cancelled');
    // Undoing that trip books the patient, and the appointment, again.
    const sent = await labCase(c.id);
    await asStaff(http().post(`/api/lab-cases/${c.id}/undo`))
      .send({ expectedVersion: sent.version })
      .expect(200);
    const back = (
      await asStaff(http().get(`/api/appointments/${rebooked.id}`)).expect(200)
    ).body as AppointmentBody;
    expect(back.status).toBe('booked');
    expect((await labCase(c.id)).appointment?.id).toBe(rebooked.id);
  });

  it('takes back a booking just made, and the case with it', async () => {
    const c = await caseBackAtClinic();
    const a = await book({
      labCaseId: c.id,
      day: inDays(2),
      time: '18:00',
      minutes: 20,
    });
    // Booked from the case alone: the case's patient is the booking's.
    expect(a.patient?.id).toBe(patientId);
    await asStaff(http().delete(`/api/appointments/${a.id}`))
      .query({ expectedVersion: a.version })
      .expect(204);
    expect((await labCase(c.id)).stage).toBe('at_clinic');
    await asStaff(http().get(`/api/appointments/${a.id}`)).expect(404);
  });

  it('books a follow-up, and gives it back to the call list when cancelled', async () => {
    const f = await dueFollowUp();
    expect(f.followUpStatus).toBe('open');

    const a = await book({
      surgeryId: f.id,
      day: inDays(8),
      time: '16:15',
      minutes: 30,
    });
    let after = await followUp(f.id);
    expect(after).toMatchObject({
      followUpStatus: 'booked',
      followUpAppointmentAt: inDays(8),
      appointment: { id: a.id, time: '16:15' },
    });

    await setStatus(a, 'cancelled');
    after = await followUp(f.id);
    expect(after.followUpStatus).toBe('open');
    expect(after.appointment).toBeNull();
  });

  it('calls off the appointment when the follow-up is declined, and books it again on undo', async () => {
    const f = await dueFollowUp();
    const a = await book({
      surgeryId: f.id,
      day: inDays(9),
      time: '09:30',
      minutes: 30,
    });
    const booked = await followUp(f.id);
    const declined = (
      await asStaff(http().patch(`/api/surgery-queue/${f.id}`))
        .send({ followUpStatus: 'declined', expectedVersion: booked.version })
        .expect(200)
    ).body as SurgeryBody;
    let appt = (
      await asStaff(http().get(`/api/appointments/${a.id}`)).expect(200)
    ).body as AppointmentBody;
    expect(appt.status).toBe('cancelled');

    // The list's Undo books the follow-up for its day again.
    await asStaff(http().patch(`/api/surgery-queue/${f.id}`))
      .send({
        followUpStatus: 'booked',
        followUpAppointmentAt: inDays(9),
        expectedVersion: declined.version,
      })
      .expect(200);
    appt = (await asStaff(http().get(`/api/appointments/${a.id}`)).expect(200))
      .body as AppointmentBody;
    expect(appt.status).toBe('booked');
  });

  it('shows a day booked before the book was kept here beside the day’s appointments', async () => {
    const c = await caseBackAtClinic();
    await asStaff(http().post(`/api/lab-cases/${c.id}/book`))
      .send({ date: inDays(5) })
      .expect(200);
    const range = (
      await asStaff(http().get('/api/appointments'))
        .query({ from: inDays(5), to: inDays(5) })
        .expect(200)
    ).body as RangeBody;
    expect(range.dayOnly).toContainEqual(
      expect.objectContaining({
        kind: 'labCase',
        id: c.id,
        day: inDays(5),
        workTypes: ['crown'],
      }),
    );
  });

  const setup = async (): Promise<SetupBody> =>
    (await asStaff(http().get('/api/appointment-setup')).expect(200))
      .body as SetupBody;

  const addDentist = async (name: string): Promise<string> => {
    const body = (
      await asStaff(http().post('/api/appointment-setup/dentists'))
        .send({ name })
        .expect(201)
    ).body as SetupBody;
    const { id } = body.dentists.find((d) => d.name === name)!;
    dentistIds.push(id);
    return id;
  };

  const switchDentist = (id: string, isActive: boolean) =>
    asStaff(http().patch(`/api/appointment-setup/dentists/${id}`))
      .send({ isActive })
      .expect(200);

  it('keeps how many units the clinic has, for staff to change and a viewer to read', async () => {
    const { units } = await setup();
    try {
      const after = (
        await asStaff(http().patch('/api/appointment-setup'))
          .send({ units: units + 1 })
          .expect(200)
      ).body as SetupBody;
      expect(after.units).toBe(units + 1);
      expect((await setup()).units).toBe(units + 1);
      await asStaff(http().patch('/api/appointment-setup'))
        .send({ units: 0 })
        .expect(400);
      await asViewer(http().get('/api/appointment-setup')).expect(200);
      await asViewer(http().patch('/api/appointment-setup'))
        .send({ units: 1 })
        .expect(403);
    } finally {
      await asStaff(http().patch('/api/appointment-setup'))
        .send({ units })
        .expect(200);
    }
  });

  it('lists a dentist once, however the name is typed', async () => {
    const id = await addDentist(`دکتر کیان ${runId}`);
    // The same name with the Arabic kaf and yeh.
    const again = await asStaff(http().post('/api/appointment-setup/dentists'))
      .send({ name: `دكتر كيان ${runId}` })
      .expect(409);
    expect((again.body as { code: string }).code).toBe(
      ErrorCode.DentistNameTaken,
    );
    const renamed = (
      await asStaff(http().patch(`/api/appointment-setup/dentists/${id}`))
        .send({ name: `دکتر کیانی ${runId}` })
        .expect(200)
    ).body as SetupBody;
    expect(renamed.dentists.find((d) => d.id === id)?.name).toBe(
      `دکتر کیانی ${runId}`,
    );
  });

  it('books a visit with a dentist, whom the patient’s next one is offered', async () => {
    const [first, second] = [
      await addDentist(`دکتر الف ${runId}`),
      await addDentist(`دکتر ب ${runId}`),
    ];
    const lastDentist = async () =>
      (
        (
          await asStaff(
            http().get(`/api/appointments/patients/${patientId}/links`),
          ).expect(200)
        ).body as { lastDentistId: string | null }
      ).lastDentistId;

    const a = await book({
      patientId,
      dentistId: first,
      day: inDays(20),
      time: '10:00',
      minutes: 30,
    });
    expect(a.dentist).toEqual({ id: first, name: `دکتر الف ${runId}` });
    expect(await lastDentist()).toBe(first);

    const change = async (body: Record<string, unknown>, from: number) =>
      (
        await asStaff(http().patch(`/api/appointments/${a.id}`))
          .send({ ...body, expectedVersion: from })
          .expect(200)
      ).body as AppointmentBody;
    // A move leaves who it is with alone; another dentist picked replaces them.
    const moved = await change({ time: '10:30' }, a.version);
    expect(moved.dentist?.id).toBe(first);
    const handed = await change({ dentistId: second }, moved.version);
    expect(handed.dentist?.id).toBe(second);

    // Switched off: still named on their own visit, but given no new one.
    await switchDentist(second, false);
    const kept = await change(
      { dentistId: second, time: '11:00' },
      handed.version,
    );
    expect(kept.dentist?.id).toBe(second);
    expect(await lastDentist()).toBeNull();
    const refused = await book(
      {
        patientId,
        dentistId: second,
        day: inDays(21),
        time: '10:00',
        minutes: 30,
      },
      404,
    );
    expect(refused.code).toBe(ErrorCode.NotFound);

    const cleared = await change({ dentistId: null }, kept.version);
    expect(cleared.dentist).toBeNull();
  });

  it('records what was done at a visit the patient came to, and only then', async () => {
    const [type] = await db.query<Array<{ id: string; nameFa: string }>>(
      `INSERT INTO treatment_types (code, "nameFa", "nameEn")
       VALUES ('composite', 'کامپوزیت', 'Composite')
       ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code
       RETURNING id, "nameFa"`,
    );
    const visit = await book({
      patientId,
      day: inDays(35),
      time: '10:00',
      minutes: 30,
    });
    const add = (id: string, body: Record<string, unknown>) =>
      asStaff(http().post(`/api/appointments/${id}/treatments`)).send(body);
    const work = { treatmentTypeId: type.id, teethFdi: [21, 11] };

    const early = await add(visit.id, work).expect(409);
    expect((early.body as { code: string }).code).toBe(
      ErrorCode.AppointmentNotArrived,
    );

    const arrived = await setStatus(visit, 'arrived');
    await add(visit.id, { ...work, teethFdi: [99] }).expect(400);
    await asViewer(http().post(`/api/appointments/${visit.id}/treatments`))
      .send(work)
      .expect(403);
    const recorded = (await add(visit.id, work).expect(201))
      .body as AppointmentBody;
    expect(recorded.treatments).toMatchObject([
      { name: type.nameFa, teethFdi: [11, 21], dentist: null },
    ]);
    // The booking itself did not change: a sheet already open still works.
    expect(recorded.version).toBe(arrived.version);

    // It is on the patient's page, on its day.
    const visits = (
      await asStaff(http().get(`/api/appointments/patients/${patientId}`))
    ).body as AppointmentBody[];
    expect(visits.find((a) => a.id === visit.id)?.treatments).toHaveLength(1);

    // Not unmarked, nor deleted, from under the work done at it.
    const kept = await asStaff(
      http().post(`/api/appointments/${visit.id}/status`),
    )
      .send({ status: 'booked', expectedVersion: arrived.version })
      .expect(409);
    expect((kept.body as { code: string }).code).toBe(
      ErrorCode.AppointmentHasTreatments,
    );
    await asStaff(http().delete(`/api/appointments/${visit.id}`))
      .query({ expectedVersion: arrived.version })
      .expect(409);

    const [{ id: workId }] = recorded.treatments;
    const path = `/api/appointments/${visit.id}/treatments/${workId}`;
    const cleared = (await asStaff(http().delete(path)).expect(200))
      .body as AppointmentBody;
    expect(cleared.treatments).toEqual([]);
    // Taken back at another desk already: still what was asked for.
    await asStaff(http().delete(path)).expect(200);
    await setStatus(arrived, 'booked');
  });

  it('counts today’s bookings on the dashboard', async () => {
    const count = async () =>
      (
        (await asStaff(http().get('/api/stats/dashboard')).expect(200))
          .body as {
          appointmentsToday: number;
        }
      ).appointmentsToday;
    const before = await count();
    const a = await book({
      patientId,
      day: inDays(0),
      time: '20:00',
      minutes: 15,
    });
    expect(await count()).toBe(before + 1);
    await setStatus(a, 'cancelled');
    expect(await count()).toBe(before);
  });
});
