import { api } from './api'

export type ClockMethod = 'CARD' | 'QR' | 'SELFIE'
export interface ClockOptions { qr: boolean; selfie: boolean }
export interface MyClock {
  date: string
  name: string
  photo: string | null
  options: ClockOptions
  clockIn: string | null
  clockOut: string | null
  inMethod: ClockMethod | null
  outMethod: ClockMethod | null
  late: boolean
}
export interface ClockResult { action: 'IN' | 'OUT' | 'ALREADY_IN' | 'ALREADY_OUT'; time: string; clockIn: string | null; clockOut: string | null; late: boolean }

export const METHOD_LABEL: Record<ClockMethod, string> = { CARD: 'ID card', QR: 'QR code', SELFIE: 'Selfie' }

export const getMyClock = async (): Promise<MyClock> => (await api.get('/clock/me')).data.data
export const clockByQr = async (code: string): Promise<ClockResult> => (await api.post('/clock/me', { method: 'QR', code })).data.data
export const clockBySelfie = async (selfie: string, thumb: string): Promise<ClockResult> => (await api.post('/clock/me', { method: 'SELFIE', selfie, thumb })).data.data
export const getScreenCode = async (): Promise<{ code: string; changesInMs: number; school: { name: string; logo: string | null } }> => (await api.get('/clock/screen-code')).data.data
export const getClockOptions = async (): Promise<ClockOptions> => (await api.get('/clock/options')).data.data
export const saveClockOptions = async (o: ClockOptions): Promise<ClockOptions> => (await api.put('/clock/options', o)).data.data
export const getSelfie = async (key: string, date: string, side: 'IN' | 'OUT'): Promise<{ photo: string; at: string }> =>
  (await api.get(`/clock/selfie/${key}`, { params: { date, side } })).data.data
