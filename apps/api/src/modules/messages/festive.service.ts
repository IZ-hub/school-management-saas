import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { FirebaseService } from '../../firebase/firebase.service';
import { loadBillingState } from '../../common/billing';
import { isIsoDate, schoolToday } from '../../common/school-date';
import { MessagesService } from './messages.service';
import { OCCASIONS, OCCASION_KEYS, OccasionKey, nextDate, oncePerFamily } from './festive';
import { FestiveDto } from './dto/messages.dto';

interface Saved {
  sms?: boolean;
  email?: boolean;
  occasions?: Partial<Record<OccasionKey, { on: boolean; text: string; date?: string | null }>>;
  custom?: { id: string; name: string; date: string; text: string }[];
}

/** Festive greetings to parents: each school turns on the occasions it keeps, and adds its own. All are off to begin with. */
@Injectable()
export class FestiveService {
  private readonly log = new Logger('Festive');

  constructor(private readonly firebase: FirebaseService, private readonly messages: MessagesService) {}

  private get db() {
    return this.firebase.firestore;
  }

  private async saved(schoolId: string): Promise<Saved> {
    return ((await this.db.collection('schoolAutomations').doc(schoolId).get()).data()?.festive as Saved | undefined) ?? {};
  }

  async settings(schoolId: string, today = schoolToday()) {
    const [s, list] = await Promise.all([this.saved(schoolId), this.messages.families(schoolId)]);
    const families = oncePerFamily(list);
    return {
      sms: s.sms ?? false,
      email: s.email ?? true,
      occasions: OCCASION_KEYS
        .map((key) => {
          const o = s.occasions?.[key];
          const choosesDate = OCCASIONS[key].when === 'SET';
          return { key, name: OCCASIONS[key].name, choosesDate, on: o?.on ?? false, text: o?.text || OCCASIONS[key].text, date: nextDate(key, today, o?.date) };
        })
        .sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999')),
      custom: (s.custom ?? []).filter((c) => c.date >= today).sort((a, b) => a.date.localeCompare(b.date)),
      families: { total: families.length, withPhone: families.filter((f) => f.phone).length, withEmail: families.filter((f) => f.emails.length).length },
    };
  }

  async save(schoolId: string, userId: string, dto: FestiveDto, today = schoolToday()) {
    const occasions: Saved['occasions'] = {};
    for (const o of dto.occasions) {
      const { name, when, text } = OCCASIONS[o.key];
      const date = when === 'SET' ? o.date || null : null;
      if (date && !isIsoDate(date)) throw new BadRequestException(`Choose a real date for ${name}.`);
      if (when === 'SET' && o.on && (!date || date < today)) throw new BadRequestException(`Choose the date for ${name}, today or later.`);
      occasions[o.key] = { on: o.on, text: o.text.trim() || text, date };
    }
    const custom = dto.custom.map((c) => {
      if (!isIsoDate(c.date) || c.date < today) throw new BadRequestException(`Choose a date for "${c.name}", today or later.`);
      return { id: c.id, name: c.name.trim(), date: c.date, text: c.text.trim() };
    });
    if (new Set(custom.map((c) => c.id)).size !== custom.length) throw new BadRequestException('Two of your own occasions have the same id. Reload the page and try again.');
    const ref = this.db.collection('schoolAutomations').doc(schoolId);
    const existing = (await ref.get()).data() ?? {};
    const before = (existing.festive as Saved | undefined)?.occasions ?? {};
    await ref.set({ ...existing, schoolId, festive: { sms: dto.sms, email: dto.email, occasions: { ...before, ...occasions }, custom }, updatedBy: userId, updatedAt: new Date() });
    return this.settings(schoolId, today);
  }

  /** Sends the greetings due today for one school, each at most once. Returns how many families were greeted. */
  async run(schoolId: string, s: Saved, today = schoolToday()): Promise<number> {
    const due = [
      ...OCCASION_KEYS.filter((k) => s.occasions?.[k]?.on && nextDate(k, today, s.occasions[k]!.date) === today).map((k) => ({ id: k as string, name: OCCASIONS[k].name, text: s.occasions![k]!.text })),
      ...(s.custom ?? []).filter((c) => c.date === today).map((c) => ({ id: `CUSTOM_${c.id}`, name: c.name, text: c.text })),
    ];
    if (!due.length) return 0;
    const billing = await loadBillingState(this.db, schoolId, today);
    if (billing.enforced && billing.status === 'READ_ONLY') return 0;
    const families = oncePerFamily(await this.messages.families(schoolId));
    if (!families.length) return 0;
    let greeted = 0;
    for (const o of due) {
      try {
        await this.db.collection('automationSends').doc(`${schoolId}__FESTIVE__${o.id}__${today}`).create({ schoolId, kind: 'FESTIVE', occasion: o.id, date: today, createdAt: new Date() });
      } catch (err) {
        if ((err as { code?: number }).code === 6) continue; // already sent today
        throw err;
      }
      await this.messages.deliver(schoolId, families, {
        text: o.text, sms: !!s.sms, email: s.email ?? true, subject: `${o.name} greetings from {school}`,
        audience: 'FESTIVE', by: 'system', byName: `Automatic greeting: ${o.name}`, automation: `FESTIVE:${o.id}`,
      });
      greeted += families.length;
    }
    return greeted;
  }

  async runAll(today = schoolToday()) {
    const snap = await this.db.collection('schoolAutomations').get();
    let wished = 0, failed = 0;
    for (const d of snap.docs) {
      if (!d.data().festive) continue;
      try {
        wished += await this.run(d.id, d.data().festive as Saved, today);
      } catch (err) {
        failed++;
        this.log.error(`Festive greetings for school ${d.id} failed: ${(err as Error).message}`);
      }
    }
    return { wished, failed };
  }
}
