import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/** What a message is for: a visit already booked, or an invitation back. */
export const SMS_KINDS = ['reminder', 'recall'] as const;
export type SmsKind = (typeof SMS_KINDS)[number];

export const SMS_PROVIDERS = ['kavenegar', 'smsir'] as const;
export type SmsProviderName = (typeof SMS_PROVIDERS)[number];

/**
 * `sending` while the provider is being asked, and for good if the server
 * stopped then; `unknown` when it did not answer. Either may have gone out,
 * so neither is sent again. Only `failed` surely did not.
 */
export type SmsStatus = 'sending' | 'sent' | 'failed' | 'unknown';

/** The one row the clinic's messages are sent with. */
@Entity('sms_settings')
export class SmsSettings {
  @PrimaryColumn({ type: 'smallint' })
  id!: number;

  /** Null until an administrator connects one. */
  @Column({ type: 'varchar', length: 16, nullable: true })
  provider!: SmsProviderName | null;

  /** The number messages come from, ASCII digits. */
  @Column({ type: 'varchar', length: 20, default: '' })
  line!: string;

  /** Encrypted (`sms-token.ts`); it never leaves the API. */
  @Column({ type: 'text', nullable: true })
  token!: string | null;

  /** What «{مطب}» and «{تلفن}» read in a message. */
  @Column({ type: 'varchar', length: 80, default: '' })
  clinicName!: string;

  @Column({ type: 'varchar', length: 80, default: '' })
  clinicPhone!: string;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}

@Entity('sms_templates')
export class SmsTemplate {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 16 })
  kind!: SmsKind;

  @Column({ type: 'varchar', length: 60 })
  title!: string;

  /** With its placeholders (`sms-text.ts`). */
  @Column({ type: 'varchar', length: 600 })
  body!: string;

  @Column({ type: 'smallint', default: 0 })
  sortOrder!: number;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}

/** One message to one number, written before it is sent so none goes twice. */
@Entity('sms_messages')
export class SmsMessage {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 16 })
  kind!: SmsKind;

  @Column({ type: 'uuid', nullable: true })
  patientId!: string | null;

  @Index('idx_sms_messages_appointment')
  @Column({ type: 'uuid', nullable: true })
  appointmentId!: string | null;

  /** The day and hour a reminder named: moved since, the visit gets a new one. */
  @Column({ type: 'date', nullable: true })
  visitDay!: string | null;

  @Column({ type: 'time', nullable: true })
  visitTime!: string | null;

  @Column({ type: 'varchar', length: 160, default: '' })
  name!: string;

  @Column({ type: 'varchar', length: 11 })
  mobile!: string;

  @Column({ type: 'text' })
  body!: string;

  @Column({ type: 'varchar', length: 12, default: 'sending' })
  status!: SmsStatus;

  /** Why it was not sent; see `SmsFailure`. */
  @Column({ type: 'varchar', length: 24, nullable: true })
  failure!: string | null;

  @Column({ type: 'varchar', length: 16 })
  provider!: SmsProviderName;

  /** The provider's own number for it, to ask them about it. */
  @Column({ type: 'varchar', length: 40, nullable: true })
  providerId!: string | null;

  @Column({ type: 'uuid', nullable: true })
  createdById!: string | null;

  @Index('idx_sms_messages_created')
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}

/** A number that asked for no more invitations. Reminders of a visit still go. */
@Entity('sms_opt_outs')
export class SmsOptOut {
  @PrimaryColumn({ type: 'varchar', length: 11 })
  mobile!: string;

  @Column({ type: 'varchar', length: 160, default: '' })
  name!: string;

  @Column({ type: 'uuid', nullable: true })
  createdById!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
