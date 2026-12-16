import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { FirebaseService } from '../../firebase/firebase.service';
import { schoolToday } from '../../common/school-date';
import { JwtPayload } from '../../common/decorators/current-user.decorator';
import { ScanAction, ScanMode, REPEAT_WINDOW_MS, newCode, timeAt, toDate } from './gate-shared';

const ROLE_LABEL: Record<string, string> = {
  SCHOOL_OWNER: 'School owner',
  SUPER_ADMIN: 'Administrator',
  PRINCIPAL: 'Principal',
  VICE_PRINCIPAL: 'Vice principal',
  ACCOUNTANT: 'Accountant',
  TEACHER: 'Teacher',
};

/**
 * Someone who works at the school: a teacher record (T_<id>), a staff account not linked to one (U_<id>),
 * or other staff with no account, such as security, cleaners and drivers (O_<id>).
 */
export interface StaffMember {
  key: string;
  firstName: string;
  lastName: string;
  role: string;
  number: string;
  email: string;
  /** Small photo (teachers only, when the school has added one). */
  photo: string | null;
}

/** How someone clocked: their ID card at the gate, the school's clock-in QR on their own phone, or a selfie. */
export type ClockMethod = 'CARD' | 'QR' | 'SELFIE';
export interface ClockVia { method: ClockMethod; selfie?: string; selfieThumb?: string; /** How far from school the selfie was taken, when the school checks. */ distanceM?: number | null }

export const isStaffKey = (key: string) => /^[TUO]_[A-Za-z0-9_-]{1,128}$/.test(key);
const COLLECTION = { T: 'teachers', U: 'users', O: 'otherStaff' } as const;

/**
 * Staff clock in and out at the gate with their own ID cards. Card codes live in their own
 * collection (staffCards), so they never travel with the teacher or account records.
 */
@Injectable()
export class StaffClockService {
  constructor(private readonly firebase: FirebaseService) {}

  private get db() {
    return this.firebase.firestore;
  }

  private cardRef = (schoolId: string, key: string) => this.db.collection('staffCards').doc(`${schoolId}__${key}`);
  private clockRef = (schoolId: string, date: string, key: string) => this.db.collection('staffClock').doc(`${schoolId}__${date}__${key}`);

  private fromTeacher(id: string, t: FirebaseFirestore.DocumentData): StaffMember {
    return {
      key: `T_${id}`, firstName: t.firstName ?? '', lastName: t.lastName ?? '',
      role: t.department ? `Teacher · ${t.department}` : 'Teacher', number: t.employeeNumber ?? '', email: t.email ?? '', photo: t.photoThumb ?? null,
    };
  }

  private fromOther(id: string, o: FirebaseFirestore.DocumentData): StaffMember {
    return { key: `O_${id}`, firstName: o.firstName ?? '', lastName: o.lastName ?? '', role: o.role || 'Staff', number: o.staffNumber ?? '', email: o.email ?? '', photo: null };
  }

  private fromUser(id: string, u: FirebaseFirestore.DocumentData): StaffMember {
    return { key: `U_${id}`, firstName: u.firstName ?? '', lastName: u.lastName ?? '', role: ROLE_LABEL[u.role] ?? 'Staff', number: '', email: u.email ?? '', photo: null };
  }

