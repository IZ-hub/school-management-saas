import { Module } from '@nestjs/common';
import { AttendanceModule } from '../attendance/attendance.module';
import { GateController } from './gate.controller';
import { GateService } from './gate.service';
import { StaffClockService } from './staff-clock.service';
import { SelfClockService } from './self-clock.service';
import { SelfClockController } from './self-clock.controller';

@Module({
  imports: [AttendanceModule],
  controllers: [GateController, SelfClockController],
  providers: [GateService, StaffClockService, SelfClockService],
  exports: [StaffClockService, SelfClockService],
})
export class GateModule {}
