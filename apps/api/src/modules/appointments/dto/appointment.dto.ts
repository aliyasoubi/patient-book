import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidateIf,
} from 'class-validator';

import {
  AppointmentStatus,
  LAB_TOOTH_NUMBERS,
  MobileNumber,
  normalizeForDisplay,
  toLatinDigits,
} from '../../../domain';
import { IsJalaliDateConstraint } from '../../patients/dto/patient.dto';

const text = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? normalizeForDisplay(value) : value;
/** An hour typed on a Persian keyboard is the same hour. */
const clock = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? toLatinDigits(value.trim()) : value;
/** Any of the ways a mobile is written, stored as `09…`; anything else is left for `Matches` to refuse. */
const mobile = ({ value }: { value: unknown }): unknown => {
  if (value === '' || value === undefined || value === null) return null;
  if (typeof value !== 'string') return value;
  const latin = toLatinDigits(normalizeForDisplay(value));
  return MobileNumber.tryCreate(latin)?.value ?? latin;
};

/** Longest visit the book takes: a long surgery, ten hours. */
export const MAX_APPOINTMENT_MINUTES = 600;
/** The finest step the book is kept in. */
export const MIN_APPOINTMENT_MINUTES = 5;
/** A range the schedule asks for at once: six weeks, a month view's grid. */
export const MAX_RANGE_DAYS = 42;

/** The book for a range of days. */
export class QueryAppointmentsDto {
  @ApiProperty({ example: '1405/09/22', description: 'First day, Jalali' })
  @Validate(IsJalaliDateConstraint)
  @IsString()
  @IsNotEmpty()
  from!: string;

  @ApiProperty({ example: '1405/09/28', description: 'Last day, Jalali' })
  @Validate(IsJalaliDateConstraint)
  @IsString()
  @IsNotEmpty()
  to!: string;
}

export class CreateAppointmentDto {
  @ApiPropertyOptional({
    description: 'The patient’s file, when they have one',
  })
  @IsUUID()
  @IsOptional()
  patientId?: string | null;

  @ApiPropertyOptional({
    description:
      'The name as booked; taken from the file, or the lab case or follow-up, when left out',
  })
  @Transform(text)
  @ValidateIf(
    (o: CreateAppointmentDto) =>
      !!o.recordedName || !(o.patientId || o.labCaseId || o.surgeryId),
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  recordedName?: string;

  @ApiPropertyOptional({ example: '09121234567' })
  @Transform(mobile)
  @Matches(/^09\d{9}$/)
  @IsOptional()
  mobile?: string | null;

  @ApiProperty({ example: '1405/09/25', description: 'Jalali day' })
  @Validate(IsJalaliDateConstraint)
  @IsString()
  @IsNotEmpty()
  day!: string;

  @ApiProperty({
    example: '10:30',
    description: 'The hour on the clinic’s clock',
  })
  @Transform(clock)
  @IsString()
  @Matches(/^([01]?\d|2[0-3]):[0-5]\d$/)
  time!: string;

  @ApiProperty({ example: 30 })
  @IsInt()
  @Min(MIN_APPOINTMENT_MINUTES)
  @Max(MAX_APPOINTMENT_MINUTES)
  minutes!: number;

  @ApiPropertyOptional({ example: 'جرم‌گیری' })
  @Transform(text)
  @IsString()
  @MaxLength(200)
  @IsOptional()
  reason?: string;

  @ApiPropertyOptional({ description: 'The lab work to fit at this visit' })
  @IsUUID()
  @IsOptional()
  labCaseId?: string | null;

  @ApiPropertyOptional({ description: 'The surgery follow-up this visit is' })
  @IsUUID()
  @IsOptional()
  surgeryId?: string | null;

  @ApiPropertyOptional({ description: 'The dentist the visit is with' })
  @IsUUID()
  @IsOptional()
  dentistId?: string | null;
}

/** A change to a booking: another day or hour, length, reason or who. */
export class UpdateAppointmentDto extends PartialType(CreateAppointmentDto) {
  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

/** The patient came, did not come, or the booking is off — or, as an undo, booked again. */
export class AppointmentStatusDto {
  @ApiProperty({ enum: AppointmentStatus })
  @IsEnum(AppointmentStatus)
  status!: AppointmentStatus;

  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

/** Taking back a booking just made, as if it never was. */
export class RemoveAppointmentDto {
  @ApiProperty()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? Number(value) : value,
  )
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

/** Work done at a visit the patient came to. */
export class AddVisitTreatmentDto {
  @ApiProperty()
  @IsUUID()
  treatmentTypeId!: string;

  /** The teeth, as FDI numbers; none for work on the whole mouth. */
  @ApiPropertyOptional({ type: [Number], example: [11, 21] })
  @IsArray()
  @ArrayMaxSize(LAB_TOOTH_NUMBERS.length)
  @ArrayUnique()
  @IsIn(LAB_TOOTH_NUMBERS, { each: true })
  @IsOptional()
  teethFdi?: number[];

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  dentistId?: string | null;
}
