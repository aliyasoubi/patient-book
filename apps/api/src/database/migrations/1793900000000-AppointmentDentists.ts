import { MigrationInterface, QueryRunner } from 'typeorm';

import { searchKey } from '../../domain';

/**
 * The clinic has several dental units and two or more dentists working at
 * once, so the book learns both: how many visits can run at the same time,
 * and who a visit is with. Still one shared book; neither refuses a booking.
 *
 * Two units to start with, the fewest that two dentists at work need; staff
 * set the real number on the appointments page. The dentists start from the
 * accounts that sign in as one, folded with the same `searchKey` the API uses.
 */
export class AppointmentDentists1793900000000 implements MigrationInterface {
  name = 'AppointmentDentists1793900000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "appointment_settings" (
        "id"     smallint PRIMARY KEY DEFAULT 1,
        "units"  smallint NOT NULL DEFAULT 2,
        CONSTRAINT "chk_appointment_settings_one_row" CHECK ("id" = 1),
        CONSTRAINT "chk_appointment_settings_units" CHECK ("units" BETWEEN 1 AND 20)
      )`);
    await q.query(`INSERT INTO "appointment_settings" ("id") VALUES (1)`);

    await q.query(`
      CREATE TABLE "dentists" (
        "id"              uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "name"            varchar(120) NOT NULL,
        "normalizedName"  varchar(120) NOT NULL,
        "isActive"        boolean NOT NULL DEFAULT true,
        "createdAt"       timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "uq_dentists_normalized_name" ON "dentists" ("normalizedName")`,
    );
    const accounts = (await q.query(
      `SELECT "fullName" FROM "users"
        WHERE "role" = 'dentist' AND "isActive" ORDER BY "createdAt"`,
    )) as Array<{ fullName: string }>;
    for (const { fullName } of accounts) {
      const key = searchKey(fullName);
      if (!key) continue;
      await q.query(
        `INSERT INTO "dentists" ("name", "normalizedName") VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [fullName, key],
      );
    }

    await q.query(
      `ALTER TABLE "appointments"
         ADD COLUMN "dentistId" uuid REFERENCES "dentists"("id") ON DELETE SET NULL`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "appointments" DROP COLUMN "dentistId"`);
    await q.query(`DROP TABLE "dentists"`);
    await q.query(`DROP TABLE "appointment_settings"`);
  }
}
