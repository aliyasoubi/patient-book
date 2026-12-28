import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { join } from 'node:path';

import configuration from './config/configuration';
import { DatabaseModule } from './database/database.module';
import { ApplicationModule } from './application/application.module';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { PatientsModule } from './modules/patients/patients.module';
import { TreatmentsModule } from './modules/treatments/treatments.module';
import { ImplantsModule } from './modules/implants/implants.module';
import { OrthoModule } from './modules/ortho/ortho.module';
import { SurgeryModule } from './modules/surgery/surgery.module';
import { LabsModule } from './modules/labs/labs.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { StatsModule } from './modules/stats/stats.module';
import { TariffsModule } from './modules/tariffs/tariffs.module';
import { InsuranceLettersModule } from './modules/insurance-letters/insurance-letters.module';
import { AppointmentsModule } from './modules/appointments/appointments.module';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard';
import { RolesGuard } from './modules/auth/guards/roles.guard';
import { PasswordChangeGuard } from './modules/auth/guards/password-change.guard';
import { AllExceptionsFilter } from './presentation/http/filters/all-exceptions.filter';
import { HealthController } from './presentation/http/health.controller';
import { AppVersionInterceptor } from './presentation/http/app-version.interceptor';
import { SmsModule } from './modules/sms/sms.module';
import { THROTTLERS } from './presentation/http/sign-in-limit';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      envFilePath: [join(__dirname, '../../../.env'), '.env'],
    }),
    ThrottlerModule.forRoot(THROTTLERS),
    DatabaseModule,
    ApplicationModule,
    AuthModule,
    UsersModule,
    PatientsModule,
    TreatmentsModule,
    ImplantsModule,
    OrthoModule,
    SurgeryModule,
    LabsModule,
    InventoryModule,
    StatsModule,
    TariffsModule,
    InsuranceLettersModule,
    AppointmentsModule,
    SmsModule,
  ],
  controllers: [HealthController],
  providers: [
    // Order matters: authenticate, then authorise, then rate-limit.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PasswordChangeGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: AppVersionInterceptor },
  ],
})
export class AppModule {}
