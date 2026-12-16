/** The occasions a school can greet parents on, kept apart from Firestore so the dates are easy to test. */

export type OccasionKey = 'NEW_YEAR' | 'EASTER' | 'EID_FITR' | 'WORKERS_DAY' | 'CHILDRENS_DAY' | 'EID_ADHA' | 'DEMOCRACY_DAY' | 'INDEPENDENCE_DAY' | 'CHRISTMAS';

interface Occasion {
  name: string;
  /** "MM-DD" when it is the same every year; 'EASTER' is worked out; 'SET' is announced each year, so the school picks the day. */
  when: string;
  text: string;
}

export const OCCASIONS: Record<OccasionKey, Occasion> = {
  NEW_YEAR: { name: 'New Year', when: '01-01', text: 'Dear {parent}, happy New Year from all of us at {school}! We wish your family good health, peace and success this year.' },
  EASTER: { name: 'Easter', when: 'EASTER', text: 'Dear {parent}, happy Easter from all of us at {school}! We wish your family joy, peace and renewed hope.' },
  EID_FITR: { name: 'Eid al-Fitr', when: 'SET', text: 'Dear {parent}, Eid Mubarak from all of us at {school}! We wish your family peace, joy and blessings.' },
  WORKERS_DAY: { name: "Workers' Day", when: '05-01', text: "Dear {parent}, happy Workers' Day from {school}! Thank you for all you do for your family and our community." },
  CHILDRENS_DAY: { name: "Children's Day", when: '05-27', text: "Dear {parent}, happy Children's Day from {school}! Today we celebrate the wonderful children you have trusted to us." },
  EID_ADHA: { name: 'Eid al-Adha', when: 'SET', text: 'Dear {parent}, Eid Mubarak from all of us at {school}! May this blessed season bring your family peace and joy.' },
  DEMOCRACY_DAY: { name: 'Democracy Day', when: '06-12', text: 'Dear {parent}, happy Democracy Day from all of us at {school}!' },
  INDEPENDENCE_DAY: { name: 'Independence Day', when: '10-01', text: 'Dear {parent}, happy Independence Day from all of us at {school}! We are proud to raise the next generation of Nigerians with you.' },
  CHRISTMAS: { name: 'Christmas', when: '12-25', text: 'Dear {parent}, merry Christmas from all of us at {school}! We wish your family joy, peace and a restful holiday.' },
};
export const OCCASION_KEYS = Object.keys(OCCASIONS) as OccasionKey[];

/** Easter Sunday (Western churches) for a year, by the standard Gregorian calculation. */
export function easterSunday(year: number): string {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The next day an occasion falls on, today included. Null when the school still has to pick the day. */
export function nextDate(key: OccasionKey, today: string, setDate?: string | null): string | null {
  const { when } = OCCASIONS[key];
  if (when === 'SET') return setDate && setDate >= today ? setDate : null;
  const year = Number(today.slice(0, 4));
  const on = (y: number) => (when === 'EASTER' ? easterSunday(y) : `${y}-${when}`);
  return on(year) >= today ? on(year) : on(year + 1);
}

/**
 * One entry per family, so parents with several children get one greeting. Families that share any contact
 * (a parent account, phone or email) are joined; anyone with no way to be reached is left out.
 */
export function oncePerFamily<T extends { parentUserIds: string[]; phone: string | null; emails: string[] }>(list: T[]): T[] {
  const groups: { contacts: Set<string>; first: T; ids: Set<string>; emails: Set<string>; phone: string | null }[] = [];
  for (const r of list) {
    const contacts = [...r.parentUserIds.map((x) => `u:${x}`), ...(r.phone ? [`p:${r.phone}`] : []), ...r.emails.map((x) => `e:${x}`)];
    if (!contacts.length) continue;
    const hits = groups.filter((g) => contacts.some((c) => g.contacts.has(c)));
    const g = hits[0] ?? { contacts: new Set<string>(), first: r, ids: new Set<string>(), emails: new Set<string>(), phone: null };
    if (!hits.length) groups.push(g);
    // This child can link families that looked separate until now.
    for (const other of hits.slice(1)) {
      other.contacts.forEach((c) => g.contacts.add(c));
      other.ids.forEach((c) => g.ids.add(c));
      other.emails.forEach((c) => g.emails.add(c));
      g.phone ??= other.phone;
      groups.splice(groups.indexOf(other), 1);
    }
    contacts.forEach((c) => g.contacts.add(c));
    r.parentUserIds.forEach((x) => g.ids.add(x));
    r.emails.forEach((x) => g.emails.add(x));
    g.phone ??= r.phone;
  }
  return groups.map((g) => ({ ...g.first, parentUserIds: [...g.ids], emails: [...g.emails], phone: g.phone }));
}
