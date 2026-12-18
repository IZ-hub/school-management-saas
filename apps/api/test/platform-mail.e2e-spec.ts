process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { FirebaseService } from '../src/firebase/firebase.service';
import { buildSchoolsReport, smsCreditLine } from '../src/common/platform-mail';
import { countMailsIn, recordMailsSent } from '../src/common/mail-usage';
import { sendMail, sendMails } from '../src/common/mailer';
import { FakeFirestore } from './fake-firestore';

describe('Emails to the School Precise team (e2e)', () => {
  let app: INestApplication;
  let db: FakeFirestore;
  let http: ReturnType<typeof request>;
  const realFetch = global.fetch;
  let sent: any[];
  let resendStatus: number;

  const registration = {
    schoolName: 'Zafiri <Academy>',
    schoolEmail: 'office@zafiri.ng',
    phone: '07031900023',
    state: 'FCT',
    city: 'Abuja',
    ownerFirstName: 'Ada',
    ownerLastName: 'Obi',
    ownerEmail: 'ada@zafiri.ng',
    ownerPassword: 'secret123',
  };

  beforeEach(async () => {
    sent = [];
    resendStatus = 200;
    process.env.RESEND_API_KEY = 're_test_key';
    global.fetch = (async (url: any, init: any) => {
      if (String(url).includes('api.resend.com')) {
        sent.push(JSON.parse(init.body));
        return new Response('{"id":"x"}', { status: resendStatus });
      }
      return realFetch(url, init);
    }) as typeof fetch;
    db = new FakeFirestore();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FirebaseService).useValue({ firestore: db }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    http = request(app.getHttpServer());
  });

  afterEach(async () => {
    global.fetch = realFetch;
    countMailsIn(null);
    delete process.env.RESEND_API_KEY;
    await app.close();
  });

  it('emails the team when a school signs up, with replies going to the owner', async () => {
    await http.post('/api/v1/schools/register').send(registration).expect(201);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: ['hello@schoolprecise.com'], reply_to: 'ada@zafiri.ng', subject: 'New school signed up: Zafiri <Academy>' });
    expect(sent[0].text).toContain('Owner: Ada Obi <ada@zafiri.ng>');
    expect(sent[0].text).toContain('Location: Abuja, FCT');
    expect(sent[0].html).toContain('Zafiri &lt;Academy&gt;');
  });

  it('still signs the school up when the email fails', async () => {
    resendStatus = 500;
    await http.post('/api/v1/schools/register').send(registration).expect(201);
    expect(sent).toHaveLength(1);
    expect(db.store.get('schools')!.size).toBe(1);
  });

  it('builds the schools report: newest first, billing labels and active counts', async () => {
    const today = '2026-12-14';
    db.seed('schools', 'demo', { name: 'Blueline Schools', createdAt: new Date('2026-07-01'), billing: { demo: true } });
    db.seed('schools', 'new', { name: 'Zafiri Academy', createdAt: new Date('2026-12-12'), billing: { trialEndsOn: '2026-12-26' } });
    const put = (col: string, id: string, schoolId: string, status = 'ACTIVE') => db.seed(col, id, { schoolId, status });
    put('students', 's1', 'demo');
    put('students', 's2', 'demo');
    put('students', 's3', 'demo', 'GRADUATED');
    put('students', 's4', 'new');
    put('teachers', 't1', 'demo');
    put('teachers', 't2', 'new', 'RESIGNED');
    put('users', 'u1', 'demo');
    put('users', 'u2', 'demo');
    put('users', 'u3', 'new');

    const r = await buildSchoolsReport(db as any, today);
    expect(r.rows).toEqual([
      { name: 'Zafiri Academy', signedUp: '2026-12-12', billing: 'Trial (ends 2026-12-26)', students: 1, teachers: 0, users: 1 },
      { name: 'Blueline Schools', signedUp: '2026-07-01', billing: 'Demo', students: 2, teachers: 1, users: 2 },
    ]);
    expect(r.subject).toBe('School Precise weekly report: 2 schools (1 new this week)');
    expect(r.summary).toBe('2 schools, 1 new in the last 7 days. Trial: 1, Demo: 1.');
    expect(r.html).toContain('background:#eef7f1');
  });

  it('counts the emails Resend accepts, and only those', async () => {
    countMailsIn(db as any);
    const mail = (to: string) => ({ to, subject: 'Hi', text: 'Hi', html: '<p>Hi</p>' });
    await sendMail('a@x.ng', 'Hi', 'Hi', '<p>Hi</p>');
    await sendMails(Array.from({ length: 150 }, (_, i) => mail(`p${i}@x.ng`)));
    resendStatus = 500;
    await sendMail('b@x.ng', 'Hi', 'Hi', '<p>Hi</p>');
    await sendMails([mail('c@x.ng')]);
    const docs = [...db.store.get('platformStats')!.values()];
    expect(docs).toHaveLength(1);
    expect(docs[0].sent).toBe(151);
  });

  it('shows email use in the weekly report and says when to upgrade', async () => {
    countMailsIn(db as any);
    await recordMailsSent(30, '2026-12-01');
    await recordMailsSent(12, '2026-12-08');
    await recordMailsSent(20, '2026-12-14');
    await recordMailsSent(9, '2026-11-30');
    let r = await buildSchoolsReport(db as any, '2026-12-14');
    expect(r.email).toEqual({
      line: "Emails sent: 32 in the last 7 days (busiest day 20), 62 so far this month. Resend's free plan allows 100 a day and 3,000 a month.",
      upgrade: false,
    });
    expect(r.text).toContain('Emails sent: 32');

    // Early in a month, the 7 days reach back into the month before.
    r = await buildSchoolsReport(db as any, '2026-12-03');
    expect(r.email.line).toContain('Emails sent: 39 in the last 7 days (busiest day 30), 30 so far this month.');

    await recordMailsSent(60, '2026-12-14');
    r = await buildSchoolsReport(db as any, '2026-12-14');
    expect(r.email.upgrade).toBe(true);
    expect(r.email.line).toContain('time to upgrade Resend to Pro');
    expect(r.html).toContain('color:#b3261e');
  });

  it('reports the SMS credit schools hold against our Termii balance', async () => {
    expect(await smsCreditLine(db as any)).toBeNull();
    process.env.PLATFORM_TERMII_API_KEY = 'TLplatform';
    process.env.PLATFORM_TERMII_SENDER_ID = 'SchPrecise';
    try {
      db.seed('smsCredit', 'a', { balance: 700 });
      db.seed('smsCredit', 'b', { balance: 300 });
      const termii = (balance: number) => ({ checkKey: async () => ({ balance, currency: 'NGN' }) }) as any;
      expect(await smsCreditLine(db as any, termii(20000))).toEqual({ line: 'SMS credit: schools hold 1,000 SMS. Your Termii balance: ₦20,000.', low: false });
      expect((await smsCreditLine(db as any, termii(5000)))!.line).toContain('Top up Termii');
      const broken = { checkKey: async () => { throw new Error('down'); } } as any;
      expect(await smsCreditLine(db as any, broken)).toMatchObject({ low: true });
    } finally {
      delete process.env.PLATFORM_TERMII_API_KEY;
      delete process.env.PLATFORM_TERMII_SENDER_ID;
    }
  });
});
