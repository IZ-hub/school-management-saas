import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { FirebaseModule } from './firebase/firebase.module';
import { AuthModule } from './modules/auth/auth.module';
import { StudentsModule } from './modules/students/students.module';
import { TeachersModule } from './modules/teachers/teachers.module';
import { ClassesModule } from './modules/classes/classes.module';
import { SubjectsModule } from './modules/subjects/subjects.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { GateModule } from './modules/gate/gate.module';
import { PayrollModule } from './modules/payroll/payroll.module';
import { ExamsModule } from './modules/exams/exams.module';
import { ResultsModule } from './modules/results/results.module';
import { FeesModule } from './modules/fees/fees.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { TimetableModule } from './modules/timetable/timetable.module';
import { SupportModule } from './modules/support/support.module';
import { TeachingAssignmentsModule } from './modules/teaching-assignments/teaching-assignments.module';
import { ReportCardsModule } from './modules/report-cards/report-cards.module';
import { ParentsModule } from './modules/parents/parents.module';
import { StaffModule } from './modules/staff/staff.module';
import { PromotionModule } from './modules/promotion/promotion.module';
import { SchoolModule } from './modules/school/school.module';
import { OnlinePaymentsModule } from './modules/online-payments/online-payments.module';
import { MessagesModule } from './modules/messages/messages.module';
import { StudentProfileModule } from './modules/student-profile/student-profile.module';
import { BillingModule } from './modules/billing/billing.module';
import { SmsCreditModule } from './modules/sms-credit/sms-credit.module';
import { LeaveModule } from './modules/leave/leave.module';

@Module({
  imports: [
    // Tests set their own settings, so the real .env (live keys, billing dates) never leaks into them.
    ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: process.env.NODE_ENV === 'test' }),
    FirebaseModule,
    AuthModule,
    StudentsModule,
    TeachersModule,
    ClassesModule,
    SubjectsModule,
    AttendanceModule,
    GateModule,
    PayrollModule,
    ExamsModule,
    ResultsModule,
    FeesModule,
    PaymentsModule,
    DashboardModule,
    TimetableModule,
    SupportModule,
    TeachingAssignmentsModule,
    ReportCardsModule,
    ParentsModule,
    StaffModule,
    PromotionModule,
    SchoolModule,
    OnlinePaymentsModule,
    MessagesModule,
    StudentProfileModule,
    BillingModule,
    SmsCreditModule,
    LeaveModule,
  ],
})
export class AppModule {}
