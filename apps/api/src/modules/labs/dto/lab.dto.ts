import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidateIf,
  ValidateNested,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

import { PaginationDto } from '../../../presentation/http/dto/pagination.dto';
import {
  IMPLANT_BRAND_NAMES,
  LAB_TOOTH_NUMBERS,
  LabJaw,
  LabTripKind,
  LabWorkType,
  TOOTH_WORK_TYPES,
  normalizeForDisplay,
} from '../../../domain';
import { IsJalaliDateConstraint } from '../../patients/dto/patient.dto';

const toBool = ({ value }: { value: unknown }): boolean | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  return value === true || value === 'true' || value === '1';
};
const clean = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? normalizeForDisplay(value) || null : value;

/** A lab's turnaround as the form offers it: days, up to three months. */
const MAX_WAIT_DAYS = 90;

// -- Labs ------------------------------------------------------------------

export class CreateLabDto {
  @ApiProperty({ example: 'فرهنگ' })
  @Transform(({ value }) => normalizeForDisplay(String(value ?? '')))
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name!: string;
}

export class UpdateLabDto extends PartialType(CreateLabDto) {
  @ApiPropertyOptional({ description: 'Offer the lab for new cases' })
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

// -- Lab cases ---------------------------------------------------------------

/** One tooth of a case and the work it gets, as the chart marks it. */
export class ToothWorkDto {
  /** FDI number, `16` being the upper right first molar. */
  @ApiProperty({ example: 16 })
  @IsIn(LAB_TOOTH_NUMBERS)
  tooth!: number;

  @ApiProperty({ enum: TOOTH_WORK_TYPES })
  @IsIn(TOOTH_WORK_TYPES)
  workType!: LabWorkType;
}

/**
 * The work is named one way: tooth by tooth on the chart, or once in
 * `workTypes`. Both at once could disagree, so they are refused together.
 */
@ValidatorConstraint({ name: 'workNamedOnce', async: false })
class WorkNamedOnceConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments): boolean {
    const named = (args.object as { workTypes?: unknown[] | null }).workTypes;
    return !(Array.isArray(value) && value.length && named?.length);
  }
  defaultMessage(): string {
    return 'Name the work tooth by tooth or in workTypes, not both';
  }
}

const hasToothWork = (o: { toothWork?: unknown[] | null }): boolean =>
  !!o.toothWork?.length;

/** What narrows the board; it is never paged — active work is always all shown. */
export class LabBoardQueryDto {
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(120)
  @IsOptional()
  q?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  labId?: string;
}

/** Every case, newest first: one patient's lab work, or the archive. */
export class QueryLabCasesDto extends PaginationDto {
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(120)
  @IsOptional()
  q?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  patientId?: string;

  @ApiPropertyOptional({ description: 'Only archived cases' })
  @Transform(toBool)
  @IsBoolean()
  @IsOptional()
  archivedOnly?: boolean;
}

export class CreateLabCaseDto {
  @ApiPropertyOptional({ description: 'Patient file the case belongs to' })
  @IsUUID()
  @IsOptional()
  patientId?: string | null;

  @ApiProperty()
  @Transform(clean)
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  recordedName!: string;

  @ApiProperty()
  @IsUUID()
  labId!: string;

  /**
   * Per-tooth work, tooth by tooth: one case can hold a jaw's crowns,
   * laminates and implant crowns together. The case's `workTypes` and
   * `teethFdi` are read off it.
   */
  @ApiPropertyOptional({
    type: [ToothWorkDto],
    example: [
      { tooth: 11, workType: 'laminate' },
      { tooth: 16, workType: 'implant_crown' },
    ],
  })
  @IsArray()
  @ArrayMaxSize(LAB_TOOTH_NUMBERS.length)
  @ArrayUnique((w: ToothWorkDto) => w?.tooth)
  @ValidateNested({ each: true })
  @Type(() => ToothWorkDto)
  @Validate(WorkNamedOnceConstraint)
  @IsOptional()
  toothWork?: ToothWorkDto[];

