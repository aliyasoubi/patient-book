import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

import { normalizeForDisplay, toLatinDigits } from '../../../domain';
import { MAX_BATCH } from '../sms-gateway';
import { SMS_PROVIDERS } from '../sms.entity';
import type { SmsProviderName } from '../sms.entity';

const text = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? normalizeForDisplay(value) : value;
const digits = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string'
    ? toLatinDigits(value).replace(/[\s+-]/g, '')
    : value;

/** Days ahead the reminder list is asked for: today, tomorrow, the day after a holiday. */
export const REMINDER_DAYS = [0, 1, 2] as const;
/** How long since the last visit, in months. */
export const RECALL_MONTHS = [6, 12, 24] as const;

export class SmsSettingsDto {
  @ApiProperty({ enum: SMS_PROVIDERS })
  @IsIn(SMS_PROVIDERS)
  provider!: SmsProviderName;

  @ApiProperty({ example: '30001234' })
  @Transform(digits)
  @Matches(/^\d{4,15}$/)
  line!: string;

  @ApiPropertyOptional({
    description: 'Left out, the token already kept stays',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(400)
  @IsOptional()
  token?: string;

  @ApiProperty()
  @Transform(text)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  clinicName!: string;

  @ApiProperty()
  @Transform(text)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  clinicPhone!: string;
}

export class SmsTemplateDto {
  @ApiProperty()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value.split(/\r?\n/).map(normalizeForDisplay).join('\n').trim()
      : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(600)
  body!: string;
}

export class QueryRemindersDto {
  @ApiPropertyOptional({ enum: REMINDER_DAYS, default: 1 })
  @Type(() => Number)
  @IsIn(REMINDER_DAYS)
  @IsOptional()
  inDays: number = 1;
}

export class QueryRecallsDto {
  @ApiPropertyOptional({ enum: RECALL_MONTHS, default: 12 })
  @Type(() => Number)
  @IsIn(RECALL_MONTHS)
  @IsOptional()
  months: number = 12;

  @ApiProperty()
  @IsUUID()
  templateId!: string;
}

export class SendRemindersDto {
  @ApiProperty({ type: [String], description: 'The appointments to remind of' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_BATCH)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  ids!: string[];
}

export class SendRecallsDto extends QueryRecallsDto {
  @ApiProperty({ type: [String], description: 'The patients to invite' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_BATCH)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  ids!: string[];
}

export class SmsOptOutDto {
  @ApiProperty()
  @IsUUID()
  patientId!: string;
}
