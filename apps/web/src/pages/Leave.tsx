import { useCallback, useEffect, useState } from 'react'
import { Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Paper, Snackbar, Stack, TextField, Typography } from '@mui/material'
import { AddOutlined as AddIcon } from '@mui/icons-material'
import { eventDateLabel } from '../lib/eventsApi'
import { StaffMember, getStaffDay } from '../lib/gateApi'
import { LEAVE_LABEL, Leave as LeaveRow, LeaveInput, LeaveStatus, LeaveType, allLeave, cancelLeave, decideLeave, myLeave, recordLeave, requestLeave } from '../lib/leaveApi'
import { ADMIN_ROLES } from '../lib/roles'
import { useAuthStore } from '../store/authStore'
import { brand } from '../theme'

const errorText = (err: any, fallback: string) => {
  const msg = err?.response?.data?.message
  return Array.isArray(msg) ? msg[0] : msg || fallback
}
const lagosToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })
const STATUS: Record<LeaveStatus, { label: string; bg: string; fg: string }> = {
  PENDING: { label: 'Waiting', bg: '#fdf0d5', fg: '#7a4c00' },
  APPROVED: { label: 'Approved', bg: '#e3f4ec', fg: '#0b4a36' },
  DECLINED: { label: 'Declined', bg: '#fbe6e3', fg: '#9b2a22' },
  CANCELLED: { label: 'Cancelled', bg: '#efeee8', fg: '#646b64' },
}

