import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { FirebaseService } from '../../firebase/firebase.service';
import { open, seal } from '../../common/secret-box';
import { schoolToday } from '../../common/school-date';
import { JwtPayload } from '../../common/decorators/current-user.decorator';
import { loadBillingState } from '../../common/billing';
import { Mail, sendMails } from '../../common/mailer';
import { esc } from '../../common/platform-mail';
import { FeesService } from '../fees/fees.service';
import { TermiiClient } from './termii.client';
import { SmsCreditService, platformSms } from '../sms-credit/sms-credit.service';
import { Audience, ComposeDto } from './dto/messages.dto';

const MAX_RECIPIENTS = 2000;
const naira = (n: number) => `₦${n.toLocaleString('en-NG')}`;

/** Nigerian numbers become 234XXXXXXXXXX; anything that doesn't look like a phone number is dropped. */
export function normalisePhone(raw?: string | null): string | null {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.startsWith('0') && d.length === 11) d = `234${d.slice(1)}`;
  if (d.length === 10 && /^[789]/.test(d)) d = `234${d}`;
  return /^234[789]\d{9}$/.test(d) ? d : null;
}

/** SMS pages: one page is 160 characters; longer messages are split into 153-character parts. */
export const smsPages = (text: string) => (text.length <= 160 ? 1 : Math.ceil(text.length / 153));

/** Fills {parent}, {student}, {class}, {balance} and {school}. */
export function render(text: string, v: { parent: string; student: string; class: string; balance: string; school: string }) {
  return text.replace(/\{(parent|student|class|balance|school)\}/gi, (_, k: string) => v[k.toLowerCase() as keyof typeof v]);
}

/**
 * Texts sent through School Precise's account come from our sender ID, so parents wouldn't know which school wrote.
 * Those start with the school's name, unless the message already says it.
 */
export function smsText(text: string, schoolName: string, viaSchoolPrecise: boolean) {
  const name = schoolName.trim();
  return viaSchoolPrecise && name && !text.toLowerCase().includes(name.toLowerCase()) ? `${name}: ${text}` : text;
}

const isEmail = (v: unknown): v is string => typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

export interface Recipient {
  studentId: string;
  studentName: string;
  className: string;
  /** The student's small photo, if the school has one. */
  photo: string | null;
  parentUserIds: string[];
  parentName: string;
  phone: string | null;
  /** Parent account emails, or the email on the student's record when no parent has an account. */
  emails: string[];
  balance: number | null;
}

type Status = { status: string; error?: string; messageId?: string | null };

/** How one message goes out: who it is from in the history, and which channels to use besides the parent page. */
export interface Delivery {
  text: string;
  sms: boolean;
  email: boolean;
  /** Email subject; {student} and the other merge fields work here too. */
  subject?: string;
  audience: string;
  classIds?: string[];
  by: string;
  byName: string;
  /** Set for automatic messages, e.g. 'BIRTHDAY'. */
  automation?: string;
}

@Injectable()
export class MessagesService {
  constructor(
    private readonly firebase: FirebaseService,
    private readonly termii: TermiiClient,
    private readonly fees: FeesService,
    private readonly credit: SmsCreditService,
  ) {}

  private get db() {
    return this.firebase.firestore;
  }

  private secrets(schoolId: string) {
    return this.db.collection('schoolSecrets').doc(schoolId);
  }

  // ----- SMS: the school's own Termii account, or else SMS credit bought from School Precise -----

  /** How this school's texts go out. `credit` means through School Precise's account, paid from the school's SMS credit. */
  private async sms(schoolId: string): Promise<{ apiKey: string; senderId: string; credit: boolean } | null> {
    const d = (await this.secrets(schoolId).get()).data();
    const apiKey = d?.termiiApiKey ? open(d.termiiApiKey) : null;
    if (apiKey && d?.termiiSenderId) return { apiKey, senderId: d.termiiSenderId, credit: false };
    const platform = platformSms();
    return platform && (await this.credit.available(schoolId)) ? { ...platform, credit: true } : null;
  }

