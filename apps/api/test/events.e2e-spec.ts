process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as jwt from 'jsonwebtoken';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { FirebaseService } from '../src/firebase/firebase.service';
import { schoolToday } from '../src/common/school-date';
import { TermiiClient } from '../src/modules/messages/termii.client';
import { EventsService } from '../src/modules/messages/events.service';
import { AutomationsService } from '../src/modules/messages/automations.service';
import { addDays, eventReminderText, whenText } from '../src/modules/messages/automations';
import { FakeFirestore } from './fake-firestore';

const token = (role: string, sub: string, schoolId = 'school-a') => jwt.sign({ sub, email: `${sub}@a.ng`, role, schoolId }, process.env.JWT_SECRET!);
const API_KEY = 'TL' + 'k'.repeat(30);

describe('School events and reminders (e2e)', () => {
  let app: INestApplication;
  let db: FakeFirestore;
  let http: ReturnType<typeof request>;
  let sms: { to: string; sms: string }[];
  let mails: any[];
  const realFetch = global.fetch;
  const today = schoolToday();
  const as = (t: string) => ({
    get: (u: string) => http.get(u).set('Authorization', `Bearer ${t}`),
    post: (u: string, b: object) => http.post(u).set('Authorization', `Bearer ${t}`).send(b),
    put: (u: string, b: object) => http.put(u).set('Authorization', `Bearer ${t}`).send(b),
    delete: (u: string) => http.delete(u).set('Authorization', `Bearer ${t}`),
  });
  const owner = as(token('SCHOOL_OWNER', 'owner-1'));
  const event = (b: object = {}) => ({ title: 'PTA meeting', date: addDays(today, 3), time: '10:00 AM', location: 'School hall', reminders: { daysBefore: [3, 1], sms: true, email: true }, ...b });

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
    db.seed('users', 'p1', { schoolId: 'school-a', role: 'PARENT', status: 'ACTIVE', firstName: 'Ngozi', email: 'ngozi@mail.ng', phone: '08031112222', childIds: ['s1'] });
    db.seed('users', 'p2', { schoolId: 'school-a', role: 'PARENT', status: 'ACTIVE', firstName: 'Bola', email: 'bola@mail.ng', childIds: ['s2'] });
    db.seed('classes', 'jss1', { schoolId: 'school-a', name: 'JSS1', status: 'ACTIVE' });
    db.seed('classes', 'jss2', { schoolId: 'school-a', name: 'JSS2', status: 'ACTIVE' });
    db.seed('students', 's1', { schoolId: 'school-a', firstName: 'Chioma', lastName: 'Okafor', classId: 'jss1', status: 'ACTIVE' });
    db.seed('students', 's2', { schoolId: 'school-a', firstName: 'Tunde', lastName: 'Ade', classId: 'jss2', status: 'ACTIVE' });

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

  it('words reminders plainly', () => {
    expect(whenText('2027-06-11', '2027-06-11')).toBe('today');
    expect(whenText('2027-06-12', '2027-06-11')).toBe('tomorrow');
    expect(whenText('2027-06-18', '2027-06-11')).toBe('on Friday 18 June');
    expect(eventReminderText({ title: 'Sports day', date: '2027-06-12', endDate: '2027-06-13', time: '9am', location: 'Field', details: 'Wear house colours.' }, '2027-06-11'))
      .toBe('Dear {parent}, a reminder from {school}: Sports day is tomorrow to Sunday 13 June at 9am (Field). Wear house colours.');
    expect(eventReminderText({ title: 'Open day', date: '2027-06-11' }, '2027-06-11')).toBe('Dear {parent}, a reminder from {school}: Open day is today.');
  });

  it('lets leaders add, change and delete events, and checks them', async () => {
    await owner.post('/api/v1/events', event({ date: addDays(today, -1) })).expect(400);
    await owner.post('/api/v1/events', event({ endDate: addDays(today, 1) })).expect(400);
    await owner.post('/api/v1/events', event({ classIds: ['nope'] })).expect(400);
    await owner.post('/api/v1/events', event({ reminders: { daysBefore: [5], sms: false, email: false } })).expect(400);
    await as(token('TEACHER', 't1')).post('/api/v1/events', event()).expect(403);

    const e = (await owner.post('/api/v1/events', event()).expect(201)).body.data;
    expect(e).toMatchObject({ title: 'PTA meeting', classIds: [], reminders: { daysBefore: [3, 1] }, createdByName: 'Funke Bello', announced: null });
    expect(sms).toHaveLength(0); // not announced, so nothing sent yet

    // Teachers and accountants can see the calendar.
    expect((await as(token('TEACHER', 't1')).get('/api/v1/events').expect(200)).body.data.map((x: any) => x.title)).toEqual(['PTA meeting']);
    await owner.put(`/api/v1/events/${e.id}`, event({ title: 'PTA meeting (moved)' })).expect(200);
    await as(token('SCHOOL_OWNER', 'o-b', 'school-b')).put(`/api/v1/events/${e.id}`, event()).expect(404);
    await as(token('SCHOOL_OWNER', 'o-b', 'school-b')).delete(`/api/v1/events/${e.id}`).expect(404);
    expect((await as(token('SCHOOL_OWNER', 'o-b', 'school-b')).get('/api/v1/events').expect(200)).body.data).toEqual([]);
    await owner.delete(`/api/v1/events/${e.id}`).expect(200);
    expect((await owner.get('/api/v1/events').expect(200)).body.data).toEqual([]);
  });

  it('shows parents only whole-school events and their children’s classes', async () => {
    await owner.post('/api/v1/events', event({ title: 'Founders day' })).expect(201);
    await owner.post('/api/v1/events', event({ title: 'JSS2 excursion', classIds: ['jss2'] })).expect(201);
    expect((await as(token('PARENT', 'p1')).get('/api/v1/parent/events').expect(200)).body.data.map((e: any) => e.title)).toEqual(['Founders day']);
    expect((await as(token('PARENT', 'p2')).get('/api/v1/parent/events').expect(200)).body.data.map((e: any) => e.title).sort()).toEqual(['Founders day', 'JSS2 excursion']);
    await as(token('PARENT', 'p1')).get('/api/v1/events').expect(403);
  });

  it('can tell the chosen classes straight away', async () => {
    await owner.put('/api/v1/messages/sms-settings', { apiKey: API_KEY, senderId: 'Greenfield' }).expect(200);
    const e = (await owner.post('/api/v1/events', event({ title: 'JSS2 excursion', classIds: ['jss2'], announce: true })).expect(201)).body.data;
    expect(e.announced).toMatchObject({ students: 1, email: { sent: 1, failed: 0, skipped: 0 }, sms: { sent: 0, failed: 0, skipped: 1 } });
    expect(mails.map((m) => [m.to[0], m.subject])).toEqual([['bola@mail.ng', 'JSS2 excursion']]);
    expect(mails[0].text).toMatch(/^Dear Bola, Greenfield Academy: JSS2 excursion on \w+day \d+ \w+ at 10:00 AM \(School hall\)\.$/);
  });

  it('reminds families on the chosen days, once each', async () => {
    await owner.put('/api/v1/messages/sms-settings', { apiKey: API_KEY, senderId: 'Greenfield' }).expect(200);
    const e = (await owner.post('/api/v1/events', event()).expect(201)).body.data;
    const events = app.get(EventsService);

    expect(await app.get(AutomationsService).runDaily(today)).toEqual({ greeted: 0, reminded: 2, wished: 0, failed: 0 }); // 3 days before
    expect(sms).toEqual([{ to: '2348031112222', sms: expect.stringMatching(/^Dear Ngozi, a reminder from Greenfield Academy: PTA meeting is on \w+day/) }]);
    expect(mails.map((m) => m.subject)).toEqual(['Reminder: PTA meeting', 'Reminder: PTA meeting']);
    expect(await events.runReminders(today)).toEqual({ reminded: 0, failed: 0 }); // a retry sends nothing
    expect(await events.runReminders(addDays(today, 1))).toEqual({ reminded: 0, failed: 0 }); // 2 days before: not chosen
    expect(await events.runReminders(addDays(today, 2))).toEqual({ reminded: 2, failed: 0 }); // the day before
    expect(sms[1].sms).toBe('Dear Ngozi, a reminder from Greenfield Academy: PTA meeting is tomorrow at 10:00 AM (School hall).');
    expect(db.peek('schoolEvents', e.id)!.remindersSent).toEqual([today, addDays(today, 2)]);

    // The school's history shows them, and the parent page has them.
    const history = (await owner.get('/api/v1/messages').expect(200)).body.data;
    expect(history.map((m: any) => [m.audience, m.byName])).toEqual([['EVENT', 'Automatic event reminder'], ['EVENT', 'Automatic event reminder']]);
    expect((await as(token('PARENT', 'p2')).get('/api/v1/parent/messages').expect(200)).body.data).toHaveLength(2);

    // Moving the event starts its reminders over.
    await owner.put(`/api/v1/events/${e.id}`, event({ date: addDays(today, 10) })).expect(200);
    expect(db.peek('schoolEvents', e.id)!.remindersSent).toEqual([]);
  });

  it('pauses reminders for a read-only school', async () => {
    await owner.post('/api/v1/events', event({ date: addDays(today, 1), reminders: { daysBefore: [1], sms: false, email: true } })).expect(201);
    process.env.PLATFORM_PAYSTACK_SECRET_KEY = 'sk_test_x';
    try {
      db.seed('schools', 'school-a', { name: 'Greenfield Academy', createdAt: new Date('2020-01-01'), billing: { trialEndsOn: '2020-01-15' } });
      expect(await app.get(EventsService).runReminders(today)).toEqual({ reminded: 0, failed: 0 });
      expect(mails).toHaveLength(0);
    } finally {
      delete process.env.PLATFORM_PAYSTACK_SECRET_KEY;
    }
  });
});
