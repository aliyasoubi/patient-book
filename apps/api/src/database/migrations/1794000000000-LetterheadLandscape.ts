import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Letters go out on A5 on its side. The header and footer printed on that
 * paper take other room than on upright A5, so they are measured apart.
 */
export class LetterheadLandscape1794000000000 implements MigrationInterface {
  name = 'LetterheadLandscape1794000000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "clinic_letterhead"
        ADD COLUMN "landscapeTopMm"    smallint NOT NULL DEFAULT 32,
        ADD COLUMN "landscapeBottomMm" smallint NOT NULL DEFAULT 16`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "clinic_letterhead"
        DROP COLUMN "landscapeBottomMm",
        DROP COLUMN "landscapeTopMm"`);
  }
}
