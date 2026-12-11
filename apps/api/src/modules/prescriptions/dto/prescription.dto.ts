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
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { normalizeForDisplay, toLatinDigits } from '../../../domain';
import { MAX_PRESCRIPTION_LINES } from '../prescription-line';

/** Folded for display; anything not text is left for `IsString` to refuse. */
const text = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? normalizeForDisplay(value) : value;
const clean = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? normalizeForDisplay(value) || null : value;
/**
 * The Latin side of a line prints in a Latin font: «500mg», not «۵۰۰mg», so
 * digits typed on a Persian keyboard are stored as ASCII.
 */
const latin = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? toLatinDigits(normalizeForDisplay(value)) : value;
const latinOrNull = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string'
    ? toLatinDigits(normalizeForDisplay(value)) || null
    : value;

export class PrescriptionLineDto {
  @ApiProperty({ example: 'Cap. Amoxicillin 500mg' })
  @Transform(latin)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  drug!: string;

  /** «20» prints as «#20»; words print as they are. */
  @ApiPropertyOptional({ example: '20', nullable: true })
  @Transform(latinOrNull)
  @IsString()
  @MaxLength(30)
  @IsOptional()
  quantity?: string | null;

  @ApiPropertyOptional({ example: 'هر 8 ساعت', nullable: true })
  @Transform(clean)
  @IsString()
  @MaxLength(200)
  @IsOptional()
  instruction?: string | null;
}

/** What a prescription is made of, ready-made or printed. */
export class PrescriptionBodyDto {
  @ApiProperty({ example: 'درمان ریشه' })
  @Transform(text)
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  title!: string;

  @ApiProperty({ type: [PrescriptionLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PRESCRIPTION_LINES)
  @ValidateNested({ each: true })
  @Type(() => PrescriptionLineDto)
  lines!: PrescriptionLineDto[];
}

export class UpdatePrescriptionTemplateDto extends PrescriptionBodyDto {
  /** The prescription's `version` as the form loaded it. */
  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}
