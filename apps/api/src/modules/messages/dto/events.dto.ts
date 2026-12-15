import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, ValidateNested } from 'class-validator';

export const REMINDER_DAYS = [0, 1, 2, 3, 7, 14] as const;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export class EventRemindersDto {
  @IsArray() @ArrayMaxSize(6) @IsInt({ each: true }) @IsIn(REMINDER_DAYS as unknown as number[], { each: true, message: 'Reminders can go 0, 1, 2, 3, 7 or 14 days before.' }) daysBefore: number[];
  @IsBoolean() sms: boolean;
  @IsBoolean() email: boolean;
}

export class EventDto {
  @IsNotEmpty() @IsString() @MaxLength(80) title: string;
  @IsString() @Matches(ISO, { message: 'Choose the event date.' }) date: string;
  @IsOptional() @IsString() @Matches(ISO) endDate?: string | null;
  @IsOptional() @IsString() @MaxLength(20) time?: string | null;
  @IsOptional() @IsString() @MaxLength(60) location?: string | null;
  @IsOptional() @IsString() @MaxLength(300) details?: string | null;
  /** Empty for the whole school. */
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) classIds?: string[];
  @ValidateNested() @Type(() => EventRemindersDto) reminders: EventRemindersDto;
  /** Tell parents about it now, as well as reminding them later. */
  @IsOptional() @IsBoolean() announce?: boolean;
}