  async smsSettings(schoolId: string) {
    const d = (await this.secrets(schoolId).get()).data();
    const ok = !!d?.termiiApiKey && open(d.termiiApiKey) !== null;
    let balance: number | null = null;
    if (ok) balance = await this.termii.checkKey(open(d!.termiiApiKey)!).then((b) => b.balance).catch(() => null);
    const creditOn = !ok && (await this.credit.available(schoolId));
    return {
      enabled: ok || creditOn,
      source: ok ? ('OWN' as const) : creditOn ? ('CREDIT' as const) : null,
      creditBalance: creditOn ? await this.credit.balance(schoolId) : null,
      needsNewKey: !!d?.termiiApiKey && !ok,
      senderId: ok ? d!.termiiSenderId : null,
      keyHint: ok ? d!.termiiKeyHint : null,
      balance,
    };
  }

  async saveSmsSettings(schoolId: string, userId: string, apiKey: string, senderId: string) {
    await this.termii.checkKey(apiKey);
    const ref = this.secrets(schoolId);
    const existing = (await ref.get()).data() ?? {};
    await ref.set({ ...existing, schoolId, termiiApiKey: seal(apiKey), termiiSenderId: senderId.trim(), termiiKeyHint: `…${apiKey.slice(-4)}`, updatedBy: userId, updatedAt: new Date() });
    return this.smsSettings(schoolId);
  }

  async removeSmsSettings(schoolId: string) {
    const ref = this.secrets(schoolId);
    const d = (await ref.get()).data();
    if (d) {
      const { termiiApiKey: _k, termiiSenderId: _s, termiiKeyHint: _h, ...rest } = d;
      await ref.set(rest);
    }
    return this.smsSettings(schoolId);
  }

  // ----- Audiences -----

  private async recipients(schoolId: string, user: JwtPayload, audience: Audience, classIds: string[] = []): Promise<Recipient[]> {
    if (user.role === 'ACCOUNTANT' && audience !== 'OWING') throw new ForbiddenException('Accountants can send fee reminders only.');
    if (audience === 'CLASSES' && classIds.length === 0) throw new BadRequestException('Choose at least one class.');
    let balances: Map<string, number> | undefined;
    let absent: Set<string> | undefined;
    if (audience === 'OWING') {
      const o = await this.fees.overview(schoolId);
      balances = new Map(o.students.filter((s) => s.balance > 0).map((s) => [s.id, s.balance]));
    }
    if (audience === 'ABSENT_TODAY') {
      const marks = await this.db.collection('attendance').where('schoolId', '==', schoolId).where('date', '==', schoolToday()).get();
      absent = new Set(marks.docs.filter((m) => m.data().status === 'ABSENT').map((m) => m.data().studentId));
    }
    return this.families(schoolId, { classIds, balances, keep: (id) => (!balances || balances.has(id)) && (!absent || absent.has(id)) });
  }

  /** The families of active students in active classes, with how to reach each one. `keep` narrows the students. */
  async families(schoolId: string, opts: { classIds?: string[]; balances?: Map<string, number>; keep?: (id: string, student: FirebaseFirestore.DocumentData) => boolean } = {}): Promise<Recipient[]> {
    const classIds = opts.classIds ?? [];
    const [studentSnap, classSnap, parentSnap] = await Promise.all([
      this.db.collection('students').where('schoolId', '==', schoolId).get(),
      this.db.collection('classes').where('schoolId', '==', schoolId).get(),
      this.db.collection('users').where('schoolId', '==', schoolId).where('role', '==', 'PARENT').get(),
    ]);
    const classes = new Map(classSnap.docs.filter((d) => d.data().status !== 'INACTIVE').map((d) => [d.id, String(d.data().name ?? '')]));
    if (classIds.some((c) => !classes.has(c))) throw new BadRequestException("One of the chosen classes wasn't found.");
    let students = studentSnap.docs.filter((d) => d.data().status !== 'INACTIVE' && classes.has(d.data().classId));
    if (classIds.length) students = students.filter((d) => classIds.includes(d.data().classId));
    if (opts.keep) students = students.filter((d) => opts.keep!(d.id, d.data()));

    const parentsOf = new Map<string, FirebaseFirestore.QueryDocumentSnapshot[]>();
    for (const p of parentSnap.docs) {
      if (p.data().status === 'DISABLED') continue;
      for (const c of p.data().childIds ?? []) parentsOf.set(c, [...(parentsOf.get(c) ?? []), p]);
    }
    return students
      .map((d) => {
        const s = d.data();
        const parents = parentsOf.get(d.id) ?? [];
        const phone = normalisePhone(parents.find((p) => normalisePhone(p.data().phone))?.data().phone) ?? normalisePhone(s.parentPhone);
        const parentEmails = [...new Set(parents.map((p) => p.data().email).filter(isEmail).map((e) => e.trim().toLowerCase()))];
        return {
          studentId: d.id,
          studentName: `${s.firstName ?? ''} ${s.lastName ?? ''}`.trim(),
          className: classes.get(s.classId) ?? '',
          photo: (s.photoThumb as string | undefined) ?? null,
          parentUserIds: parents.map((p) => p.id),
          parentName: parents[0]?.data().firstName ?? s.parentName?.split(' ')[0] ?? 'Parent',
          phone,
          emails: parentEmails.length ? parentEmails : isEmail(s.parentEmail) ? [s.parentEmail.trim().toLowerCase()] : [],
          balance: opts.balances?.get(d.id) ?? null,
        };
      })
      .sort((a, b) => a.className.localeCompare(b.className, undefined, { numeric: true }) || a.studentName.localeCompare(b.studentName));
  }

