import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

import type { PrescriptionLine } from './prescription-line';

/**
 * A prescription printed for a patient: what was on it and when, as it was
 * printed. Never edited — a corrected one is printed again, as a new row —
 * so the file says what the patient was actually handed, and a reprint gives
 * the same paper with the same date.
 */
@Entity('patient_prescriptions')
@Index('idx_patient_prescriptions_patient', ['patientId', 'issuedAt'])
export class PatientPrescription {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /** Plain id, no relation: nothing here is ever re-pointed at another patient. */
  @Column({ type: 'uuid' })
  patientId!: string;

  /** The ready-made prescription's name when it was printed. */
  @Column({ type: 'varchar', length: 80 })
  title!: string;

  /** The drugs as printed, after any change made for this patient. */
  @Column({ type: 'jsonb' })
  lines!: PrescriptionLine[];

  /** The day on the paper. */
  @CreateDateColumn({ type: 'timestamptz' })
  issuedAt!: Date;

  @Column({ type: 'uuid', nullable: true })
  createdById!: string | null;
}
