import { api } from './api'

export interface SmsCredit {
  available: boolean
  canBuy: boolean
  balance: number
  price: number
  bundles: { sms: number; amount: number }[]
  history: { change: number; balanceAfter: number; kind: 'PURCHASE' | 'SENT' | 'REFUND'; note: string; at: unknown }[]
}

export const getSmsCredit = async (): Promise<SmsCredit> => (await api.get('/sms-credit')).data.data
export const buySmsCredit = async (sms: number): Promise<{ reference: string; authorizationUrl: string }> => (await api.post('/sms-credit/buy', { sms })).data.data
export const verifySmsCredit = async (reference: string): Promise<{ status: 'SUCCESS' | 'PENDING' | 'FAILED' | 'REVIEW'; sms: number }> =>
  (await api.post('/sms-credit/verify', { reference })).data.data
