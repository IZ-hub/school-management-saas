import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import { FirebaseService } from '../../firebase/firebase.service';
import { open, seal } from '../../common/secret-box';
import { schoolToday } from '../../common/school-date';
import { JwtPayload } from '../../common/decorators/current-user.decorator';
import { GateService } from './gate.service';
import { StaffClockService } from './staff-clock.service';
import { timeAt, toDate } from './gate-shared';

/** The school's clock-in QR changes this often, so a photo of it is soon useless. */
export const CLOCK_WINDOW_MS = 30_000;
/** A code scanned up to this many windows late still counts (a slow camera, a slow network). */
const GRACE_WINDOWS = 2;
/** What the clock-in QR holds: a prefix, the time window and a signature. */
const CLOCK_PREFIX = 'SPC1';

export interface SelfClockOptions { qr: boolean; selfie: boolean }
const DEFAULTS: SelfClockOptions = { qr: true, selfie: true };

/** Where the school is. When set, a selfie only counts within `radiusM` metres of it. */
export interface SchoolPlace { lat: number; lng: number; radiusM: number }
export interface Position { lat: number; lng: number; accuracy?: number }
/** A phone indoors can be this far out, so that much benefit of the doubt is given; more than this is too vague to trust. */
const MAX_ACCURACY_M = 100;

/** Metres between two points on the earth. */
export function metresBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return Math.round(2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h))));
}

/**
 * Staff clocking themselves in and out on their own phone: by scanning the school's clock-in QR
 * (shown on a screen at school, changing every 30 seconds) or by taking a selfie a school leader can check.
 */
@Injectable()
export class SelfClockService {
  constructor(private readonly firebase: FirebaseService, private readonly gate: GateService, private readonly staff: StaffClockService) {}

  private get db() {
    return this.firebase.firestore;
  }

  async options(schoolId: string): Promise<SelfClockOptions> {
    const d = (await this.db.collection('schools').doc(schoolId).get()).data()?.gate?.selfClock;
    return { ...DEFAULTS, ...(d ?? {}) };
  }

  async place(schoolId: string): Promise<SchoolPlace | null> {
    return ((await this.db.collection('schools').doc(schoolId).get()).data()?.gate?.place as SchoolPlace | undefined) ?? null;
  }

  /** Sets where the school is (a leader standing at school), or clears it so selfies work anywhere. */
  async savePlace(schoolId: string, place: SchoolPlace | null) {
    const ref = this.db.collection('schools').doc(schoolId);
    const gate = (await ref.get()).data()?.gate ?? {};
    await ref.update({ gate: { ...gate, place } });
    return this.place(schoolId);
  }

  /** Refuses a selfie taken away from school, when the school has set its location. Returns how far away it was. */
  private async checkPlace(schoolId: string, at?: Position): Promise<number | null> {
    const place = await this.place(schoolId);
    if (!place) return null;
    if (!at) throw new BadRequestException('Turn on location for this site, so we can check you are at school.');
    const accuracy = at.accuracy ?? 0;
    if (accuracy > 1000) throw new BadRequestException("Your phone isn't sure where you are. Turn on GPS, step outside and try again.");
    const distance = metresBetween(place, at);
    if (distance - Math.min(accuracy, MAX_ACCURACY_M) > place.radiusM) {
      throw new BadRequestException(`You seem to be ${distance >= 1000 ? `${(distance / 1000).toFixed(1)} km` : `${distance} m`} from school. Selfies only work at school; scan the school QR or ask the office.`);
    }
    return distance;
  }

  async saveOptions(schoolId: string, opts: SelfClockOptions) {
    const ref = this.db.collection('schools').doc(schoolId);
    const gate = (await ref.get()).data()?.gate ?? {};
    await ref.update({ gate: { ...gate, selfClock: { qr: opts.qr, selfie: opts.selfie } } });
    return this.options(schoolId);
  }

  /** The school's private key for clock-in codes, made the first time it is needed. Never sent to anyone. */
  private async secret(schoolId: string): Promise<string> {
    const ref = this.db.collection('schoolSecrets').doc(schoolId);
    const d = (await ref.get()).data();
    const kept = d?.clockSecret ? open(d.clockSecret) : null;
    if (kept) return kept;
    const fresh = crypto.randomBytes(32).toString('hex');
    // Other settings (the SMS and Paystack keys) share this document, so keep them.
    await ref.set({ ...(d ?? {}), schoolId, clockSecret: seal(fresh) });
    return fresh;
  }

