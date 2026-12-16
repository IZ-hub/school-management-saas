import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export const LEAVE_LABEL = {
  ANNUAL: 'Annual leave',
  SICK: 'Sick leave',
  CASUAL: 'Casual leave',
  MATERNITY: 'Maternity leave',
  PATERNITY: 'Paternity leave',
  COMPASSIONATE: 'Compassionate leave',
  STUDY: 'Study or exam leave',
  OTHER: 'Other leave',
} as const;
export type LeaveType = keyof typeof LEAVE_LABEL;

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export class LeaveDto {
  @IsIn(Object.keys(LEAVE_LABEL), { message: 'Choose the kind of leave.' }) type: LeaveType;
  @IsString() @Matches(ISO, { message: 'Choose the first day.' }) from: string;
  @IsString() @Matches(ISO, { message: 'Choose the last day.' }) to: string;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class RecordLeaveDto extends LeaveDto {
  @IsString() @Matches(/^[TUO]_[A-Za-z0-9_-]{1,128}$/, { message: 'Choose a staff member.' }) staffKey: string;
}

export class DecideLeaveDto {
  @IsIn(['APPROVED', 'DECLINED']) status: 'APPROVED' | 'DECLINED';
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}
