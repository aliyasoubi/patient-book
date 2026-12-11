import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Two-step sign-in for an account: an authenticator app's secret, the last
 * code step used, and the recovery codes still unused. Off for everyone
 * until turned on from the account page.
 */
export class UserTotp1793500000000 implements MigrationInterface {
  name = 'UserTotp1793500000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "users"
        ADD COLUMN "totpEnabled"       boolean NOT NULL DEFAULT false,
        ADD COLUMN "totpSecret"        varchar(64),
        ADD COLUMN "totpLastStep"      integer,
        ADD COLUMN "totpRecoveryCodes" text[]`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "users"
        DROP COLUMN "totpRecoveryCodes",
        DROP COLUMN "totpLastStep",
        DROP COLUMN "totpSecret",
        DROP COLUMN "totpEnabled"`);
  }
}