  private sign(secret: string, schoolId: string, window: number) {
    return crypto.createHmac('sha256', secret).update(`${schoolId}:${window}`).digest('base64url').slice(0, 12);
  }

  /** The code for the clock-in screen right now, and how long until it changes. */
  async screenCode(schoolId: string, now = Date.now()) {
    const window = Math.floor(now / CLOCK_WINDOW_MS);
    const school = (await this.db.collection('schools').doc(schoolId).get()).data() ?? {};
    return {
      code: `${CLOCK_PREFIX}-${window}-${this.sign(await this.secret(schoolId), schoolId, window)}`,
      changesInMs: (window + 1) * CLOCK_WINDOW_MS - now,
      school: { name: school.name ?? '', logo: school.logo ?? null },
    };
  }

  private async checkCode(schoolId: string, raw: string, now = Date.now()) {
    const m = /^SPC1-(\d+)-([A-Za-z0-9_-]{12})$/.exec(raw.trim());
    if (!m) throw new BadRequestException("That isn't the school's clock-in code. Scan the QR on the clock-in screen.");
    const window = Number(m[1]);
    const current = Math.floor(now / CLOCK_WINDOW_MS);
    const expected = this.sign(await this.secret(schoolId), schoolId, window);
    const same = expected.length === m[2].length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(m[2]));
    if (!same) throw new BadRequestException("That code isn't from your school's clock-in screen.");
    if (window > current || current - window > GRACE_WINDOWS) throw new BadRequestException('That code has expired. Scan the screen again.');
  }

  /** Which staff record the signed-in person clocks as: their teacher record if linked, otherwise their account. */
  private async keyFor(user: JwtPayload) {
    const me = await this.db.collection('users').doc(user.sub).get();
    if (!me.exists || me.data()!.schoolId !== user.schoolId || me.data()!.status === 'DISABLED') throw new ForbiddenException('Your account is not active.');
    const teacherId = me.data()!.teacherId as string | undefined;
    const key = teacherId ? `T_${teacherId}` : `U_${user.sub}`;
    if (!(await this.staff.member(user.schoolId, key))) throw new ForbiddenException('Your staff record is not active. Ask the school office.');
    return key;
  }

  /** The signed-in staff member's day: when they clocked in and out, and which ways the school allows. */
  async me(user: JwtPayload) {
    const key = await this.keyFor(user);
    const date = schoolToday();
    const [c, options, person, place] = await Promise.all([
      this.db.collection('staffClock').doc(`${user.schoolId}__${date}__${key}`).get(),
      this.options(user.schoolId),
      this.staff.member(user.schoolId, key),
      this.place(user.schoolId),
    ]);
    const d = c.data();
    const inAt = toDate(d?.clockInAt);
    const outAt = toDate(d?.clockOutAt);
    return {
      date, options, selfieNeedsLocation: !!place, name: `${person!.firstName} ${person!.lastName}`.trim(), photo: person!.photo,
      clockIn: inAt ? timeAt(inAt) : null, clockOut: outAt ? timeAt(outAt) : null,
      inMethod: d?.clockInMethod ?? (inAt ? 'CARD' : null), outMethod: d?.clockOutMethod ?? (outAt ? 'CARD' : null), late: !!d?.late,
    };
  }

  /** Clocks the signed-in staff member in (or out, later in the day) by the school's QR or a selfie. */
  async clock(user: JwtPayload, body: { method: 'QR' | 'SELFIE'; code?: string; selfie?: string; thumb?: string; position?: Position }) {
    const options = await this.options(user.schoolId);
    let distance: number | null = null;
    if (body.method === 'QR') {
      if (!options.qr) throw new BadRequestException('Your school has turned off clocking in by QR code.');
      if (!body.code) throw new BadRequestException('Scan the QR on the clock-in screen.');
      await this.checkCode(user.schoolId, body.code);
    } else {
      if (!options.selfie) throw new BadRequestException('Your school has turned off clocking in with a selfie.');
      if (!body.selfie || !body.thumb) throw new BadRequestException('Take a selfie to clock in.');
      distance = await this.checkPlace(user.schoolId, body.position);
    }
    const key = await this.keyFor(user);
    const { staffLateAfter } = await this.gate.settings(user.schoolId);
    const via = body.method === 'QR' ? { method: 'QR' as const } : { method: 'SELFIE' as const, selfie: body.selfie, selfieThumb: body.thumb, distanceM: distance };
    const res = await this.staff.scan(user.schoolId, user, key, 'AUTO', staffLateAfter, via);
    return { action: res.action, time: res.time, clockIn: res.clockIn, clockOut: res.clockOut, late: res.late };
  }
}
