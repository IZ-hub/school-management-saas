process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as crypto from 'crypto';
import * as jwt from 'jsonwebtoken';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { FirebaseService } from '../src/firebase/firebase.service';
import { TermiiClient } from '../src/modules/messages/termii.client';
import { PaystackClient } from '../src/modules/online-payments/paystack.client';
import { MessagesService, smsText } from '../src/modules/messages/messages.service';
import { forgetBilling } from '../src/modules/auth/guards/jwt-auth.guard';
import { FakeFirestore } from './fake-firestore';

const PLATFORM_KEY = 'sk_test_' + 'p'.repeat(40);
const token = (role: string, sub: string, schoolId = 'school-a') => jwt.sign({ sub, email: `${sub}@a.ng`, role, schoolId }, process.env.JWT_SECRET!);

class FakeTermii {
  sent: { key: string; to: string; from: string; sms: string; channel?: string }[] = [];
  failFor = new Set<string>();
  async checkKey() { return { balance: 5000, currency: 'NGN' }; }
  async send(key: string, from: string, to: string, sms: string, channel?: string) {
    if (this.failFor.has(to)) throw new Error('DND number');
    this.sent.push({ key, to, from, sms, channel });
    return { messageId: `m${this.sent.length}` };
  }
}

class FakePaystack {
  initialized: any[] = [];
  amountPaid: number | null = null;
  async initialize(key: string, body: any) { this.initialized.push({ key, ...body }); return { authorizationUrl: `https://checkout.paystack.com/${body.reference}` }; }
  async verify(_k: string, reference: string) {
    const i = this.initialized.find((x) => x.reference === reference);
    return { status: 'success', reference, amount: this.amountPaid ?? i.amount, currency: 'NGN', paidAt: new Date().toISOString(), channel: 'card', metadata: i.metadata };
  }
  async checkKey() {}
}

