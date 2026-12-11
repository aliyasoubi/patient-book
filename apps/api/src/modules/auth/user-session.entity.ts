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

  /** When its refresh token runs out; each refresh moves it on. */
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
 * the row is there, the account is active and its tokens have not all been
 * retired since. A token from before sessions existed names none.
 */
export async function liveSession(
  sessions: Repository<UserSession>,
  payload: JwtPayload,
): Promise<(UserSession & { user: User }) | null> {
  if (typeof payload.sid !== 'string') return null;
  const session = await sessions.findOne({
    where: { id: payload.sid, userId: payload.sub },
    relations: { user: true },
  });
  const user = session?.user;
  if (!session || !user?.isActive || user.tokenVersion !== payload.tv) {
    return null;
  }
  return { ...session, user };
}
