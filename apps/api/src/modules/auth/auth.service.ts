import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Not, Repository } from 'typeorm';
import * as bcrypt from 'bcryptjs';
import * as QRCode from 'qrcode';

import { BCRYPT_COST, User } from '../users/user.entity';
import {
  AuthTokens,
  ChangePasswordDto,
  JWT_ALGORITHM,
  JwtPayload,
} from './dto/auth.dto';
import type { AppConfig } from '../../config/configuration';
import { AppException } from '../../application/errors/app.exception';
import { ErrorCode } from '../../domain';
import { AuditService } from '../../application/services/audit.service';
import {
  endAllSessions,
  liveSession,
  sessionDayEnd,
  UserSession,
} from './user-session.entity';
import {
  hashRecoveryCode,
  looksLikeTotp,
  matchTotp,
  newRecoveryCodes,
  newTotpSecret,
  normalizeCode,
  otpauthUrl,
} from './totp';

/** The browser signing in, as the session list shows it. */
export interface ClientInfo {
  ip?: string;
  userAgent?: string;
}

/** A new authenticator secret, shown once to be scanned; nothing is stored yet. */
export interface TotpSetup {
  secret: string;
  otpauthUrl: string;
  /** The same, as a QR code image (`data:image/png`). */
  qrDataUrl: string;
  /** Side length in modules, before the four-module quiet zone. */
  qrModules: number;
}

/** The name an authenticator app lists the account under. */
const TOTP_ISSUER = 'Dentixo';

/** What `jsonwebtoken` accepts for a duration: "30m", "7d", seconds, … */
type ExpiresIn = NonNullable<Parameters<JwtService['sign']>[1]>['expiresIn'];

/**
 * Compared against when the username is unknown, so that path costs the same
 * ~200 ms as a real comparison. It must be a *valid* hash at the real cost: a
 * malformed one is rejected by bcrypt in microseconds, which would reveal
 * through timing exactly the username existence the constant-message reply
 * is meant to hide.
 */
