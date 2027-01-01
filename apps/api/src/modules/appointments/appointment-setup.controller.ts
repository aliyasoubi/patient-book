import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';

import {
  APPOINTMENT_SETTINGS_ID,
  AppointmentSettings,
} from './appointment-settings.entity';
import { Dentist } from './dentist.entity';
import {
  CreateDentistDto,
  UpdateAppointmentSettingsDto,
  UpdateDentistDto,
} from './dto/appointment-setup.dto';
import { Roles } from '../../presentation/http/decorators/roles.decorator';
import { CurrentUser } from '../../presentation/http/decorators/current-user.decorator';
import { AuditService } from '../../application/services/audit.service';
import { AppException } from '../../application/errors/app.exception';
import { ErrorCode, searchKey, UserRole } from '../../domain';

/** Kept by whoever keeps the book, as the lab board's staff keep its labs. */
const STAFF = [UserRole.Admin, UserRole.Dentist, UserRole.Receptionist];

export interface AppointmentSetup {
  units: number;
  dentists: Pick<Dentist, 'id' | 'name' | 'isActive'>[];
}

/**
 * What the book is kept by: how many dental units the clinic has, and the
 * dentists visits are booked with. Every write answers with the whole of it.
 */
@ApiTags('appointments')
@Controller('appointment-setup')
export class AppointmentSetupController {
  constructor(
    @InjectRepository(Dentist) private readonly dentists: Repository<Dentist>,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'The units, and every dentist, active and not' })
  setup(): Promise<AppointmentSetup> {
    return this.read(this.dentists.manager);
  }

  @Patch()
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Set how many dental units the clinic has' })
  update(
    @Body() { units }: UpdateAppointmentSettingsDto,
    @CurrentUser('id') userId: string,
  ): Promise<AppointmentSetup> {
    return this.dentists.manager.transaction(async (manager) => {
      await manager
        .getRepository(AppointmentSettings)
        .save({ id: APPOINTMENT_SETTINGS_ID, units });
      await this.audit.recordRequired(
        {
          userId,
          action: 'update',
          entity: 'appointment_settings',
          entityId: String(APPOINTMENT_SETTINGS_ID),
          changes: { units },
        },
        manager,
      );
      return this.read(manager);
    });
  }

  @Post('dentists')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Add a dentist' })
  create(
    @Body() { name }: CreateDentistDto,
    @CurrentUser('id') userId: string,
  ): Promise<AppointmentSetup> {
    return this.dentists.manager.transaction(async (manager) => {
      const repo = manager.getRepository(Dentist);
      const normalizedName = await this.freeName(repo, name);
      const saved = await repo.save(repo.create({ name, normalizedName }));
      await this.audit.recordRequired(
        {
          userId,
          action: 'create',
          entity: 'dentist',
          entityId: saved.id,
          changes: { name },
        },
        manager,
      );
      return this.read(manager);
    });
  }

  @Patch('dentists/:id')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Rename a dentist, or stop offering them' })
  updateDentist(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDentistDto,
    @CurrentUser('id') userId: string,
  ): Promise<AppointmentSetup> {
    return this.dentists.manager.transaction(async (manager) => {
      const repo = manager.getRepository(Dentist);
      const dentist = await repo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!dentist) {
        throw AppException.notFound(ErrorCode.NotFound, { entity: 'dentist' });
      }
      if (dto.name !== undefined) {
        dentist.normalizedName = await this.freeName(repo, dto.name, id);
        dentist.name = dto.name;
      }
      if (dto.isActive !== undefined) dentist.isActive = dto.isActive;
      await repo.save(dentist);
      await this.audit.recordRequired(
        {
          userId,
          action: 'update',
          entity: 'dentist',
          entityId: id,
          changes: { ...dto },
        },
        manager,
      );
      return this.read(manager);
    });
  }

  private async read(manager: EntityManager): Promise<AppointmentSetup> {
    const [settings, dentists] = await Promise.all([
      manager
        .getRepository(AppointmentSettings)
        .findOneByOrFail({ id: APPOINTMENT_SETTINGS_ID }),
      manager.getRepository(Dentist).find({
        select: { id: true, name: true, isActive: true },
        // A dentist's colour in the web app goes by their place here: new ones must come last.
        order: { createdAt: 'ASC', name: 'ASC' },
      }),
    ]);
    return { units: settings.units, dentists };
  }

  /** The folded name, unless another dentist already has it. */
  private async freeName(
    repo: Repository<Dentist>,
    name: string,
    own?: string,
  ): Promise<string> {
    const normalizedName = searchKey(name);
    const taken = await repo.findOne({ where: { normalizedName } });
    if (taken && taken.id !== own) {
      throw AppException.conflict(ErrorCode.DentistNameTaken, { name });
    }
    return normalizedName;
  }
}
