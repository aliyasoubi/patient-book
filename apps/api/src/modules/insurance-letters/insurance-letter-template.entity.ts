import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';

import type { InsuranceLetterKind } from './insurance-letter-line';

/**
 * A draft of the letter a patient takes to their supplementary insurer:
 * its heading, the paragraph that introduces the patient and the work, and
 * the tariff headings its services are picked from. The headings are what
 * keeps cosmetic work off a letter the insurer would refuse: a draft for
 * treatment lists «عمومی» and «جراحی», never «زیبایی».
 */
@Entity('insurance_letter_templates')
export class InsuranceLetterTemplate {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /** An invoice for work done, or an estimate for work an insurer approves first. */
  @Column({ type: 'varchar', length: 10, default: 'invoice' })
  kind!: InsuranceLetterKind;

  /** Printed as the letter's heading: «صورتحساب خدمات درمانی». */
  @Column({ type: 'varchar', length: 80 })
  title!: string;

  /** The title folded (`loosePersianKey`): one name, one draft. */
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 80 })
  normalizedTitle!: string;

  /** The paragraph above the services. */
  @Column({ type: 'text' })
  body!: string;

  /** Tariff headings (`Tariff.category`) the services are picked from. */
  @Column({ type: 'jsonb' })
  categories!: string[];

  /**
   * The services this treatment usually has, listed on a new letter from the
   * start. By title: one the price list also has brings its price with it.
   */
  @Column({ type: 'jsonb', default: [] })
  services!: string[];

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;

  @VersionColumn()
  version!: number;
}
