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
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import {
  QueryRecallsDto,
  QueryRemindersDto,
  SendRecallsDto,
  SendRemindersDto,
  SmsOptOutDto,
  SmsSettingsDto,
  SmsTemplateDto,
} from './dto/sms.dto';
import { SmsService } from './sms.service';
import { UserRole } from '../../domain';
import { CurrentUser } from '../../presentation/http/decorators/current-user.decorator';
import { Roles } from '../../presentation/http/decorators/roles.decorator';

const STAFF = [UserRole.Admin, UserRole.Dentist, UserRole.Receptionist];

/** Text messages to patients. Reading too is for staff: a viewer has no one to message. */
@ApiTags('sms')
@Controller('sms')
@Roles(...STAFF)
export class SmsController {
  constructor(private readonly sms: SmsService) {}

  @Get('setup')
  @ApiOperation({ summary: 'The provider, without its token, and the wording' })
  setup() {
    return this.sms.setup();
  }

  @Put('settings')
  @Roles(UserRole.Admin)
  @ApiOperation({ summary: 'Connect a provider; the token is checked first' })
  saveSettings(@Body() dto: SmsSettingsDto, @CurrentUser('id') userId: string) {
    return this.sms.saveSettings(dto, userId);
  }

  @Patch('templates/:id')
  @Roles(UserRole.Admin, UserRole.Dentist)
  @ApiOperation({ summary: 'Change a message’s wording' })
  saveTemplate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SmsTemplateDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.sms.saveTemplate(id, dto.body, userId);
  }

  @Get('reminders')
  @ApiOperation({ summary: 'A day’s booked visits, and who was reminded' })
  reminders(@Query() query: QueryRemindersDto) {
    return this.sms.reminders(query.inDays);
  }

  @Post('reminders')
  @HttpCode(200)
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Remind these visits, none of them twice' })
  sendReminders(
    @Body() dto: SendRemindersDto,
    @CurrentUser('id') userId: string,
  ) {
    return this.sms.sendReminders(dto.ids, userId);
  }

  @Get('recalls')
  @ApiOperation({ summary: 'Patients to invite back, latest seen first' })
  recalls(@Query() query: QueryRecallsDto) {
    return this.sms.recalls(query);
  }

  @Post('recalls')
  @HttpCode(200)
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Invite these patients, none of them twice' })
  sendRecalls(@Body() dto: SendRecallsDto, @CurrentUser('id') userId: string) {
    return this.sms.sendRecalls(dto, userId);
  }

  @Get('messages')
  @ApiOperation({ summary: 'The latest messages, newest first' })
  messages() {
    return this.sms.messages();
  }

  @Get('opt-outs')
  @ApiOperation({ summary: 'Numbers that get no invitation' })
  optOuts() {
    return this.sms.optOuts();
  }

  @Post('opt-outs')
  @HttpCode(204)
  @Roles(...STAFF)
  @ApiOperation({ summary: 'No more invitations to this patient’s number' })
  optOut(@Body() dto: SmsOptOutDto, @CurrentUser('id') userId: string) {
    return this.sms.optOut(dto.patientId, userId);
  }

  @Delete('opt-outs/:mobile')
  @HttpCode(204)
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Invitations may go to this number again' })
  optIn(@Param('mobile') mobile: string, @CurrentUser('id') userId: string) {
    return this.sms.optIn(mobile, userId);
  }
}
