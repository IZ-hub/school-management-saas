process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as jwt from 'jsonwebtoken';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { FirebaseService } from '../src/firebase/firebase.service';
import { schoolToday } from '../src/common/school-date';
import { birthdayIn, earliestClockIn, upcomingBirthdays } from '../src/modules/dashboard/celebrations';
import { forgetCelebrations } from '../src/modules/dashboard/dashboard.service';
import { FakeFirestore } from './fake-firestore';

const token = (role: string, sub = 'u1') => jwt.sign({ sub, email: `${sub}@a.ng`, role, schoolId: 'school-a' }, process.env.JWT_SECRET!);
const addDays = (iso: string, n: number) => new Date(new Date(`${iso}T12:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
/** A date of birth in 1985 that falls on the given day of the year. */
const bornOn = (iso: string) => `1985-${iso.slice(5)}`;

describe('Dashboard celebrations', () => {
  it('celebrates 29 February on the 28th outside leap years', () => {
    expect(birthdayIn('1992-02-29', 2027)).toBe('2027-02-28');
    expect(birthdayIn('1992-02-29', 2028)).toBe('2028-02-29');
    expect(birthdayIn('not a date', 2027)).toBeNull();
  });

  it('lists birthdays from today to 7 days ahead, soonest first, across the new year', () => {
    const list = upcomingBirthdays(
      [
        { firstName: 'Ada', lastName: 'Obi', dateOfBirth: '1980-01-02', department: 'Sciences' },
        { firstName: 'Bayo', lastName: 'Ade', dateOfBirth: '1990-12-30' },
        { firstName: 'Chi', lastName: 'Eze', dateOfBirth: '1988-01-07' },
        { firstName: 'Dan', lastName: 'Uba', dateOfBirth: '' },
      ],
      '2026-12-30',
    );
    expect(list).toEqual([
      { name: 'Bayo Ade', role: 'Teacher', date: '12-30', inDays: 0, photo: null },
      { name: 'Ada Obi', role: 'Teacher · Sciences', date: '01-02', inDays: 3, photo: null },
    ]);
  });

  it('picks the earliest clock-in of the day', () => {
    const first = earliestClockIn([
      { name: 'Late Comer', role: 'Teacher', clockInAt: new Date('2026-12-15T07:30:00Z') },
      { name: 'Early Bird', role: 'Security', staffKey: 'O_o1', clockInAt: new Date('2026-12-15T05:41:00Z') },
      { name: 'Out Only', role: 'Driver', clockOutAt: new Date('2026-12-15T04:00:00Z') },
    ]);
    expect(first).toEqual({ name: 'Early Bird', role: 'Security', time: '06:41', staffKey: 'O_o1', photo: null });
    expect(earliestClockIn([])).toBeNull();
  });

  describe('GET /dashboard/celebrations', () => {
    let app: INestApplication;
    let db: FakeFirestore;
    let http: ReturnType<typeof request>;

    beforeEach(async () => {
      forgetCelebrations();
      db = new FakeFirestore();
      const today = schoolToday();
      db.seed('users', 'u1', { schoolId: 'school-a', role: 'SCHOOL_OWNER', status: 'ACTIVE', email: 'u1@a.ng' });
      db.seed('users', 'p1', { schoolId: 'school-a', role: 'PARENT', status: 'ACTIVE', email: 'p1@a.ng' });
      db.seed('schools', 'school-a', { name: 'Greenfield', billing: { complimentary: true } });
      db.seed('teachers', 't1', { schoolId: 'school-a', firstName: 'Ngozi', lastName: 'Okafor', dateOfBirth: bornOn(today), status: 'ACTIVE' });
      db.seed('teachers', 't2', { schoolId: 'school-a', firstName: 'Musa', lastName: 'Bello', dateOfBirth: bornOn(addDays(today, 2)), status: 'ACTIVE' });
      db.seed('teachers', 't3', { schoolId: 'school-a', firstName: 'Gone', lastName: 'Away', dateOfBirth: bornOn(today), status: 'INACTIVE' });
      db.seed('teachers', 't4', { schoolId: 'school-b', firstName: 'Other', lastName: 'School', dateOfBirth: bornOn(today), status: 'ACTIVE' });
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(FirebaseService).useValue({ firestore: db }).compile();
      app = moduleRef.createNestApplication();
      app.setGlobalPrefix('api/v1');
      app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
      await app.init();
      http = request(app.getHttpServer());
    });

    afterEach(async () => {
      await app.close();
    });

    it("shows this week's birthdays and today's first arrival, for this school only", async () => {
      const get = () => http.get('/api/v1/dashboard/celebrations').set('Authorization', `Bearer ${token('SCHOOL_OWNER')}`).expect(200);
      let data = (await get()).body.data;
      expect(data.birthdays.map((b: any) => [b.name, b.inDays])).toEqual([['Ngozi Okafor', 0], ['Musa Bello', 2]]);
      expect(data.firstIn).toBeNull();

      const today = schoolToday();
      db.seed('staffClock', `school-a__${today}__T_t2`, { schoolId: 'school-a', date: today, staffKey: 'T_t2', name: 'Musa Bello', role: 'Teacher', clockInAt: new Date(`${today}T06:10:00Z`) });
      db.seed('staffClock', `school-a__${today}__O_o1`, { schoolId: 'school-a', date: today, staffKey: 'O_o1', name: 'Sani Garba', role: 'Security', clockInAt: new Date(`${today}T05:02:00Z`) });
      db.seed('staffClock', `school-b__${today}__T_x`, { schoolId: 'school-b', date: today, staffKey: 'T_x', name: 'Elsewhere', role: 'Teacher', clockInAt: new Date(`${today}T04:00:00Z`) });
      data = (await get()).body.data;
      expect(data.firstIn).toMatchObject({ name: 'Sani Garba', role: 'Security', time: '06:02', photo: null });
    });

    it('is for staff only', async () => {
      await http.get('/api/v1/dashboard/celebrations').set('Authorization', `Bearer ${token('PARENT', 'p1')}`).expect(403);
    });
  });
});
