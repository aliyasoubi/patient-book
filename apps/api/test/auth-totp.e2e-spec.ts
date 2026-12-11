import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcryptjs';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { BCRYPT_COST, User } from '../src/modules/users/user.entity';
import { totpCode, totpStep } from '../src/modules/auth/totp';
import { ErrorCode, UserRole } from '../src/domain';

/**
 * Two-step sign-in for an administrator, end to end: set up, sign in with a
 * code and with a recovery code, each once, and turn it off.
 *
 * Its own file, so its own app: sign-in allows five tries a minute, and the
 * clinic flows spend most of theirs. Writes, so skipped outside a throwaway
 * database, as those are.
 */
const dbName = process.env.DB_NAME ?? '';
const writable = process.env.CI === 'true' || /(_e2e|_test)$/.test(dbName);
const describeIfWritable = writable ? describe : describe.skip;

type ErrorBody = { code: string };

describeIfWritable('two-step sign-in (e2e)', () => {
  let app: INestApplication<App>;
  let db: DataSource;
  let userId: string;
  let token: string;

  const runId = Date.now().toString(36);
  const username = `e2e-totp-${runId}`;
  const password = `E2e!${runId}Totp`;
  const http = () => request(app.getHttpServer());
  const signIn = (code?: string) =>
    http()
      .post('/api/auth/login')
      .send({ username, password, ...(code ? { code } : {}) });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.listen(0);
    db = app.get(DataSource);

    const users = db.getRepository(User);
    const saved = await users.save(
      users.create({
        username,
        passwordHash: await bcrypt.hash(password, BCRYPT_COST),
        fullName: 'e2e totp',
        role: UserRole.Admin,
        isActive: true,
        mustChangePassword: false,
      }),
    );
    userId = saved.id;
    token = ((await signIn().expect(200)).body as { accessToken: string })
      .accessToken;
  });

  afterAll(async () => {
    if (userId) {
      await db.query(`DELETE FROM audit_logs WHERE "userId" = $1`, [userId]);
      await db.query(`DELETE FROM users WHERE id = $1`, [userId]);
    }
    await app.close();
  });

  it('is set up, used once per code, and turned off', async () => {
    const asMe = (req: request.Test) =>
      req.set('Authorization', `Bearer ${token}`);

    const setup = (await asMe(http().post('/api/auth/totp/setup')).expect(200))
      .body as { secret: string; qrDataUrl: string };
    expect(setup.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(setup.qrDataUrl).toMatch(/^data:image\/png;base64,/);

    // A browser signed in elsewhere, which did not pass the second step.
    const elsewhere = randomUUID();
    await db.query(
      `INSERT INTO user_sessions (id, "userId", "lastSeenAt", "expiresAt")
       VALUES ($1, $2, now(), now() + interval '1 day')`,
      [elsewhere, userId],
    );

    const wrong = await asMe(http().post('/api/auth/totp/enable'))
      .send({ secret: setup.secret, code: '12345' })
      .expect(400);
    expect((wrong.body as ErrorBody).code).toBe(ErrorCode.TotpInvalid);

    const step = totpStep();
    const enabled = (
      await asMe(http().post('/api/auth/totp/enable'))
        .send({ secret: setup.secret, code: totpCode(setup.secret, step) })
        .expect(200)
    ).body as { recoveryCodes: string[] };
    expect(enabled.recoveryCodes).toHaveLength(8);

    const left = (await db.query(
      `SELECT id FROM user_sessions WHERE "userId" = $1`,
      [userId],
    )) as { id: string }[];
    expect(left.map((r) => r.id)).not.toContain(elsewhere);
    // This browser set it up, so it stays signed in.
    await asMe(http().get('/api/auth/me')).expect(200);

    const asked = await signIn().expect(401);
    expect((asked.body as ErrorBody).code).toBe(ErrorCode.TotpRequired);

    // The code just used to turn it on is spent; the next one works, once.
    const next = totpCode(setup.secret, step + 1);
    const session = (await signIn(next).expect(200)).body as {
      user: { totpEnabled: boolean };
    };
    expect(session.user.totpEnabled).toBe(true);
    const replay = await signIn(next).expect(401);
    expect((replay.body as ErrorBody).code).toBe(ErrorCode.TotpInvalid);

    // A recovery code, typed in capitals, works and is then gone.
    await signIn(enabled.recoveryCodes[0].toUpperCase()).expect(200);
    const [row] = (await db.query(
      `SELECT "totpRecoveryCodes" AS codes FROM users WHERE id = $1`,
      [userId],
    )) as { codes: string[] }[];
    expect(row.codes).toHaveLength(7);

    const wrongPassword = await asMe(http().post('/api/auth/totp/disable'))
      .send({ password: 'not it' })
      .expect(401);
    expect((wrongPassword.body as ErrorBody).code).toBe(
      ErrorCode.CurrentPasswordWrong,
    );
    await asMe(http().post('/api/auth/totp/disable'))
      .send({ password })
      .expect(204);
    const [off] = (await db.query(
      `SELECT "totpEnabled", "totpSecret", "totpRecoveryCodes" AS codes
         FROM users WHERE id = $1`,
      [userId],
    )) as { totpEnabled: boolean; totpSecret: string | null; codes: null }[];
    expect(off).toEqual({ totpEnabled: false, totpSecret: null, codes: null });
  });
});