  private vars(r: Recipient, school: string) {
    return { parent: r.parentName, student: r.studentName.split(' ')[0], class: r.className, balance: r.balance !== null ? naira(r.balance) : '', school };
  }

  private async schoolName(schoolId: string) {
    return (await this.school(schoolId)).name;
  }

  private async school(schoolId: string) {
    const d = (await this.db.collection('schools').doc(schoolId).get()).data() ?? {};
    return { name: String(d.name ?? ''), email: isEmail(d.email) ? d.email.trim() : undefined };
  }

  async preview(schoolId: string, user: JwtPayload, dto: ComposeDto) {
    const list = await this.recipients(schoolId, user, dto.audience, dto.classIds);
    const school = await this.schoolName(schoolId);
    const sample = list[0] ? render(dto.text, this.vars(list[0], school)) : render(dto.text, { parent: 'Ngozi', student: 'Chioma', class: 'JSS1', balance: '₦50,000', school });
    const withPhone = list.filter((r) => r.phone).length;
    const withEmail = list.filter((r) => r.emails.length).length;
    const route = await this.sms(schoolId);
    const pages = smsPages(smsText(sample, school, !!route?.credit));
    return {
      students: list.length,
      onParentPage: list.filter((r) => r.parentUserIds.length).length,
      withPhone,
      withoutPhone: list.length - withPhone,
      pages,
      smsTotal: withPhone * pages,
      smsAvailable: route !== null,
      smsSource: route ? (route.credit ? 'CREDIT' : 'OWN') : null,
      creditBalance: route?.credit ? await this.credit.balance(schoolId) : null,
      withEmail,
      withoutEmail: list.length - withEmail,
      sample,
      tooMany: list.length > MAX_RECIPIENTS,
    };
  }

  /** Saves the message (it shows on each parent's page) and, if asked, texts and emails each family. */
  async send(schoolId: string, user: JwtPayload, dto: ComposeDto) {
    const list = await this.recipients(schoolId, user, dto.audience, dto.classIds);
    if (list.length === 0) throw new BadRequestException('Nobody matches. Choose a different group.');
    if (list.length > MAX_RECIPIENTS) throw new BadRequestException(`You can message up to ${MAX_RECIPIENTS} families at once. Choose fewer classes.`);
    if (dto.sms) {
      const route = await this.sms(schoolId);
      if (!route) throw new BadRequestException('Set up SMS in School settings first, or send to parent pages only.');
      if (route.credit) {
        const school = await this.schoolName(schoolId);
        const need = list.filter((r) => r.phone).reduce((t, r) => t + smsPages(smsText(render(dto.text, this.vars(r, school)), school, true)), 0);
        const have = await this.credit.balance(schoolId);
        if (need > have) throw new BadRequestException(`This needs ${need.toLocaleString('en-NG')} SMS credit and your school has ${have.toLocaleString('en-NG')}. Buy more in School settings, or untick SMS.`);
      }
    }
    const me = await this.db.collection('users').doc(user.sub).get();
    const byName = me.exists ? `${me.data()!.firstName ?? ''} ${me.data()!.lastName ?? ''}`.trim() : user.email;
    return this.deliver(schoolId, list, {
      text: dto.text, sms: dto.sms, email: !!dto.email, subject: dto.subject?.trim() || undefined,
      audience: dto.audience, classIds: dto.classIds ?? [], by: user.sub, byName,
    });
  }

