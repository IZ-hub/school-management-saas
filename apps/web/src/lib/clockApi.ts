import { api } from './api'

export type ClockMethod = 'CARD' | 'QR' | 'SELFIE'
export interface ClockOptions { qr: boolean; selfie: boolean }
export interface MyClock {
  date: string
  name: string
  photo: string | null
  options: ClockOptions
  /** The school checks that selfies are taken near it. */
  selfieNeedsLocation: boolean
  clockIn: string | null
  clockOut: string | null
  inMethod: ClockMethod | null
  outMethod: ClockMethod | null
  late: boolean
}
export interface ClockResult { action: 'IN' | 'OUT' | 'ALREADY_IN' | 'ALREADY_OUT'; time: string; clockIn: string | null; clockOut: string | null; late: boolean }

export interface Position { lat: number; lng: number; accuracy?: number }
export interface SchoolPlace { lat: number; lng: number; radiusM: number }

/** Where this phone is now. Rejects with a message people can act on. */
export const whereAmI = () => new Promise<Position>((resolve, reject) => {
  if (!navigator.geolocation) return reject(new Error("This browser can't share your location. Try Chrome or Safari."))
  navigator.geolocation.getCurrentPosition(
    (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }),
    (e) => reject(new Error(e.code === e.PERMISSION_DENIED
      ? 'Allow location for this site in your browser settings, then try again.'
      : "We couldn't find where you are. Turn on location (GPS), step outside and try again.")),
    { enableHighAccuracy: true, timeout: 20_000, maximumAge: 30_000 },
  )
})

export const getPlace = async (): Promise<SchoolPlace | null> => (await api.get('/clock/place')).data.data
export const savePlace = async (place: SchoolPlace | null): Promise<SchoolPlace | null> => (await api.put('/clock/place', { place })).data.data

export const METHOD_LABEL: Record<ClockMethod, string> = { CARD: 'ID card', QR: 'QR code', SELFIE: 'Selfie' }

export const getMyClock = async (): Promise<MyClock> => (await api.get('/clock/me')).data.data
export const clockByQr = async (code: string): Promise<ClockResult> => (await api.post('/clock/me', { method: 'QR', code })).data.data
export const clockBySelfie = async (selfie: string, thumb: string, position?: Position): Promise<ClockResult> => (await api.post('/clock/me', { method: 'SELFIE', selfie, thumb, position })).data.data
export const getScreenCode = async (): Promise<{ code: string; changesInMs: number; school: { name: string; logo: string | null } }> => (await api.get('/clock/screen-code')).data.data
export const getClockOptions = async (): Promise<ClockOptions> => (await api.get('/clock/options')).data.data
export const saveClockOptions = async (o: ClockOptions): Promise<ClockOptions> => (await api.put('/clock/options', o)).data.data
export const getSelfie = async (key: string, date: string, side: 'IN' | 'OUT'): Promise<{ photo: string; at: string; distanceM: number | null }> =>
  (await api.get(`/clock/selfie/${key}`, { params: { date, side } })).data.data
