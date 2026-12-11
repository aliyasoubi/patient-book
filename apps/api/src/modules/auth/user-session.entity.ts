import {
  Column,
  CreateDateColumn,
  Entity,
  EntityManager,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Repository,
} from 'typeorm';

import { User } from '../users/user.entity';
import type { JwtPayload } from './dto/auth.dto';
import { AppException } from '../../application/errors/app.exception';
import { ErrorCode } from '../../domain';

/**
 * The hour of the clinic's night at which every session ends. Nobody works
 * then, so a sign-in lasts the working day it was made in, however long that
 * day runs, and the front desk signs in once each morning. A browser left
 * signed in, or a stolen cookie, is good for a day at most.
 */
export const SESSION_DAY_ENDS_AT_HOUR = 4;

/**
 * When a session that signed in at `signedInAt` ends: the next 04:00 on the
 * clinic's clock. The process runs in the clinic's time zone (main.ts sets
 * TZ), so local hours are the front desk's.
 */
export function sessionDayEnd(signedInAt: Date): Date {
  const end = new Date(signedInAt);
  end.setHours(SESSION_DAY_ENDS_AT_HOUR, 0, 0, 0);
  if (end <= signedInAt) end.setDate(end.getDate() + 1);
  return end;
}

/**
 * One signed-in browser. Made at sign-in, kept alive by each refresh, and
 * gone at sign-out or when it is ended from the account page. Both tokens
 * carry its id (`sid`) and every request checks the row, so ending a session
 * stops that browser at its next request.
 */
@Entity('user_sessions')
export class UserSession {
  /** Chosen before the tokens are signed, since they carry it. */
  @PrimaryColumn('uuid')
  id!: string;

  @Index('idx_user_sessions_user')
  @Column({ type: 'uuid' })
  userId!: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user?: User;

  /** Where it was last refreshed from. */
  @Column({ type: 'varchar', length: 64, nullable: true })
  ip!: string | null;

  @Column({ type: 'varchar', length: 512, nullable: true })
  userAgent!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @Column({ type: 'timestamptz' })
  lastSeenAt!: Date;

  /**
   * When it can no longer be used: when its refresh token runs out, which
   * each refresh moves on, but never past the end of the day it signed in
   * (`sessionDayEnd`).
   */
  @Column({ type: 'timestamptz' })
  expiresAt!: Date;
}

/**
 * Sign a user out everywhere: on a password change or reset, or when the
 * account is disabled. The bumped tokenVersion retires every token issued so
 * far, and the rows go so the account page no longer lists them.
 */
export async function endAllSessions(
  manager: EntityManager,
  userId: string,
): Promise<void> {
  // Atomic increment avoids losing a concurrent bump.
  await manager
    .getRepository(User)
    .increment({ id: userId }, 'tokenVersion', 1);
  await manager.getRepository(UserSession).delete({ userId });
}

/**
 * The session a token names, with its user, if the token may still be used:
 * the row is there and has not run out, the account is active and its tokens
 * have not all been retired since. A token from before sessions existed names
 * none. Otherwise it throws, with the code the sign-in page words.
 */
export async function liveSession(
  sessions: Repository<UserSession>,
  payload: JwtPayload,
): Promise<UserSession & { user: User }> {
  const session =
    typeof payload.sid === 'string'
      ? await sessions.findOne({
          where: { id: payload.sid, userId: payload.sub },
          relations: { user: true },
        })
      : null;
  const user = session?.user;
  if (!session || !user?.isActive || user.tokenVersion !== payload.tv) {
    throw AppException.unauthorized(ErrorCode.SessionRevoked);
  }
  if (session.expiresAt <= new Date()) {
    throw AppException.unauthorized(ErrorCode.SessionExpired);
  }
  return { ...session, user };
}
