import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';

import { Dentist } from './dentist.entity';
import { VisitTreatment } from './visit-treatment.entity';
import { AppointmentStatus } from '../../domain';
import { LabCase } from '../labs/lab-case.entity';
import { Patient } from '../patients/patient.entity';
import { SurgeryQueueItem } from '../surgery/surgery-queue-item.entity';
import { User } from '../users/user.entity';

/**
 * نوبت — one visit in the clinic's appointment book: who, which day, what
 * hour, for how long.
 *
 * The day and hour are the clinic's wall clock, never an instant (see the
 * migration). A booking may stand for a lab fitting or a surgery follow-up;
 * while it is `booked`, that record's own booked day is this appointment's
 * day, written by `appointment-links.ts` whenever either side changes.
 */
@Entity('appointments')
export class Appointment {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /** The patient's file, once there is one; a first visit may have none yet. */
  @Index('idx_appointments_patient')
  @Column({ type: 'uuid', nullable: true })
  patientId!: string | null;

  // Pairs with `patientId`. With this relation loaded, save() takes the id from it
  // and ignores a changed `patientId` — set both, or drop the relation (CLAUDE.md).
  @ManyToOne(() => Patient, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'patientId' })
  patient!: Patient | null;

  /** The name as booked; filled from the file when one is picked, and kept. */
  @Column({ type: 'varchar', length: 160, default: '' })
  recordedName!: string;

  /**
   * The number to call about the booking, as `09…`. Taken from the file when
   * one is picked; for someone without a file it is the only way to reach them.
   */
  @Column({ type: 'varchar', length: 11, nullable: true })
  mobile!: string | null;

  @Index('idx_appointments_day')
  @Column({ type: 'date' })
  day!: Date;

  /** The hour on the clinic's clock, `HH:mm:ss` as Postgres returns a `time`. */
  @Column({ type: 'time' })
  startTime!: string;

  @Column({ type: 'smallint' })
  durationMinutes!: number;

  /** What the visit is for, in staff's words («جرم‌گیری», «کنترل»). */
  @Column({ type: 'varchar', length: 200, default: '' })
  reason!: string;

  @Column({
    type: 'enum',
    enum: AppointmentStatus,
    enumName: 'appointment_status_enum',
    default: AppointmentStatus.Booked,
  })
  status!: AppointmentStatus;

  /** The lab work to be fitted at this visit. */
  @Column({ type: 'uuid', nullable: true })
  labCaseId!: string | null;

  // Pairs with `labCaseId`: set the id, and drop this relation, on a write (CLAUDE.md).
  @ManyToOne(() => LabCase, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'labCaseId' })
  labCase!: LabCase | null;

  /** The surgery follow-up this visit is. */
  @Column({ type: 'uuid', nullable: true })
  surgeryId!: string | null;

  // Pairs with `surgeryId`: set the id, and drop this relation, on a write (CLAUDE.md).
  @ManyToOne(() => SurgeryQueueItem, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'surgeryId' })
  surgery!: SurgeryQueueItem | null;

  /** Who the visit is with, when staff said. */
  @Column({ type: 'uuid', nullable: true })
  dentistId!: string | null;

  // Pairs with `dentistId`: set the id, and drop this relation, on a write (CLAUDE.md).
  @ManyToOne(() => Dentist, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'dentistId' })
  dentist!: Dentist | null;

  /** What was done, once the patient came; written only by its own routes. */
  @OneToMany(() => VisitTreatment, (t) => t.appointment)
  treatments!: VisitTreatment[];

  @Column({ type: 'uuid', nullable: true })
  createdById!: string | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'createdById' })
  createdBy!: User | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;

  /**
   * Bumped by every save. A change sends back the version it was made from,
   * and one made after someone else moved the booking is refused.
   */
  @VersionColumn()
  version!: number;
}
