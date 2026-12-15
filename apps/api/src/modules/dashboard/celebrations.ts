import { schoolToday } from '../../common/school-date';
import { timeAt, toDate } from '../gate/gate-shared';

export interface Birthday {
  name: string;
  role: string;
  /** "MM-DD" */
  date: string;
  /** 0 is today. */
  inDays: number;
  photo: string | null;
}

export interface FirstIn {
  name: string;
  role: string;
  time: string;
  /** Who it was (T_<teacherId>, U_<userId> or O_<otherStaffId>), to find their photo. */
  staffKey: string | null;
  photo: string | null;
}

/** How many days ahead the dashboard looks for birthdays. */
export const BIRTHDAY_WINDOW = 7;

const addDays = (iso: string, n: number) => new Date(new Date(`${iso}T12:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** The day someone celebrates in a given year: 29 February falls on the 28th outside leap years. */
export function birthdayIn(dateOfBirth: string, year: number): string | null {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(dateOfBirth ?? '');
  if (!m) return null;
  const mmdd = `${m[1]}-${m[2]}` === '02-29' && !isLeap(year) ? '02-28' : `${m[1]}-${m[2]}`;
  return `${year}-${mmdd}`;
}

/** Teachers whose birthday is today or within the next BIRTHDAY_WINDOW days, soonest first. */
export function upcomingBirthdays(teachers: { firstName?: string; lastName?: string; department?: string; dateOfBirth?: string; photoThumb?: string | null }[], today = schoolToday()): Birthday[] {
  const days = Array.from({ length: BIRTHDAY_WINDOW + 1 }, (_, i) => addDays(today, i));
  const out: Birthday[] = [];
  for (const t of teachers) {
    for (let i = 0; i < days.length; i++) {
      if (birthdayIn(t.dateOfBirth ?? '', Number(days[i].slice(0, 4))) === days[i]) {
        out.push({ name: `${t.firstName ?? ''} ${t.lastName ?? ''}`.trim(), role: t.department ? `Teacher · ${t.department}` : 'Teacher', date: days[i].slice(5), inDays: i, photo: t.photoThumb ?? null });
        break;
      }
    }
  }
  return out.sort((a, b) => a.inDays - b.inDays || a.name.localeCompare(b.name));
}

/** The earliest clock-in among a day's staff scans. */
export function earliestClockIn(clocks: FirebaseFirestore.DocumentData[]): FirstIn | null {
  let best: { at: Date; c: FirebaseFirestore.DocumentData } | null = null;
  for (const c of clocks) {
    const at = toDate(c.clockInAt);
    if (at && (!best || at < best.at)) best = { at, c };
  }
  return best ? { name: String(best.c.name ?? ''), role: String(best.c.role ?? ''), time: timeAt(best.at), staffKey: best.c.staffKey ?? null, photo: null } : null;
}
