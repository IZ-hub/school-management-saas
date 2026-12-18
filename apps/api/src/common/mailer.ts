import { Logger } from '@nestjs/common';
import { recordMailsSent } from './mail-usage';

const log = new Logger('Mailer');

/** True when the server is set up to send email (RESEND_API_KEY in the API's .env). */
export const mailEnabled = () => !!process.env.RESEND_API_KEY;

/** MAIL_FROM with its display name swapped, e.g. "Greenfield Academy via School Precise <no-reply@schoolprecise.com>". */
export function fromWithName(name: string): string {
  const from = process.env.MAIL_FROM || 'School Precise <onboarding@resend.dev>';
  const address = /<([^>]+)>/.exec(from)?.[1] ?? from;
  const clean = name.replace(/["<>\r\n]/g, '').trim().slice(0, 60);
  return clean ? `"${clean} via School Precise" <${address}>` : from;
}

/** Sends one email through Resend. Returns false (and logs) instead of throwing, so callers never leak whether it worked. */
export async function sendMail(to: string, subject: string, text: string, html: string, options: { replyTo?: string; fromName?: string } = {}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    log.warn(`Email not sent (RESEND_API_KEY not set): "${subject}"`);
    return false;
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: options.fromName ? fromWithName(options.fromName) : process.env.MAIL_FROM || 'School Precise <onboarding@resend.dev>', to: [to], subject, text, html, ...(options.replyTo ? { reply_to: options.replyTo } : {}) }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      log.error(`Email "${subject}" failed: ${res.status} ${await res.text().catch(() => '')}`);
      return false;
    }
    await recordMailsSent(1);
    return true;
  } catch (err) {
    log.error(`Email "${subject}" failed: ${(err as Error).message}`);
    return false;
  }
}

export interface Mail { to: string; subject: string; text: string; html: string }

const BATCH = 100;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Sends many emails, up to 100 in each call to Resend, so messaging a whole school neither takes minutes nor
 * trips the rate limit. Returns whether each one was accepted, in the same order. Never throws.
 */
export async function sendMails(mails: Mail[], options: { replyTo?: string; fromName?: string } = {}): Promise<boolean[]> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!mails.length) return [];
  if (!apiKey) {
    log.warn(`${mails.length} emails not sent (RESEND_API_KEY not set)`);
    return mails.map(() => false);
  }
  const from = options.fromName ? fromWithName(options.fromName) : process.env.MAIL_FROM || 'School Precise <onboarding@resend.dev>';
  const out: boolean[] = [];
  for (let i = 0; i < mails.length; i += BATCH) {
    const part = mails.slice(i, i + BATCH);
    let ok: boolean[] = part.map(() => false);
    try {
      const body = JSON.stringify(part.map((m) => ({ from, to: [m.to], subject: m.subject, text: m.text, html: m.html, ...(options.replyTo ? { reply_to: options.replyTo } : {}) })));
      const post = () => fetch('https://api.resend.com/emails/batch', {
        method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(30_000),
      });
      let res = await post();
      let why = res.ok ? '' : await res.text().catch(() => '');
      // "Slow down" is worth waiting for; a used-up daily or monthly allowance is not.
      for (let tries = 0; res.status === 429 && !/quota/i.test(why) && tries < 3; tries++) {
        await pause(1000 * (tries + 1));
        res = await post();
        why = res.ok ? '' : await res.text().catch(() => '');
      }
      if (res.ok) {
        ok = part.map(() => true);
        await recordMailsSent(part.length);
      } else if (res.status === 400 || res.status === 422) {
        // One bad address fails the whole batch, so send this part one by one and lose only that address.
        // (sendMail counts each one it sends.)
        ok = [];
        for (const m of part) ok.push(await sendMail(m.to, m.subject, m.text, m.html, options));
      } else log.error(`${part.length} emails failed: ${res.status} ${why}`);
    } catch (err) {
      log.error(`${part.length} emails failed: ${(err as Error).message}`);
    }
    out.push(...ok);
  }
  return out;
}
