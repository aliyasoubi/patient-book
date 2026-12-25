import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * When the server's nightly backup last succeeded, so the app can say when it
 * has stopped. `ops/deploy/pb-backup.sh` writes it; the API only reads it.
 *
 * `watchedSince` is what "late" is counted from until the first backup is
 * recorded: a server whose backups never run is told on as well, and one just
 * upgraded gets its first night before anything is said.
 */
export class BackupStatus1794100000000 implements MigrationInterface {
  name = 'BackupStatus1794100000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "backup_status" (
        "id"            smallint PRIMARY KEY DEFAULT 1
          CONSTRAINT "chk_backup_status_single" CHECK ("id" = 1),
        "lastGoodAt"    timestamptz,
        "watchedSince"  timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`INSERT INTO "backup_status" DEFAULT VALUES`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "backup_status"`);
  }
}
