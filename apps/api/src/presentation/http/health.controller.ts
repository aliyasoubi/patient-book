import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';

import { UserRole } from '../../domain';
import { Public } from './decorators/public.decorator';
import { Roles } from './decorators/roles.decorator';

export interface BackupStatus {
  /** When the nightly backup last succeeded; null until one is recorded. */
  lastGoodAt: Date | null;
  late: boolean;
}

/** Load-balancer/readiness probe that verifies the API can also reach Postgres. */
@Controller('health')
export class HealthController {
  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Get()
  async check(): Promise<{ status: 'ok'; checkedAt: string }> {
    try {
      await this.dataSource.query('SELECT 1');
    } catch {
      throw new ServiceUnavailableException('Database unavailable');
    }
    return { status: 'ok', checkedAt: new Date().toISOString() };
  }

  /**
   * Whether the nightly backup has stopped, for whoever runs the practice's
   * server. Judged by the last good run rather than by failures, so a timer
   * that is off or a server that slept through the night shows as well.
   *
   * 26 hours, as in `pb-backup-status.sh`: the run starts at 21:00 plus up to
   * 15 minutes. Never late outside production, where nothing backs up: the
   * Mac's own job (`ops/backup/`) tells of a failure on its desktop.
   */
  @Roles(UserRole.Admin)
  @Get('backup')
  async backup(): Promise<BackupStatus> {
    const [status] = await this.dataSource.query<BackupStatus[]>(`
      SELECT "lastGoodAt",
             COALESCE("lastGoodAt", "watchedSince") < now() - interval '26 hours' AS "late"
        FROM "backup_status"`);
    return {
      lastGoodAt: status.lastGoodAt,
      late: status.late && this.config.get<string>('env') === 'production',
    };
  }
}
