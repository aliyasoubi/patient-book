import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * One row per signed-in browser, so the account page can list where an
 * account is signed in and end any one of them. Tokens issued before this
 * carry no session id and are refused: everyone signs in once more.
 */
export class UserSessions1793400000000 implements MigrationInterface {
  name = 'UserSessions1793400000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "user_sessions" (
        "id"         uuid PRIMARY KEY,
        "userId"     uuid NOT NULL REFERENCES "users" ("id") ON DELETE CASCADE,
        "ip"         varchar(64),
        "userAgent"  varchar(512),
        "createdAt"  timestamptz NOT NULL DEFAULT now(),
        "lastSeenAt" timestamptz NOT NULL,
        "expiresAt"  timestamptz NOT NULL
      )`);
    await q.query(
      `CREATE INDEX "idx_user_sessions_user" ON "user_sessions" ("userId")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "user_sessions"`);
  }
}
