import { Body, Controller, Get, Headers, Post, UseGuards } from '@nestjs/common';
import { IsIn, IsInt, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { ADMIN_ROLES, Roles } from '../../common/roles';
import { CurrentUser, JwtPayload } from '../../common/decorators/current-user.decorator';
import { SMS_BUNDLES, SmsCreditService } from './sms-credit.service';

class BuyDto {
  @IsInt() @IsIn(SMS_BUNDLES) sms: number;
}

class VerifyDto {
  @IsNotEmpty() @IsString() @MaxLength(100) reference: string;
}

/** SMS credit bought from School Precise, for schools without their own Termii account. */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...ADMIN_ROLES)
@Controller('sms-credit')
export class SmsCreditController {
  constructor(private readonly service: SmsCreditService) {}

  @Get()
  async overview(@CurrentUser() user: JwtPayload) {
    return { data: await this.service.overview(user.schoolId) };
  }

  @Post('buy')
  async buy(@CurrentUser() user: JwtPayload, @Body() dto: BuyDto, @Headers('origin') origin?: string) {
    return { data: await this.service.buy(user.schoolId, user, dto.sms, origin) };
  }

  @Post('verify')
  async verify(@CurrentUser() user: JwtPayload, @Body() dto: VerifyDto) {
    return { data: await this.service.verify(user.schoolId, dto.reference) };
  }
}
