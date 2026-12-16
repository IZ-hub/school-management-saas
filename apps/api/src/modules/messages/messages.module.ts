import { Module } from '@nestjs/common';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';
import { TermiiClient } from './termii.client';
import { AutomationsService } from './automations.service';
import { EventsService } from './events.service';
import { FestiveService } from './festive.service';
import { EventsController } from './events.controller';
import { FeesModule } from '../fees/fees.module';

@Module({
  imports: [FeesModule],
  controllers: [MessagesController, EventsController],
  providers: [MessagesService, AutomationsService, EventsService, FestiveService, TermiiClient],
  exports: [AutomationsService],
})
export class MessagesModule {}
