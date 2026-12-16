import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { FirebaseService } from '../../firebase/firebase.service';
import { loadBillingState } from '../../common/billing';
import { sendMail } from '../../common/mailer';
import { esc } from '../../common/platform-mail';
import { isIsoDate, schoolToday } from '../../common/school-date';
import { ADMIN_ROLES } from '../../common/roles';
import { JwtPayload } from '../../common/decorators/current-user.decorator';
import { SelfClockService } from '../gate/self-clock.service';
import { StaffClockService, StaffMember } from '../gate/staff-clock.service';
import { LEAVE_LABEL, LeaveDto, LeaveType } from './leave.dto';

export type LeaveStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'CANCELLED';

/** The longest single request: maternity leave is the longest normal one. */
const MAX_DAYS = 200;
const OWNERS = ['SUPER_ADMIN', 'SCHOOL_OWNER'];

/** School days (Monday to Friday) from one date to another, both counted. */
export function schoolDays(from: string, to: string): number {
  let n = 0;
  for (let t = Date.parse(`${from}T12:00:00Z`); t <= Date.parse(`${to}T12:00:00Z`); t += 86_400_000) {
    const day = new Date(t).getUTCDay();
    if (day !== 0 && day !== 6) n++;
  }
  return n;
}

const longDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const span = (from: string, to: string) => (from === to ? longDate(from) : `${longDate(from)} to ${longDate(to)}`);

/** Staff asking for leave, and school leaders approving or declining it. */
@Injectable()
export class LeaveService {
  constructor(private readonly firebase: FirebaseService, private readonly clock: SelfClockService, private readonly staff: StaffClockService) {}

  private get db() {
    return this.firebase.firestore;
  }

  private get col() {
    return this.db.collection('leaveRequests');
  }

  private view(id: string, d: FirebaseFirestore.DocumentData) {
    return {
      id, staffKey: d.staffKey, name: d.name, role: d.role, type: d.type as LeaveType, from: d.from, to: d.to, days: d.days, reason: d.reason ?? null,
      status: d.status as LeaveStatus, note: d.note ?? null, decidedByName: d.decidedByName ?? null, createdAt: d.createdAt,
    };
  }

  private async nameOf(user: JwtPayload) {
    const u = (await this.db.collection('users').doc(user.sub).get()).data();
    return `${u?.firstName ?? ''} ${u?.lastName ?? ''}`.trim() || user.email;
  }

  private check(dto: LeaveDto) {
    if (!isIsoDate(dto.from) || !isIsoDate(dto.to)) throw new BadRequestException('Choose real dates.');
    if (dto.to < dto.from) throw new BadRequestException('Leave can’t end before it starts.');
    if ((Date.parse(dto.to) - Date.parse(dto.from)) / 86_400_000 >= MAX_DAYS) throw new BadRequestException(`One request can cover up to ${MAX_DAYS} days.`);
    const days = schoolDays(dto.from, dto.to);
    if (!days) throw new BadRequestException('Those dates are a weekend, so no leave is needed.');
    return days;
  }

  /** Saves a request, refusing dates the person already has leave (or a waiting request) for. */
  private async add(schoolId: string, person: StaffMember, dto: LeaveDto, extra: Record<string, unknown>) {
    const days = this.check(dto);
    const ref = this.col.doc();
    const data = {
      schoolId, staffKey: person.key, name: `${person.firstName} ${person.lastName}`.trim(), role: person.role,
      type: dto.type, from: dto.from, to: dto.to, days, reason: dto.reason?.trim() || null, createdAt: new Date(), ...extra,
    };
    const mine = await this.col.where('schoolId', '==', schoolId).where('staffKey', '==', person.key).get();
    const clash = mine.docs.map((d) => d.data()).find((d) => (d.status === 'PENDING' || d.status === 'APPROVED') && d.from <= dto.to && d.to >= dto.from);
    if (clash) throw new BadRequestException(`There is already ${clash.status === 'PENDING' ? 'a request waiting' : 'approved leave'} for ${span(clash.from, clash.to)}.`);
    await ref.set(data);
    return this.view(ref.id, data);
  }

  private sort = <T extends { from: string }>(rows: T[]) => rows.sort((a, b) => b.from.localeCompare(a.from));

  async mine(user: JwtPayload) {
    const key = await this.clock.keyFor(user);
    const snap = await this.col.where('schoolId', '==', user.schoolId).where('staffKey', '==', key).get();
    return this.sort(snap.docs.map((d) => this.view(d.id, d.data())));
  }

  async request(user: JwtPayload, dto: LeaveDto) {
    const key = await this.clock.keyFor(user);
    const person = (await this.staff.member(user.schoolId, key))!;
    if (dto.type !== 'SICK' && dto.from < schoolToday()) throw new BadRequestException('Choose today or a later date. Only sick leave can be in the past.');
    const saved = await this.add(user.schoolId, person, dto, { status: 'PENDING', userId: user.sub });
    await this.tellLeaders(user, saved);
    return saved;
  }

  /** A leader recording leave for someone, such as a driver or cleaner with no account. It is approved straight away. */
  async record(user: JwtPayload, staffKey: string, dto: LeaveDto) {
    const person = await this.staff.member(user.schoolId, staffKey);
    if (!person) throw new NotFoundException('Staff member not found');
    await this.notOwn(user, staffKey);
    return this.add(user.schoolId, person, dto, { status: 'APPROVED', userId: null, decidedBy: user.sub, decidedByName: await this.nameOf(user), decidedAt: new Date() });
  }