  /**
   * Sends one message to a list of families: it always shows on the parent page, and goes by SMS
   * (the school's Termii account) and email when asked. Records each delivery so problems can be followed up.
   */
  async deliver(schoolId: string, list: Recipient[], d: Delivery) {
    const sms = d.sms ? await this.sms(schoolId) : null;
    const school = await this.school(schoolId);
    // A demo school's parents are made up: never email them.
    const email = d.email && !(await loadBillingState(this.db, schoolId)).demo;
    const subject = d.subject || `A message from ${school.name || 'your school'}`;
    const now = new Date();
    const msgRef = this.db.collection('messages').doc();
    const deliveries = this.db.collection('messageDeliveries');

    const n = { sms: { sent: 0, failed: 0, skipped: 0 }, email: { sent: 0, failed: 0, skipped: 0 } };
    // Through School Precise, the SMS are paid for up front from the school's credit; any that fail are put back below.
    const smsOf = (r: Recipient) => smsText(render(d.text, this.vars(r, school.name)), school.name, !!sms?.credit);
    let creditOk = true;
    let creditTaken = 0;
    if (sms?.credit) {
      creditTaken = list.filter((r) => r.phone).reduce((t, r) => t + smsPages(smsOf(r)), 0);
      creditOk = await this.credit.take(schoolId, creditTaken, `${d.automation ? d.automation.toLowerCase().replace(/_/g, ' ') : 'Message'} to ${list.length} families`);
      if (!creditOk) creditTaken = 0;
    }
    let creditBack = 0;
    const results: { r: Recipient; text: string; sms: Status; email: Status }[] = [];
    const mails: { mail: Mail; row: { email: Status } }[] = [];
    // Text a few at a time so a large class doesn't take minutes, without flooding the provider. Emails go together afterwards.
    const queue = [...list];
    const worker = async () => {
      for (let r = queue.shift(); r; r = queue.shift()) {
        const v = this.vars(r, school.name);
        const text = render(d.text, v);
        let smsStatus: Status = { status: 'NOT_REQUESTED' };
        if (sms) {
          if (!r.phone) { smsStatus = { status: 'NO_PHONE' }; n.sms.skipped++; }
          else if (!creditOk) { smsStatus = { status: 'FAILED', error: 'Not enough SMS credit' }; n.sms.failed++; }
          else {
            const body = smsOf(r);
            try { smsStatus = { status: 'SENT', messageId: (await this.termii.send(sms.apiKey, sms.senderId, r.phone, body, sms.credit ? 'dnd' : 'generic')).messageId }; n.sms.sent++; }
            catch (err) {
              smsStatus = { status: 'FAILED', error: (err as Error).message.slice(0, 200) }; n.sms.failed++;
              if (sms.credit) creditBack += smsPages(body);
            }
          }
        }
        const row = { r, text, sms: smsStatus, email: { status: 'NOT_REQUESTED' } as Status };
        if (email) {
          if (!r.emails.length) { row.email = { status: 'NO_EMAIL' }; n.email.skipped++; }
          else {
            const subj = render(subject, v);
            const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1d2a24;max-width:560px">`
              + `<p style="white-space:pre-line">${esc(text)}</p>`
              + `<p style="color:#6b7a72;font-size:12px;margin-top:24px">Sent by ${esc(school.name)} through School Precise. You can also read your school's messages on your parent page.</p></div>`;
            row.email = { status: 'FAILED', error: 'The email could not be sent.' };
            r.emails.forEach((to) => mails.push({ mail: { to, subject: subj, text, html }, row }));
          }
        }
        results.push(row);
      }
    };
    await Promise.all(Array.from({ length: 5 }, worker));
    if (creditBack) await this.credit.giveBack(schoolId, creditBack, `${n.sms.failed} texts that didn't go`);
    const oks = await sendMails(mails.map((m) => m.mail), { fromName: school.name, replyTo: school.email });
    // A family counts as emailed when at least one of its addresses was accepted.
    oks.forEach((ok, i) => { if (ok) mails[i].row.email = { status: 'SENT' }; });
    for (const x of results) {
      if (x.email.status === 'SENT') n.email.sent++;
      if (x.email.status === 'FAILED') n.email.failed++;
    }

    for (let i = 0; i < results.length; i += 400) {
      const batch = this.db.batch();
      for (const x of results.slice(i, i + 400)) {
        batch.set(deliveries.doc(), {
          schoolId, messageId: msgRef.id, studentId: x.r.studentId, studentName: x.r.studentName, className: x.r.className,
          parentUserIds: x.r.parentUserIds, phone: x.r.phone, emails: x.r.emails, text: x.text, sms: x.sms, email: x.email, createdAt: now,
        });
      }
      await batch.commit();
    }
    const counts = {
      students: list.length, onParentPage: list.filter((r) => r.parentUserIds.length).length, sms: n.sms, email: n.email,
      ...(sms?.credit ? { smsCreditUsed: creditTaken - creditBack } : {}),
    };
    await msgRef.set({
      schoolId, text: d.text, audience: d.audience, classIds: d.classIds ?? [], sms: !!sms, email, by: d.by, byName: d.byName,
      ...(d.automation ? { automation: d.automation } : {}), createdAt: now, counts,
    });
    return { id: msgRef.id, counts };
  }

