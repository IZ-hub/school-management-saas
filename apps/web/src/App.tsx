import { Suspense, lazy, useEffect } from 'react'
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom'
import { clearReturnTo, peekReturnTo, rememberReturnTo } from './lib/api'
import DashboardLayout from './layouts/DashboardLayout'
import SupportWidget from './components/SupportWidget'
import PageLoading from './components/PageLoading'
import { useAuthStore } from './store/authStore'

// Each page loads only when it is first opened, so the first visit downloads far less.
const LandingPage = lazy(() => import('./pages/LandingPage'))
const Login = lazy(() => import('./pages/Login'))
const RegisterSchool = lazy(() => import('./pages/RegisterSchool'))
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Students = lazy(() => import('./pages/Students'))
const Teachers = lazy(() => import('./pages/Teachers'))
const Classes = lazy(() => import('./pages/Classes'))
const Subjects = lazy(() => import('./pages/Subjects'))
const ClassSubjects = lazy(() => import('./pages/ClassSubjects'))
const Attendance = lazy(() => import('./pages/Attendance'))
const Gate = lazy(() => import('./pages/Gate'))
const IdCards = lazy(() => import('./pages/IdCards'))
const StaffAttendance = lazy(() => import('./pages/StaffAttendance'))
const Payroll = lazy(() => import('./pages/Payroll'))
const PayrollRun = lazy(() => import('./pages/PayrollRun'))
const MyPayslips = lazy(() => import('./pages/MyPayslips'))
const Exams = lazy(() => import('./pages/Exams'))
const ExamSeriesPage = lazy(() => import('./pages/ExamSeries'))
const Results = lazy(() => import('./pages/Results'))
const ReportCards = lazy(() => import('./pages/ReportCards'))
const Fees = lazy(() => import('./pages/Fees'))
const Payments = lazy(() => import('./pages/Payments'))
const ParentHome = lazy(() => import('./pages/ParentHome'))
const ParentSetup = lazy(() => import('./pages/ParentSetup'))
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'))
const LegalPage = lazy(() => import('./pages/LegalPage'))
const InstallPage = lazy(() => import('./pages/InstallPage'))
const Staff = lazy(() => import('./pages/Staff'))
const Promotion = lazy(() => import('./pages/Promotion'))
const Settings = lazy(() => import('./pages/Settings'))
const Messages = lazy(() => import('./pages/Messages'))
const Events = lazy(() => import('./pages/Events'))
const Leave = lazy(() => import('./pages/Leave'))
const ClockIn = lazy(() => import('./pages/ClockIn'))
const ClockScreen = lazy(() => import('./pages/ClockScreen'))
const Timetable = lazy(() => import('./pages/Timetable'))
const StudentProfile = lazy(() => import('./pages/StudentProfile'))
const Billing = lazy(() => import('./pages/Billing'))

/** Sends signed-out visitors to /login, remembering the page they wanted. */
function RedirectToLogin() {
  rememberReturnTo()
  return <Navigate to="/login" replace />
}

/** After signing in: back to the page the visitor was sent away from, else their home page. */
function AfterSignIn() {
  const isParent = useAuthStore((state) => state.user?.role) === 'PARENT'
  const saved = peekReturnTo()
  // Parents only have their own page, so a remembered staff page is ignored for them.
  const target = isParent ? (saved?.startsWith('/parent') ? saved : '/parent') : saved ?? '/dashboard'
  useEffect(() => clearReturnTo(), [])
  return <Navigate to={target} replace />
}

function App() {
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated)
  const isParent = useAuthStore((state) => state.user?.role) === 'PARENT'
  const home = isParent ? '/parent' : '/dashboard'

  return (
    <Router>
      <Suspense fallback={<PageLoading />}>
      <Routes>
        {/* Public routes */}
        <Route path="/" element={isAuthenticated ? <Navigate to={home} /> : <LandingPage />} />
        <Route path="/login" element={isAuthenticated ? <AfterSignIn /> : <Login />} />
        <Route path="/register" element={isAuthenticated ? <AfterSignIn /> : <RegisterSchool />} />

        <Route path="/parent-setup" element={<ParentSetup />} />
        <Route path="/setup" element={<ParentSetup />} />
        <Route path="/reset" element={<ParentSetup />} />
        <Route path="/install" element={<InstallPage />} />
        <Route path="/privacy" element={<LegalPage doc="privacy" />} />
        <Route path="/terms" element={<LegalPage doc="terms" />} />
        <Route path="/forgot-password" element={isAuthenticated ? <AfterSignIn /> : <ForgotPassword />} />

        {/* Parents: their own children only */}
        <Route path="/parent" element={!isAuthenticated ? <RedirectToLogin /> : isParent ? <ParentHome /> : <Navigate to="/dashboard" replace />} />

        {/* Staff routes with sidebar layout */}
        <Route element={!isAuthenticated ? <RedirectToLogin /> : isParent ? <Navigate to="/parent" replace /> : <DashboardLayout />}>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/students" element={<Students />} />
          <Route path="/students/id-cards" element={<IdCards />} />
          <Route path="/students/:id" element={<StudentProfile />} />
          <Route path="/teachers" element={<Teachers />} />
          <Route path="/classes" element={<Classes />} />
          <Route path="/subjects" element={<Subjects />} />
          <Route path="/class-subjects" element={<ClassSubjects />} />
          <Route path="/attendance" element={<Attendance />} />
          <Route path="/gate" element={<Gate />} />
          <Route path="/staff-attendance" element={<StaffAttendance />} />
          <Route path="/clock" element={<ClockIn />} />
          <Route path="/leave" element={<Leave />} />
          <Route path="/clock-screen" element={<ClockScreen />} />
          <Route path="/staff/id-cards" element={<IdCards staff />} />
          <Route path="/payroll" element={<Payroll />} />
          <Route path="/payroll/:month" element={<PayrollRun />} />
          <Route path="/my-payslips" element={<MyPayslips />} />
          <Route path="/exams" element={<Exams />} />
          <Route path="/exams/:seriesId" element={<ExamSeriesPage />} />
          <Route path="/results" element={<Results />} />
          <Route path="/report-cards" element={<ReportCards />} />
          <Route path="/fees" element={<Fees />} />
          <Route path="/payments" element={<Payments />} />
          <Route path="/staff" element={<Staff />} />
          <Route path="/promotion" element={<Promotion />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/messages" element={<Messages />} />
          <Route path="/events" element={<Events />} />
          <Route path="/timetable" element={<Timetable />} />
          <Route path="/billing" element={<Billing />} />
        </Route>
      </Routes>
      </Suspense>
      {!isParent && <SupportWidget />}
    </Router>
  )
}

export default App
