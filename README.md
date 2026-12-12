# School Precise

A multi-tenant school management platform: students, staff, classes, attendance, exams, results, fees, payroll and a parent portal. Live at [schoolprecise.com](https://schoolprecise.com).

## Technology stack

**Frontend** ([apps/web](apps/web)): React 18, TypeScript, Vite, Material UI, React Router, TanStack Query, Zustand, React Hook Form with Zod, Recharts, React PDF, XLSX/PapaParse, QR codes. Installable as a PWA.

**Backend** ([apps/api](apps/api)): NestJS on the Firebase Admin SDK (Firestore, Storage), deployed as a Firebase Cloud Function (Node 22).

**Services**
- Firebase Hosting, Functions, Firestore and Storage
- Paystack: school subscriptions and online fee payments
- Resend: transactional email
- Termii: SMS messages to parents

## Project structure

```
school-management-saas/
├── apps/
│   ├── web/                   # React + Vite frontend
│   └── api/                   # NestJS backend (one module per feature in src/modules)
│       └── test/              # e2e tests against an in-memory Firestore
├── packages/                  # Shared config, types, ui, utils
├── firestore.rules
├── firestore.indexes.json
├── FIRESTORE_SCHEMA.md        # Firestore collections and fields
└── firebase.json              # Hosting, Functions and emulator config
```

## Multi-tenancy

Each school is an isolated tenant. Every record carries a `schoolId`, every query is filtered by the signed-in user's school, and the e2e tests check that one school cannot reach another's data.

## User roles

Super Admin, School Owner, Principal, Vice Principal, Accountant, Teacher, Staff, Parent and Student. Access is role-based; for example, salaries are visible only to those who handle pay.

## Modules

Authentication, dashboard, school settings, students (with bulk import, profiles and photos), teachers (with import), staff and staff clock-in, classes, subjects and teaching assignments, timetable, attendance, gate with QR ID cards, exam series, results, report cards, promotion, fees, payments and online payments, payroll and payslips, messages (email and SMS), parent portal, billing and support.

## Getting started

1. Install dependencies from the repository root:
   ```bash
   npm install
   ```
2. Create a Firebase project with Firestore, Authentication and Storage enabled.
3. Copy the environment files and fill them in:
   ```bash
   cp apps/api/.env.example apps/api/.env
   cp apps/web/.env.example apps/web/.env
   ```
   For local work, give the API a service account (`FB_CLIENT_EMAIL`, `FB_PRIVATE_KEY`); on Cloud Functions it uses the default credentials.
4. Start the apps:
   ```bash
   npm --prefix apps/api run start:dev   # API on http://localhost:3000/api/v1
   npm --prefix apps/web run dev         # Web on http://localhost:5173
   ```

## Tests

```bash
npm --prefix apps/api run test:e2e
```

The suite takes several minutes and needs no Firebase project or emulator.

## Deployment

```bash
firebase deploy
```

This builds both apps, deploys the web app to Firebase Hosting and the API as the `api` function (Hosting sends `/api/**` to it), and updates Firestore rules and indexes.

## Security

- JWT sessions in HTTP-only cookies, bcrypt password hashing
- Role-based access control and tenant isolation
- Rate limiting on sign-in
- Helmet security headers and CORS allow-list
- AES-256 encryption for stored third-party secrets

## License

Proprietary. All rights reserved.
