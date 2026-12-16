import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { SelfClockService } from './self-clock.service';
import { StaffClockService } from './staff-clock.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles, ADMIN_ROLES, STAFF_ROLES } from '../../common/roles';
import { CurrentUser, JwtPayload } from '../../common/decorators/current-user.decorator';
import { isIsoDate } from '../../common/school-date';
import { BadRequestException } from '@nestjs/common';

const IMAGE = /^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/;
const NOT_IMAGE = { message: 'The selfie must be a JPEG, PNG or WebP image.' };

class PositionDto {
  @IsNumber() @Min(-90) @Max(90) lat: number;
  @IsNumber() @Min(-180) @Max(180) lng: number;
  @IsOptional() @IsNumber() @Min(0) accuracy?: number;
}

class PlaceDto {
  @IsNumber() @Min(-90) @Max(90) lat: number;
  @IsNumber() @Min(-180) @Max(180) lng: number;
  @IsInt() @Min(50, { message: 'Allow at least 50 metres.' }) @Max(2000, { message: 'Allow at most 2 km.' }) radiusM: number;
}

class SavePlaceDto {
  /** null clears the location, so selfies work anywhere. */
  @ValidateIf((o) => o.place !== null) @ValidateNested() @Type(() => PlaceDto) place: PlaceDto | null;
}

class SelfClockDto {
  @IsIn(['QR', 'SELFIE']) method: 'QR' | 'SELFIE';
  @IsOptional() @IsString() @MaxLength(60) code?: string;
  @IsOptional() @IsString() @MaxLength(60_000, { message: 'The selfie is too large.' }) @Matches(IMAGE, NOT_IMAGE) selfie?: string;
  @IsOptional() @IsString() @MaxLength(10_000, { message: 'The selfie is too large.' }) @Matches(IMAGE, NOT_IMAGE) thumb?: string;
  @IsOptional() @ValidateNested() @Type(() => PositionDto) position?: PositionDto;
}

class SelfClockOptionsDto {
  @IsBoolean() qr: boolean;
  @IsBoolean() selfie: boolean;
}

/** Staff clocking themselves in on their own phone, by the school's QR or a selfie. */
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('clock')
export class SelfClockController {
  constructor(private readonly service: SelfClockService, private readonly staff: StaffClockService) {}

  @Roles(...STAFF_ROLES)
  @Get('me')
  async me(@CurrentUser() user: JwtPayload) {
    return { data: await this.service.me(user) };
  }

  @Roles(...STAFF_ROLES)
  @Post('me')
  async clock(@CurrentUser() user: JwtPayload, @Body() dto: SelfClockDto) {
    return { data: await this.service.clock(user, dto) };
  }

  /** For the clock-in screen at school. Leaders only: whoever can see codes could clock in from anywhere. */
  @Roles(...ADMIN_ROLES)
  @Get('screen-code')
  async screenCode(@CurrentUser() user: JwtPayload) {
    return { data: await this.service.screenCode(user.schoolId) };
  }

  @Roles(...ADMIN_ROLES)
  @Get('options')
  async options(@CurrentUser() user: JwtPayload) {
    return { data: await this.service.options(user.schoolId) };
  }

  @Roles(...ADMIN_ROLES)
  @Put('options')
  async saveOptions(@CurrentUser() user: JwtPayload, @Body() dto: SelfClockOptionsDto) {
    return { data: await this.service.saveOptions(user.schoolId, dto) };
  }

  @Roles(...ADMIN_ROLES)
  @Get('place')
  async place(@CurrentUser() user: JwtPayload) {
    return { data: await this.service.place(user.schoolId) };
  }

  @Roles(...ADMIN_ROLES)
  @Put('place')
  async savePlace(@CurrentUser() user: JwtPayload, @Body() dto: SavePlaceDto) {
    return { data: await this.service.savePlace(user.schoolId, dto.place ? { lat: dto.place.lat, lng: dto.place.lng, radiusM: dto.place.radiusM } : null) };
  }

  @Roles(...ADMIN_ROLES)
  @Get('selfie/:key')
  async selfie(@CurrentUser() user: JwtPayload, @Param('key') key: string, @Query('date') date: string, @Query('side') side: string) {
    if (!isIsoDate(date ?? '') || (side !== 'IN' && side !== 'OUT')) throw new BadRequestException('Choose a day and IN or OUT.');
    return { data: await this.staff.selfie(user.schoolId, date, key, side) };
  }
}
