import { describe, expect, it, jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import type { Repository } from 'typeorm';

import * as bcrypt from 'bcryptjs';

import { AuthService } from './auth.service';
import { BCRYPT_COST, type User } from '../users/user.entity';
import { sessionDayEnd, type UserSession } from './user-session.entity';
import type {
  AuditEntry,
  AuditService,
} from '../../application/services/audit.service';
import { ErrorCode } from '../../domain';

type Payload = {
  sub: string;
  username: string;
  role: string;
  tv: number;
  sid?: string;
};

const makeService = (options: {
  payload?: Payload;
  verifyError?: Error;
  session?: Partial<UserSession> | null;
  updated?: number;
}) => {
  const findOne = jest.fn(() => Promise.resolve(options.session ?? null));
  const update = jest.fn<
    (criteria: unknown, values: unknown) => Promise<{ affected: number }>
  >(() => Promise.resolve({ affected: options.updated ?? 1 }));
  const deleteSessions = jest.fn<
    (criteria: unknown) => Promise<{ affected: number }>
  >(() => Promise.resolve({ affected: 1 }));
  const verifyAsync = options.verifyError
    ? jest.fn(() => Promise.reject(new Error(options.verifyError?.message)))
    : jest.fn(() => Promise.resolve(options.payload!));
  const exp = 1_900_000_000;

  const service = new AuthService(
    {} as Repository<User>,
    {
      verifyAsync,
      signAsync: jest.fn(() => Promise.resolve('signed-token')),
      decode: jest.fn(() => ({ exp })),
    } as unknown as JwtService,
    {
      get: jest.fn(() => ({ refreshSecret: 'test-refresh-secret' })),
    } as unknown as ConfigService,
    {} as AuditService,
    {
      findOne,
      update,
      delete: deleteSessions,
    } as unknown as Repository<UserSession>,
  );

  return {
    service,
    findOne,
    update,
    deleteSessions,
    expiresAt: new Date(exp * 1000),
  };
};

const payload: Payload = {
  sub: 'user-1',
  username: 'admin',
  role: 'admin',
  tv: 4,
  sid: 'session-1',
};
const activeUser = { id: 'user-1', isActive: true, tokenVersion: 4 } as User;

describe('AuthService logout', () => {
  it('ends only the session its refresh cookie belongs to', async () => {
    const { service, deleteSessions } = makeService({ payload });

    await service.logout('valid-refresh-token');

    expect(deleteSessions).toHaveBeenCalledWith({
      id: 'session-1',
      userId: 'user-1',
    });
  });

  it('is idempotent when the refresh cookie is expired or invalid', async () => {
    const { service, deleteSessions } = makeService({
      verifyError: new Error('expired'),
    });

    await expect(
      service.logout('expired-refresh-token'),
    ).resolves.toBeUndefined();
    expect(deleteSessions).not.toHaveBeenCalled();
  });

  it('leaves everything alone for a cookie from before sessions existed', async () => {
    const { service, deleteSessions } = makeService({
      payload: { ...payload, sid: undefined },
    });

    await service.logout('old-refresh-token');

    expect(deleteSessions).not.toHaveBeenCalled();
  });
});

describe('sessionDayEnd', () => {
  it('ends a sign-in at the next 04:00', () => {
    expect(sessionDayEnd(new Date(2026, 11, 12, 8, 30))).toEqual(
      new Date(2026, 11, 13, 4, 0),
    );
    expect(sessionDayEnd(new Date(2026, 11, 12, 23, 59))).toEqual(
      new Date(2026, 11, 13, 4, 0),
    );
  });

  it('ends one made after midnight at 04:00 the same night', () => {
    expect(sessionDayEnd(new Date(2026, 11, 13, 1, 15))).toEqual(
      new Date(2026, 11, 13, 4, 0),
    );
    expect(sessionDayEnd(new Date(2026, 11, 13, 4, 0))).toEqual(
      new Date(2026, 11, 14, 4, 0),
    );
  });
});

describe('AuthService refresh', () => {
  // Signed in this morning, so the day has not ended yet.
  const signedInToday = (): Date => {
    const now = new Date();
    const morning = new Date(now);
    morning.setHours(now.getHours() >= 4 ? 4 : -20, 1, 0, 0);
    return morning;
  };
  const liveRow = (): Partial<UserSession> => ({
    id: 'session-1',
    userId: 'user-1',
    user: activeUser,
    createdAt: signedInToday(),
    expiresAt: new Date(Date.now() + 60_000),
  });

  it('keeps a live session going, until the end of the day it signed in', async () => {
    const session = liveRow();
    const { service, update } = makeService({ payload, session });

    await service.refresh('valid-refresh-token', '10.0.0.7');

    expect(update).toHaveBeenCalledWith(
      { id: 'session-1' },
      expect.objectContaining({
        expiresAt: sessionDayEnd(session.createdAt!),
        ip: '10.0.0.7',
      }),
    );
  });

  it('ends it with the refresh token, if that runs out first', async () => {
    const { service, update, expiresAt } = makeService({
      payload,
      session: { ...liveRow(), createdAt: new Date(2030, 2, 17, 9, 0) },
    });

    await service.refresh('valid-refresh-token');

    expect(update).toHaveBeenCalledWith(
      { id: 'session-1' },
      expect.objectContaining({ expiresAt }),
    );
  });

  it('refuses a session whose day is over', async () => {
    const { service, update } = makeService({
      payload,
      session: { ...liveRow(), expiresAt: new Date(Date.now() - 1) },
    });

    await expect(service.refresh('refresh-token')).rejects.toMatchObject({
      code: ErrorCode.SessionExpired,
    });
    expect(update).not.toHaveBeenCalled();
  });

  it.each([
    ['ended', null],
    [
      'signed out everywhere since',
      { id: 'session-1', user: { ...activeUser, tokenVersion: 5 } },
    ],
    [
      'of a disabled account',
      { id: 'session-1', user: { ...activeUser, isActive: false } },
    ],
  ])('refuses a session %s', async (_label, session) => {
    const { service } = makeService({
      payload,
      session: session as Partial<UserSession> | null,
    });

    await expect(service.refresh('refresh-token')).rejects.toMatchObject({
      code: ErrorCode.SessionRevoked,
    });
  });

  it('refuses a token from before sessions existed', async () => {
    const { service, findOne } = makeService({
      payload: { ...payload, sid: undefined },
    });

    await expect(service.refresh('old-refresh-token')).rejects.toMatchObject({
      code: ErrorCode.SessionRevoked,
    });
    expect(findOne).not.toHaveBeenCalled();
  });

  it('refuses a session ended while the refresh was under way', async () => {
    const { service } = makeService({
      payload,
      session: liveRow(),
      updated: 0,
    });

    await expect(service.refresh('refresh-token')).rejects.toMatchObject({
      code: ErrorCode.SessionRevoked,
    });
  });
});

describe('AuthService login', () => {
  const makeLoginService = (user: Partial<User> | null) => {
    const getOne = jest.fn(() => Promise.resolve(user));
    const execute = jest.fn(() => Promise.resolve({ affected: 0 }));
    const qb = {
      addSelect: () => qb,
      where: () => qb,
      andWhere: () => qb,
      update: () => qb,
      set: () => qb,
      execute,
      getOne,
    };
    const record = jest.fn<(entry: AuditEntry) => Promise<void>>(() =>
      Promise.resolve(),
    );
    const service = new AuthService(
      { createQueryBuilder: () => qb } as unknown as Repository<User>,
      {} as JwtService,
      {} as ConfigService,
      { record } as unknown as AuditService,
      {} as Repository<UserSession>,
    );
    return { service, record, execute };
  };

  describe('with two-step sign-in on', () => {
    const totpUser = async (): Promise<Partial<User>> => ({
      id: 'user-1',
      username: 'admin',
      isActive: true,
      passwordHash: await bcrypt.hash('right password', 4),
      totpEnabled: true,
      totpSecret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
    });

    it('asks for the code once the password is right', async () => {
      const { service, execute } = makeLoginService(await totpUser());

      await expect(
        service.login('admin', 'right password'),
      ).rejects.toMatchObject({ code: ErrorCode.TotpRequired });
      expect(execute).not.toHaveBeenCalled();
    });

    it('does not reveal that it would ask, to a wrong password', async () => {
      const { service } = makeLoginService(await totpUser());

      await expect(
        service.login('admin', 'wrong password', {}, '123456'),
      ).rejects.toMatchObject({ code: ErrorCode.InvalidCredentials });
    });

    it.each([
      ['a code that is not the app’s', '000000'],
      ['a recovery code that is not one', 'abcde-fghjk'],
    ])('refuses %s, and records the try', async (_label, code) => {
      const { service, record } = makeLoginService(await totpUser());

      await expect(
        service.login('admin', 'right password', { ip: '10.0.0.7' }, code),
      ).rejects.toMatchObject({ code: ErrorCode.TotpInvalid });
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'login_failed',
          username: 'admin',
          ip: '10.0.0.7',
        }),
      );
    });
  });

  it('spends as long on an unknown username as on a wrong password', async () => {
    // A malformed dummy hash is rejected by bcrypt in microseconds while a
    // real comparison takes ~200 ms, which would reveal through timing
    // exactly the username existence the constant message hides. Both paths
    // are CPU-bound in this process, so the ratio holds on a loaded CI box.
    const realHash = await bcrypt.hash('correct horse', BCRYPT_COST);
    const started = process.hrtime.bigint();
    await bcrypt.compare('wrong', realHash);
    const realCompareMs = Number(process.hrtime.bigint() - started) / 1e6;

    const { service, record } = makeLoginService(null);
    const loginStarted = process.hrtime.bigint();
    await expect(service.login('nobody', 'whatever')).rejects.toMatchObject({
      code: ErrorCode.InvalidCredentials,
    });
    const unknownUserMs = Number(process.hrtime.bigint() - loginStarted) / 1e6;

    expect(unknownUserMs).toBeGreaterThan(realCompareMs * 0.5);
    expect(record).toHaveBeenCalledWith(
      // The typed name is not kept: it is sometimes a password.
      expect.objectContaining({
        action: 'login_failed',
        userId: null,
        username: null,
      }),
    );
  });
});
