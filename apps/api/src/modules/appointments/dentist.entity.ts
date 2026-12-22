import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * A dentist visits are booked with. A list of its own, not the staff
 * accounts: one who comes a day a week never signs in, and the clinic's
 * administrator may well be a dentist. One who leaves is switched off, never
 * deleted, so their old visits still name them.
 */
@Entity('dentists')
export class Dentist {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 120 })
  name!: string;

  /** Persian-folded `name`, so one dentist typed two ways is still one. */
  @Index('uq_dentists_normalized_name', { unique: true })
  @Column({ type: 'varchar', length: 120 })
  normalizedName!: string;

  /** Switched off: stays on their visits, not offered for new ones. */
  @Column({ type: 'boolean', default: true })
  isActive!: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
