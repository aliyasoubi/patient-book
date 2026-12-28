import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * What was done at a visit: the treatment, its teeth, and by whom. A row
 * hangs on its appointment and says neither patient nor day, since the
 * appointment already does; correcting either there corrects both.
 *
 * Apart from `patient_treatments`, which is one tick per kind of work on a
 * file: the statistics count its rows as patients, and unticking a kind on
 * the patient form deletes it.
 *
 * A visit with work on it cannot be deleted from under it (`RESTRICT`).
 */
export class VisitTreatments1794200000000 implements MigrationInterface {
  name = 'VisitTreatments1794200000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "visit_treatments" (
        "id"              uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "appointmentId"   uuid NOT NULL REFERENCES "appointments"("id") ON DELETE RESTRICT,
        "treatmentTypeId" uuid NOT NULL REFERENCES "treatment_types"("id") ON DELETE RESTRICT,
        "teethFdi"        smallint[] NOT NULL DEFAULT '{}',
        "dentistId"       uuid REFERENCES "dentists"("id") ON DELETE SET NULL,
        "createdById"     uuid REFERENCES "users"("id") ON DELETE SET NULL,
        "createdAt"       timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(
      `CREATE INDEX "idx_visit_treatments_appointment" ON "visit_treatments" ("appointmentId")`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "visit_treatments"`);
  }
}
