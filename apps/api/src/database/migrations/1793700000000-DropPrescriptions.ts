import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The practice stopped using prescriptions: the page, the patient file's
 * «نسخه» button and the API went in the release before this one, which left
 * the tables unread. This drops them, ready-made prescriptions and the ones
 * printed for patients alike. A drop, so a major version; the pre-deploy dump
 * keeps what was in them.
 *
 * `down` puts the empty tables back for the previous release's code; their
 * rows come back only from that dump.
 */
export class DropPrescriptions1793700000000 implements MigrationInterface {
  name = 'DropPrescriptions1793700000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "patient_prescriptions"`);
    await q.query(`DROP TABLE IF EXISTS "prescription_templates"`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "prescription_templates" (
        "id"               uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "title"            varchar(80) NOT NULL,
        "normalizedTitle"  varchar(80) NOT NULL,
        "lines"            jsonb NOT NULL,
        "createdAt"        timestamptz NOT NULL DEFAULT now(),
        "updatedAt"        timestamptz NOT NULL DEFAULT now(),
        "version"          integer NOT NULL DEFAULT 1
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "idx_prescription_templates_normalized_title"
         ON "prescription_templates" ("normalizedTitle")`,
    );
    await q.query(`
      CREATE TABLE "patient_prescriptions" (
        "id"           uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "patientId"    uuid NOT NULL REFERENCES "patients"("id") ON DELETE CASCADE,
        "title"        varchar(80) NOT NULL,
        "lines"        jsonb NOT NULL,
        "issuedAt"     timestamptz NOT NULL DEFAULT now(),
        "createdById"  uuid REFERENCES "users"("id") ON DELETE SET NULL
      )`);
    await q.query(
      `CREATE INDEX "idx_patient_prescriptions_patient"
         ON "patient_prescriptions" ("patientId", "issuedAt")`,
    );
  }
}
