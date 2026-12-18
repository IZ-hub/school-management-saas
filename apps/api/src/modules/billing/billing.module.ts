import { Module } from '@nestjs/common';
import { BillingController, BillingWebhookController } from './billing.controller';
import { BillingService } from './billing.service';
import { OnlinePaymentsModule } from '../online-payments/online-payments.module';
import { SmsCreditModule } from '../sms-credit/sms-credit.module';

@Module({
  imports: [OnlinePaymentsModule, SmsCreditModule],
  controllers: [BillingController, BillingWebhookController],
  providers: [BillingService],
})
export class BillingModule {}
