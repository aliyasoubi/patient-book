import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { SmsGateway } from './sms-gateway';
import { SmsController } from './sms.controller';
import { SmsMessage, SmsOptOut, SmsSettings, SmsTemplate } from './sms.entity';
import { SmsService } from './sms.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([SmsMessage, SmsOptOut, SmsSettings, SmsTemplate]),
  ],
  controllers: [SmsController],
  providers: [SmsService, SmsGateway],
})
export class SmsModule {}