describe('SMS credit from School Precise (e2e)', () => {
  let app: INestApplication;
  let db: FakeFirestore;
  let http: ReturnType<typeof request>;
  let termii: FakeTermii;
  let paystack: FakePaystack;
  const as = (t: string) => ({
    get: (u: string) => http.get(u).set('Authorization', `Bearer ${t}`),
    post: (u: string, b: object = {}) => http.post(u).set('Authorization', `Bearer ${t}`).send(b),
    put: (u: string, b: object) => http.put(u).set('Authorization', `Bearer ${t}`).send(b),
  });
  const owner = as(token('SCHOOL_OWNER', 'owner-1'));
  const balance = () => Number(db.peek('smsCredit', 'school-a')?.balance ?? 0);

  const boot = async (opts: { platform?: boolean; demo?: boolean } = {}) => {
    process.env.PLATFORM_PAYSTACK_SECRET_KEY = PLATFORM_KEY;
    if (opts.platform === false) {
      delete process.env.PLATFORM_TERMII_API_KEY;
      delete process.env.PLATFORM_TERMII_SENDER_ID;
    } else {
      process.env.PLATFORM_TERMII_API_KEY = 'TLplatform';
      process.env.PLATFORM_TERMII_SENDER_ID = 'SchPrecise';
    }
    db = new FakeFirestore();
    termii = new FakeTermii();
    paystack = new FakePaystack();
    forgetBilling('school-a');
    db.seed('schools', 'school-a', { name: 'Greenfield Academy', createdAt: new Date(), billing: opts.demo ? { demo: true } : { trialEndsOn: '2099-01-01' } });
    db.seed('users', 'owner-1', { schoolId: 'school-a', role: 'SCHOOL_OWNER', status: 'ACTIVE', firstName: 'Funke', lastName: 'Bello', email: 'owner@a.ng' });
    db.seed('classes', 'jss1', { schoolId: 'school-a', name: 'JSS1', status: 'ACTIVE' });
    const st = (id: string, first: string, phone?: string) => db.seed('students', id, { schoolId: 'school-a', firstName: first, lastName: 'Okafor', classId: 'jss1', status: 'ACTIVE', ...(phone ? { parentPhone: phone } : {}) });
    st('s1', 'Chioma', '08031112222');
    st('s2', 'Emeka', '08052223333');
    st('s3', 'Tobi', '08053334444');
    st('s4', 'Ada');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FirebaseService).useValue({ firestore: db })
      .overrideProvider(TermiiClient).useValue(termii)
      .overrideProvider(PaystackClient).useValue(paystack)
      .compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    http = request(app.getHttpServer());
  };

  afterEach(async () => {
    await app?.close();
    delete process.env.PLATFORM_PAYSTACK_SECRET_KEY;
    delete process.env.PLATFORM_TERMII_API_KEY;
    delete process.env.PLATFORM_TERMII_SENDER_ID;
    delete process.env.SMS_PRICE_NAIRA;
  });

  it('starts texts with the school name only when sent through School Precise and not already named', () => {
    expect(smsText('School resumes Monday.', 'Greenfield Academy', true)).toBe('Greenfield Academy: School resumes Monday.');
    expect(smsText('From GREENFIELD ACADEMY: resumes Monday.', 'Greenfield Academy', true)).toBe('From GREENFIELD ACADEMY: resumes Monday.');
    expect(smsText('School resumes Monday.', 'Greenfield Academy', false)).toBe('School resumes Monday.');
  });

  it('is off until School Precise has a Termii account, and never for demo schools', async () => {
    await boot({ platform: false });
    expect((await owner.get('/api/v1/messages/sms-settings').expect(200)).body.data).toMatchObject({ enabled: false, source: null });
    expect((await owner.get('/api/v1/sms-credit').expect(200)).body.data).toMatchObject({ available: false, canBuy: false });
    await owner.post('/api/v1/sms-credit/buy', { sms: 500 }).expect(400);
    await app.close();

    await boot({ demo: true });
    expect((await owner.get('/api/v1/sms-credit').expect(200)).body.data.available).toBe(false);
    await owner.post('/api/v1/sms-credit/buy', { sms: 500 }).expect(400);
  });

  it('sells bundles through the School Precise Paystack account and adds them exactly once', async () => {
    process.env.SMS_PRICE_NAIRA = '8';
    await boot();
    const o = (await owner.get('/api/v1/sms-credit').expect(200)).body.data;
    expect(o).toMatchObject({ available: true, canBuy: true, balance: 0, price: 8 });
    expect(o.bundles[1]).toEqual({ sms: 500, amount: 4000 });
    await owner.post('/api/v1/sms-credit/buy', { sms: 123 }).expect(400);
    await as(token('TEACHER', 't1')).post('/api/v1/sms-credit/buy', { sms: 500 }).expect(403);

    const { reference } = (await owner.post('/api/v1/sms-credit/buy', { sms: 500 }).expect(201)).body.data;
    expect(reference).toMatch(/^SC-/);
    expect(paystack.initialized[0]).toMatchObject({ key: PLATFORM_KEY, amount: 400_000, email: 'owner@a.ng', metadata: { schoolId: 'school-a', sms: 500 } });
    expect(paystack.initialized[0].callback_url).toContain('/settings?sms-credit=1');

    // The page and Paystack's webhook both report it; the SMS are added once.
    const raw = JSON.stringify({ event: 'charge.success', data: { reference } });
    const hook = () => http.post('/api/v1/billing-webhook/paystack').set('Content-Type', 'application/json')
      .set('x-paystack-signature', crypto.createHmac('sha512', PLATFORM_KEY).update(raw).digest('hex')).send(raw).expect(200);
    await Promise.all([hook(), owner.post('/api/v1/sms-credit/verify', { reference }).expect(201), hook()]);
    expect(balance()).toBe(500);
    expect((await owner.post('/api/v1/sms-credit/verify', { reference }).expect(201)).body.data).toEqual({ status: 'SUCCESS', sms: 500 });
    expect(balance()).toBe(500);
    const after = (await owner.get('/api/v1/sms-credit').expect(200)).body.data;
    expect(after.history).toHaveLength(1);
    expect(after.history[0]).toMatchObject({ change: 500, balanceAfter: 500, kind: 'PURCHASE' });

    // Another school can't claim this payment.
    db.seed('schools', 'school-b', { name: 'Other', createdAt: new Date(), billing: { trialEndsOn: '2099-01-01' } });
    await as(token('SCHOOL_OWNER', 'x', 'school-b')).post('/api/v1/sms-credit/verify', { reference }).expect(404);
  });

  it('holds back a payment for the wrong amount', async () => {
    await boot();
    const { reference } = (await owner.post('/api/v1/sms-credit/buy', { sms: 200 }).expect(201)).body.data;
    paystack.amountPaid = 100;
    expect((await owner.post('/api/v1/sms-credit/verify', { reference }).expect(201)).body.data.status).toBe('REVIEW');
    expect(balance()).toBe(0);
  });

  it('texts through School Precise, takes credit up front and puts back what failed', async () => {
    await boot();
    expect((await owner.get('/api/v1/messages/sms-settings').expect(200)).body.data).toMatchObject({ enabled: true, source: 'CREDIT', creditBalance: 0 });
    const text = 'School resumes Monday.';
    const pv = (await owner.post('/api/v1/messages/preview', { audience: 'ALL', text, sms: true }).expect(201)).body.data;
    expect(pv).toMatchObject({ smsAvailable: true, smsSource: 'CREDIT', creditBalance: 0, withPhone: 3, smsTotal: 3 });

    const refused = await owner.post('/api/v1/messages', { audience: 'ALL', text, sms: true }).expect(400);
    expect(refused.body.message).toContain('needs 3 SMS credit and your school has 0');
    expect(termii.sent).toHaveLength(0);

    db.seed('smsCredit', 'school-a', { schoolId: 'school-a', balance: 10 });
    termii.failFor.add('2348053334444');
    const res = (await owner.post('/api/v1/messages', { audience: 'ALL', text, sms: true }).expect(201)).body.data;
    expect(res.counts).toMatchObject({ sms: { sent: 2, failed: 1, skipped: 1 }, smsCreditUsed: 2 });
    expect(termii.sent.every((m) => m.key === 'TLplatform' && m.from === 'SchPrecise' && m.sms === 'Greenfield Academy: School resumes Monday.' && m.channel === 'dnd')).toBe(true);
    expect(balance()).toBe(8);
    const history = (await owner.get('/api/v1/sms-credit').expect(200)).body.data.history;
    expect(history.map((h: any) => [h.kind, h.change]).sort()).toEqual([['REFUND', 1], ['SENT', -3]]);
  });

  it("marks texts as not sent when an automatic message finds too little credit", async () => {
    await boot();
    db.seed('smsCredit', 'school-a', { schoolId: 'school-a', balance: 1 });
    const r = (id: string, phone: string | null) => ({ studentId: id, studentName: 'X', className: 'JSS1', photo: null, parentUserIds: [], parentName: 'Parent', phone, emails: [], balance: null });
    const out = await app.get(MessagesService).deliver('school-a', [r('s1', '2348031112222'), r('s2', '2348052223333')], {
      text: 'Happy birthday!', sms: true, email: false, audience: 'BIRTHDAY', by: 'system', byName: 'School Precise', automation: 'BIRTHDAY',
    });
    expect(out.counts).toMatchObject({ sms: { sent: 0, failed: 2, skipped: 0 }, smsCreditUsed: 0 });
    expect(termii.sent).toHaveLength(0);
    expect(balance()).toBe(1);
  });

  it("uses the school's own Termii account when it has one, and no credit", async () => {
    await boot();
    db.seed('smsCredit', 'school-a', { schoolId: 'school-a', balance: 10 });
    await owner.put('/api/v1/messages/sms-settings', { apiKey: 'TL' + 'k'.repeat(30), senderId: 'Greenfield' }).expect(200);
    expect((await owner.get('/api/v1/messages/sms-settings').expect(200)).body.data).toMatchObject({ source: 'OWN', creditBalance: null });
    await owner.post('/api/v1/messages', { audience: 'ALL', text: 'School resumes Monday.', sms: true }).expect(201);
    expect(termii.sent.map((m) => [m.from, m.sms, m.channel])).toEqual(Array(3).fill(['Greenfield', 'School resumes Monday.', 'generic']));
    expect(balance()).toBe(10);
  });
});
