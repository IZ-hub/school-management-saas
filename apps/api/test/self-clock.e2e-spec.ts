process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as jwt from 'jsonwebtoken';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { FirebaseService } from '../src/firebase/firebase.service';
import { forgetBilling } from '../src/modules/auth/guards/jwt-auth.guard';
import { metresBetween } from '../src/modules/gate/self-clock.service';
import { FakeFirestore } from './fake-firestore';

const token = (role: string, sub = 'owner-1', schoolId = 'school-a') =>
  jwt.sign({ sub, email: `${role.toLowerCase()}@a.ng`, role, schoolId }, process.env.JWT_SECRET!);

// Only the clock is faked, so the HTTP server keeps working.
const REAL = ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'] as const;
/** Lagos is UTC+1. */
const at = (lagosTime: string) => new Date(`2026-10-22T${lagosTime}:00+01:00`);
const TODAY = '2026-10-22';
const SELFIE = `data:image/jpeg;base64,${'S'.repeat(3000)}`;
const SMALL = `data:image/jpeg;base64,${'s'.repeat(600)}`;

describe('Staff clocking themselves in by QR or selfie (e2e)', () => {
  let app: INestApplication;
  let db: FakeFirestore;
  let http: ReturnType<typeof request>;
  const owner = token('SCHOOL_OWNER');
  const teacher = token('TEACHER', 'teacher-1');
  const accountant = token('ACCOUNTANT', 'acct-1');
  const as = (t: string) => ({
    get: (u: string) => http.get(u).set('Authorization', `Bearer ${t}`),
    post: (u: string, b: object = {}) => http.post(u).set('Authorization', `Bearer ${t}`).send(b),
    put: (u: string, b: object) => http.put(u).set('Authorization', `Bearer ${t}`).send(b),
  });
  const screen = async () => (await as(owner).get('/api/v1/clock/screen-code').expect(200)).body.data;
  const clock = (t: string, b: object) => as(t).post('/api/v1/clock/me', b);

  beforeEach(async () => {
    jest.useFakeTimers({ now: at('07:40'), doNotFake: [...REAL] });
    db = new FakeFirestore();
    forgetBilling('school-a');
    db.seed('schools', 'school-a', { name: 'Greenfield', createdAt: new Date('2026-10-20'), gate: { staffLateAfter: '07:45' } });
    db.seed('schools', 'school-b', { name: 'Other', createdAt: new Date('2026-10-20') });
    db.seed('schoolSecrets', 'school-a', { schoolId: 'school-a', termiiSenderId: 'Greenfield' });
    db.seed('users', 'owner-1', { schoolId: 'school-a', role: 'SCHOOL_OWNER', status: 'ACTIVE', firstName: 'Funke', lastName: 'Bello', email: 'f@a.ng' });
    db.seed('users', 'teacher-1', { schoolId: 'school-a', role: 'TEACHER', status: 'ACTIVE', teacherId: 't1', firstName: 'Tunde', lastName: 'B', email: 't@a.ng' });
    db.seed('users', 'acct-1', { schoolId: 'school-a', role: 'ACCOUNTANT', status: 'ACTIVE', firstName: 'Bisi', lastName: 'Ade', email: 'b@a.ng' });
    db.seed('users', 'owner-b', { schoolId: 'school-b', role: 'SCHOOL_OWNER', status: 'ACTIVE', firstName: 'B', lastName: 'B', email: 'ob@b.ng' });
    db.seed('teachers', 't1', { schoolId: 'school-a', firstName: 'Tunde', lastName: 'Bakare', employeeNumber: 'EMP-01', status: 'ACTIVE', photoThumb: SMALL });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FirebaseService).useValue({ firestore: db }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    http = request(app.getHttpServer());
  });

  afterEach(async () => {
    await app.close();
    jest.useRealTimers();
  });

  it('clocks a teacher in by scanning the school’s screen, and out later', async () => {
    const before = (await as(teacher).get('/api/v1/clock/me').expect(200)).body.data;
    expect(before).toMatchObject({ date: TODAY, name: 'Tunde Bakare', photo: SMALL, clockIn: null, options: { qr: true, selfie: true } });

    const s = await screen();
    expect(s.code).toMatch(/^SPC1-\d+-[A-Za-z0-9_-]{12}$/);
    expect(s.changesInMs).toBeGreaterThan(0);
    // The secret behind the codes is sealed, and the SMS settings sharing its document are kept.
    expect(db.peek('schoolSecrets', 'school-a')).toMatchObject({ termiiSenderId: 'Greenfield' });
    expect(JSON.stringify(db.peek('schoolSecrets', 'school-a'))).not.toMatch(/"clockSecret":"[0-9a-f]{64}"/);

    expect((await clock(teacher, { method: 'QR', code: s.code }).expect(201)).body.data).toMatchObject({ action: 'IN', clockIn: '07:40', late: false });
    expect(db.peek('staffClock', `school-a__${TODAY}__T_t1`)).toMatchObject({ clockInMethod: 'QR', clockInBy: 'teacher-1' });

    jest.setSystemTime(at('15:30'));
    expect((await clock(teacher, { method: 'QR', code: (await screen()).code }).expect(201)).body.data).toMatchObject({ action: 'OUT', clockOut: '15:30' });
    const day = (await as(owner).get(`/api/v1/gate/staff-attendance?date=${TODAY}`).expect(200)).body.data;
    expect(day.staff.find((r: any) => r.key === 'T_t1')).toMatchObject({ clockIn: '07:40', clockOut: '15:30', inMethod: 'QR', outMethod: 'QR', inSelfie: null });
  });

  it('turns away old, made-up and other schools’ codes', async () => {
    const old = await screen();
    jest.setSystemTime(at('07:42')); // four windows later
    expect((await clock(teacher, { method: 'QR', code: old.code }).expect(400)).body.message).toMatch(/expired/);
    const [p, w, sig] = (await screen()).code.split('-');
    await clock(teacher, { method: 'QR', code: `${p}-${Number(w) + 5}-${sig}` }).expect(400); // a future window
    await clock(teacher, { method: 'QR', code: `${p}-${w}-AAAAAAAAAAAA` }).expect(400);
    await clock(teacher, { method: 'QR', code: 'SP1-ABCDEFGHJK' }).expect(400); // an ID card, not the screen
    const other = (await as(token('SCHOOL_OWNER', 'owner-b', 'school-b')).get('/api/v1/clock/screen-code').expect(200)).body.data.code;
    await clock(teacher, { method: 'QR', code: other }).expect(400);
    // A code a few seconds old still works.
    const fresh = await screen();
    jest.setSystemTime(new Date(at('07:42').getTime() + 40_000));
    await clock(teacher, { method: 'QR', code: fresh.code }).expect(201);
  });

  it('clocks a staff account in with a selfie a leader can check', async () => {
    jest.setSystemTime(at('07:50'));
    await clock(accountant, { method: 'SELFIE' }).expect(400);
    await clock(accountant, { method: 'SELFIE', selfie: 'not a picture', thumb: SMALL }).expect(400);
    expect((await clock(accountant, { method: 'SELFIE', selfie: SELFIE, thumb: SMALL }).expect(201)).body.data).toMatchObject({ action: 'IN', late: true });

    const row = (await as(owner).get(`/api/v1/gate/staff-attendance?date=${TODAY}`).expect(200)).body.data.staff.find((r: any) => r.key === 'U_acct-1');
    expect(row).toMatchObject({ clockIn: '07:50', inMethod: 'SELFIE', inSelfie: SMALL, late: true });
    const full = (await as(owner).get(`/api/v1/clock/selfie/U_acct-1?date=${TODAY}&side=IN`).expect(200)).body.data;
    expect(full).toEqual({ photo: SELFIE, at: '07:50', distanceM: null });
    await as(teacher).get(`/api/v1/clock/selfie/U_acct-1?date=${TODAY}&side=IN`).expect(403);
    await as(token('SCHOOL_OWNER', 'owner-b', 'school-b')).get(`/api/v1/clock/selfie/U_acct-1?date=${TODAY}&side=IN`).expect(404);
    await as(owner).get(`/api/v1/clock/selfie/U_acct-1?date=${TODAY}&side=OUT`).expect(404);
  });

  it('keeps the screen code for leaders, and follows the school’s choice of ways', async () => {
    await as(teacher).get('/api/v1/clock/screen-code').expect(403);
    await as(accountant).get('/api/v1/clock/screen-code').expect(403);
    await as(token('PARENT', 'p1')).get('/api/v1/clock/me').expect(403);
    await as(teacher).put('/api/v1/clock/options', { qr: false, selfie: true }).expect(403);

    await as(owner).put('/api/v1/clock/options', { qr: true, selfie: false }).expect(200);
    expect(db.peek('schools', 'school-a')!.gate).toMatchObject({ staffLateAfter: '07:45', selfClock: { qr: true, selfie: false } });
    expect((await clock(teacher, { method: 'SELFIE', selfie: SELFIE, thumb: SMALL }).expect(400)).body.message).toMatch(/turned off/);
    await as(owner).put('/api/v1/clock/options', { qr: false, selfie: true }).expect(200);
    expect((await clock(teacher, { method: 'QR', code: (await screen()).code }).expect(400)).body.message).toMatch(/turned off/);
    expect((await as(teacher).get('/api/v1/clock/me').expect(200)).body.data.options).toEqual({ qr: false, selfie: true });
  });

  it('accepts selfies only near the school once its location is set', async () => {
    const AT = { lat: 9.0579, lng: 7.4951 };
    const selfie = (position?: object) => clock(accountant, { method: 'SELFIE', selfie: SELFIE, thumb: SMALL, ...(position ? { position } : {}) });
    expect(metresBetween(AT, AT)).toBe(0);
    expect(metresBetween(AT, { lat: 9.0589, lng: 7.4951 })).toBeGreaterThan(105);
    expect(metresBetween(AT, { lat: 9.0589, lng: 7.4951 })).toBeLessThan(115);

    await as(teacher).put('/api/v1/clock/place', { place: { ...AT, radiusM: 300 } }).expect(403);
    await as(owner).put('/api/v1/clock/place', { place: { ...AT, radiusM: 5 } }).expect(400);
    await as(owner).put('/api/v1/clock/place', { place: { lat: 900, lng: 7, radiusM: 300 } }).expect(400);
    expect((await as(owner).put('/api/v1/clock/place', { place: { ...AT, radiusM: 300 } }).expect(200)).body.data).toEqual({ ...AT, radiusM: 300 });
    expect(db.peek('schools', 'school-a')!.gate).toMatchObject({ staffLateAfter: '07:45' }); // other settings are kept
    expect((await as(accountant).get('/api/v1/clock/me').expect(200)).body.data.selfieNeedsLocation).toBe(true);

    expect((await selfie().expect(400)).body.message).toMatch(/Turn on location/);
    expect((await selfie({ lat: 9.1579, lng: 7.4951, accuracy: 20 }).expect(400)).body.message).toMatch(/11\.1 km from school/);
    await selfie({ lat: 9.0579, lng: 7.4951, accuracy: 5000 }).expect(400); // too vague to trust
    await selfie({ lat: 'here', lng: 7 }).expect(400);
    await selfie({ lat: 9.0608, lng: 7.4951, accuracy: 60 }).expect(201); // 322 m away, within 300 m + 60 m of doubt
    expect((await as(owner).get(`/api/v1/clock/selfie/U_acct-1?date=${TODAY}&side=IN`).expect(200)).body.data.distanceM).toBe(322);

    // The school's QR proves they are there, so it needs no location. Clearing the location lets selfies work anywhere again.
    await clock(teacher, { method: 'QR', code: (await screen()).code }).expect(201);
    expect((await as(owner).put('/api/v1/clock/place', { place: null }).expect(200)).body.data).toBeNull();
    expect((await as(accountant).get('/api/v1/clock/me').expect(200)).body.data.selfieNeedsLocation).toBe(false);
  });

  it('only lets active staff clock themselves', async () => {
    db.seed('teachers', 't1', { ...db.peek('teachers', 't1'), status: 'INACTIVE' });
    await clock(teacher, { method: 'QR', code: (await screen()).code }).expect(403);
    db.seed('users', 'acct-1', { ...db.peek('users', 'acct-1'), status: 'DISABLED' });
    await as(accountant).get('/api/v1/clock/me').expect(403);
  });

  it('still records gate card scans as cards', async () => {
    const cards = (await as(owner).get('/api/v1/gate/staff-cards').expect(200)).body.data.cards;
    await as(owner).post('/api/v1/gate/scan', { code: cards.find((c: any) => c.key === 'T_t1').qr }).expect(201);
    expect(db.peek('staffClock', `school-a__${TODAY}__T_t1`)).toMatchObject({ clockInMethod: 'CARD', clockInSelfie: null });
  });
});
