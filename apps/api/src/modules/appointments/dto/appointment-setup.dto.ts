import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import { normalizeForDisplay } from '../../../domain';

export const MAX_UNITS = 20;

export class UpdateAppointmentSettingsDto {
  @ApiProperty({
    example: 3,
    description: 'Dental units: how many visits can run at the same time',
  })
  @IsInt()
  @Min(1)
  @Max(MAX_UNITS)
  units!: number;
}

export class CreateDentistDto {
  @ApiProperty({ example: 'دکتر نمونه' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeForDisplay(value) : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;
}

export class UpdateDentistDto extends PartialType(CreateDentistDto) {
  @ApiPropertyOptional({ description: 'Offer the dentist for new visits' })
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}
