import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidateNested,
} from 'class-validator';

import { normalizeForDisplay, toLatinDigits } from '../../../domain';
import { IsJalaliDateConstraint } from '../../patients/dto/patient.dto';
import { MAX_INSURANCE_LETTER_LINES } from '../insurance-letter-line';

/** Folded for display; anything not text is left for `IsString` to refuse. */
const text = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? normalizeForDisplay(value) : value;
const clean = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? normalizeForDisplay(value) || null : value;
/** Tooth numbers and dates are stored in ASCII digits, as every identifier is. */
const digitsOrNull = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string'
    ? toLatinDigits(normalizeForDisplay(value)) || null
    : value;
/**
 * The letter's paragraph keeps the marks formal Persian writes — the «ً» of
 * «احتراماً», the «ٔ» of «هزینهٔ» — which `normalizeForDisplay` strips; only
 * Arabic letters, spaces and line breaks fold, so it prints as one paragraph.
 */
const paragraph = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string'
    ? value
        .normalize('NFC')
        .replace(/[يىے]/g, 'ی')
        .replace(/[كڪ]/g, 'ک')
        .replace(/\s+/g, ' ')
        .trim()
    : value;
const headings = ({ value }: { value: unknown }): unknown =>
  Array.isArray(value)
    ? (value as unknown[]).map((v) =>
        typeof v === 'string' ? normalizeForDisplay(v) : v,
      )
    : value;

/** Ten digits of rials is already far past any service the clinic prices. */
const MAX_AMOUNT = 9_999_999_999;

/** What an insurance letter draft is made of. */
export class InsuranceLetterTemplateDto {
  @ApiProperty({ example: 'صورتحساب خدمات درمانی' })
  @Transform(text)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  title!: string;

  @ApiProperty({ example: 'احتراماً، بدین‌وسیله گواهی می‌شود …' })
  @Transform(paragraph)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  body!: string;

  /** Tariff headings the services are picked from. */
  @ApiProperty({ type: [String], example: ['عمومی', 'جراحی'] })
  @Transform(headings)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(60, { each: true })
  categories!: string[];
}

export class UpdateInsuranceLetterTemplateDto extends InsuranceLetterTemplateDto {
  /** The draft's `version` as the form loaded it. */
  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

export class InsuranceLetterLineDto {
  @ApiProperty({ example: 'درمان ریشه' })
  @Transform(text)
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  service!: string;

  @ApiPropertyOptional({ example: '36', nullable: true })
  @Transform(digitsOrNull)
  @IsString()
  @MaxLength(20)
  @IsOptional()
  tooth?: string | null;

  @ApiProperty({ example: 150_000_000 })
  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  amount!: number;
}

/** An insurance letter as it is printed for a patient. */
export class IssueInsuranceLetterDto {
  @ApiProperty({ example: 'صورتحساب خدمات درمانی' })
  @Transform(text)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  title!: string;

  @ApiPropertyOptional({ example: 'بیمه دی', nullable: true })
  @Transform(clean)
  @IsString()
  @MaxLength(80)
  @IsOptional()
  insurer?: string | null;

  /** The day the work was done and paid; Jalali. */
  @ApiPropertyOptional({ example: '1405/09/20', nullable: true })
  @Transform(digitsOrNull)
  @IsString()
  @Validate(IsJalaliDateConstraint)
  @IsOptional()
  serviceDate?: string | null;

  @ApiProperty()
  @Transform(paragraph)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  body!: string;

  @ApiProperty({ type: [InsuranceLetterLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_INSURANCE_LETTER_LINES)
  @ValidateNested({ each: true })
  @Type(() => InsuranceLetterLineDto)
  lines!: InsuranceLetterLineDto[];
}
