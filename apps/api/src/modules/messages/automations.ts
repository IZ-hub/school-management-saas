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
