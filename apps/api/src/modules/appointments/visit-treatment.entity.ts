import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { Appointment } from './appointment.entity';
import { Dentist } from './dentist.entity';
import { TreatmentType } from '../treatments/treatment-type.entity';

/**
 * One piece of work done at a visit. The patient and the day are the
 * appointment's, so they are not repeated here. Only added and taken back,
 * never edited.
 */
@Entity('visit_treatments')
export class VisitTreatment {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index('idx_visit_treatments_appointment')
  @Column({ type: 'uuid' })
  appointmentId!: string;

  @ManyToOne(() => Appointment, (a) => a.treatments, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'appointmentId' })
  appointment!: Appointment;

  @Column({ type: 'uuid' })
  treatmentTypeId!: string;

  @ManyToOne(() => TreatmentType, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'treatmentTypeId' })
  treatmentType!: TreatmentType;

  /** FDI numbers, sorted; empty for work on the whole mouth, or when not said. */
  @Column({ type: 'smallint', array: true, default: [] })
  teethFdi!: number[];

  @Column({ type: 'uuid', nullable: true })
  dentistId!: string | null;

  @ManyToOne(() => Dentist, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'dentistId' })
  dentist!: Dentist | null;

  @Column({ type: 'uuid', nullable: true })
  createdById!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
