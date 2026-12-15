import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { FirebaseService } from '../../firebase/firebase.service';
import { loadBillingState } from '../../common/billing';
import { isIsoDate, schoolToday } from '../../common/school-date';
import { JwtPayload } from '../../common/decorators/current-user.decorator';
import { MessagesService } from './messages.service';
import { addDays, daysBetween, eventAnnouncementText, eventReminderText } from './automations';
import { EventDto } from './dto/events.dto';

/** The longest gap a reminder can have: events further away than this are left for later days. */
const MAX_DAYS_BEFORE = 14;

/** School events (PTA meetings, sports day, open day…) with reminders to parents before each one. */
@Injectable()
export class EventsService {
  private readonly log = new Logger('Events');

  constructor(private readonly firebase: FirebaseService, private readonly messages: MessagesService) {}

  private get db() {
    return this.firebase.firestore;
  }

  private view(id: string, d: FirebaseFirestore.DocumentData) {
    return {
      id, title: d.title, date: d.date, endDate: d.endDate ?? null, time: d.time ?? null, location: d.location ?? null, details: d.details ?? null,
      classIds: d.classIds ?? [], reminders: d.reminders, remindersSent: d.remindersSent ?? [], createdByName: d.createdByName ?? null,
    };
  }

  private async clean(schoolId: string, dto: EventDto) {
    if (!isIsoDate(dto.date) || (dto.endDate && !isIsoDate(dto.endDate))) throw new BadRequestException('That date is not valid.');
    if (dto.endDate && dto.endDate < dto.date) throw new BadRequestException('The event can’t end before it starts.');
    const classIds = [...new Set(dto.classIds ?? [])];
    if (classIds.length) {
      const snap = await this.db.collection('classes').where('schoolId', '==', schoolId).get();
      const ok = new Set(snap.docs.filter((d) => d.data().status !== 'INACTIVE').map((d) => d.id));
      if (classIds.some((c) => !ok.has(c))) throw new BadRequestException("One of the chosen classes wasn't found.");
    }
    const t = (v?: string | null) => (v && v.trim() ? v.trim() : null);
    return {
      title: dto.title.trim(), date: dto.date, endDate: dto.endDate && dto.endDate > dto.date ? dto.endDate : null,
      time: t(dto.time), location: t(dto.location), details: t(dto.details), classIds,
      reminders: { daysBefore: [...new Set(dto.reminders.daysBefore)].sort((a, b) => b - a), sms: dto.reminders.sms, email: dto.reminders.email },
    };
  }

  /** Upcoming and recent events (from 30 days ago), soonest first. */
  async list(schoolId: string, today = schoolToday()) {
    const snap = await this.db.collection('schoolEvents').where('schoolId', '==', schoolId).get();
    const from = addDays(today, -30);
    return snap.docs
      .map((d) => this.view(d.id, d.data()))
      .filter((e) => (e.endDate ?? e.date) >= from)
      .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  }

  private async byName(user: JwtPayload) {
    const me = await this.db.collection('users').doc(user.sub).get();
    return me.exists ? `${me.data()!.firstName ?? ''} ${me.data()!.lastName ?? ''}`.trim() || user.email : user.email;
  }

  async create(schoolId: string, user: JwtPayload, dto: EventDto) {
    const data = await this.clean(schoolId, dto);
    if (data.date < schoolToday()) throw new BadRequestException('Choose today or a later date.');
    const ref = this.db.collection('schoolEvents').doc();
    const byName = await this.byName(user);
    await ref.set({ schoolId, ...data, remindersSent: [], createdBy: user.sub, createdByName: byName, createdAt: new Date() });
    const announced = dto.announce ? await this.announce(schoolId, ref.id, data, user.sub, byName) : null;
    return { ...this.view(ref.id, (await ref.get()).data()!), announced };
  }

  async update(schoolId: string, user: JwtPayload, id: string, dto: EventDto) {
    const ref = this.db.collection('schoolEvents').doc(id);
    const doc = await ref.get();
    if (!doc.exists || doc.data()!.schoolId !== schoolId) throw new NotFoundException('Event not found');
    const data = await this.clean(schoolId, dto);
    // A new date means the reminders start over.
    const remindersSent = data.date === doc.data()!.date ? doc.data()!.remindersSent ?? [] : [];
    await ref.set({ ...doc.data(), ...data, remindersSent, updatedBy: user.sub, updatedAt: new Date() });
    const announced = dto.announce ? await this.announce(schoolId, id, data, user.sub, await this.byName(user)) : null;
    return { ...this.view(id, (await ref.get()).data()!), announced };
  }

