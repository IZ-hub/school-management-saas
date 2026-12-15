import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { EventsService } from './events.service';
import { EventDto } from './dto/events.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles, ADMIN_ROLES, STAFF_ROLES } from '../../common/roles';
import { CurrentUser, JwtPayload } from '../../common/decorators/current-user.decorator';

/** School events: every staff member can see them; school leaders add them; parents see the ones for their children. */
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Roles(...STAFF_ROLES)
  @Get('events')
  async list(@CurrentUser() user: JwtPayload) {
    return { data: await this.events.list(user.schoolId) };
  }

  @Roles(...ADMIN_ROLES)
  @Post('events')
  async create(@CurrentUser() user: JwtPayload, @Body() dto: EventDto) {
    return { data: await this.events.create(user.schoolId, user, dto) };
  }

  @Roles(...ADMIN_ROLES)
  @Put('events/:id')
  async update(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: EventDto) {
    return { data: await this.events.update(user.schoolId, user, id, dto) };
  }

  @Roles(...ADMIN_ROLES)
  @Delete('events/:id')
  async remove(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return { data: await this.events.remove(user.schoolId, id) };
  }

  @Roles('PARENT')
  @Get('parent/events')
  async forParent(@CurrentUser() user: JwtPayload) {
    return { data: await this.events.forParent(user) };
  }
}