  /** A principal can't approve their own leave; the school owner can. */
  private async notOwn(user: JwtPayload, staffKey: string) {
    if (OWNERS.includes(user.role)) return;
    if ((await this.clock.keyFor(user)) === staffKey) throw new ForbiddenException('Someone else must decide your own leave.');
  }

  private async change<T>(schoolId: string, id: string, fn: (d: FirebaseFirestore.DocumentData) => T & Record<string, unknown>) {
    const ref = this.col.doc(id);
    return this.db.runTransaction(async (t: any) => {
      const doc = await t.get(ref);
      const d = doc.data();
      if (!doc.exists || d.schoolId !== schoolId) throw new NotFoundException('Leave request not found');
      const next = { ...d, ...fn(d), updatedAt: new Date() };
      t.set(ref, next);
      return { view: this.view(id, next), userId: next.userId as string | null };
    });
  }

  /** Staff can take back a request, or approved leave that hasn't started. */
  async cancel(user: JwtPayload, id: string) {
    const key = await this.clock.keyFor(user);
    const res = await this.change(user.schoolId, id, (d) => {
      if (d.staffKey !== key) throw new NotFoundException('Leave request not found');
      if (d.status !== 'PENDING' && !(d.status === 'APPROVED' && d.from > schoolToday())) throw new BadRequestException("This leave can't be cancelled now. Ask the school office.");
      return { status: 'CANCELLED' };
    });
    return res.view;
  }

  /** Approves or declines a request. A decision can be changed later, e.g. when plans change. */
  async decide(user: JwtPayload, id: string, status: 'APPROVED' | 'DECLINED', note?: string) {
    const doc = await this.col.doc(id).get();
    if (!doc.exists || doc.data()!.schoolId !== user.schoolId) throw new NotFoundException('Leave request not found');
    await this.notOwn(user, doc.data()!.staffKey);
    const decidedByName = await this.nameOf(user);
    const res = await this.change(user.schoolId, id, (d) => {
      if (d.status === 'CANCELLED') throw new BadRequestException('This request was cancelled.');
      if (d.status === status) throw new BadRequestException(`This request is already ${status.toLowerCase()}.`);
      return { status, note: note?.trim() || null, decidedBy: user.sub, decidedByName, decidedAt: new Date() };
    });
    if (res.userId) await this.tellStaff(user.schoolId, res.userId, res.view);
    return res.view;
  }

  /** Every request in the school: waiting ones first, then the latest. */
  async all(schoolId: string) {
    const snap = await this.col.where('schoolId', '==', schoolId).get();
    const rows = this.sort(snap.docs.map((d) => this.view(d.id, d.data())));
    return [...rows.filter((r) => r.status === 'PENDING').reverse(), ...rows.filter((r) => r.status !== 'PENDING')].slice(0, 500);
  }

  /** For the dashboard: how many requests wait for a decision. */
  async waiting(schoolId: string) {
    const snap = await this.col.where('schoolId', '==', schoolId).where('status', '==', 'PENDING').get();
    return { waiting: snap.docs.length };
  }

  // ----- Emails. The reason stays out of them: it can be private, so it is only shown in the app. -----

  /** A demo school's people are made up: never email them. */
  private async mailFrom(schoolId: string) {
    if ((await loadBillingState(this.db, schoolId)).demo) return null;
    return String((await this.db.collection('schools').doc(schoolId).get()).data()?.name ?? 'Your school');
  }

  private async mail(to: string[], subject: string, lines: string[], fromName: string) {
    const html = lines.map((l) => `<p>${esc(l)}</p>`).join('');
    await Promise.all([...new Set(to)].map((email) => sendMail(email, subject, lines.join('\n\n'), html, { fromName })));
  }

  private async tellLeaders(user: JwtPayload, r: ReturnType<LeaveService['view']>) {
    const school = await this.mailFrom(user.schoolId);
    if (!school) return;
    const snap = await this.db.collection('users').where('schoolId', '==', user.schoolId).get();
    const to = snap.docs.filter((d) => d.id !== user.sub && ADMIN_ROLES.includes(d.data().role) && d.data().status !== 'DISABLED' && d.data().email).map((d) => d.data().email as string);
    await this.mail(to, `Leave request from ${r.name}`, [
      `${r.name} has asked for ${LEAVE_LABEL[r.type].toLowerCase()}: ${span(r.from, r.to)} (${r.days} school ${r.days === 1 ? 'day' : 'days'}).`,
      'Sign in to School Precise and open Leave to approve or decline it.',
    ], school);
  }

  private async tellStaff(schoolId: string, userId: string, r: ReturnType<LeaveService['view']>) {
    const school = await this.mailFrom(schoolId);
    const u = (await this.db.collection('users').doc(userId).get()).data();
    if (!school || !u?.email || u.schoolId !== schoolId || u.status === 'DISABLED') return;
    const verb = r.status === 'APPROVED' ? 'approved' : 'declined';
    await this.mail([u.email], `Your leave was ${verb}`, [
      `Your ${LEAVE_LABEL[r.type].toLowerCase()} for ${span(r.from, r.to)} was ${verb} by ${r.decidedByName}.`,
      ...(r.note ? [`Note: ${r.note}`] : []),
    ], school);
  }
}
