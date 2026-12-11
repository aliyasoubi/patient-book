import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { InjectRepository } from '@nestjs/typeorm';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { Repository } from 'typeorm';

import { JWT_ALGORITHM, type JwtPayload } from '../dto/auth.dto';
import { liveSession, UserSession } from '../user-session.entity';
import type { AppConfig } from '../../../config/configuration';
import { AppException } from '../../../application/errors/app.exception';
import { ErrorCode } from '../../../domain';

/** The authenticated principal attached to every request. */
export interface RequestUser {
  id: string;
  username: string;
  fullName: string;
  role: string;
  mustChangePassword: boolean;
  /** The signed-in browser making the request. */
  sessionId: string;
}

/** How stale a session's "last seen" may get before a request moves it on. */
const LAST_SEEN_RESOLUTION_MS = 60_000;

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    @InjectRepository(UserSession)
    private readonly sessions: Repository<UserSession>,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.get<AppConfig['jwt']>('jwt')!.secret,
      algorithms: [JWT_ALGORITHM],
    });
  }

  /**
   * Re-check the session and its user on every request rather than trusting
   * the token alone — a disabled account or an ended session must stop working
   * immediately, not when the access token happens to expire.
   */
  async validate(payload: JwtPayload): Promise<RequestUser> {
    const session = await liveSession(this.sessions, payload);
    if (!session) throw AppException.unauthorized(ErrorCode.SessionRevoked);

    const now = new Date();
    if (
      now.getTime() - session.lastSeenAt.getTime() >
      LAST_SEEN_RESOLUTION_MS
    ) {
      await this.sessions.update({ id: session.id }, { lastSeenAt: now });
    }
    const { user } = session;
    return {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      mustChangePassword: user.mustChangePassword,
      sessionId: session.id,
    };
  }
}
