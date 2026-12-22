import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AppointmentSettings } from './appointment-settings.entity';
import { AppointmentSetupController } from './appointment-setup.controller';
import { Appointment } from './appointment.entity';
import { AppointmentsController } from './appointments.controller';
import { AppointmentsService } from './appointments.service';
import { Dentist } from './dentist.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([Appointment, AppointmentSettings, Dentist]),
  ],
  controllers: [AppointmentsController, AppointmentSetupController],
  providers: [AppointmentsService],
})
export class AppointmentsModule {}
