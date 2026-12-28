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
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { AppointmentsService } from './appointments.service';
import {
  AddVisitTreatmentDto,
  AppointmentStatusDto,
  CreateAppointmentDto,
  QueryAppointmentsDto,
  RemoveAppointmentDto,
  UpdateAppointmentDto,
} from './dto/appointment.dto';
import { Roles } from '../../presentation/http/decorators/roles.decorator';
import { CurrentUser } from '../../presentation/http/decorators/current-user.decorator';
import { UserRole } from '../../domain';

/** Booking is front-desk work: every role but the read-only viewer keeps the book. */
const STAFF = [UserRole.Admin, UserRole.Dentist, UserRole.Receptionist];

@ApiTags('appointments')
@Controller('appointments')
export class AppointmentsController {
  constructor(private readonly appointments: AppointmentsService) {}

  @Get()
  @ApiOperation({
    summary: 'The book for a range of days, with day-only bookings beside it',
  })
  range(@Query() query: QueryAppointmentsDto) {
    return this.appointments.range(query);
  }

  @Get('patients/:patientId')
  @ApiOperation({ summary: 'One patient’s appointments, latest first' })
  forPatient(@Param('patientId', ParseUUIDPipe) patientId: string) {
    return this.appointments.forPatient(patientId);
  }

  @Get('patients/:patientId/links')
  @ApiOperation({
    summary: 'Lab work and follow-ups a booking for this patient could be for',
  })
  links(@Param('patientId', ParseUUIDPipe) patientId: string) {
    return this.appointments.links(patientId);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.appointments.findOne(id);
  }

  @Post()
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Book an appointment' })
  create(@Body() dto: CreateAppointmentDto, @CurrentUser('id') userId: string) {
    return this.appointments.create(dto, userId);
  }

  @Patch(':id')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Move or change a booking' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAppointmentDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.appointments.update(id, dto, userId);
  }

  @Post(':id/status')
  @HttpCode(200)
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Arrived, missed, cancelled — or booked again' })
  setStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AppointmentStatusDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.appointments.setStatus(id, dto, userId);
  }

  @Post(':id/treatments')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Record work done at a visit; returns the visit' })
  addTreatment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddVisitTreatmentDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.appointments.addTreatment(id, dto, userId);
  }

  @Delete(':id/treatments/:treatmentId')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Take back recorded work; returns the visit' })
  removeTreatment(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('treatmentId', ParseUUIDPipe) treatmentId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.appointments.removeTreatment(id, treatmentId, userId);
  }

  @Delete(':id')
  @HttpCode(204)
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Take back a booking just made (undo)' })
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: RemoveAppointmentDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.appointments.remove(id, query.expectedVersion, userId);
  }
}
