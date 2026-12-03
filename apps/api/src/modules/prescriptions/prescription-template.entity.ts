import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';

import type { PrescriptionLine } from './prescription-line';

/**
 * A ready-made prescription the clinic prints again and again — «درمان
 * ریشه», «ایمپلنت» — kept once here instead of as a Word file per copy.
 * Printing one for a patient copies its lines into that patient's file, so a
 * change here never rewrites what a patient was given.
 */
@Entity('prescription_templates')
export class PrescriptionTemplate {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 80 })
  title!: string;

  /** The title folded (`loosePersianKey`): one name, one prescription. */
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 80 })
  normalizedTitle!: string;

  /** The drugs, in the order they are printed. */
  @Column({ type: 'jsonb' })
  lines!: PrescriptionLine[];

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;

  @VersionColumn()
  version!: number;
}
