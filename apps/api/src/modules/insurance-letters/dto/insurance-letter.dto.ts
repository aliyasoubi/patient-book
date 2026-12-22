import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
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
import {
  IsJalaliDateConstraint,
  IsNationalIdConstraint,
} from '../../patients/dto/patient.dto';
import {
  INSURANCE_LETTER_KINDS,
  MAX_INSURANCE_LETTER_LINES,
  type InsuranceLetterKind,
} from '../insurance-letter-line';

/** Folded for display; anything not text is left for `IsString` to refuse. */
const text = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? normalizeForDisplay(value) : value;
const clean = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? normalizeForDisplay(value) || null : value;
const digits = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? toLatinDigits(normalizeForDisplay(value)) : value;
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
const titles = ({ value }: { value: unknown }): unknown =>
  Array.isArray(value)
    ? (value as unknown[]).map((v) =>
        typeof v === 'string' ? normalizeForDisplay(v) : v,
      )
    : value;

/** Ten digits of rials is already far past any service the clinic prices. */
const MAX_AMOUNT = 9_999_999_999;

/** Past this a letter on A5 has no room left between header and footer. */
const MAX_MARGIN_MM = 80;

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
  @Transform(titles)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(60, { each: true })
  categories!: string[];

  /** Left out: an invoice on a new draft, unchanged on one being edited. */
  @ApiPropertyOptional({ enum: INSURANCE_LETTER_KINDS })
  @IsIn(INSURANCE_LETTER_KINDS)
  @IsOptional()
  kind?: InsuranceLetterKind;

  /** Services listed on a new letter from the start; left out, as `kind`. */
  @ApiPropertyOptional({ type: [String], example: ['اندو تخصصی', 'روکش'] })
  @Transform(titles)
  @IsArray()
  @ArrayMaxSize(MAX_INSURANCE_LETTER_LINES)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(160, { each: true })
  @IsOptional()
  services?: string[];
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

  /**
   * Asked for at the desk when the patient's file has none, and printed on
   * this letter only. The file's own always wins.
   */
  @ApiPropertyOptional({ example: '0078980501', nullable: true })
  @Transform(digitsOrNull)
  @Validate(IsNationalIdConstraint)
  @IsOptional()
  nationalId?: string | null;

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

/** The clinic's letterhead, saved whole. */
export class UpdateLetterheadDto {
  @ApiProperty({ example: 'دکتر …' })
  @Transform(text)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name!: string;

  @ApiProperty({ example: 'جراح و دندانپزشک' })
  @Transform(text)
  @IsString()
  @MaxLength(120)
  title!: string;

  @ApiProperty({ example: '12345' })
  @Transform(digits)
  @IsString()
  @MaxLength(20)
  licenseNo!: string;

  @ApiProperty({ example: '021-12345678' })
  @Transform(digits)
  @IsString()
  @MaxLength(80)
  phone!: string;

  @ApiProperty()
  @Transform(text)
  @IsString()
  @MaxLength(200)
  address!: string;

  /** Room for pre-printed paper's own header, in millimetres. */
  @ApiProperty({ example: 48 })
  @IsInt()
  @Min(0)
  @Max(MAX_MARGIN_MM)
  topMm!: number;

  @ApiProperty({ example: 26 })
  @IsInt()
  @Min(0)
  @Max(MAX_MARGIN_MM)
  bottomMm!: number;

  /** The same two on A5 on its side; left as they are when not sent. */
  @ApiPropertyOptional({ example: 32 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_MARGIN_MM)
  landscapeTopMm?: number;

  @ApiPropertyOptional({ example: 16 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_MARGIN_MM)
  landscapeBottomMm?: number;

  /** The letterhead's `version` as the form loaded it. */
  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}
