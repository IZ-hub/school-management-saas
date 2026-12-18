import { Module } from '@nestjs/common';
import { OnlinePaymentsModule } from '../online-payments/online-payments.module';
import { SmsCreditController } from './sms-credit.controller';
import { SmsCreditService } from './sms-credit.service';

@Module({
  imports: [OnlinePaymentsModule],
  controllers: [SmsCreditController],
  providers: [SmsCreditService],
  exports: [SmsCreditService],
})
export class SmsCreditModule {}
