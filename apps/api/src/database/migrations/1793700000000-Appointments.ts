import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The appointment book, which until now was kept on paper: who comes, on
 * which day, at what hour and for how long. One shared book: the clinic
 * books one dentist, so appointments may overlap only when staff choose to.
 *
 * The day and hour are the clinic's wall clock (`date` and `time`), never an
 * instant: the clinic works in one place, and a booking for 10:30 must stay
 * at 10:30 whatever the server's timezone.
 *
 * An appointment may hold a lab fitting or a surgery follow-up. While it is
 * `booked`, that case's or follow-up's own booked day follows it; the partial
 * unique indexes keep each to one live appointment.
 */
export class Appointments1793700000000 implements MigrationInterface {
  name = 'Appointments1793700000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `CREATE TYPE "appointment_status_enum" AS ENUM ('booked', 'arrived', 'missed', 'cancelled')`,
    );
    await q.query(`
      CREATE TABLE "appointments" (
        "id"               uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "patientId"        uuid REFERENCES "patients"("id") ON DELETE SET NULL,
        "recordedName"     varchar(160) NOT NULL DEFAULT '',
        "mobile"           varchar(11),
        "day"              date NOT NULL,
        "startTime"        time NOT NULL,
        "durationMinutes"  smallint NOT NULL,
        "reason"           varchar(200) NOT NULL DEFAULT '',
        "status"           "appointment_status_enum" NOT NULL DEFAULT 'booked',
        "labCaseId"        uuid REFERENCES "lab_cases"("id") ON DELETE SET NULL,
        "surgeryId"        uuid REFERENCES "surgery_queue"("id") ON DELETE SET NULL,
        "createdById"      uuid REFERENCES "users"("id") ON DELETE SET NULL,
        "createdAt"        timestamptz NOT NULL DEFAULT now(),
        "updatedAt"        timestamptz NOT NULL DEFAULT now(),
        "version"          integer NOT NULL DEFAULT 1,
        CONSTRAINT "chk_appointments_duration"
          CHECK ("durationMinutes" BETWEEN 5 AND 600),
        CONSTRAINT "chk_appointments_before_midnight"
          CHECK ("startTime" + make_interval(mins => "durationMinutes") > "startTime"
                 OR "startTime" + make_interval(mins => "durationMinutes") = time '00:00')
      )`);
    await q.query(
      `CREATE INDEX "idx_appointments_day" ON "appointments" ("day", "startTime")`,
    );
    await q.query(
      `CREATE INDEX "idx_appointments_patient" ON "appointments" ("patientId", "day")`,
    );
    await q.query(
      `CREATE UNIQUE INDEX "uq_appointments_booked_lab_case"
         ON "appointments" ("labCaseId")
         WHERE "status" = 'booked' AND "labCaseId" IS NOT NULL`,
    );
    await q.query(
      `CREATE UNIQUE INDEX "uq_appointments_booked_surgery"
         ON "appointments" ("surgeryId")
         WHERE "status" = 'booked' AND "surgeryId" IS NOT NULL`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "appointments"`);
    await q.query(`DROP TYPE "appointment_status_enum"`);
  }
}
