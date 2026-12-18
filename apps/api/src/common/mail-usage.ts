import { Logger } from '@nestjs/common';
import { schoolToday } from './school-date';

const log = new Logger('MailUsage');

/** Resend's free plan. The weekly report warns when sending gets close to either limit. */
export const FREE_PER_DAY = 100;
export const FREE_PER_MONTH = 3000;

let db: FirebaseFirestore.Firestore | null = null;

/** Where to keep the daily email counts. FirebaseService sets this when it starts. */
export function countMailsIn(firestore: FirebaseFirestore.Firestore | null) {
  db = firestore;
}

/** Adds n to today's count of emails Resend accepted. Never throws: a missed count must not stop an email. */
export async function recordMailsSent(n: number, today = schoolToday()): Promise<void> {
  if (!db || n <= 0) return;
  const store = db;
  try {
    const ref = store.collection('platformStats').doc(`email-${today}`);
    await store.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      tx.set(ref, { date: today, sent: Number(snap.data()?.sent ?? 0) + n });
    });
  } catch (err) {
    log.warn(`Couldn't count ${n} sent emails: ${(err as Error).message}`);
  }
}

const daysBefore = (iso: string, days: number) => new Date(new Date(`${iso}T12:00:00Z`).getTime() - days * 86_400_000).toISOString().slice(0, 10);

/** Emails sent in the 7 days up to today, the busiest of those days, and the month so far. */
export async function emailUsage(store: FirebaseFirestore.Firestore, today = schoolToday()) {
  const weekStart = daysBefore(today, 6);
  const monthStart = `${today.slice(0, 7)}-01`;
  const from = weekStart < monthStart ? weekStart : monthStart;
  const days = (await store.collection('platformStats').where('date', '>=', from).get()).docs
    .map((d) => d.data() as { date: string; sent: number })
    .filter((d) => d.date <= today);
  const week = days.filter((d) => d.date >= weekStart);
  const busiest = week.reduce((m, d) => Math.max(m, d.sent), 0);
  return {
    week: week.reduce((t, d) => t + d.sent, 0),
    busiest,
    month: days.filter((d) => d.date >= monthStart).reduce((t, d) => t + d.sent, 0),
  };
}

/** One line for the weekly report, with a nudge to upgrade once sending passes 70% of a free limit. */
export function emailUsageLine(u: { week: number; busiest: number; month: number }): { line: string; upgrade: boolean } {
  const upgrade = u.busiest >= FREE_PER_DAY * 0.7 || u.month >= FREE_PER_MONTH * 0.7;
  const line =
    `Emails sent: ${u.week} in the last 7 days (busiest day ${u.busiest}), ${u.month} so far this month. ` +
    `Resend's free plan allows ${FREE_PER_DAY} a day and ${FREE_PER_MONTH.toLocaleString('en-US')} a month.` +
    (upgrade ? ' Close to the limit: time to upgrade Resend to Pro.' : '');
  return { line, upgrade };
}