/** Staff ask for leave here; school leaders also approve, decline and record it. */
export default function Leave() {
  const isLeader = ADMIN_ROLES.includes(useAuthStore((s) => s.user?.role) ?? '')
  const [mine, setMine] = useState<LeaveRow[] | null>(null)
  const [all, setAll] = useState<LeaveRow[]>([])
  const [staff, setStaff] = useState<StaffMember[]>([])
  const [form, setForm] = useState<(LeaveInput & { staffKey?: string }) | null>(null)
  const [deciding, setDeciding] = useState<{ row: LeaveRow; status: 'APPROVED' | 'DECLINED'; note: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [pageError, setPageError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(() => {
    myLeave().then(setMine).catch((err) => { setMine([]); setPageError(errorText(err, "Couldn't load your leave.")) })
    if (isLeader) allLeave().then(setAll).catch((err) => setPageError(errorText(err, "Couldn't load leave requests.")))
  }, [isLeader])
  useEffect(() => { load() }, [load])

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true)
    setError('')
    try {
      await fn()
      setForm(null)
      setDeciding(null)
      setNotice(done)
      load()
    } catch (err) {
      setError(errorText(err, "That didn't work. Try again."))
    } finally {
      setBusy(false)
    }
  }

  const open = (record: boolean) => {
    setError('')
    setForm({ type: 'ANNUAL', from: '', to: '', reason: '', ...(record ? { staffKey: '' } : {}) })
    if (record && !staff.length) getStaffDay().then((d) => setStaff(d.staff)).catch(() => setError("Couldn't load the staff list."))
  }
  const submit = () => {
    if (!form) return
    const { staffKey, ...rest } = form
    const body = { ...rest, reason: rest.reason?.trim() || undefined }
    if (staffKey !== undefined) run(() => recordLeave({ ...body, staffKey }), 'Leave recorded.')
    else run(() => requestLeave(body), 'Request sent.')
  }
  const cancel = async (r: LeaveRow) => {
    if (!window.confirm('Cancel this leave?')) return
    try {
      await cancelLeave(r.id)
      setNotice('Leave cancelled.')
      load()
    } catch (err) {
      setPageError(errorText(err, "Couldn't cancel."))
    }
  }

  const today = lagosToday()
  const waiting = all.filter((r) => r.status === 'PENDING')
  const decided = all.filter((r) => r.status !== 'PENDING')

  const row = (r: LeaveRow, i: number, leader: boolean) => {
    const st = STATUS[r.status]
    const canCancel = !leader && (r.status === 'PENDING' || (r.status === 'APPROVED' && r.from > today))
    return (
      <Stack key={r.id} direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ px: 2, py: 1.5, borderTop: i ? `1px solid ${brand.border}` : 'none' }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          {leader && <Typography sx={{ fontSize: '14.5px', fontWeight: 700 }}>{r.name} <Box component="span" sx={{ fontWeight: 400, color: brand.subtle }}>· {r.role}</Box></Typography>}
          <Typography sx={{ fontSize: '14px', fontWeight: leader ? 400 : 600 }}>{LEAVE_LABEL[r.type]} · {eventDateLabel(r.from, r.to)} · {r.days} school {r.days === 1 ? 'day' : 'days'}</Typography>
          {r.reason && <Typography sx={{ fontSize: '13px', color: brand.muted, whiteSpace: 'pre-wrap' }}>{r.reason}</Typography>}
          {(r.decidedByName || r.note) && r.status !== 'PENDING' && <Typography sx={{ fontSize: '12.5px', color: brand.subtle }}>{[r.decidedByName && `By ${r.decidedByName}`, r.note].filter(Boolean).join(': ')}</Typography>}
        </Box>
        <Stack direction="row" spacing={1} alignItems="center">
          {leader && r.status === 'PENDING' ? (
            <>
              <Button size="small" color="error" onClick={() => { setError(''); setDeciding({ row: r, status: 'DECLINED', note: '' }) }}>Decline</Button>
              <Button size="small" variant="contained" onClick={() => { setError(''); setDeciding({ row: r, status: 'APPROVED', note: '' }) }}>Approve</Button>
            </>
          ) : (
            <>
              {canCancel && <Button size="small" onClick={() => cancel(r)}>Cancel</Button>}
              {leader && r.status === 'APPROVED' && r.to >= today && <Button size="small" color="error" onClick={() => { setError(''); setDeciding({ row: r, status: 'DECLINED', note: '' }) }}>Withdraw</Button>}
              <Box component="span" sx={{ px: 1.25, py: 0.3, borderRadius: 999, fontSize: '12px', fontWeight: 700, bgcolor: st.bg, color: st.fg }}>{st.label}</Box>
            </>
          )}
        </Stack>
      </Stack>
    )
  }
  const section = (title: string, rows: LeaveRow[], empty: string, leader: boolean) => (
    <Paper sx={{ p: { xs: 2, sm: 2.5 }, mb: 2 }}>
      <Typography component="h2" sx={{ fontSize: '15px', fontWeight: 700, mb: 1.5 }}>{title}</Typography>
      {rows.length === 0
        ? <Typography sx={{ fontSize: '14px', color: brand.muted }}>{empty}</Typography>
        : <Box sx={{ border: `1px solid ${brand.border}`, borderRadius: '12px', overflow: 'hidden' }}>{rows.map((r, i) => row(r, i, leader))}</Box>}
    </Paper>
  )

  const recording = form?.staffKey !== undefined

  return (
    <Box sx={{ flexGrow: 1, maxWidth: 980, mx: 'auto', px: { xs: 2, sm: 3, md: 4 }, py: { xs: 3, md: 4.5 } }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'flex-end' }} spacing={1.5} sx={{ mb: 3 }}>
        <Box>
          <Typography variant="h4">Leave</Typography>
          <Typography sx={{ color: brand.muted, fontSize: '14.5px' }}>{isLeader ? 'Approve or decline staff leave. Staff on approved leave show as On leave on Staff attendance.' : 'Ask for leave and see what was decided.'}</Typography>
        </Box>
        <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
          {isLeader && <Button variant="outlined" onClick={() => open(true)}>Record leave for staff</Button>}
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => open(false)}>Ask for leave</Button>
        </Stack>
      </Stack>

      {pageError && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setPageError('')}>{pageError}</Alert>}
      {!mine ? <Stack alignItems="center" sx={{ py: 6 }}><CircularProgress size={28} /></Stack> : (
        <>
          {isLeader && section('Waiting for a decision', waiting, 'Nothing is waiting.', true)}
          {section('Your leave', mine, "You haven't asked for any leave.", false)}
          {isLeader && decided.length > 0 && section('All staff', decided, '', true)}
        </>
      )}

      {form && (
        <Dialog open onClose={() => setForm(null)} maxWidth="xs" fullWidth>
          <DialogTitle sx={{ fontWeight: 700 }}>{recording ? 'Record leave for staff' : 'Ask for leave'}</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ pt: 1 }}>
              {recording && (
                <TextField select label="Staff member" value={form.staffKey} onChange={(e) => setForm({ ...form, staffKey: e.target.value })} helperText="This is approved straight away.">
                  {staff.map((s) => <MenuItem key={s.key} value={s.key}>{s.firstName} {s.lastName} · {s.role}</MenuItem>)}
                </TextField>
              )}
              <TextField select label="Kind of leave" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as LeaveType })}>
                {(Object.keys(LEAVE_LABEL) as LeaveType[]).map((t) => <MenuItem key={t} value={t}>{LEAVE_LABEL[t]}</MenuItem>)}
              </TextField>
              <Stack direction="row" spacing={1.5}>
                <TextField label="First day" type="date" fullWidth value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value, to: form.to && form.to >= e.target.value ? form.to : e.target.value })} InputLabelProps={{ shrink: true }} inputProps={{ min: recording || form.type === 'SICK' ? undefined : today }} />
                <TextField label="Last day" type="date" fullWidth value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} InputLabelProps={{ shrink: true }} inputProps={{ min: form.from || undefined }} />
              </Stack>
              <TextField label="Reason (optional)" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} multiline minRows={2} inputProps={{ maxLength: 500 }} helperText="Only school leaders can see this." />
              {error && <Alert severity="error">{error}</Alert>}
            </Stack>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2.5 }}>
            <Button onClick={() => setForm(null)}>Close</Button>
            <Button variant="contained" onClick={submit} disabled={busy || !form.from || !form.to || form.staffKey === ''}>{busy ? 'Saving…' : recording ? 'Record leave' : 'Send request'}</Button>
          </DialogActions>
        </Dialog>
      )}

      {deciding && (
        <Dialog open onClose={() => setDeciding(null)} maxWidth="xs" fullWidth>
          <DialogTitle sx={{ fontWeight: 700 }}>{deciding.status === 'APPROVED' ? 'Approve' : deciding.row.status === 'APPROVED' ? 'Withdraw' : 'Decline'} {deciding.row.name}'s leave?</DialogTitle>
          <DialogContent>
            <Typography sx={{ fontSize: '14px', mb: 2 }}>{LEAVE_LABEL[deciding.row.type]} · {eventDateLabel(deciding.row.from, deciding.row.to)}</Typography>
            <TextField label="Note to them (optional)" value={deciding.note} onChange={(e) => setDeciding({ ...deciding, note: e.target.value })} fullWidth multiline minRows={2} inputProps={{ maxLength: 300 }} />
            {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2.5 }}>
            <Button onClick={() => setDeciding(null)}>Back</Button>
            <Button variant="contained" color={deciding.status === 'APPROVED' ? 'primary' : 'error'} disabled={busy}
              onClick={() => run(() => decideLeave(deciding.row.id, deciding.status, deciding.note.trim() || undefined), deciding.status === 'APPROVED' ? 'Leave approved.' : 'Leave declined.')}>
              {busy ? 'Saving…' : deciding.status === 'APPROVED' ? 'Approve' : deciding.row.status === 'APPROVED' ? 'Withdraw leave' : 'Decline'}
            </Button>
          </DialogActions>
        </Dialog>
      )}
      <Snackbar open={!!notice} autoHideDuration={4000} onClose={() => setNotice('')} message={notice} />
    </Box>
  )
}
