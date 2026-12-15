process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as jwt from 'jsonwebtoken';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { FirebaseService } from '../src/firebase/firebase.service';
import { currentTermSession, schoolToday } from '../src/common/school-date';
import { forgetCelebrations } from '../src/modules/dashboard/dashboard.service';
import { FakeFirestore } from './fake-firestore';

const token = (role: string, sub = 'owner-1', schoolId = 'school-a') => jwt.sign({ sub, email: `${sub}@a.ng`, role, schoolId }, process.env.JWT_SECRET!);
const PHOTO = `data:image/jpeg;base64,${'A'.repeat(4000)}`;
const THUMB = `data:image/jpeg;base64,${'B'.repeat(800)}`;
const KID = `data:image/jpeg;base64,${'K'.repeat(800)}`;

describe('Photos everywhere (e2e)', () => {
  let app: INestApplication;
  let db: FakeFirestore;
  let http: ReturnType<typeof request>;
  const today = schoolToday();
  const ts = currentTermSession();
  const as = (t: string) => ({
    get: (u: string) => http.get(u).set('Authorization', `Bearer ${t}`),
    put: (u: string, b: object) => http.put(u).set('Authorization', `Bearer ${t}`).send(b),
    del: (u: string) => http.delete(u).set('Authorization', `Bearer ${t}`),
  });
  const owner = as(token('SCHOOL_OWNER'));

  beforeEach(async () => {
    forgetCelebrations();
    db = new FakeFirestore();
    db.seed('schools', 'school-a', { name: 'Greenfield', billing: { complimentary: true } });
    db.seed('users', 'owner-1', { schoolId: 'school-a', role: 'SCHOOL_OWNER', status: 'ACTIVE', firstName: 'Funke', lastName: 'Bello', email: 'f@a.ng' });
    db.seed('classes', 'jss1', { schoolId: 'school-a', name: 'JSS1', status: 'ACTIVE' });
    db.seed('students', 's1', { schoolId: 'school-a', firstName: 'Chioma', lastName: 'Eze', admissionNumber: 'A/1', classId: 'jss1', status: 'ACTIVE', photoThumb: KID });
    db.seed('students', 's2', { schoolId: 'school-a', firstName: 'Ade', lastName: 'Ola', admissionNumber: 'A/2', classId: 'jss1', status: 'ACTIVE' });
    db.seed('teachers', 't1', { schoolId: 'school-a', firstName: 'Ngozi', lastName: 'Okafor', employeeNumber: 'T/1', dateOfBirth: `1990-${today.slice(5)}`, status: 'ACTIVE' });
    db.seed('teachers', 'tb', { schoolId: 'school-b', firstName: 'Other', lastName: 'School', status: 'ACTIVE' });
    db.seed('examSeries', 'ser', { schoolId: 'school-a', name: 'First term exams', classIds: ['jss1'] });
    db.seed('subjects', 'maths', { schoolId: 'school-a', name: 'Mathematics' });
    db.seed('exams', 'ser__jss1__maths', { schoolId: 'school-a', seriesId: 'ser', classId: 'jss1', subjectId: 'maths', title: 'Mathematics', maxScore: 60 });
    db.seed('feeSchedules', `${ts.session.replace('/', '-')}__${ts.term}__jss1`, { schoolId: 'school-a', term: ts.term, session: ts.session, classId: 'jss1', items: [{ name: 'Tuition', amount: 50000 }], total: 50000 });
    db.seed('feePayments', 'pay1', { schoolId: 'school-a', studentId: 's1', studentName: 'Chioma Eze', admissionNumber: 'A/1', className: 'JSS1', classId: 'jss1', term: ts.term, session: ts.session, amount: 20000, method: 'CASH', paidOn: today, receiptNumber: 'RCP-1', voided: false });
    db.seed('feePayments', 'pay2', { schoolId: 'school-a', studentId: 's2', term: ts.term, session: ts.session, classId: 'jss1', amount: 5000, method: 'CASH', paidOn: today, receiptNumber: 'RCP-2', voided: false });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FirebaseService).useValue({ firestore: db }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    http = request(app.getHttpServer());
  });

  afterEach(() => app.close());

  it('shows each student’s photo on the register, score sheet, fees and payments', async () => {
    const photoOf = (rows: any[], id: string, key = 'id') => rows.find((r) => r[key] === id)?.photo;
    const register = (await owner.get(`/api/v1/attendance/register?classId=jss1&date=${today}`).expect(200)).body.data;
    expect([photoOf(register.students, 's1'), photoOf(register.students, 's2')]).toEqual([KID, null]);

    const sheet = (await owner.get('/api/v1/results/sheet?examId=ser__jss1__maths').expect(200)).body.data;
    expect([photoOf(sheet.students, 's1'), photoOf(sheet.students, 's2')]).toEqual([KID, null]);

    const fees = (await owner.get('/api/v1/fees/overview').expect(200)).body.data;
    expect([photoOf(fees.students, 's1'), photoOf(fees.students, 's2')]).toEqual([KID, null]);
    expect((await owner.get('/api/v1/fees/statement/s1').expect(200)).body.data.student.photo).toBe(KID);

    const payments = (await owner.get('/api/v1/payments').expect(200)).body.data.payments;
    expect(payments.map((p: any) => [p.receiptNumber, p.studentName, p.photo]).sort()).toEqual([['RCP-1', 'Chioma Eze', KID], ['RCP-2', 'Ade Ola', null]]);
  });

  it('lets school leaders add and remove a staff photo', async () => {
    await as(token('TEACHER', 'tu')).put('/api/v1/teachers/t1/photo', { photo: PHOTO, thumb: THUMB }).expect(403);
    await owner.put('/api/v1/teachers/t1/photo', { photo: 'not an image', thumb: THUMB }).expect(400);
    await owner.put('/api/v1/teachers/tb/photo', { photo: PHOTO, thumb: THUMB }).expect(404);
    await owner.put('/api/v1/teachers/t1/photo', { photo: PHOTO, thumb: THUMB }).expect(200);
    expect(db.peek('teachers', 't1')).toMatchObject({ photoThumb: THUMB });
    expect(db.peek('teacherPhotos', 't1')).toMatchObject({ schoolId: 'school-a', photo: PHOTO });
    expect((await owner.get('/api/v1/teachers').expect(200)).body.data.find((t: any) => t.id === 't1').photoThumb).toBe(THUMB);
    // Updating the teacher can't set the photo around the upload checks.
    await http.patch('/api/v1/teachers/t1').set('Authorization', `Bearer ${token('SCHOOL_OWNER')}`).send({ photoThumb: 'x' }).expect(400);

    // ID cards print the full photo; the dashboard shows the small one.
    const cards = (await owner.get('/api/v1/gate/staff-cards').expect(200)).body.data.cards;
    expect(cards.find((c: any) => c.key === 'T_t1').photo).toBe(PHOTO);
    const celebrations = (await owner.get('/api/v1/dashboard/celebrations').expect(200)).body.data;
    expect(celebrations.birthdays).toEqual([expect.objectContaining({ name: 'Ngozi Okafor', inDays: 0, photo: THUMB })]);

    await owner.del('/api/v1/teachers/t1/photo').expect(200);
    expect(db.peek('teachers', 't1')!.photoThumb).toBeNull();
    expect(db.peek('teacherPhotos', 't1')).toBeUndefined();
  });

  it('shows the first staff member in with their photo', async () => {
    db.seed('teachers', 't1', { ...db.peek('teachers', 't1'), photoThumb: THUMB });
    db.seed('staffClock', `school-a__${today}__T_t1`, { schoolId: 'school-a', date: today, staffKey: 'T_t1', name: 'Ngozi Okafor', role: 'Teacher', clockInAt: new Date(`${today}T06:10:00Z`) });
    const { firstIn } = (await owner.get('/api/v1/dashboard/celebrations').expect(200)).body.data;
    expect(firstIn).toMatchObject({ name: 'Ngozi Okafor', photo: THUMB });
  });
});
