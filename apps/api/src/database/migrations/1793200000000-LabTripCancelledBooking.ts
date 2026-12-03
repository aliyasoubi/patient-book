import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The fitting day a trip called off. Work sent back to the lab while the
 * patient was booked drops the booking; an undo of that trip books the day
 * again, so the trip keeps it.
 */
export class LabTripCancelledBooking1793200000000 implements MigrationInterface {
  name = 'LabTripCancelledBooking1793200000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "lab_case_trips" ADD COLUMN "cancelledAppointmentAt" date`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "lab_case_trips" DROP COLUMN "cancelledAppointmentAt"`,
    );
  }
}
