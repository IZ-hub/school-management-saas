process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as jwt from 'jsonwebtoken';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { FirebaseService } from '../src/firebase/firebase.service';
import { forgetBilling } from '../src/modules/auth/guards/jwt-auth.guard';
import { schoolDays } from '../src/modules/leave/leave.service';
import { FakeFirestore } from './fake-firestore';

const token = (role: string, sub: string, schoolId = 'school-a') => jwt.sign({ sub, email: `${sub}@a.ng`, role, schoolId }, process.env.JWT_SECRET!);
const REAL = ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'] as const;

// Thursday 22 October 2026 at school.
describe('Staff leave requests (e2e)', () => {
  let app: INestApplication;
  let db: FakeFirestore;
  let http: ReturnType<typeof request>;
  let mails: any[];
  const realFetch = global.fetch;
  const as = (t: string) => ({
    get: (u: string) => http.get(u).set('Authorization', `Bearer ${t}`),
    post: (u: string, b: object = {}) => http.post(u).set('Authorization', `Bearer ${t}`).send(b),
  });
  const owner = as(token('SCHOOL_OWNER', 'owner-1'));
  const principal = as(token('PRINCIPAL', 'head-1'));
  const teacher = as(token('TEACHER', 'teacher-1'));
  const other = as(token('SCHOOL_OWNER', 'owner-b', 'school-b'));
  const ask = (b: object = {}) => ({ type: 'ANNUAL', from: '2026-10-26', to: '2026-10-28', reason: 'Family wedding', ...b });

  beforeEach(async () => {
    jest.useFakeTimers({ now: new Date('2026-10-22T09:00:00+01:00'), doNotFake: [...REAL] });
    mails = [];
    process.env.RESEND_API_KEY = 're_test_key';
    global.fetch = (async (url: any, init: any) => {
      if (String(url).includes('api.resend.com')) { mails.push(JSON.parse(init.body)); return new Response('{"id":"x"}', { status: 200 }); }
      return realFetch(url, init);
    }) as typeof fetch;
    db = new FakeFirestore();
    forgetBilling('school-a');
    db.seed('schools', 'school-a', { name: 'Greenfield', billing: { complimentary: true } });
    db.seed('schools', 'school-b', { name: 'Other', billing: { complimentary: true } });
    const u = (id: string, role: string, extra = {}) => db.seed('users', id, { schoolId: 'school-a', role, status: 'ACTIVE', firstName: id, lastName: 'X', email: `${id}@a.ng`, ...extra });
    u('owner-1', 'SCHOOL_OWNER', { firstName: 'Funke', lastName: 'Bello' });
    u('head-1', 'PRINCIPAL');
    u('old-head', 'PRINCIPAL', { status: 'DISABLED' });
    u('teacher-1', 'TEACHER', { teacherId: 't1' });
    u('owner-b', 'SCHOOL_OWNER', { schoolId: 'school-b' });
    db.seed('teachers', 't1', { schoolId: 'school-a', firstName: 'Tunde', lastName: 'Bakare', status: 'ACTIVE' });
    db.seed('otherStaff', 'o1', { schoolId: 'school-a', firstName: 'Sani', lastName: 'Garba', role: 'Driver', status: 'ACTIVE' });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FirebaseService).useValue({ firestore: db }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    http = request(app.getHttpServer());
  });

  afterEach(async () => {
    global.fetch = realFetch;
    delete process.env.RESEND_API_KEY;
    await app.close();
    jest.useRealTimers();
  });

  it('counts school days, not weekends', () => {
    expect([schoolDays('2026-10-26', '2026-10-28'), schoolDays('2026-10-23', '2026-10-26'), schoolDays('2026-10-24', '2026-10-25')]).toEqual([3, 2, 0]);
  });

  it('takes a request, tells the leaders, and shows approved leave on staff attendance', async () => {
    const r = (await teacher.post('/api/v1/leave/me', ask()).expect(201)).body.data;
    expect(r).toMatchObject({ name: 'Tunde Bakare', days: 3, status: 'PENDING' });
    expect(mails.map((m) => m.to[0]).sort()).toEqual(['head-1@a.ng', 'owner-1@a.ng']);
    expect(JSON.stringify(mails)).not.toContain('wedding'); // reasons stay in the app
    expect((await owner.get('/api/v1/leave/waiting').expect(200)).body.data).toEqual({ waiting: 1 });
    const day = async (d: string) => (await owner.get(`/api/v1/gate/staff-attendance?date=${d}`).expect(200)).body.data;
    expect((await day('2026-10-26')).onLeave).toBe(0); // not until it is approved

    mails.length = 0;
    expect((await principal.post(`/api/v1/leave/${r.id}/decide`, { status: 'APPROVED', note: 'Enjoy' }).expect(201)).body.data).toMatchObject({ status: 'APPROVED', note: 'Enjoy', decidedByName: 'head-1 X' });
    expect(mails.map((m) => [m.to[0], m.subject])).toEqual([['teacher-1@a.ng', 'Your leave was approved']]);
    await principal.post(`/api/v1/leave/${r.id}/decide`, { status: 'APPROVED' }).expect(400);

    const on = await day('2026-10-28');
    expect(on.staff.find((x: any) => x.key === 'T_t1').onLeave).toBe(true);
    expect([on.total, on.onLeave, on.notIn]).toEqual([4, 1, 3]);
    expect((await day('2026-10-29')).onLeave).toBe(0);
  });

  it('refuses dates that make no sense or clash', async () => {
    await teacher.post('/api/v1/leave/me', ask({ to: '2026-10-25' })).expect(400);
    await teacher.post('/api/v1/leave/me', ask({ from: '2026-10-24', to: '2026-10-25' })).expect(400); // a weekend
    await teacher.post('/api/v1/leave/me', ask({ from: '2026-02-30', to: '2026-03-02' })).expect(400);
    await teacher.post('/api/v1/leave/me', ask({ to: '2028-01-01' })).expect(400);
    await teacher.post('/api/v1/leave/me', ask({ type: 'HOLIDAY' })).expect(400);
    await teacher.post('/api/v1/leave/me', ask({ from: '2026-10-20', to: '2026-10-21' })).expect(400);
    await teacher.post('/api/v1/leave/me', ask({ type: 'SICK', from: '2026-10-20', to: '2026-10-21' })).expect(201); // sick leave can be reported after
    const r = (await teacher.post('/api/v1/leave/me', ask()).expect(201)).body.data;
    expect((await teacher.post('/api/v1/leave/me', ask({ from: '2026-10-28', to: '2026-10-30' })).expect(400)).body.message).toMatch(/already a request waiting/);
    await teacher.post(`/api/v1/leave/me/${r.id}/cancel`).expect(201);
    await teacher.post('/api/v1/leave/me', ask({ from: '2026-10-28', to: '2026-10-30' })).expect(201);
  });

  it('keeps requests private, and stops a principal approving their own', async () => {
    const mine = (await teacher.post('/api/v1/leave/me', ask()).expect(201)).body.data;
    await teacher.get('/api/v1/leave').expect(403);
    await teacher.post(`/api/v1/leave/${mine.id}/decide`, { status: 'APPROVED' }).expect(403);
    await other.post(`/api/v1/leave/${mine.id}/decide`, { status: 'APPROVED' }).expect(404);
    expect((await other.get('/api/v1/leave').expect(200)).body.data).toEqual([]);
    await as(token('PARENT', 'p1')).get('/api/v1/leave/me').expect(403);
    expect((await principal.get('/api/v1/leave/me').expect(200)).body.data).toEqual([]);

    const heads = (await principal.post('/api/v1/leave/me', ask()).expect(201)).body.data;
    await principal.post(`/api/v1/leave/${heads.id}/decide`, { status: 'APPROVED' }).expect(403);
    await principal.post('/api/v1/leave/record', { ...ask({ from: '2026-11-02', to: '2026-11-03' }), staffKey: 'U_head-1' }).expect(403);
    await principal.post(`/api/v1/leave/me/${mine.id}/cancel`).expect(404); // not theirs to cancel
    await owner.post(`/api/v1/leave/${heads.id}/decide`, { status: 'DECLINED', note: 'Exams that week' }).expect(201);
    expect((await principal.get('/api/v1/leave/me').expect(200)).body.data[0]).toMatchObject({ status: 'DECLINED', note: 'Exams that week' });
  });

  it('lets approved leave be cancelled only before it starts', async () => {
    const r = (await teacher.post('/api/v1/leave/me', ask()).expect(201)).body.data;
    await owner.post(`/api/v1/leave/${r.id}/decide`, { status: 'APPROVED' }).expect(201);
    jest.setSystemTime(new Date('2026-10-26T09:00:00+01:00'));
    await teacher.post(`/api/v1/leave/me/${r.id}/cancel`).expect(400);
    jest.setSystemTime(new Date('2026-10-25T09:00:00+01:00'));
    await teacher.post(`/api/v1/leave/me/${r.id}/cancel`).expect(201);
    await owner.post(`/api/v1/leave/${r.id}/decide`, { status: 'APPROVED' }).expect(400);
  });

  it('lets leaders record leave for staff without accounts, and never emails a demo school', async () => {
    const r = (await owner.post('/api/v1/leave/record', { ...ask({ type: 'SICK', from: '2026-10-22', to: '2026-10-22' }), staffKey: 'O_o1' }).expect(201)).body.data;
    expect(r).toMatchObject({ name: 'Sani Garba', role: 'Driver', status: 'APPROVED', decidedByName: 'Funke Bello' });
    await owner.post('/api/v1/leave/record', { ...ask(), staffKey: 'O_nobody' }).expect(404);
    expect((await owner.get('/api/v1/gate/staff-attendance?date=2026-10-22').expect(200)).body.data.onLeave).toBe(1);
    db.seed('schools', 'school-a', { name: 'Greenfield', billing: { demo: true } });
    await teacher.post('/api/v1/leave/me', ask()).expect(201);
    expect(mails).toHaveLength(0);
  });
});
