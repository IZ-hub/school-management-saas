import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { LeaveService } from './leave.service';
import { DecideLeaveDto, LeaveDto, RecordLeaveDto } from './leave.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles, ADMIN_ROLES, STAFF_ROLES } from '../../common/roles';
import { CurrentUser, JwtPayload } from '../../common/decorators/current-user.decorator';

/** Staff see and ask for their own leave; school leaders see everyone's and decide. */
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('leave')
export class LeaveController {
  constructor(private readonly service: LeaveService) {}

  @Roles(...STAFF_ROLES)
  @Get('me')
  async mine(@CurrentUser() user: JwtPayload) {
    return { data: await this.service.mine(user) };
  }

  @Roles(...STAFF_ROLES)
  @Post('me')
  async request(@CurrentUser() user: JwtPayload, @Body() dto: LeaveDto) {
    return { data: await this.service.request(user, dto) };
  }

  @Roles(...STAFF_ROLES)
  @Post('me/:id/cancel')
  async cancel(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return { data: await this.service.cancel(user, id) };
  }

  @Roles(...ADMIN_ROLES)
  @Get()
  async all(@CurrentUser() user: JwtPayload) {
    return { data: await this.service.all(user.schoolId) };
  }

  @Roles(...ADMIN_ROLES)
  @Get('waiting')
  async waiting(@CurrentUser() user: JwtPayload) {
    return { data: await this.service.waiting(user.schoolId) };
  }

  @Roles(...ADMIN_ROLES)
  @Post('record')
  async record(@CurrentUser() user: JwtPayload, @Body() dto: RecordLeaveDto) {
    return { data: await this.service.record(user, dto.staffKey, dto) };
  }

  @Roles(...ADMIN_ROLES)
  @Post(':id/decide')
  async decide(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: DecideLeaveDto) {
    return { data: await this.service.decide(user, id, dto.status, dto.note) };
  }
}
