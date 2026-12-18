import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import { FirebaseService } from '../../firebase/firebase.service';
import { appOrigin } from '../../common/origins';
import { loadBillingState, platformPaymentsEnabled } from '../../common/billing';
import { JwtPayload } from '../../common/decorators/current-user.decorator';
import { PaystackClient } from '../online-payments/paystack.client';

const platformKey = () => process.env.PLATFORM_PAYSTACK_SECRET_KEY ?? '';

/** School Precise's own Termii account, which texts for schools that buy SMS credit from us. */
export function platformSms(): { apiKey: string; senderId: string } | null {
  const apiKey = process.env.PLATFORM_TERMII_API_KEY?.trim();
  const senderId = process.env.PLATFORM_TERMII_SENDER_ID?.trim();
  return apiKey && senderId ? { apiKey, senderId } : null;
}

/** What a school pays for one SMS (one page), in naira. Set SMS_PRICE_NAIRA to change it. */
export const smsPrice = () => {
  const n = Number(process.env.SMS_PRICE_NAIRA);
  return Number.isFinite(n) && n >= 1 ? Math.round(n * 100) / 100 : 8;
};

/** The bundles a school can buy. */
export const SMS_BUNDLES = [200, 500, 1000, 2500, 5000];

export const bundleAmountKobo = (sms: number) => Math.round(sms * smsPrice() * 100);

/**
 * SMS credit bought from School Precise. Each school has a balance of SMS (pages); sending takes them off
 * up front, and texts that fail are put back. Payments go into the School Precise Paystack account.
 */
@Injectable()
export class SmsCreditService {
  private readonly log = new Logger('SmsCredit');

  constructor(private readonly firebase: FirebaseService, private readonly paystack: PaystackClient) {}

  private get db() {
    return this.firebase.firestore;
  }

  private wallet(schoolId: string) {
    return this.db.collection('smsCredit').doc(schoolId);
  }

  async balance(schoolId: string): Promise<number> {
    return Number((await this.wallet(schoolId).get()).data()?.balance ?? 0);
  }

  /** Whether this school can use School Precise SMS: we have a Termii account set up, and it isn't a demo school (made-up parents). */
  async available(schoolId: string): Promise<boolean> {
    return !!platformSms() && !(await loadBillingState(this.db, schoolId)).demo;
  }

  async overview(schoolId: string) {
    const [available, balance, history] = await Promise.all([this.available(schoolId), this.balance(schoolId), this.history(schoolId)]);
    return {
      available,
      canBuy: available && platformPaymentsEnabled(),
      balance,
      price: smsPrice(),
      bundles: SMS_BUNDLES.map((sms) => ({ sms, amount: bundleAmountKobo(sms) / 100 })),
      history,
    };
  }

  private async history(schoolId: string) {
    const snap = await this.db.collection('smsCreditLedger').where('schoolId', '==', schoolId).get();
    return snap.docs
      .map((d) => d.data())
      .map((d) => ({ change: d.change, balanceAfter: d.balanceAfter, kind: d.kind, note: d.note ?? '', at: d.at }))
      .sort((a, b) => (b.at?.valueOf?.() ?? 0) - (a.at?.valueOf?.() ?? 0))
      .slice(0, 30);
  }

  /** Changes the balance and notes why, in one transaction. Taking more than the school has fails and changes nothing. */
  private async change(schoolId: string, change: number, kind: string, note: string, extra?: (t: any) => void): Promise<number | null> {
    const ref = this.wallet(schoolId);
    return this.db.runTransaction(async (t: any) => {
      const now = Number((await t.get(ref)).data()?.balance ?? 0);
      const after = now + change;
      if (after < 0) return null;
      t.set(ref, { schoolId, balance: after, updatedAt: new Date() });
      t.set(this.db.collection('smsCreditLedger').doc(), { schoolId, change, balanceAfter: after, kind, note, at: new Date() });
      extra?.(t);
      return after;
    });
  }