  async history(schoolId: string) {
    const snap = await this.db.collection('messages').where('schoolId', '==', schoolId).get();
    return snap.docs
      .map((d) => ({ id: d.id, text: d.data().text, audience: d.data().audience, classIds: d.data().classIds, sms: d.data().sms, email: !!d.data().email, automation: d.data().automation ?? null, byName: d.data().byName, createdAt: d.data().createdAt, counts: d.data().counts }))
      .sort((a, b) => (b.createdAt?.valueOf?.() ?? 0) - (a.createdAt?.valueOf?.() ?? 0))
      .slice(0, 100);
  }

  /** Who didn't get an SMS for one message, so the school can follow up. */
  async problems(schoolId: string, messageId: string) {
    const snap = await this.db.collection('messageDeliveries').where('schoolId', '==', schoolId).where('messageId', '==', messageId).get();
    return snap.docs
      .map((d) => d.data())
      .filter((d) => d.sms?.status === 'FAILED' || d.sms?.status === 'NO_PHONE' || d.email?.status === 'FAILED' || d.email?.status === 'NO_EMAIL')
      .map((d) => {
        const smsBad = d.sms?.status === 'FAILED' || d.sms?.status === 'NO_PHONE';
        return {
          studentName: d.studentName, className: d.className, phone: d.phone,
          status: smsBad ? d.sms.status : d.email.status, error: (smsBad ? d.sms.error : d.email?.error) ?? null,
          emailStatus: d.email?.status ?? null,
        };
      });
  }

  /** A parent's inbox: messages sent about any of their children, newest first. */
  async inbox(user: JwtPayload) {
    const me = await this.db.collection('users').doc(user.sub).get();
    if (!me.exists || me.data()!.role !== 'PARENT' || me.data()!.status !== 'ACTIVE') throw new ForbiddenException('Your account is not active.');
    const childIds: string[] = me.data()!.childIds ?? [];
    const lists = await Promise.all(childIds.map((id) => this.db.collection('messageDeliveries').where('schoolId', '==', user.schoolId).where('studentId', '==', id).get()));
    return lists
      .flatMap((s) => s.docs.map((d) => ({ id: d.id, studentId: d.data().studentId, studentName: d.data().studentName, text: d.data().text, createdAt: d.data().createdAt })))
      .sort((a, b) => (b.createdAt?.valueOf?.() ?? 0) - (a.createdAt?.valueOf?.() ?? 0))
      .slice(0, 50);
  }
}
