import { countOf } from './aggregate';
import { BillingState, loadBillingState } from './billing';
import { emailUsage, emailUsageLine } from './mail-usage';
import { sendMail } from './mailer';
import { platformSms } from '../modules/sms-credit/sms-credit.service';
import { TermiiClient } from '../modules/messages/termii.client';
import { SCHOOL_TIME_ZONE, schoolToday } from './school-date';

/** School Precise's own inbox: website messages, new sign-ups and the weekly schools report go here. */
export const platformInbox = () => process.env.SUPPORT_INBOX || 'hello@schoolprecise.com';

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const lagosDateTime = (d: Date) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: SCHOOL_TIME_ZONE, dateStyle: 'medium', timeStyle: 'short' }).format(d);

export interface NewSchool {
  schoolId: string;
  schoolName: string;
  schoolEmail: string;
  phone?: string | null;
  city?: string | null;
  state?: string | null;
  ownerName: string;
  ownerEmail: string;
  createdAt: Date;
}

/** Tells the School Precise team that a school has just signed up. Never throws. */
export async function notifyNewSchool(s: NewSchool): Promise<boolean> {
  const where = [s.city, s.state].filter(Boolean).join(', ');
  const rows: [string, string][] = [
    ['School', s.schoolName],
    ['Owner', `${s.ownerName} <${s.ownerEmail}>`],
    ['School email', s.schoolEmail],
    ...(s.phone ? [['Phone', s.phone] as [string, string]] : []),
    ...(where ? [['Location', where] as [string, string]] : []),
    ['Signed up', `${lagosDateTime(s.createdAt)} (Lagos time)`],
    ['School ID', s.schoolId],
  ];
  return sendMail(
    platformInbox(),
    `New school signed up: ${s.schoolName}`,
    `A new school has signed up on School Precise.\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nReply to this email to write to the owner.`,
    `<p>A new school has signed up on School Precise.</p><table cellpadding="4">${rows
      .map(([k, v]) => `<tr><td style="color:#5f6a63">${esc(k)}</td><td><b>${esc(v)}</b></td></tr>`)
      .join('')}</table><p style="color:#5f6a63">Reply to this email to write to the owner.</p>`,
    { replyTo: s.ownerEmail },
  );
}

/** A plain-words billing label, matching what the school sees on its Billing page. */
export function billingLabel(st: BillingState): string {
  if (st.demo) return 'Demo';
  if (st.complimentary) return 'Complimentary';
  if (st.status === 'TRIAL') return `Trial (ends ${st.trialEndsOn})`;
  if (st.status === 'ACTIVE') return 'Paid';
  if (st.status === 'DUE') return `Payment due${st.readOnlyFrom ? ` (read-only from ${st.readOnlyFrom})` : ''}`;
  return 'Read-only (unpaid)';
}

export interface SchoolRow {
  name: string;
  signedUp: string;
  billing: string;
  students: number;
  teachers: number;
  users: number;
}

const isoOf = (v: any): string => {
  const ms = v?.toMillis?.() ?? v?.getTime?.() ?? (v ? new Date(v).getTime() : NaN);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : '';
};
const daysBefore = (iso: string, days: number) => new Date(new Date(`${iso}T12:00:00Z`).getTime() - days * 86_400_000).toISOString().slice(0, 10);

/** What Termii is likely to charge us per SMS, to warn before our balance can't cover the credit schools hold. */
const TERMII_COST_ESTIMATE = 6;

/** SMS credit schools hold, against what's left in School Precise's Termii account. Null when we don't sell SMS. */
export async function smsCreditLine(db: FirebaseFirestore.Firestore, termii = new TermiiClient()): Promise<{ line: string; low: boolean } | null> {
  const platform = platformSms();
  if (!platform) return null;
  const held = (await db.collection('smsCredit').get()).docs.reduce((t, d) => t + Number(d.data().balance ?? 0), 0);
  const termiiBalance = await termii.checkKey(platform.apiKey).then((b) => b.balance).catch(() => null);
  if (termiiBalance === null) return { line: `SMS credit: schools hold ${held.toLocaleString('en-NG')} SMS. Couldn't read your Termii balance: check the Termii dashboard.`, low: true };
  const low = termiiBalance < held * TERMII_COST_ESTIMATE;
  return {
    line: `SMS credit: schools hold ${held.toLocaleString('en-NG')} SMS. Your Termii balance: ₦${termiiBalance.toLocaleString('en-NG')}.` + (low ? ' Top up Termii: it may not cover what schools have paid for.' : ''),
    low,
  };
}