  /** Everyone who clocks in: active teachers, staff accounts (principal, accountant…) that aren't a teacher's, and other staff. */
  async roster(schoolId: string): Promise<StaffMember[]> {
    const [teachers, users, others] = await Promise.all([
      this.db.collection('teachers').where('schoolId', '==', schoolId).get(),
      this.db.collection('users').where('schoolId', '==', schoolId).get(),
      this.db.collection('otherStaff').where('schoolId', '==', schoolId).get(),
    ]);
    const people = [
      ...others.docs.filter((d) => d.data().status !== 'INACTIVE').map((d) => this.fromOther(d.id, d.data())),
      ...teachers.docs.filter((d) => d.data().status !== 'INACTIVE').map((d) => this.fromTeacher(d.id, d.data())),
      ...users.docs
        .filter((d) => { const u = d.data(); return u.role !== 'PARENT' && u.status !== 'DISABLED' && !u.teacherId; })
        .map((d) => this.fromUser(d.id, d.data())),
    ];
    return people.sort((a, b) => `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`));
  }

  /** One staff member, or null if they have left or their account is switched off. */
  async member(schoolId: string, key: string): Promise<StaffMember | null> {
    if (!isStaffKey(key)) return null;
    const [kind, id] = [key.slice(0, 1) as keyof typeof COLLECTION, key.slice(2)];
    const doc = await this.db.collection(COLLECTION[kind]).doc(id).get();
    const d = doc.data();
    if (!doc.exists || d!.schoolId !== schoolId) return null;
    if (kind === 'T') return d!.status === 'INACTIVE' ? null : this.fromTeacher(id, d!);
    if (kind === 'O') return d!.status === 'INACTIVE' ? null : this.fromOther(id, d!);
    return d!.role === 'PARENT' || d!.status === 'DISABLED' ? null : this.fromUser(id, d!);
  }

  /** Card details for every staff member, giving anyone without a card a new code. */
  async cards(schoolId: string) {
    const [people, cardsSnap, school] = await Promise.all([
      this.roster(schoolId),
      this.db.collection('staffCards').where('schoolId', '==', schoolId).get(),
      this.db.collection('schools').doc(schoolId).get(),
    ]);
    const codes = new Map(cardsSnap.docs.map((d) => [d.data().staffKey as string, d.data().code as string]));
    const batch = this.db.batch();
    let added = 0;
    const cards = people.map((p) => {
      let code = codes.get(p.key);
      if (!code) {
        code = newCode();
        batch.set(this.cardRef(schoolId, p.key), { schoolId, staffKey: p.key, code, issuedAt: new Date() });
        added++;
      }
      return { ...p, qr: `SP1-${code}` };
    });
    if (added) await batch.commit();
    // Cards are printed, so they use the full photo, read only for staff who have one.
    const withPhoto = cards.filter((c) => c.photo && c.key.startsWith('T_'));
    const full = new Map(
      (await Promise.all(withPhoto.map((c) => this.db.collection('teacherPhotos').doc(c.key.slice(2)).get())))
        .filter((d) => d.exists && d.data()!.schoolId === schoolId)
        .map((d) => [`T_${d.id}`, d.data()!.photo as string]),
    );
    const sch = school.data() ?? {};
    return { school: { name: sch.name ?? '', logo: sch.logo ?? null, motto: sch.motto ?? '', phone: sch.phone ?? '' }, cards: cards.map((c) => ({ ...c, photo: full.get(c.key) ?? c.photo })) };
  }

  /** How someone clocked in and out on a day, with the small selfies when they used one. */
  private how(c?: FirebaseFirestore.DocumentData) {
    return {
      inMethod: (c?.clockInMethod as ClockMethod | undefined) ?? (c?.clockInAt ? 'CARD' : null),
      outMethod: (c?.clockOutMethod as ClockMethod | undefined) ?? (c?.clockOutAt ? 'CARD' : null),
      inSelfie: (c?.clockInSelfie as string | undefined) ?? null,
      outSelfie: (c?.clockOutSelfie as string | undefined) ?? null,
    };
  }

  /** The full selfie someone took to clock in or out, for a school leader checking it against their photo. */
  async selfie(schoolId: string, date: string, key: string, side: 'IN' | 'OUT') {
    if (!isStaffKey(key)) throw new NotFoundException('Selfie not found');
    const doc = await this.db.collection('staffSelfies').doc(`${schoolId}__${date}__${key}__${side}`).get();
    if (!doc.exists || doc.data()!.schoolId !== schoolId) throw new NotFoundException('Selfie not found');
    return { photo: doc.data()!.photo as string, at: timeAt(toDate(doc.data()!.at)!), distanceM: (doc.data()!.distanceM as number | null) ?? null };
  }

  /** A lost card: a new code, so the old card stops working. */
  async reissue(schoolId: string, key: string) {
    if (!isStaffKey(key) || !(await this.member(schoolId, key))) throw new NotFoundException('Staff member not found');
    const code = newCode();
    await this.cardRef(schoolId, key).set({ schoolId, staffKey: key, code, issuedAt: new Date() });
    return { key, qr: `SP1-${code}` };
  }

  /** The staff member a card code belongs to, or null if it isn't a staff card of this school. */
  async findByCode(schoolId: string, code: string) {
    const found = await this.db.collection('staffCards').where('schoolId', '==', schoolId).where('code', '==', code).limit(1).get();
    return found.empty ? null : (found.docs[0].data().staffKey as string);
  }

  /**
   * Clock a staff member in or out; mirrors the students' rules, with the school's staff "late after" time.
   * `via` says how: their ID card at the gate, the school's clock-in QR on their own phone, or a selfie.
   */
  async scan(schoolId: string, user: JwtPayload, key: string, mode: ScanMode, staffLateAfter: string | null, via: ClockVia = { method: 'CARD' }) {
    const person = await this.member(schoolId, key);
    if (!person) throw new BadRequestException('This staff card belongs to someone who no longer works at the school.');
    const now = new Date();
    const date = schoolToday(now);
    const time = timeAt(now);
    const name = `${person.firstName} ${person.lastName}`.trim();
    const ref = this.clockRef(schoolId, date, key);

    const result = await this.db.runTransaction(async (t: any) => {
      const snap = await t.get(ref);
      const c = snap.exists ? snap.data() : null;
      const inAt = toDate(c?.clockInAt);
      const outAt = toDate(c?.clockOutAt);
      const base = { schoolId, date, staffKey: key, name, role: person.role, number: person.number };

      let action: ScanAction;
      if (mode === 'IN') action = inAt ? 'ALREADY_IN' : 'IN';
      else if (mode === 'OUT') action = outAt ? 'ALREADY_OUT' : 'OUT';
      else if (!inAt && !outAt) action = 'IN';
      else if (outAt) action = 'ALREADY_OUT';
      else action = now.getTime() - inAt!.getTime() < REPEAT_WINDOW_MS ? 'ALREADY_IN' : 'OUT';

      const late = action === 'IN' ? !!staffLateAfter && time > staffLateAfter : !!c?.late;
      const how = (side: 'In' | 'Out') => ({ [`clock${side}Method`]: via.method, [`clock${side}Selfie`]: via.selfieThumb ?? null });
      const kept = (side: 'In' | 'Out') => ({ [`clock${side}Method`]: c?.[`clock${side}Method`] ?? (c?.[`clock${side}At`] ? 'CARD' : null), [`clock${side}Selfie`]: c?.[`clock${side}Selfie`] ?? null });
      if (action === 'IN') t.set(ref, { ...base, clockInAt: now, clockInBy: user.sub, ...how('In'), clockOutAt: outAt ?? null, clockOutBy: c?.clockOutBy ?? null, ...kept('Out'), late, updatedAt: now });
      if (action === 'OUT') t.set(ref, { ...base, clockInAt: inAt ?? null, clockInBy: c?.clockInBy ?? null, ...kept('In'), clockOutAt: now, clockOutBy: user.sub, ...how('Out'), late, updatedAt: now });
      return { action, late, inAt: action === 'IN' ? now : inAt, outAt: action === 'OUT' ? now : outAt };
    });
    // The full selfie is kept apart from the day's list, which carries only a small one.
    if (via.selfie && (result.action === 'IN' || result.action === 'OUT')) {
      await this.db.collection('staffSelfies').doc(`${ref.id}__${result.action}`).set({ schoolId, staffKey: key, date, side: result.action, photo: via.selfie, distanceM: via.distanceM ?? null, at: now });
    }

    return {
      who: 'STAFF' as const,
      action: result.action,
      // Shown on the same result card as a student's: the role in place of the class, the staff number in place of the admission number.
      student: { id: key, name, admissionNumber: person.number, className: person.role, photo: person.photo },
      time,
      clockIn: result.inAt ? timeAt(result.inAt) : null,
      clockOut: result.outAt ? timeAt(result.outAt) : null,
      late: result.action === 'IN' && result.late,
      marked: null,
    };
  }

  /** A day's staff attendance: everyone on the roster, with their clock times. */
  async day(schoolId: string, date: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new BadRequestException('Use a date like 2026-10-23.');
    const [people, clockSnap, leaveSnap] = await Promise.all([
      this.roster(schoolId),
      this.db.collection('staffClock').where('schoolId', '==', schoolId).where('date', '==', date).get(),
      this.db.collection('leaveRequests').where('schoolId', '==', schoolId).where('status', '==', 'APPROVED').get(),
    ]);
    const clocks = new Map(clockSnap.docs.map((d) => [d.data().staffKey as string, d.data()]));
    const away = new Set(leaveSnap.docs.map((d) => d.data()).filter((l) => l.from <= date && l.to >= date).map((l) => l.staffKey as string));
    const rows = people.map((p) => {
      const c = clocks.get(p.key);
      const inAt = toDate(c?.clockInAt);
      const outAt = toDate(c?.clockOutAt);
      return { ...p, clockIn: inAt ? timeAt(inAt) : null, clockOut: outAt ? timeAt(outAt) : null, late: !!c?.late, onLeave: away.has(p.key), ...this.how(c) };
    });
    // Someone clocked in that day who has since left still shows, so the record stays complete.
    for (const [key, c] of clocks) {
      if (rows.some((r) => r.key === key)) continue;
      const inAt = toDate(c.clockInAt);
      const outAt = toDate(c.clockOutAt);
      const [firstName, ...rest] = String(c.name ?? '').split(' ');
      rows.push({ key, firstName, lastName: rest.join(' '), role: c.role ?? '', number: c.number ?? '', email: '', photo: null, clockIn: inAt ? timeAt(inAt) : null, clockOut: outAt ? timeAt(outAt) : null, late: !!c.late, onLeave: away.has(key), ...this.how(c) });
    }
    const arrived = rows.filter((r) => r.clockIn || r.clockOut);
    return {
      date,
      total: people.length,
      arrived: arrived.length,
      late: rows.filter((r) => r.late).length,
      // Someone on leave isn't missing. If they came in anyway, they count as arrived.
      onLeave: rows.filter((r) => r.onLeave && !r.clockIn && !r.clockOut).length,
      notIn: people.filter((p) => { const r = rows.find((x) => x.key === p.key)!; return !r.clockIn && !r.clockOut && !r.onLeave; }).length,
      staff: rows,
    };
  }

  /** Today's staff scans, for the gate screen's totals and list. */
  async todayEvents(schoolId: string, date: string) {
    const snap = await this.db.collection('staffClock').where('schoolId', '==', schoolId).where('date', '==', date).get();
    return snap.docs.map((d) => d.data());
  }
}
