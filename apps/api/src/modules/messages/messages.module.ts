import { Module } from '@nestjs/common';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';
import { TermiiClient } from './termii.client';
import { AutomationsService } from './automations.service';
import { EventsService } from './events.service';
import { FestiveService } from './festive.service';
import { EventsController } from './events.controller';
import { FeesModule } from '../fees/fees.module';
import { SmsCreditModule } from '../sms-credit/sms-credit.module';

@Module({
  imports: [FeesModule, SmsCreditModule],
  controllers: [MessagesController, EventsController],
  providers: [MessagesService, AutomationsService, EventsService, FestiveService, TermiiClient],
  exports: [AutomationsService],
})
export class MessagesModule {}