/** Every school with its sign-up date, billing status and counts, newest first. Counts are cheap aggregate reads. */
export async function buildSchoolsReport(db: FirebaseFirestore.Firestore, today = schoolToday()) {
  const schools = (await db.collection('schools').get()).docs;
  const rows: SchoolRow[] = [];
  // A few at a time, so a growing list never floods Firestore.
  for (let i = 0; i < schools.length; i += 10) {
    rows.push(
      ...(await Promise.all(
        schools.slice(i, i + 10).map(async (doc) => {
          const by = (col: string) => db.collection(col).where('schoolId', '==', doc.id);
          const [st, students, teachers, users] = await Promise.all([
            loadBillingState(db, doc.id, today),
            countOf(by('students').where('status', '==', 'ACTIVE')),
            countOf(by('teachers').where('status', '==', 'ACTIVE')),
            countOf(by('users')),
          ]);
          return { name: String(doc.data().name ?? '(no name)'), signedUp: isoOf(doc.data().createdAt), billing: billingLabel(st), students, teachers, users };
        }),
      )),
    );
  }
  rows.sort((a, b) => b.signedUp.localeCompare(a.signedUp) || a.name.localeCompare(b.name));

  const weekAgo = daysBefore(today, 7);
  const newThisWeek = rows.filter((r) => r.signedUp > weekAgo).length;
  const byBilling = new Map<string, number>();
  for (const r of rows) {
    const key = r.billing.replace(/ \(.*\)$/, '');
    byBilling.set(key, (byBilling.get(key) ?? 0) + 1);
  }
  const summary = `${rows.length} school${rows.length === 1 ? '' : 's'}, ${newThisWeek} new in the last 7 days. ${[...byBilling].map(([k, n]) => `${k}: ${n}`).join(', ')}.`;
  const email = emailUsageLine(await emailUsage(db, today));
  const sms = await smsCreditLine(db);
  const subject = `School Precise weekly report: ${rows.length} school${rows.length === 1 ? '' : 's'} (${newThisWeek} new this week)`;

  const head = ['School', 'Signed up', 'Billing', 'Active students', 'Active teachers', 'Users'];
  const cells = (r: SchoolRow) => [r.name, r.signedUp, r.billing, String(r.students), String(r.teachers), String(r.users)];
  const text = `${summary}\n${email.line}\n${sms ? `${sms.line}\n` : ''}\n${rows.map((r) => cells(r).map((c, k) => `${head[k]}: ${c}`).join(' | ')).join('\n')}\n\nUsers counts every account at the school: staff and parents.`;
  const html =
    `<p>${esc(summary)}</p><p${email.upgrade ? ' style="color:#b3261e;font-weight:600"' : ''}>${esc(email.line)}</p>` +
    (sms ? `<p${sms.low ? ' style="color:#b3261e;font-weight:600"' : ''}>${esc(sms.line)}</p>` : '') +
    `<table cellpadding="6" cellspacing="0" style="border-collapse:collapse;font-size:14px">` +
    `<tr>${head.map((h) => `<th align="left" style="border-bottom:2px solid #d5dbd7">${esc(h)}</th>`).join('')}</tr>` +
    rows
      .map((r) => `<tr${r.signedUp > weekAgo ? ' style="background:#eef7f1"' : ''}>${cells(r).map((c) => `<td style="border-bottom:1px solid #e6eae7">${esc(c)}</td>`).join('')}</tr>`)
      .join('') +
    `</table><p style="color:#5f6a63">Highlighted rows signed up in the last 7 days. Users counts every account at the school: staff and parents.</p>`;
  return { rows, summary, email, sms, subject, text, html };
}

/** Emails the schools report to the School Precise inbox. Returns whether it was sent. */
export async function sendSchoolsReport(db: FirebaseFirestore.Firestore, today = schoolToday()): Promise<boolean> {
  const r = await buildSchoolsReport(db, today);
  return sendMail(platformInbox(), r.subject, r.text, r.html);
}