  /** Takes `units` SMS for a message about to go out. False when the school hasn't enough. */
  async take(schoolId: string, units: number, note: string): Promise<boolean> {
    if (units <= 0) return true;
    return (await this.change(schoolId, -units, 'SENT', note)) !== null;
  }

  /** Puts back SMS that were taken but didn't go. */
  async giveBack(schoolId: string, units: number, note: string): Promise<void> {
    if (units > 0) await this.change(schoolId, units, 'REFUND', note);
  }

  // ----- Buying credit -----

  async buy(schoolId: string, user: JwtPayload, sms: number, origin?: string) {
    if (!SMS_BUNDLES.includes(sms)) throw new BadRequestException('Choose one of the SMS bundles.');
    if (!platformPaymentsEnabled() || !platformSms()) throw new BadRequestException("SMS credit isn't available yet. Please contact School Precise.");
    if ((await loadBillingState(this.db, schoolId)).demo) throw new BadRequestException("This is a demo school, so it can't buy SMS credit.");
    const me = await this.db.collection('users').doc(user.sub).get();
    const reference = `SC-${crypto.randomBytes(9).toString('hex')}`;
    const amountKobo = bundleAmountKobo(sms);
    await this.db.collection('smsCreditPayments').doc(reference).set({ schoolId, sms, amountKobo, status: 'PENDING', by: user.sub, createdAt: new Date() });
    const { authorizationUrl } = await this.paystack.initialize(platformKey(), {
      email: me.exists ? me.data()!.email : user.email,
      amount: amountKobo,
      reference,
      callback_url: `${appOrigin(origin)}/settings?sms-credit=1`,
      metadata: { schoolId, sms, purpose: 'schoolprecise-sms-credit' },
    });
    return { reference, authorizationUrl };
  }

  async verify(schoolId: string, reference: string) {
    const attempt = await this.db.collection('smsCreditPayments').doc(reference).get();
    if (!attempt.exists || attempt.data()!.schoolId !== schoolId) throw new NotFoundException('Payment not found');
    return this.settle(reference);
  }

  /** Confirms with Paystack and adds the SMS, exactly once. Paystack's webhook calls this too. */
  async settle(reference: string) {
    const ref = this.db.collection('smsCreditPayments').doc(reference);
    const a = (await ref.get()).data();
    if (!a) throw new NotFoundException('Payment not found');
    if (a.status === 'SUCCESS') return { status: 'SUCCESS' as const, sms: a.sms as number };
    const tx = await this.paystack.verify(platformKey(), reference);
    if (tx.status !== 'success') return { status: tx.status === 'failed' ? ('FAILED' as const) : ('PENDING' as const), sms: a.sms as number };
    if (tx.currency !== 'NGN' || tx.amount !== a.amountKobo || tx.metadata?.schoolId !== a.schoolId || Number(tx.metadata?.sms) !== a.sms) {
      await ref.update({ status: 'REVIEW', paystackAmount: tx.amount });
      this.log.warn(`SMS credit payment ${reference} needs review.`);
      return { status: 'REVIEW' as const, sms: a.sms as number };
    }
    // The payment's own status is checked inside the same transaction, so a webhook and the page can't both add the SMS.
    const ledgerNote = `Bought ${a.sms} SMS`;
    await this.db.runTransaction(async (t: any) => {
      const fresh = await t.get(ref);
      if (fresh.data()!.status === 'SUCCESS') return;
      const wallet = this.wallet(a.schoolId);
      const now = Number((await t.get(wallet)).data()?.balance ?? 0);
      t.set(wallet, { schoolId: a.schoolId, balance: now + a.sms, updatedAt: new Date() });
      t.set(this.db.collection('smsCreditLedger').doc(), { schoolId: a.schoolId, change: a.sms, balanceAfter: now + a.sms, kind: 'PURCHASE', note: ledgerNote, reference, at: new Date() });
      t.update(ref, { status: 'SUCCESS', settledAt: new Date(), channel: tx.channel ?? null });
    });
    return { status: 'SUCCESS' as const, sms: a.sms as number };
  }
}
