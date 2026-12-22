import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { InsuranceLettersService } from './insurance-letters.service';
import {
  InsuranceLetterTemplateDto,
  IssueInsuranceLetterDto,
  UpdateInsuranceLetterTemplateDto,
  UpdateLetterheadDto,
} from './dto/insurance-letter.dto';
import { Roles } from '../../presentation/http/decorators/roles.decorator';
import { CurrentUser } from '../../presentation/http/decorators/current-user.decorator';
import { UserRole } from '../../domain';

/** A draft says «it is certified that…» in the dentist's name: theirs to word. */
const CLINICAL = [UserRole.Admin, UserRole.Dentist];
/** Issuing one when a patient asks is front-desk work. */
const STAFF = [UserRole.Admin, UserRole.Dentist, UserRole.Receptionist];

@ApiTags('insurance-letters')
@Controller('insurance-letters')
export class InsuranceLettersController {
  constructor(private readonly letters: InsuranceLettersService) {}

  @Get('templates')
  @ApiOperation({ summary: 'The insurance letter drafts' })
  listTemplates() {
    return this.letters.listTemplates();
  }

  @Post('templates')
  @Roles(...CLINICAL)
  @ApiOperation({ summary: 'Add an insurance letter draft' })
  createTemplate(
    @Body() dto: InsuranceLetterTemplateDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.letters.createTemplate(dto, userId);
  }

  @Patch('templates/:id')
  @Roles(...CLINICAL)
  @ApiOperation({ summary: 'Change an insurance letter draft' })
  updateTemplate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateInsuranceLetterTemplateDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.letters.updateTemplate(id, dto, userId);
  }

  @Delete('templates/:id')
  @HttpCode(204)
  @Roles(...CLINICAL)
  @ApiOperation({ summary: 'Remove an insurance letter draft' })
  removeTemplate(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.letters.removeTemplate(id, userId);
  }

  @Get('letterhead')
  @ApiOperation({ summary: "The clinic's letterhead" })
  letterhead() {
    return this.letters.letterhead();
  }

  @Patch('letterhead')
  @Roles(...CLINICAL)
  @ApiOperation({ summary: "Change the clinic's letterhead" })
  updateLetterhead(
    @Body() dto: UpdateLetterheadDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.letters.updateLetterhead(dto, userId);
  }

  @Get('issued/:id')
  @ApiOperation({ summary: 'One issued insurance letter, to print again' })
  findIssued(@Param('id', ParseUUIDPipe) id: string) {
    return this.letters.findIssued(id);
  }

  @Get('patients/:patientId')
  @ApiOperation({ summary: 'The insurance letters issued for a patient' })
  listForPatient(@Param('patientId', ParseUUIDPipe) patientId: string) {
    return this.letters.listForPatient(patientId);
  }

  @Post('patients/:patientId')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Record an insurance letter as it is printed' })
  issue(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Body() dto: IssueInsuranceLetterDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.letters.issue(patientId, dto, userId);
  }
}
