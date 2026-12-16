import { Module } from '@nestjs/common';
import { GateModule } from '../gate/gate.module';
import { LeaveController } from './leave.controller';
import { LeaveService } from './leave.service';

@Module({ imports: [GateModule], controllers: [LeaveController], providers: [LeaveService] })
export class LeaveModule {}
