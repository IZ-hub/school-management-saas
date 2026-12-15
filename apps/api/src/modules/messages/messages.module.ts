import { Module } from '@nestjs/common';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';
import { TermiiClient } from './termii.client';
import { AutomationsService } from './automations.service';
import { FeesModule } from '../fees/fees.module';

@Module({
  imports: [FeesModule],
  controllers: [MessagesController],
  providers: [MessagesService, AutomationsService, TermiiClient],
  exports: [AutomationsService],
})
export class MessagesModule {}
