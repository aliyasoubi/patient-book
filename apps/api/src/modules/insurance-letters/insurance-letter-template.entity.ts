import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';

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

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;

  @VersionColumn()
  version!: number;
}