  /**
   * Work named once instead of tooth by tooth: per-jaw work (a night guard,
   * SX), or per-tooth work whose teeth are not picked. Required unless
   * `toothWork` names teeth. Naming per-tooth work here on a case that has
   * teeth gives every one of them that work.
   */
  @ApiPropertyOptional({
    enum: LabWorkType,
    isArray: true,
    minItems: 1,
    maxItems: 1,
  })
  @ValidateIf((o: CreateLabCaseDto) => !hasToothWork(o))
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1)
  @IsEnum(LabWorkType, { each: true })
  workTypes?: LabWorkType[];

  /** For per-jaw work (a night guard, SX), instead of tooth numbers. */
  @ApiPropertyOptional({ enum: LabJaw })
  @IsEnum(LabJaw)
  @IsOptional()
  jaw?: LabJaw | null;

  @ApiPropertyOptional({ enum: IMPLANT_BRAND_NAMES })
  @IsIn(IMPLANT_BRAND_NAMES)
  @IsOptional()
  implantBrand?: string | null;

  @ApiPropertyOptional({ minimum: 0, maximum: 32 })
  @IsInt()
  @Min(0)
  @Max(32)
  @IsOptional()
  impressionCount?: number | null;

  @ApiPropertyOptional({ minimum: 0, maximum: 32 })
  @IsInt()
  @Min(0)
  @Max(32)
  @IsOptional()
  analogCount?: number | null;

  @ApiPropertyOptional()
  @Transform(clean)
  @IsString()
  @MaxLength(2000)
  @IsOptional()
  notes?: string | null;

  // The first trip, which a case is opened with: it exists because something
  // was sent. On an edit these correct the latest trip instead.

  @ApiProperty({ enum: LabTripKind })
  @IsEnum(LabTripKind)
  tripKind!: LabTripKind;

  @ApiProperty({ example: '1405/07/07' })
  @Validate(IsJalaliDateConstraint)
  @IsString()
  sentAt!: string;

  @ApiProperty({ minimum: 1, maximum: MAX_WAIT_DAYS, example: 7 })
  @IsInt()
  @Min(1)
  @Max(MAX_WAIT_DAYS)
  waitDays!: number;

  @ApiPropertyOptional()
  @Transform(clean)
  @IsString()
  @MaxLength(300)
  @IsOptional()
  tripNote?: string | null;
}

export class UpdateLabCaseDto extends PartialType(CreateLabCaseDto) {
  /**
   * The case's `version` as the form loaded it. Moves bump it too, so a
   * correction to "the latest trip" cannot land on a trip sent since.
   */
  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

/** Back from the lab, or fitted for the patient: on the day given, today if none. */
export class LabCaseDateDto {
  @ApiPropertyOptional({ example: '1405/07/09' })
  @Validate(IsJalaliDateConstraint)
  @IsString()
  @IsOptional()
  date?: string;
}

/** The patient is booked to have the work fitted on this day. */
export class BookLabCaseDto {
  @ApiProperty({ example: '1405/07/24' })
  @Validate(IsJalaliDateConstraint)
  @IsString()
  date!: string;

  /**
   * Sent by an undo of a changed day, which books the old day again: refused
   * if the case has moved since, so it cannot overwrite a newer booking.
   */
  @ApiPropertyOptional()
  @IsInt()
  @Min(1)
  @IsOptional()
  expectedVersion?: number;
}

/** Back from the lab, and whether the implant parts came back with the work. */
export class ReceiveLabCaseDto extends LabCaseDateDto {
  @ApiPropertyOptional({
    description:
      'The impression copings and analogs came back with the work; omitted or false leaves them owed',
  })
  @IsBoolean()
  @IsOptional()
  partsReturned?: boolean;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_WAIT_DAYS,
    description:
      'With partsReturned false: days the lab has to send the parts, counted from the receipt',
  })
  @IsInt()
  @Min(1)
  @Max(MAX_WAIT_DAYS)
  @IsOptional()
  partsWaitDays?: number;
}

/** Back to the lab, for the reason given. */
export class SendLabCaseDto {
  @ApiProperty({ enum: LabTripKind })
  @IsEnum(LabTripKind)
  kind!: LabTripKind;

  @ApiPropertyOptional({
    example: '1405/07/09',
    description: 'Today if omitted',
  })
  @Validate(IsJalaliDateConstraint)
  @IsString()
  @IsOptional()
  sentAt?: string;

  @ApiProperty({ minimum: 1, maximum: MAX_WAIT_DAYS, example: 7 })
  @IsInt()
  @Min(1)
  @Max(MAX_WAIT_DAYS)
  waitDays!: number;

  @ApiPropertyOptional()
  @Transform(clean)
  @IsString()
  @MaxLength(300)
  @IsOptional()
  note?: string | null;
}

/**
 * Take back the last move. Unlike the moves themselves it names the version
 * it was offered on: two undos from the same card must not undo twice.
 */
export class UndoLabCaseDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

export class PartsReturnedDto {
  @ApiProperty({ description: 'false reopens: the parts are still at the lab' })
  @IsBoolean()
  returned!: boolean;
}
