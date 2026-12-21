import {
  Column,
  CreateDateColumn,
  Entity,
  Generated,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

import type { InsuranceLetterLine } from './insurance-letter-line';

/**
 * An insurance letter issued for a patient, as it was printed. Never edited:
 * an insurer refuses a letter with anything struck out, so a wrong one is
 * issued again, as a new row with a new number, and a reprint gives the same
 * paper with the same number and date.
 */
@Entity('patient_insurance_letters')
@Index('idx_patient_insurance_letters_patient', ['patientId', 'issuedAt'])
export class PatientInsuranceLetter {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /** Printed on the letter, so an insurer calling about one can name it. */
  @Column({ type: 'int', unique: true })
  @Generated('increment')
  number!: number;

  /** Plain id, no relation: nothing here is ever re-pointed at another patient. */
  @Column({ type: 'uuid' })
  patientId!: string;

  /**
   * The patient as printed: a name or national id corrected in the file
   * later does not change a letter an insurer already holds. Null only on a
   * letter issued by a release from before these were kept.
   */
  @Column({ type: 'varchar', length: 210, nullable: true })
  patientName!: string | null;

  @Column({ type: 'varchar', length: 10, nullable: true })
  nationalId!: string | null;

  /** The draft's heading when it was issued. */
  @Column({ type: 'varchar', length: 80 })
  title!: string;

  /** Whom it is addressed to: «بیمه دی». Null for no one in particular. */
  @Column({ type: 'varchar', length: 80, nullable: true })
  insurer!: string | null;

  /**
   * Jalali `yyyy/MM/dd`: the day the work was done and paid. An insurer
   * checks it against the card receipt, so a letter covers one day; work
   * over several visits, as an implant's, is a letter for each.
   */
  @Column({ type: 'varchar', length: 10, nullable: true })
  serviceDate!: string | null;

  /** The paragraph as printed. */
  @Column({ type: 'text' })
  body!: string;

  /** The services as printed. */
  @Column({ type: 'jsonb' })
  lines!: InsuranceLetterLine[];

  /** The day on the paper. */
  @CreateDateColumn({ type: 'timestamptz' })
  issuedAt!: Date;

  @Column({ type: 'uuid', nullable: true })
  createdById!: string | null;
}
