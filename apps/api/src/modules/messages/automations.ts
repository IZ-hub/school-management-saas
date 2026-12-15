/** Pure helpers for automatic messages, kept apart from Firestore so they are easy to test. */

/** "MM-DD" of a date of birth stored as YYYY-MM-DD (or a full ISO time, or a Firestore timestamp). */
export function birthMonthDay(dob: unknown): string | null {
  const v = dob as any;
  const iso = typeof v === 'string' ? v : v?.toDate ? v.toDate().toISOString() : v instanceof Date ? v.toISOString() : '';
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[1]}-${m[2]}` : null;
}

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** True when someone born on `dob` has their birthday on `today` (YYYY-MM-DD). 29 February is kept on the 28th in other years. */
export function isBirthday(dob: unknown, today: string): boolean {
  const md = birthMonthDay(dob);
  if (!md) return false;
  const todayMd = today.slice(5);
  if (md === todayMd) return true;
  return md === '02-29' && todayMd === '02-28' && !isLeap(Number(today.slice(0, 4)));
}

export const DEFAULT_BIRTHDAY_TEXT =
  'Dear {parent}, everyone at {school} wishes {student} a very happy birthday! Have a wonderful day.';
export const BIRTHDAY_SUBJECT = 'Happy birthday, {student}!';

const MONTHS_DAY = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

/** Whole days from `from` to `to` (both YYYY-MM-DD). */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export interface SchoolEvent { title: string; date: string; endDate?: string | null; time?: string | null; location?: string | null; details?: string | null }

/** "today", "tomorrow" or "on Friday 12 June", for an event `days` away. */
export function whenText(date: string, today: string): string {
  const days = daysBetween(today, date);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `on ${MONTHS_DAY(date)}`;
}

/** The reminder parents get. {parent} and {school} are filled per family when it is sent. */
export function eventReminderText(e: SchoolEvent, today: string): string {
  const when = whenText(e.date, today);
  const until = e.endDate && e.endDate > e.date ? ` to ${MONTHS_DAY(e.endDate)}` : '';
  const at = [e.time && `at ${e.time}`, e.location && `(${e.location})`].filter(Boolean).join(' ');
  const details = e.details ? ` ${e.details.trim()}` : '';
  return `Dear {parent}, a reminder from {school}: ${e.title.trim()} is ${when}${until}${at ? ` ${at}` : ''}.${details}`;
}

/** The first message when a school announces an event to parents. */
export function eventAnnouncementText(e: SchoolEvent): string {
  const until = e.endDate && e.endDate > e.date ? ` to ${MONTHS_DAY(e.endDate)}` : '';
  const at = [e.time && `at ${e.time}`, e.location && `(${e.location})`].filter(Boolean).join(' ');
  const details = e.details ? ` ${e.details.trim()}` : '';
  return `Dear {parent}, {school}: ${e.title.trim()} on ${MONTHS_DAY(e.date)}${until}${at ? ` ${at}` : ''}.${details}`;
}
