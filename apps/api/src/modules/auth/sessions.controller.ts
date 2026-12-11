import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository } from 'typeorm';

import { UserSession } from './user-session.entity';
import type { ActiveSession } from './dto/auth.dto';
import type { RequestUser } from './strategies/jwt.strategy';
import { CurrentUser } from '../../presentation/http/decorators/current-user.decorator';
import { AuditService } from '../../application/services/audit.service';
import { UserRole } from '../../domain';

/**
 * Where accounts are signed in. Everyone sees and ends their own sessions; an
 * administrator sees and ends everyone's, since the point is to notice a
 * computer that should not be signed in at all.
 */
@ApiTags('auth')
@Controller('auth/sessions')
export class SessionsController {
  constructor(
    @InjectRepository(UserSession)
    private readonly sessions: Repository<UserSession>,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List signed-in sessions' })
  async list(@CurrentUser() me: RequestUser): Promise<ActiveSession[]> {
    const rows = await this.sessions.find({
      where: {
        expiresAt: MoreThan(new Date()),
        ...(this.seesAll(me) ? {} : { userId: me.id }),
      },
      relations: { user: true },
      order: { lastSeenAt: 'DESC' },
    });
    return rows.map((s) => ({
      id: s.id,
      user: { fullName: s.user!.fullName, username: s.user!.username },
      ip: s.ip,
      userAgent: s.userAgent,
      createdAt: s.createdAt,
      lastSeenAt: s.lastSeenAt,
      current: s.id === me.sessionId,
    }));
  }

  /** Idempotent: one already gone, or not the caller's to end, is a no-op. */
  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'End a session' })
  async end(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() me: RequestUser,
  ): Promise<void> {
    await this.sessions.manager.transaction(async (manager) => {
      const sessions = manager.getRepository(UserSession);
      const session = await sessions.findOne({
        where: this.seesAll(me) ? { id } : { id, userId: me.id },
      });
      if (!session) return;
      await sessions.delete({ id });
      await this.audit.recordRequired(
        {
          userId: me.id,
          action: 'delete',
          entity: 'session',
          entityId: id,
          changes: { userId: session.userId, ip: session.ip },
        },
        manager,
      );
    });
  }

  private seesAll(me: RequestUser): boolean {
    return me.role === (UserRole.Admin as string);
  }
}
