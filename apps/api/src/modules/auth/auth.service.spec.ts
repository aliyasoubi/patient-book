import { describe, expect, it, jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import type { Repository } from 'typeorm';

import * as bcrypt from 'bcryptjs';

import { AuthService } from './auth.service';
import { BCRYPT_COST, type User } from '../users/user.entity';
import type { UserSession } from './user-session.entity';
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

describe('AuthService refresh', () => {
  it('keeps a live session going, from where it was last used', async () => {
    const { service, update, expiresAt } = makeService({
      payload,
      session: { id: 'session-1', userId: 'user-1', user: activeUser },
    });

    await service.refresh('valid-refresh-token', '10.0.0.7');

    expect(update).toHaveBeenCalledWith(
      { id: 'session-1' },
      expect.objectContaining({ expiresAt, ip: '10.0.0.7' }),
    );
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
      session: { id: 'session-1', userId: 'user-1', user: activeUser },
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
    const qb = {
      addSelect: () => qb,
      where: () => qb,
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
    return { service, record };
  };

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
