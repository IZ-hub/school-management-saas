import { api } from './api'

export interface EventReminders { daysBefore: number[]; sms: boolean; email: boolean }
export interface SchoolEventInput {
  title: string
  date: string
  endDate?: string | null
  time?: string | null
  location?: string | null
  details?: string | null
  /** Empty for the whole school. */
  classIds: string[]
  reminders: EventReminders
  announce?: boolean
}
export interface SchoolEvent extends SchoolEventInput { id: string; remindersSent: string[]; createdByName: string | null }
export interface ParentEvent { title: string; date: string; endDate: string | null; time: string | null; location: string | null; details: string | null }

export const REMINDER_CHOICES: { days: number; label: string }[] = [
  { days: 14, label: '2 weeks before' },
  { days: 7, label: '1 week before' },
  { days: 3, label: '3 days before' },
  { days: 2, label: '2 days before' },
  { days: 1, label: 'The day before' },
  { days: 0, label: 'On the day' },
]

export const listEvents = async (): Promise<SchoolEvent[]> => (await api.get('/events')).data.data
export const createEvent = async (body: SchoolEventInput): Promise<SchoolEvent & { announced: { students: number } | null }> => (await api.post('/events', body)).data.data
export const updateEvent = async (id: string, body: SchoolEventInput): Promise<SchoolEvent & { announced: { students: number } | null }> => (await api.put(`/events/${id}`, body)).data.data
export const deleteEvent = async (id: string) => (await api.delete(`/events/${id}`)).data.data
export const parentEvents = async (): Promise<ParentEvent[]> => (await api.get('/parent/events')).data.data

/** "Fri 12 Jun", or "Fri 12 – Sun 14 Jun" for an event over several days. */
export function eventDateLabel(date: string, endDate?: string | null) {
  const f = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' })
  if (!endDate || endDate <= date) return f(date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
  return `${f(date, { weekday: 'short', day: 'numeric', month: 'short' })} – ${f(endDate, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}`
}
