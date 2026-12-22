import {
  Column,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';

/** The one row's id; the table takes no other. */
export const LETTERHEAD_ID = 1;

/**
 * What stands at the head and foot of the practice's letters: an insurer
 * takes a letter only on the dentist's letterhead, with the medical council
 * number and an address. Drawn on plain paper and in a PDF; on paper that
 * comes with it printed, only the room it takes matters.
 */
@Entity('clinic_letterhead')
export class ClinicLetterhead {
  @PrimaryColumn({ type: 'smallint' })
  id!: number;

  /** «دکتر …», as on the stamp. Blank until the dentist fills it in. */
  @Column({ type: 'varchar', length: 80, default: '' })
  name!: string;

  /** «جراح و دندانپزشک», the line under the name. */
  @Column({ type: 'varchar', length: 120, default: '' })
  title!: string;

  /** Medical council number, in ASCII digits. */
  @Column({ type: 'varchar', length: 20, default: '' })
  licenseNo!: string;

  @Column({ type: 'varchar', length: 80, default: '' })
  phone!: string;

  @Column({ type: 'varchar', length: 200, default: '' })
  address!: string;

  /** Room pre-printed paper keeps for its own header, in millimetres. */
  @Column({ type: 'smallint', default: 48 })
  topMm!: number;

  /** And for its footer. */
  @Column({ type: 'smallint', default: 26 })
  bottomMm!: number;

  /** The same two on A5 on its side. */
  @Column({ type: 'smallint', default: 32 })
  landscapeTopMm!: number;

  @Column({ type: 'smallint', default: 16 })
  landscapeBottomMm!: number;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;

  @VersionColumn()
  version!: number;
}
