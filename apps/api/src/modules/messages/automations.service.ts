import { Injectable, Logger } from '@nestjs/common';
import { FirebaseService } from '../../firebase/firebase.service';
import { loadBillingState } from '../../common/billing';
import { schoolToday } from '../../common/school-date';
import { MessagesService } from './messages.service';
import { EventsService } from './events.service';
import { FestiveService } from './festive.service';
import { BIRTHDAY_SUBJECT, DEFAULT_BIRTHDAY_TEXT, isBirthday } from './automations';
import { AutomationSettingsDto } from './dto/messages.dto';

export interface BirthdaySettings { enabled: boolean; text: string; sms: boolean; email: boolean }

const DEFAULTS: BirthdaySettings = { enabled: false, text: DEFAULT_BIRTHDAY_TEXT, sms: false, email: true };

/** Messages the school sends without anyone pressing Send, every morning: birthday greetings, event reminders and festive greetings. */
@Injectable()
export class AutomationsService {
  private readonly log = new Logger('Automations');

  constructor(private readonly firebase: FirebaseService, private readonly messages: MessagesService, private readonly events: EventsService, private readonly festive: FestiveService) {}

  private get db() {
    return this.firebase.firestore;
  }

  private async birthdaySettings(schoolId: string): Promise<BirthdaySettings> {
    const d = (await this.db.collection('schoolAutomations').doc(schoolId).get()).data();
    return { ...DEFAULTS, ...(d?.birthdays ?? {}) };
  }

  /** The settings, plus whose birthday it is today and in the coming week, so the school can see what will go out. */
  async settings(schoolId: string, today = schoolToday()) {
    const birthdays = await this.birthdaySettings(schoolId);
    const days = Array.from({ length: 8 }, (_, i) => new Date(Date.parse(`${today}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
    const on = new Map<string, string>();
    const list = await this.messages.families(schoolId, {
      keep: (id, s) => {
        const day = days.find((d) => isBirthday(s.dateOfBirth, d));
        if (day) on.set(id, day);
        return !!day;
      },
    });
    const upcoming = list
      .map((r) => ({ studentName: r.studentName, className: r.className, photo: r.photo, date: on.get(r.studentId)!, hasPhone: !!r.phone, hasEmail: r.emails.length > 0, onParentPage: r.parentUserIds.length > 0 }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.studentName.localeCompare(b.studentName));
    return { birthdays, upcoming };
  }

  async saveSettings(schoolId: string, userId: string, dto: AutomationSettingsDto) {
    const ref = this.db.collection('schoolAutomations').doc(schoolId);
    const existing = (await ref.get()).data() ?? {};
    const b = dto.birthdays;
    await ref.set({
      ...existing, schoolId,
      birthdays: { enabled: b.enabled, text: b.text.trim() || DEFAULT_BIRTHDAY_TEXT, sms: b.sms, email: b.email },
      updatedBy: userId, updatedAt: new Date(),
    });
    return this.settings(schoolId);
  }

  /**
   * Sends today's birthday greetings for one school. Each child is greeted at most once a day,
   * even if the job runs twice. Returns how many families were greeted.
   */
  async runBirthdays(schoolId: string, today = schoolToday()): Promise<number> {
    const settings = await this.birthdaySettings(schoolId);
    if (!settings.enabled) return 0;
    const billing = await loadBillingState(this.db, schoolId, today);
    if (billing.enforced && billing.status === 'READ_ONLY') return 0;

    const list = await this.messages.families(schoolId, { keep: (_id, s) => isBirthday(s.dateOfBirth, today) });
    const fresh = [];
    for (const r of list) {
      try {
        await this.db.collection('automationSends').doc(`${schoolId}__BIRTHDAY__${r.studentId}__${today}`).create({ schoolId, kind: 'BIRTHDAY', studentId: r.studentId, date: today, createdAt: new Date() });
        fresh.push(r);
      } catch (err) {
        if ((err as { code?: number }).code !== 6) throw err; // 6 = already sent today
      }
    }
    if (!fresh.length) return 0;
    await this.messages.deliver(schoolId, fresh, {
      text: settings.text, sms: settings.sms, email: settings.email, subject: BIRTHDAY_SUBJECT,
      audience: 'BIRTHDAY', by: 'system', byName: 'Automatic birthday greeting', automation: 'BIRTHDAY',
    });
    return fresh.length;
  }

  /** Runs every school's automatic messages for today: birthday greetings, event reminders, then festive greetings. One school's failure doesn't stop the others. */
  async runDaily(today = schoolToday()) {
    const snap = await this.db.collection('schoolAutomations').get();
    let greeted = 0, failed = 0;
    for (const d of snap.docs) {
      if (d.data().birthdays?.enabled !== true) continue;
      try {
        greeted += await this.runBirthdays(d.id, today);
      } catch (err) {
        failed++;
        this.log.error(`Birthday greetings for school ${d.id} failed: ${(err as Error).message}`);
      }
    }
    const events = await this.events.runReminders(today);
    const festive = await this.festive.runAll(today);
    return { greeted, reminded: events.reminded, wished: festive.wished, failed: failed + events.failed + festive.failed };
  }
}
