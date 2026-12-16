process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as jwt from 'jsonwebtoken';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { FirebaseService } from '../src/firebase/firebase.service';
import { schoolToday } from '../src/common/school-date';
import { TermiiClient } from '../src/modules/messages/termii.client';
import { AutomationsService } from '../src/modules/messages/automations.service';
import { isBirthday } from '../src/modules/messages/automations';
import { FakeFirestore } from './fake-firestore';

const token = (role: string, sub: string, schoolId = 'school-a') => jwt.sign({ sub, email: `${sub}@a.ng`, role, schoolId }, process.env.JWT_SECRET!);
const API_KEY = 'TL' + 'k'.repeat(30);
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** A date of birth `yearsAgo` years back whose month and day are `iso`'s. */
const bornOn = (iso: string, yearsAgo = 9) => `${Number(iso.slice(0, 4)) - yearsAgo}${iso.slice(4)}`;

describe('Automatic birthday greetings to parents (e2e)', () => {
  let app: INestApplication;
  let db: FakeFirestore;
  let http: ReturnType<typeof request>;
  let sms: { to: string; sms: string }[];
  let mails: any[];
  const realFetch = global.fetch;
  const today = schoolToday();
  const as = (t: string) => ({
    get: (u: string) => http.get(u).set('Authorization', `Bearer ${t}`),
    put: (u: string, b: object) => http.put(u).set('Authorization', `Bearer ${t}`).send(b),
  });
  const owner = as(token('SCHOOL_OWNER', 'owner-1'));
  const turnOn = (b: object = {}) =>
    owner.put('/api/v1/messages/automations', { birthdays: { enabled: true, text: 'Dear {parent}, happy birthday to {student} from {school}!', sms: true, email: true, ...b } }).expect(200);

  beforeEach(async () => {
    sms = [];
    mails = [];
    process.env.RESEND_API_KEY = 're_test_key';
    global.fetch = (async (url: any, init: any) => {
      if (String(url).includes('api.resend.com')) {
        mails.push(...[JSON.parse(init.body)].flat()); // a batch is a list
        return new Response('{"id":"x"}', { status: 200 });
      }
      return realFetch(url, init);
    }) as typeof fetch;
    db = new FakeFirestore();
    db.seed('schools', 'school-a', { name: 'Greenfield Academy', email: 'office@greenfield.ng', billing: { complimentary: true } });
    db.seed('users', 'owner-1', { schoolId: 'school-a', role: 'SCHOOL_OWNER', status: 'ACTIVE', firstName: 'Funke', lastName: 'Bello' });
    db.seed('users', 'p1', { schoolId: 'school-a', role: 'PARENT', status: 'ACTIVE', firstName: 'Ngozi', email: 'ngozi@mail.ng', phone: '0803 111 2222', childIds: ['s1'] });
    db.seed('classes', 'jss1', { schoolId: 'school-a', name: 'JSS1', status: 'ACTIVE' });
    const st = (id: string, first: string, extra = {}) => db.seed('students', id, { schoolId: 'school-a', firstName: first, lastName: 'Okafor', classId: 'jss1', status: 'ACTIVE', ...extra });
    st('s1', 'Chioma', { dateOfBirth: bornOn(today) }); // parent account with phone and email
    st('s2', 'Tobi', { dateOfBirth: `${bornOn(today, 12)}T00:00:00.000Z`, parentPhone: '08059990000', parentEmail: 'tobi.mum@mail.ng' }); // no parent account
    st('s3', 'Ada', { dateOfBirth: bornOn(addDays(today, 3)) }); // later this week
    st('s4', 'Left', { dateOfBirth: bornOn(today), status: 'INACTIVE', parentEmail: 'left@mail.ng' });
    st('s5', 'Emeka', { dateOfBirth: bornOn(addDays(today, 20)), parentEmail: 'emeka@mail.ng' });
    db.seed('students', 'other', { schoolId: 'school-b', firstName: 'Other', lastName: 'School', classId: 'x', status: 'ACTIVE', dateOfBirth: bornOn(today), parentEmail: 'other@mail.ng' });

    const termii = {
      checkKey: async () => ({ balance: 100, currency: 'NGN' }),
      send: async (_k: string, _f: string, to: string, text: string) => { sms.push({ to, sms: text }); return { messageId: `m${sms.length}` }; },
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FirebaseService).useValue({ firestore: db })
      .overrideProvider(TermiiClient).useValue(termii)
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
  });

  const run = () => app.get(AutomationsService).runDaily(today);

  it('knows whose birthday it is, keeping 29 February on the 28th in other years', () => {
    expect(isBirthday('2015-06-12', '2027-06-12')).toBe(true);
    expect(isBirthday('2015-06-12T00:00:00.000Z', '2027-06-12')).toBe(true);
    expect(isBirthday('2015-06-12', '2027-06-13')).toBe(false);
    expect(isBirthday('2016-02-29', '2027-02-28')).toBe(true);
    expect(isBirthday('2016-02-29', '2028-02-28')).toBe(false);
    expect(isBirthday('2016-02-29', '2028-02-29')).toBe(true);
    expect(isBirthday(undefined, '2027-02-28')).toBe(false);
    expect(isBirthday('not a date', '2027-02-28')).toBe(false);
  });

  it('is off until the school turns it on, and shows the coming week’s birthdays', async () => {
    const before = (await owner.get('/api/v1/messages/automations').expect(200)).body.data;
    expect(before.birthdays).toMatchObject({ enabled: false, email: true, sms: false });
    expect(before.birthdays.text).toContain('{student}');
    expect(before.upcoming.map((u: any) => [u.studentName, u.date])).toEqual([['Chioma Okafor', today], ['Tobi Okafor', today], ['Ada Okafor', addDays(today, 3)]]);
    expect(await run()).toEqual({ greeted: 0, reminded: 0, wished: 0, failed: 0 });
    expect(mails).toHaveLength(0);
  });

  it('greets each birthday child’s family once, by parent page, SMS and email', async () => {
    await owner.put('/api/v1/messages/sms-settings', { apiKey: API_KEY, senderId: 'Greenfield' }).expect(200);
    await turnOn();
    expect(await run()).toEqual({ greeted: 2, reminded: 0, wished: 0, failed: 0 });

    expect(sms.map((m) => [m.to, m.sms]).sort()).toEqual([
      ['2348031112222', 'Dear Ngozi, happy birthday to Chioma from Greenfield Academy!'],
      ['2348059990000', 'Dear Parent, happy birthday to Tobi from Greenfield Academy!'],
    ]);
    expect(mails.map((m) => [m.to[0], m.subject]).sort()).toEqual([['ngozi@mail.ng', 'Happy birthday, Chioma!'], ['tobi.mum@mail.ng', 'Happy birthday, Tobi!']]);
    expect(mails[0]).toMatchObject({ from: '"Greenfield Academy via School Precise" <onboarding@resend.dev>', reply_to: 'office@greenfield.ng' });

    // The school sees it in its message history, and the parent on their page.
    const history = (await owner.get('/api/v1/messages').expect(200)).body.data;
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ audience: 'BIRTHDAY', automation: 'BIRTHDAY', byName: 'Automatic birthday greeting', sms: true, email: true });
    expect(history[0].counts).toMatchObject({ students: 2, sms: { sent: 2, failed: 0, skipped: 0 }, email: { sent: 2, failed: 0, skipped: 0 } });
    const inbox = (await as(token('PARENT', 'p1')).get('/api/v1/parent/messages').expect(200)).body.data;
    expect(inbox.map((m: any) => m.text)).toEqual(['Dear Ngozi, happy birthday to Chioma from Greenfield Academy!']);

    // Running again the same day (a retry) sends nothing new.
    expect(await run()).toEqual({ greeted: 0, reminded: 0, wished: 0, failed: 0 });
    expect(sms).toHaveLength(2);
    expect(mails).toHaveLength(2);
  });

  it('uses only the channels the school chose, and skips SMS when it isn’t set up', async () => {
    await turnOn({ email: false }); // SMS asked for but no Termii account yet
    expect(await run()).toEqual({ greeted: 2, reminded: 0, wished: 0, failed: 0 });
    expect(sms).toHaveLength(0);
    expect(mails).toHaveLength(0);
    const [m] = (await owner.get('/api/v1/messages').expect(200)).body.data;
    expect(m).toMatchObject({ sms: false, email: false, counts: { students: 2, onParentPage: 1 } });
  });

  it('never emails a demo school’s made-up parents, and pauses for read-only schools', async () => {
    db.seed('schools', 'school-a', { name: 'Greenfield Academy', billing: { demo: true } });
    await turnOn();
    expect(await run()).toEqual({ greeted: 2, reminded: 0, wished: 0, failed: 0 });
    expect(mails).toHaveLength(0);

    process.env.PLATFORM_PAYSTACK_SECRET_KEY = 'sk_test_x';
    try {
      db.seed('schools', 'school-a', { name: 'Greenfield Academy', createdAt: new Date('2020-01-01'), billing: { trialEndsOn: '2020-01-15' } });
      expect(await app.get(AutomationsService).runBirthdays('school-a', addDays(today, 3))).toBe(0);
    } finally {
      delete process.env.PLATFORM_PAYSTACK_SECRET_KEY;
    }
  });

  it('lets only school leaders change the settings, and checks what they send', async () => {
    await as(token('TEACHER', 't1')).get('/api/v1/messages/automations').expect(403);
    await as(token('ACCOUNTANT', 'a1')).put('/api/v1/messages/automations', { birthdays: { enabled: true, text: 'Hi', sms: false, email: false } }).expect(403);
    await owner.put('/api/v1/messages/automations', { birthdays: { enabled: 'yes', text: 'Hi', sms: false, email: false } }).expect(400);
    await owner.put('/api/v1/messages/automations', { birthdays: { enabled: true, text: 'x'.repeat(613), sms: false, email: false } }).expect(400);
    const saved = (await owner.put('/api/v1/messages/automations', { birthdays: { enabled: true, text: '   ', sms: false, email: true } }).expect(200)).body.data;
    expect(saved.birthdays.text).toContain('happy birthday'); // a blank message falls back to the standard greeting
    expect(db.peek('schoolAutomations', 'school-a')).toMatchObject({ schoolId: 'school-a', updatedBy: 'owner-1' });
  });

  it('can email an ordinary message too', async () => {
    const res = (await http.post('/api/v1/messages').set('Authorization', `Bearer ${token('SCHOOL_OWNER', 'owner-1')}`)
      .send({ audience: 'ALL', text: 'Dear {parent}, PTA meeting on Friday.', sms: false, email: true, subject: 'PTA meeting' }).expect(201)).body.data;
    expect(res.counts.email).toEqual({ sent: 3, failed: 0, skipped: 1 }); // Ada's family has no email
    expect(mails.map((m) => m.to[0]).sort()).toEqual(['emeka@mail.ng', 'ngozi@mail.ng', 'tobi.mum@mail.ng']);
    expect(mails.every((m) => m.subject === 'PTA meeting' && m.html.includes('PTA meeting on Friday.'))).toBe(true);
  });
});
