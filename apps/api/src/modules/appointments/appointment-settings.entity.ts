import { Column, Entity, PrimaryColumn } from 'typeorm';

/** The id of the one row: the clinic keeps one book. */
export const APPOINTMENT_SETTINGS_ID = 1;

/** What the appointment book is kept by. A single row, written by its migration. */
@Entity('appointment_settings')
export class AppointmentSettings {
  @PrimaryColumn({ type: 'smallint' })
  id!: number;

  /**
   * Dental units: how many visits can run at the same time. The book warns
   * past it and never refuses, since staff may squeeze a visit in on purpose.
   */
  @Column({ type: 'smallint', default: 2 })
  units!: number;
}
