import { onRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';

let server: any;

async function getServer() {
  if (!server) {
    const express = require('express');
    const { NestFactory } = require('@nestjs/core');
    const { ValidationPipe } = require('@nestjs/common');
    const { ExpressAdapter } = require('@nestjs/platform-express');
    const { AppModule } = require('./app.module');

    const expressApp = express();
    const app = await NestFactory.create(AppModule, new ExpressAdapter(expressApp), { rawBody: true });

    app.setGlobalPrefix('api/v1');
    const { HttpAdapterHost } = require('@nestjs/core');
    const { AllExceptionsFilter } = require('./common/all-exceptions.filter');
    app.useGlobalFilters(new AllExceptionsFilter(app.get(HttpAdapterHost).httpAdapter));
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    const helmet = require('helmet');
    app.use((helmet.default ?? helmet)());
    // The site calls the API through Firebase Hosting on the same origin; only our own domains may call it cross-origin.
    app.enableCors({
      origin: [
        'https://school-management-1f070.web.app',
        'https://school-management-1f070.firebaseapp.com',
        'https://schoolprecise.com',
        'https://www.schoolprecise.com',
        ...(process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',').map((o: string) => o.trim()) : []),
      ],
      credentials: true,
    });
    await app.init();
    server = expressApp;
  }
  return server;
}

export const api = onRequest({ invoker: 'public' }, async (req, res) => {
  const app = await getServer();
  app(req, res);
});

/** Every Monday at 8am Lagos time: emails hello@schoolprecise.com a list of every school and how it is doing. */
export const weeklySchoolsReport = onSchedule({ schedule: 'every monday 08:00', timeZone: 'Africa/Lagos', retryCount: 1 }, async () => {
  const { FirebaseService } = require('./firebase/firebase.service');
  const { sendSchoolsReport } = require('./common/platform-mail');
  const sent = await sendSchoolsReport(new FirebaseService().firestore);
  // Fail the run when the email didn't go, so it is retried and shows up in the function's logs.
  if (!sent) throw new Error('Weekly schools report email was not sent');
});

/** Every morning at 7am Lagos time: birthday greetings (for schools that turned them on), reminders of coming school events, and festive greetings. */
export const dailyParentMessages = onSchedule({ schedule: 'every day 07:00', timeZone: 'Africa/Lagos', retryCount: 1, timeoutSeconds: 540 }, async () => {
  const { NestFactory } = require('@nestjs/core');
  const { AppModule } = require('./app.module');
  const { AutomationsService } = require('./modules/messages/automations.service');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn', 'log'] });
  try {
    const { greeted, reminded, wished, failed } = await app.get(AutomationsService).runDaily();
    console.log(`Daily parent messages: ${greeted} birthday greetings, ${reminded} event reminders, ${wished} festive greetings, ${failed} failures`);
  } finally {
    await app.close();
  }
});
