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

import { PrescriptionsService } from './prescriptions.service';
import {
  PrescriptionBodyDto,
  UpdatePrescriptionTemplateDto,
} from './dto/prescription.dto';
import { Roles } from '../../presentation/http/decorators/roles.decorator';
import { CurrentUser } from '../../presentation/http/decorators/current-user.decorator';
import { UserRole } from '../../domain';

/** What goes on a prescription is the dentist's to decide, like the clinical notes. */
const CLINICAL = [UserRole.Admin, UserRole.Dentist];
/** Printing one is front-desk work too. */
const STAFF = [UserRole.Admin, UserRole.Dentist, UserRole.Receptionist];

@ApiTags('prescriptions')
@Controller('prescriptions')
export class PrescriptionsController {
  constructor(private readonly prescriptions: PrescriptionsService) {}

  @Get('templates')
  @ApiOperation({ summary: 'The ready-made prescriptions' })
  listTemplates() {
    return this.prescriptions.listTemplates();
  }

  @Post('templates')
  @Roles(...CLINICAL)
  @ApiOperation({ summary: 'Add a ready-made prescription' })
  createTemplate(
    @Body() dto: PrescriptionBodyDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.prescriptions.createTemplate(dto, userId);
  }

  @Patch('templates/:id')
  @Roles(...CLINICAL)
  @ApiOperation({ summary: 'Change a ready-made prescription' })
  updateTemplate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePrescriptionTemplateDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.prescriptions.updateTemplate(id, dto, userId);
  }

  @Delete('templates/:id')
  @HttpCode(204)
  @Roles(...CLINICAL)
  @ApiOperation({ summary: 'Remove a ready-made prescription' })
  removeTemplate(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.prescriptions.removeTemplate(id, userId);
  }

  @Get('patients/:patientId')
  @ApiOperation({ summary: 'The prescriptions printed for a patient' })
  listForPatient(@Param('patientId', ParseUUIDPipe) patientId: string) {
    return this.prescriptions.listForPatient(patientId);
  }

  @Post('patients/:patientId')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Record a prescription as it is printed' })
  issue(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Body() dto: PrescriptionBodyDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.prescriptions.issue(patientId, dto, userId);
  }
}
