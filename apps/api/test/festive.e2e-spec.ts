process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as jwt from 'jsonwebtoken';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { FirebaseService } from '../src/firebase/firebase.service';
import { sendMails } from '../src/common/mailer';
import { TermiiClient } from '../src/modules/messages/termii.client';
import { AutomationsService } from '../src/modules/messages/automations.service';
import { easterSunday, nextDate, oncePerFamily } from '../src/modules/messages/festive';
import { FakeFirestore } from './fake-firestore';

const token = (role: string, sub = 'owner-1', schoolId = 'school-a') => jwt.sign({ sub, email: `${sub}@a.ng`, role, schoolId }, process.env.JWT_SECRET!);
const REAL = ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'] as const;

describe('Festive greetings to parents (e2e)', () => {
  let app: INestApplication;
  let db: FakeFirestore;
  let http: ReturnType<typeof request>;
  let sms: { to: string; text: string }[];
  let calls: any[];
  let reply: (url: string, body: any) => Response;
  const realFetch = global.fetch;
  const as = (t: string) => ({
    get: (u: string) => http.get(u).set('Authorization', `Bearer ${t}`),
    put: (u: string, b: object) => http.put(u).set('Authorization', `Bearer ${t}`).send(b),
  });
  const owner = as(token('SCHOOL_OWNER'));
  const mails = () => calls.flat();
  const save = (b: object) => owner.put('/api/v1/messages/festive', { sms: false, email: true, occasions: [], custom: [], ...b });
  const christmas = { key: 'CHRISTMAS', on: true, text: 'Dear {parent}, merry Christmas from {school}!' };
  const run = (day: string) => app.get(AutomationsService).runDaily(day);

  beforeEach(async () => {
    jest.useFakeTimers({ now: new Date('2026-12-16T09:00:00+01:00'), doNotFake: [...REAL] });
    sms = [];
    calls = [];
    reply = () => new Response('{"data":[]}', { status: 200 });
    process.env.RESEND_API_KEY = 're_test_key';
    global.fetch = (async (url: any, init: any) => {
      if (!String(url).includes('api.resend.com')) return realFetch(url, init);
      const body = JSON.parse(init.body);
      const res = reply(String(url), body);
      if (res.ok) calls.push(body);
      return res;
    }) as typeof fetch;
    db = new FakeFirestore();
    db.seed('schools', 'school-a', { name: 'Greenfield', email: 'office@g.ng', billing: { complimentary: true } });
    db.seed('users', 'owner-1', { schoolId: 'school-a', role: 'SCHOOL_OWNER', status: 'ACTIVE', firstName: 'Funke', lastName: 'Bello' });
    db.seed('users', 'p1', { schoolId: 'school-a', role: 'PARENT', status: 'ACTIVE', firstName: 'Ngozi', email: 'ngozi@mail.ng', phone: '08031112222', childIds: ['s1', 's2'] });
    db.seed('classes', 'jss1', { schoolId: 'school-a', name: 'JSS1', status: 'ACTIVE' });
    const st = (id: string, extra = {}) => db.seed('students', id, { schoolId: 'school-a', firstName: id, lastName: 'X', classId: 'jss1', status: 'ACTIVE', ...extra });
    st('s1');
    st('s2');
    st('s3', { parentPhone: '08059990000', parentEmail: 'tobi.mum@mail.ng' });
    st('s4'); // nobody to reach
    db.seed('students', 'b1', { schoolId: 'school-b', firstName: 'B', lastName: 'B', classId: 'x', status: 'ACTIVE', parentEmail: 'b@mail.ng' });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FirebaseService).useValue({ firestore: db })
      .overrideProvider(TermiiClient).useValue({ checkKey: async () => ({ balance: 1 }), send: async (_k: string, _f: string, to: string, text: string) => { sms.push({ to, text }); return { messageId: 'm' }; } })
      .compile();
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

  it('knows when each occasion falls', () => {
    expect([2025, 2026, 2027, 2028].map(easterSunday)).toEqual(['2025-04-20', '2026-04-05', '2027-03-28', '2028-04-16']);
    expect(nextDate('CHRISTMAS', '2026-12-25')).toBe('2026-12-25');
    expect(nextDate('CHRISTMAS', '2026-12-26')).toBe('2027-12-25');
    expect(nextDate('EASTER', '2026-04-06')).toBe('2027-03-28');
    expect([nextDate('EID_FITR', '2027-01-01'), nextDate('EID_FITR', '2027-01-01', '2027-03-10'), nextDate('EID_FITR', '2027-03-11', '2027-03-10')]).toEqual([null, '2027-03-10', null]);
  });

  it('joins children who share a parent, phone or email into one family', () => {
    const f = (id: string, u: string[], phone: string | null, emails: string[]) => ({ id, parentUserIds: u, phone, emails });
    expect(oncePerFamily([f('a', ['u1'], null, []), f('b', [], '234', ['x@x.ng']), f('none', [], null, []), f('c', ['u1'], '234', []), f('d', ['u2'], null, [])]))
      .toEqual([f('a', ['u1'], '234', ['x@x.ng']), f('d', ['u2'], null, [])]);
  });

  it('is all off to begin with', async () => {
    const s = (await owner.get('/api/v1/messages/festive').expect(200)).body.data;
    expect(s.occasions[0]).toMatchObject({ key: 'CHRISTMAS', on: false, date: '2026-12-25' });
    expect(s.occasions.every((o: any) => !o.on)).toBe(true);
    expect(s.families).toEqual({ total: 2, withPhone: 2, withEmail: 2 });
    expect(await run('2026-12-25')).toMatchObject({ wished: 0 });
    expect(mails()).toHaveLength(0);
  });

  it('greets each family once, on the day only, by the chosen channels', async () => {
    await owner.put('/api/v1/messages/sms-settings', { apiKey: 'TL' + 'k'.repeat(30), senderId: 'Greenfield' }).expect(200);
    await owner.put('/api/v1/messages/automations', { birthdays: { enabled: false, text: 'Hi', sms: false, email: false } }).expect(200);
    await save({ sms: true, occasions: [christmas] }).expect(200);
    expect(db.peek('schoolAutomations', 'school-a')!.birthdays).toMatchObject({ text: 'Hi' }); // birthday settings are kept
    expect(await run('2026-12-24')).toMatchObject({ wished: 0 });
    expect(await run('2026-12-25')).toEqual({ greeted: 0, reminded: 0, wished: 2, failed: 0 });
    expect(mails().map((m) => [m.to[0], m.subject]).sort()).toEqual([['ngozi@mail.ng', 'Christmas greetings from Greenfield'], ['tobi.mum@mail.ng', 'Christmas greetings from Greenfield']]);
    expect(calls).toHaveLength(1); // one batch, not one call each
    expect(sms.map((m) => m.text).sort()).toEqual(['Dear Ngozi, merry Christmas from Greenfield!', 'Dear Parent, merry Christmas from Greenfield!']);
    expect(await run('2026-12-25')).toMatchObject({ wished: 0 }); // a retry
    expect(await run('2027-12-25')).toMatchObject({ wished: 2 }); // and again next year
    const inbox = (await as(token('PARENT', 'p1')).get('/api/v1/parent/messages').expect(200)).body.data;
    expect(inbox).toHaveLength(2);
  });

  it('takes dates for Eid and the school’s own occasions, and checks them', async () => {
    const eid = { key: 'EID_FITR', on: true, text: '' };
    expect((await save({ occasions: [eid] }).expect(400)).body.message).toMatch(/Choose the date for Eid/);
    await save({ occasions: [{ ...eid, date: '2026-01-01' }] }).expect(400);
    await save({ occasions: [{ ...christmas, text: 'Dear {student}' }] }).expect(400);
    await save({ occasions: [{ ...christmas, key: 'HALLOWEEN' }] }).expect(400);
    await save({ custom: [{ id: 'f', name: 'Founders Day', date: '2027-02-30', text: 'Hi' }] }).expect(400);
    const s = (await save({ occasions: [{ ...eid, date: '2027-03-10' }], custom: [{ id: 'f', name: 'Founders Day', date: '2027-02-03', text: 'Happy Founders Day from {school}!' }] }).expect(200)).body.data;
    expect(s.occasions.find((o: any) => o.key === 'EID_FITR')).toMatchObject({ on: true, date: '2027-03-10', text: expect.stringContaining('Eid Mubarak') });
    expect(await run('2027-02-03')).toMatchObject({ wished: 2 });
    expect(await run('2027-03-10')).toMatchObject({ wished: 2 });
    expect(await run('2028-03-10')).toMatchObject({ wished: 0 }); // the school picks Eid again each year
    for (const r of ['TEACHER', 'ACCOUNTANT', 'PARENT']) await as(token(r, 'x')).get('/api/v1/messages/festive').expect(403);
  });

  it('never emails a demo school, and pauses for read-only schools', async () => {
    await save({ occasions: [christmas] }).expect(200);
    db.seed('schools', 'school-a', { name: 'Greenfield', createdAt: new Date('2020-01-01'), billing: { trialEndsOn: '2020-01-15' } });
    process.env.PLATFORM_PAYSTACK_SECRET_KEY = 'sk_test_x';
    try { expect(await run('2026-12-25')).toMatchObject({ wished: 0, failed: 0 }); } finally { delete process.env.PLATFORM_PAYSTACK_SECRET_KEY; }
    db.seed('schools', 'school-a', { name: 'Greenfield', billing: { demo: true } });
    expect(await run('2026-12-25')).toMatchObject({ wished: 2 });
    expect(mails()).toHaveLength(0);
  });

  it('sends big lists in batches, waits when told to slow down, and loses only a bad address', async () => {
    const list = Array.from({ length: 230 }, (_, i) => ({ to: `p${i}@mail.ng`, subject: 'S', text: 'T', html: 'H' }));
    expect((await sendMails(list)).every(Boolean)).toBe(true);
    expect(calls.map((c) => c.length)).toEqual([100, 100, 30]);

    let first = true;
    reply = () => { if (first) { first = false; return new Response('rate_limit_exceeded', { status: 429 }); } return new Response('{}', { status: 200 }); };
    expect(await sendMails(list.slice(0, 2))).toEqual([true, true]);

    let tries = 0;
    reply = () => { tries++; return new Response('daily_quota_exceeded', { status: 429 }); };
    expect(await sendMails(list.slice(0, 2))).toEqual([false, false]);
    expect(tries).toBe(1); // no point waiting for tomorrow

    reply = (_u, body) => ([body].flat().some((m: any) => m.to[0] === 'p1@mail.ng') ? new Response('invalid to', { status: 422 }) : new Response('{}', { status: 200 }));
    expect(await sendMails(list.slice(0, 3))).toEqual([true, false, true]);
  });
});
