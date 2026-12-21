import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ClinicLetterhead } from './clinic-letterhead.entity';
import { InsuranceLetterTemplate } from './insurance-letter-template.entity';
import { PatientInsuranceLetter } from './patient-insurance-letter.entity';
import { InsuranceLettersController } from './insurance-letters.controller';
import { InsuranceLettersService } from './insurance-letters.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ClinicLetterhead,
      InsuranceLetterTemplate,
      PatientInsuranceLetter,
    ]),
  ],
  controllers: [InsuranceLettersController],
  providers: [InsuranceLettersService],
})
export class InsuranceLettersModule {}
