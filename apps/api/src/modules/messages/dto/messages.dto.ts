import { Type } from 'class-transformer';
import { OCCASION_KEYS, OccasionKey } from '../festive';
import { ArrayMaxSize, ValidateNested, IsArray, IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export const AUDIENCES = ['ALL', 'CLASSES', 'OWING', 'ABSENT_TODAY'] as const;
export type Audience = (typeof AUDIENCES)[number];

export class ComposeDto {
  @IsIn(AUDIENCES) audience: Audience;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) classIds?: string[];
  @IsNotEmpty() @IsString() @MaxLength(612, { message: 'Keep the message to 612 characters (4 SMS pages).' }) text: string;
  @IsBoolean() sms: boolean;
  @IsOptional() @IsBoolean() email?: boolean;
  @IsOptional() @IsString() @MaxLength(120) subject?: string;
}

export class SmsSettingsDto {
  @IsString() @Matches(/^[A-Za-z0-9]{20,100}$/, { message: 'Paste the API key from your Termii dashboard.' }) apiKey: string;
  @IsString() @Matches(/^[A-Za-z0-9 ]{3,11}$/, { message: 'The sender ID must be 3 to 11 letters or numbers, as approved by Termii.' }) senderId: string;
}

export class BirthdayAutomationDto {
  @IsBoolean() enabled: boolean;
  @IsString() @MaxLength(612, { message: 'Keep the message to 612 characters (4 SMS pages).' }) text: string;
  @IsBoolean() sms: boolean;
  @IsBoolean() email: boolean;
}

export class AutomationSettingsDto {
  @ValidateNested() @Type(() => BirthdayAutomationDto) birthdays: BirthdayAutomationDto;
}

/** One greeting goes to the whole family, so fields about a single child make no sense in it. */
const NO_CHILD = /^(?![\s\S]*\{(student|class|balance)\})/i;
const NO_CHILD_MESSAGE = { message: 'Festive greetings go once to each family, so use only {parent} and {school}.' };

export class OccasionDto {
  @IsIn(OCCASION_KEYS) key: OccasionKey;
  @IsBoolean() on: boolean;
  @IsString() @MaxLength(612, { message: 'Keep the message to 612 characters (4 SMS pages).' }) @Matches(NO_CHILD, NO_CHILD_MESSAGE) text: string;
  /** Only for occasions whose day is announced each year, such as Eid. */
  @IsOptional() @IsString() date?: string | null;
}

export class CustomOccasionDto {
  @IsString() @Matches(/^[A-Za-z0-9_-]{1,40}$/) id: string;
  @IsNotEmpty() @IsString() @Matches(/\S/, { message: 'Give the occasion a name.' }) @MaxLength(60) name: string;
  @IsString() date: string;
  @IsString() @Matches(/\S/, { message: 'Write the greeting.' }) @MaxLength(612, { message: 'Keep the message to 612 characters (4 SMS pages).' }) @Matches(NO_CHILD, NO_CHILD_MESSAGE) text: string;
}

export class FestiveDto {
  @IsBoolean() sms: boolean;
  @IsBoolean() email: boolean;
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => OccasionDto) occasions: OccasionDto[];
  @IsArray() @ArrayMaxSize(20, { message: 'Keep up to 20 of your own occasions.' }) @ValidateNested({ each: true }) @Type(() => CustomOccasionDto) custom: CustomOccasionDto[];
}