  async remove(schoolId: string, id: string) {
    const ref = this.db.collection('schoolEvents').doc(id);
    const doc = await ref.get();
    if (!doc.exists || doc.data()!.schoolId !== schoolId) throw new NotFoundException('Event not found');
    await ref.delete();
    return { id };
  }

  private async announce(schoolId: string, eventId: string, e: Awaited<ReturnType<EventsService['clean']>>, by: string, byName: string) {
    const list = await this.messages.families(schoolId, { classIds: e.classIds });
    if (!list.length) return { students: 0 };
    const res = await this.messages.deliver(schoolId, list, {
      text: eventAnnouncementText(e), sms: e.reminders.sms, email: e.reminders.email, subject: e.title,
      audience: e.classIds.length ? 'CLASSES' : 'ALL', classIds: e.classIds, by, byName, automation: `EVENT:${eventId}`,
    });
    return res.counts;
  }

  /** A parent's upcoming events: whole-school ones and those for their children's classes. */
  async forParent(user: JwtPayload, today = schoolToday()) {
    const me = await this.db.collection('users').doc(user.sub).get();
    if (!me.exists || me.data()!.role !== 'PARENT' || me.data()!.status !== 'ACTIVE') throw new ForbiddenException('Your account is not active.');
    const kids = await Promise.all((me.data()!.childIds ?? []).map((id: string) => this.db.collection('students').doc(id).get()));
    const classes = new Set(kids.filter((k) => k.exists && k.data()!.schoolId === user.schoolId).map((k) => k.data()!.classId));
    const snap = await this.db.collection('schoolEvents').where('schoolId', '==', user.schoolId).get();
    return snap.docs
      .map((d) => d.data())
      .filter((e) => (e.endDate ?? e.date) >= today && (!e.classIds?.length || e.classIds.some((c: string) => classes.has(c))))
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 20)
      .map((e) => ({ title: e.title, date: e.date, endDate: e.endDate ?? null, time: e.time ?? null, location: e.location ?? null, details: e.details ?? null }));
  }

  /**
   * Sends today's event reminders for every school. Each event's reminder for a given day goes once,
   * even if the job runs twice. Returns how many families were reminded.
   */
  async runReminders(today = schoolToday()) {
    const snap = await this.db.collection('schoolEvents').where('date', '>=', today).where('date', '<=', addDays(today, MAX_DAYS_BEFORE)).get();
    const billing = new Map<string, boolean>();
    let reminded = 0, failed = 0;
    for (const doc of snap.docs) {
      const e = doc.data();
      const days = daysBetween(today, e.date);
      if (!(e.reminders?.daysBefore ?? []).includes(days)) continue;
      try {
        if (!billing.has(e.schoolId)) {
          const b = await loadBillingState(this.db, e.schoolId, today);
          billing.set(e.schoolId, !(b.enforced && b.status === 'READ_ONLY'));
        }
        if (!billing.get(e.schoolId)) continue;
        try {
          await this.db.collection('automationSends').doc(`${e.schoolId}__EVENT__${doc.id}__${today}`).create({ schoolId: e.schoolId, kind: 'EVENT', eventId: doc.id, date: today, createdAt: new Date() });
        } catch (err) {
          if ((err as { code?: number }).code === 6) continue; // already reminded today
          throw err;
        }
        const list = await this.messages.families(e.schoolId, { classIds: (e.classIds ?? []).length ? e.classIds : undefined }).catch((err) => {
          // A class that has since been closed: remind the classes that are left.
          if (err instanceof BadRequestException) return this.messages.families(e.schoolId, { keep: (_id, s) => (e.classIds as string[]).includes(s.classId) });
          throw err;
        });
        if (list.length) {
          await this.messages.deliver(e.schoolId, list, {
            text: eventReminderText(e as never, today), sms: !!e.reminders.sms, email: !!e.reminders.email, subject: `Reminder: ${e.title}`,
            audience: 'EVENT', classIds: e.classIds ?? [], by: 'system', byName: 'Automatic event reminder', automation: `EVENT:${doc.id}`,
          });
          reminded += list.length;
        }
        await doc.ref.update({ remindersSent: [...(e.remindersSent ?? []), today] });
      } catch (err) {
        failed++;
        this.log.error(`Reminder for event ${doc.id} failed: ${(err as Error).message}`);
      }
    }
    return { reminded, failed };
  }
}
