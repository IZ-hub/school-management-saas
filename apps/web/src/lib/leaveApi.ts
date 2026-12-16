import { api } from './api'

export type LeaveStatus = 'PENDING' | 'APPROVED' | 'DECLINED' | 'CANCELLED'
export const LEAVE_LABEL = {
  ANNUAL: 'Annual leave',
  SICK: 'Sick leave',
  CASUAL: 'Casual leave',
  MATERNITY: 'Maternity leave',
  PATERNITY: 'Paternity leave',
  COMPASSIONATE: 'Compassionate leave',
  STUDY: 'Study or exam leave',
  OTHER: 'Other leave',
} as const
export type LeaveType = keyof typeof LEAVE_LABEL
export interface LeaveInput { type: LeaveType; from: string; to: string; reason?: string }
export interface Leave {
  id: string
  staffKey: string
  name: string
  role: string
  type: LeaveType
  from: string
  to: string
  days: number
  reason: string | null
  status: LeaveStatus
  note: string | null
  decidedByName: string | null
}

export const myLeave = async (): Promise<Leave[]> => (await api.get('/leave/me')).data.data
export const requestLeave = async (b: LeaveInput): Promise<Leave> => (await api.post('/leave/me', b)).data.data
export const cancelLeave = async (id: string): Promise<Leave> => (await api.post(`/leave/me/${id}/cancel`)).data.data
export const allLeave = async (): Promise<Leave[]> => (await api.get('/leave')).data.data
export const leaveWaiting = async (): Promise<number> => (await api.get('/leave/waiting')).data.data.waiting
export const recordLeave = async (b: LeaveInput & { staffKey: string }): Promise<Leave> => (await api.post('/leave/record', b)).data.data
export const decideLeave = async (id: string, status: 'APPROVED' | 'DECLINED', note?: string): Promise<Leave> => (await api.post(`/leave/${id}/decide`, { status, note })).data.data