const UNKNOWN_USER_HASH = bcrypt.hashSync(
  'unknown-user-placeholder',
  BCRYPT_COST,
);

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    @InjectRepository(UserSession)
    private readonly sessions: Repository<UserSession>,
  ) {}

  /**
   * Verify credentials and mint a token pair.
   *
   * The same message is returned for an unknown username and a wrong password,
   * and the bcrypt comparison runs either way, so the response neither reveals
   * which usernames exist nor leaks it through timing.
   *
   * An account with two-step sign-in on also needs `code`: without one the
   * answer is ERR_TOTP_REQUIRED, and the client asks for it and sends the
   * password again with it.
   */
  async login(
    username: string,
    password: string,
    client: ClientInfo = {},
    code?: string,
  ): Promise<AuthTokens> {
    const { ip } = client;
    const user = await this.users
      .createQueryBuilder('u')
      .addSelect([
        'u.passwordHash',
        'u.totpSecret',
        'u.totpLastStep',
        'u.totpRecoveryCodes',
      ])
      .where('lower(u.username) = lower(:username)', { username })
      .getOne();

    const ok = await bcrypt.compare(
      password,
      user?.passwordHash ?? UNKNOWN_USER_HASH,
    );

    if (!user || !ok) {
      await this.audit.record({
        userId: user?.id ?? null,
        // Only a name that is an account's. What was typed for an unknown one
        // is sometimes a password in the wrong box, and this table is kept.
        username: user?.username ?? null,
        action: 'login_failed',
        entity: 'auth',
        ip,
      });
      throw AppException.unauthorized(ErrorCode.InvalidCredentials);
    }
    if (!user.isActive) {
      throw AppException.forbidden(ErrorCode.AccountDisabled);
    }
    if (user.totpEnabled) {
      if (!code?.trim())
        throw AppException.unauthorized(ErrorCode.TotpRequired);
      if (!(await this.spendSecondFactor(user, code))) {
        await this.audit.record({
          userId: user.id,
          username: user.username,
          action: 'login_failed',
          entity: 'auth',
          ip,
        });
        throw AppException.unauthorized(ErrorCode.TotpInvalid);
      }
    }

    const sessionId = randomUUID();
    const tokens = await this.issueTokens(user, sessionId);
    const now = new Date();
    await this.users.manager.transaction(async (manager) => {
      await manager.getRepository(User).update(user.id, { lastLoginAt: now });
      const sessions = manager.getRepository(UserSession);
      // Sessions whose refresh token has run out can never be used again.
      await sessions.delete({ expiresAt: LessThan(now) });
      await sessions.insert({
        id: sessionId,
        userId: user.id,
        ip: ip ?? null,
        userAgent: client.userAgent?.slice(0, 512) || null,
        lastSeenAt: now,
        expiresAt: this.expiryOf(tokens.refreshToken, now),
      });
      await this.audit.recordRequired(
        {
          userId: user.id,
          username: user.username,
          action: 'login',
          entity: 'auth',
          entityId: user.id,
          ip,
        },
        manager,
      );
    });
    return tokens;
  }

  /**
   * Exchange a refresh token for a new pair, and keep its session alive until
   * the end of the day it signed in.
   */
  async refresh(refreshToken: string, ip?: string): Promise<AuthTokens> {
    const payload = await this.verifyRefreshToken(refreshToken);
    if (!payload) throw AppException.unauthorized(ErrorCode.SessionExpired);

    const session = await liveSession(this.sessions, payload);

    const tokens = await this.issueTokens(session.user, session.id);
    const { affected } = await this.sessions.update(
      { id: session.id },
      {
        lastSeenAt: new Date(),
        expiresAt: this.expiryOf(tokens.refreshToken, session.createdAt),
        ip: ip ?? session.ip,
      },
    );
    // Ended while this refresh was under way.
    if (!affected) throw AppException.unauthorized(ErrorCode.SessionRevoked);
    return tokens;
  }

  async changePassword(userId: string, dto: ChangePasswordDto): Promise<void> {
    const user = await this.users
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .where('u.id = :userId', { userId })
      .getOne();
    if (!user) throw AppException.unauthorized(ErrorCode.Unauthorized);

    const ok = await bcrypt.compare(dto.currentPassword, user.passwordHash);
    if (!ok) throw AppException.unauthorized(ErrorCode.CurrentPasswordWrong);

    const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_COST);
    await this.users.manager.transaction(async (manager) => {
      const users = manager.getRepository(User);
      await users.update(user.id, {
        passwordHash,
        mustChangePassword: false,
      });
      await endAllSessions(manager, user.id);
      await this.audit.recordRequired(
        {
          userId: user.id,
          username: user.username,
          action: 'update',
          entity: 'user',
          entityId: user.id,
          changes: { passwordChanged: true },
        },
        manager,
      );
    });
  }

  /**
   * End the session a still-valid refresh cookie belongs to. Other browsers
   * stay signed in; the account page ends those.
   */
  async logout(refreshToken: string): Promise<void> {
    // Idempotent: an expired or invalid cookie is still cleared by the
    // controller and does not need to become a user-visible error.
    const payload = refreshToken
      ? await this.verifyRefreshToken(refreshToken)
      : null;
    if (typeof payload?.sid !== 'string') return;
    await this.sessions.delete({ id: payload.sid, userId: payload.sub });
  }

  /** A new secret for the account page to show as a QR code. */
  async totpSetup(userId: string): Promise<TotpSetup> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw AppException.unauthorized(ErrorCode.Unauthorized);
    if (user.totpEnabled) {
      throw AppException.conflict(ErrorCode.TotpAlreadyEnabled);
    }
    const secret = newTotpSecret();
    const url = otpauthUrl(secret, user.username, TOTP_ISSUER);
    // The setup page reserves a small patch at the centre for the logo.
    const qrOptions = { errorCorrectionLevel: 'H' } as const;
    return {
      secret,
      otpauthUrl: url,
      qrDataUrl: await QRCode.toDataURL(url, {
        ...qrOptions,
        margin: 4,
        scale: 8,
      }),
      qrModules: QRCode.create(url, qrOptions).modules.size,
    };
  }

  /**
   * Turn two-step sign-in on, once a code shows the app has the secret. The
   * secret comes back from the client that was shown it: it is the caller's
   * own, so there is nothing to gain by sending another. Every other browser
   * signed in to the account is signed out, since none of them passed the
   * second step. Returns the recovery codes, which are never shown again.
   */
  async totpEnable(
    userId: string,
    sessionId: string,
    secret: string,
    code: string,
  ): Promise<{ recoveryCodes: string[] }> {
    const step = matchTotp(secret, normalizeCode(code));
    if (step === null) throw AppException.badRequest(ErrorCode.TotpInvalid);

    const recoveryCodes = newRecoveryCodes();
    await this.users.manager.transaction(async (manager) => {
      const users = manager.getRepository(User);
      const user = await users.findOne({
        where: { id: userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!user) throw AppException.unauthorized(ErrorCode.Unauthorized);
      if (user.totpEnabled) {
        throw AppException.conflict(ErrorCode.TotpAlreadyEnabled);
      }
      await users.update(userId, {
        totpEnabled: true,
        totpSecret: secret,
        totpLastStep: step,
        totpRecoveryCodes: recoveryCodes.map(hashRecoveryCode),
      });
      await manager
        .getRepository(UserSession)
        .delete({ userId, id: Not(sessionId) });
      await this.audit.recordRequired(
        {
          userId,
          username: user.username,
          action: 'update',
          entity: 'user',
          entityId: userId,
          changes: { totpEnabled: true },
        },
        manager,
      );
    });
    return { recoveryCodes };
  }

  /** Turn two-step sign-in off: the password is asked for again. */
  async totpDisable(userId: string, password: string): Promise<void> {
    const user = await this.users
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .where('u.id = :userId', { userId })
      .getOne();
    if (!user) throw AppException.unauthorized(ErrorCode.Unauthorized);
    if (!(await bcrypt.compare(password, user.passwordHash))) {
      throw AppException.unauthorized(ErrorCode.CurrentPasswordWrong);
    }
    await this.users.manager.transaction(async (manager) => {
      await manager.getRepository(User).update(userId, {
        totpEnabled: false,
        totpSecret: null,
        totpLastStep: null,
        totpRecoveryCodes: null,
      });
      await this.audit.recordRequired(
        {
          userId,
          username: user.username,
          action: 'update',
          entity: 'user',
          entityId: userId,
          changes: { totpEnabled: false },
        },
        manager,
      );
    });
  }

  /**
   * Accept the authenticator's code, or one of the recovery codes, once.
   * Each is spent by a conditional update, so two sign-ins racing with the
   * same code cannot both get in.
   */
  private async spendSecondFactor(user: User, typed: string): Promise<boolean> {
    const code = normalizeCode(typed);
    const update = this.users
      .createQueryBuilder()
      .update(User)
      .where('id = :id', { id: user.id });

    if (looksLikeTotp(code)) {
      const step = user.totpSecret ? matchTotp(user.totpSecret, code) : null;
      if (step === null) return false;
      const { affected } = await update
        .set({ totpLastStep: step })
        .andWhere('("totpLastStep" IS NULL OR "totpLastStep" < :step)', {
          step,
        })
        .execute();
      return affected === 1;
    }

    const { affected } = await update
      .set({
        totpRecoveryCodes: () => 'array_remove("totpRecoveryCodes", :hash)',
      })
      .andWhere(':hash = ANY("totpRecoveryCodes")', {
        hash: hashRecoveryCode(code),
      })
      .execute();
    return affected === 1;
  }

  private async verifyRefreshToken(token: string): Promise<JwtPayload | null> {
    const jwtConfig = this.config.get<AppConfig['jwt']>('jwt')!;
    try {
      return await this.jwt.verifyAsync<JwtPayload>(token, {
        secret: jwtConfig.refreshSecret,
        algorithms: [JWT_ALGORITHM],
      });
    } catch {
      return null;
    }
  }

  /**
   * When a session ends now that it has this refresh token: when the token
   * runs out, or at the end of the day it signed in, whichever is first.
   */
  private expiryOf(refreshToken: string, signedInAt: Date): Date {
    const { exp } = this.jwt.decode<{ exp: number }>(refreshToken);
    const dayEnd = sessionDayEnd(signedInAt);
    return exp * 1000 < dayEnd.getTime() ? new Date(exp * 1000) : dayEnd;
  }

  private async issueTokens(
    user: User,
    sessionId: string,
  ): Promise<AuthTokens> {
    const jwtConfig = this.config.get<AppConfig['jwt']>('jwt')!;
    const payload: JwtPayload = {
      sub: user.id,
      username: user.username,
      role: user.role,
      tv: user.tokenVersion,
      sid: sessionId,
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(payload, {
        secret: jwtConfig.secret,
        algorithm: JWT_ALGORITHM,
        expiresIn: jwtConfig.expiresIn as ExpiresIn,
      }),
      this.jwt.signAsync(payload, {
        secret: jwtConfig.refreshSecret,
        algorithm: JWT_ALGORITHM,
        expiresIn: jwtConfig.refreshExpiresIn as ExpiresIn,
      }),
    ]);

    return {
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        role: user.role,
        mustChangePassword: user.mustChangePassword,
        totpEnabled: user.totpEnabled,
      },
    };
  }
}
