import { useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  IconButton,
  MenuItem,
  Paper,
  Snackbar,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import { AddOutlined as AddIcon, DeleteOutline as DeleteIcon, EditOutlined as EditIcon, EventOutlined as EventIcon, NotificationsActiveOutlined as BellIcon } from '@mui/icons-material'
import { api } from '../lib/api'
import { classLabels } from '../lib/classLabels'
import { getSmsSettings } from '../lib/messagesApi'
import { REMINDER_CHOICES, SchoolEvent, SchoolEventInput, createEvent, deleteEvent, eventDateLabel, listEvents, updateEvent } from '../lib/eventsApi'
import { ADMIN_ROLES } from '../lib/roles'
import { useAuthStore } from '../store/authStore'
import { brand } from '../theme'

interface ClassRow { id: string; name: string; status?: string; createdAt?: unknown }

const errorText = (err: any, fallback: string) => {
  const msg = err?.response?.data?.message
  return Array.isArray(msg) ? msg[0] : msg || fallback
}
const lagosToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })
const blank = (): SchoolEventInput => ({ title: '', date: '', endDate: null, time: '', location: '', details: '', classIds: [], reminders: { daysBefore: [3, 1], sms: false, email: true }, announce: false })

export default function Events() {
  const canEdit = ADMIN_ROLES.includes(useAuthStore((s) => s.user?.role) ?? '')
  const [events, setEvents] = useState<SchoolEvent[] | null>(null)
  const [classes, setClasses] = useState<ClassRow[]>([])
  const [smsReady, setSmsReady] = useState(false)
  const [editing, setEditing] = useState<{ id: string | null; form: SchoolEventInput } | null>(null)
  const [deleting, setDeleting] = useState<SchoolEvent | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')

  const labels = useMemo(() => classLabels(classes), [classes])
  const active = useMemo(() => classes.filter((c) => c.status !== 'INACTIVE').sort((a, b) => (labels.get(a.id) ?? a.name).localeCompare(labels.get(b.id) ?? b.name, undefined, { numeric: true })), [classes, labels])
  const load = () => listEvents().then(setEvents).catch(() => setEvents([]))
  useEffect(() => {
    load()
    api.get('/classes').then((r) => setClasses(r.data.data)).catch(() => {})
    if (canEdit) getSmsSettings().then((s) => setSmsReady(s.enabled)).catch(() => {})
  }, [canEdit])

  const today = lagosToday()
  const upcoming = (events ?? []).filter((e) => (e.endDate ?? e.date) >= today)
  const past = (events ?? []).filter((e) => (e.endDate ?? e.date) < today).reverse()

  const save = async () => {
    if (!editing) return
    setSaving(true)
    setError('')
    const f = editing.form
    const body = { ...f, endDate: f.endDate || null, reminders: { ...f.reminders, sms: f.reminders.sms && smsReady } }
    try {
      const res = editing.id ? await updateEvent(editing.id, body) : await createEvent(body)
      setNotice(res.announced ? `Saved, and sent to ${res.announced.students} ${res.announced.students === 1 ? 'family' : 'families'}.` : 'Saved.')
      setEditing(null)
      load()
    } catch (err) {
      setError(errorText(err, 'Could not save the event'))
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!deleting) return
    try {
      await deleteEvent(deleting.id)
      setDeleting(null)
      setNotice('Event deleted.')
      load()
    } catch (err) {
      setNotice(errorText(err, 'Could not delete the event'))
    }
  }

  const who = (e: SchoolEvent) => (e.classIds.length ? e.classIds.map((id) => labels.get(id) ?? 'Closed class').join(', ') : 'Whole school')
  const reminderText = (e: SchoolEvent) => {
    if (!e.reminders.daysBefore.length) return 'No reminders'
    const when = REMINDER_CHOICES.filter((c) => e.reminders.daysBefore.includes(c.days)).map((c) => c.label.toLowerCase()).join(', ')
    const how = ['parent page', e.reminders.email && 'email', e.reminders.sms && 'SMS'].filter(Boolean).join(', ')
    return `Reminders ${when} · by ${how}`
  }

  const row = (e: SchoolEvent, i: number) => (
    <Stack key={e.id} direction="row" spacing={2} alignItems="flex-start" sx={{ px: 2, py: 1.5, borderTop: i ? `1px solid ${brand.border}` : 'none' }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontSize: '12.5px', fontWeight: 700, color: e.date === today ? brand.green : brand.muted }}>{e.date === today ? 'Today' : eventDateLabel(e.date, e.endDate)}</Typography>
        <Typography sx={{ fontSize: '15px', fontWeight: 600 }}>{e.title}</Typography>
        <Typography sx={{ fontSize: '13px', color: brand.muted }}>{[e.time, e.location, who(e)].filter(Boolean).join(' · ')}</Typography>
        {e.details && <Typography sx={{ fontSize: '13.5px', mt: 0.5, whiteSpace: 'pre-wrap' }}>{e.details}</Typography>}
        <Stack direction="row" spacing={0.5} alignItems="center" sx={{ mt: 0.5, color: brand.subtle }}>
          <BellIcon sx={{ fontSize: 15 }} />
          <Typography sx={{ fontSize: '12.5px' }}>{reminderText(e)}{e.remindersSent.length ? ` · ${e.remindersSent.length} sent` : ''}</Typography>
        </Stack>
      </Box>
      {canEdit && (
        <Stack direction="row">
          <Tooltip title="Edit"><IconButton size="small" onClick={() => { setError(''); setEditing({ id: e.id, form: { title: e.title, date: e.date, endDate: e.endDate, time: e.time ?? '', location: e.location ?? '', details: e.details ?? '', classIds: e.classIds, reminders: e.reminders, announce: false } }) }}><EditIcon fontSize="small" /></IconButton></Tooltip>
          <Tooltip title="Delete"><IconButton size="small" onClick={() => setDeleting(e)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
        </Stack>
      )}
    </Stack>
  )

  const f = editing?.form
  const set = (patch: Partial<SchoolEventInput>) => editing && setEditing({ ...editing, form: { ...editing.form, ...patch } })

  return (
    <Box sx={{ flexGrow: 1, maxWidth: 980, mx: 'auto', px: { xs: 2, sm: 3, md: 4 }, py: { xs: 3, md: 4.5 } }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'flex-end' }} spacing={1.5} sx={{ mb: 3 }}>
        <Box>
          <Typography variant="h4">Events</Typography>
          <Typography sx={{ color: brand.muted, fontSize: '14.5px' }}>PTA meetings, sports day, open day and more. Parents see them on their page and get reminders before each one.</Typography>
        </Box>
        {canEdit && <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setError(''); setEditing({ id: null, form: blank() }) }} sx={{ flexShrink: 0 }}>Add event</Button>}
      </Stack>

      <Paper sx={{ p: { xs: 2, sm: 2.5 }, mb: 2 }}>
        <Typography component="h2" sx={{ fontSize: '15px', fontWeight: 700, mb: 1.5 }}>Coming up</Typography>
        {!events ? null : upcoming.length === 0 ? (
          <Stack direction="row" spacing={1} alignItems="center" sx={{ color: brand.muted }}>
            <EventIcon fontSize="small" />
            <Typography sx={{ fontSize: '14px' }}>No events coming up.{canEdit ? ' Add one, and parents will be reminded before it.' : ''}</Typography>
          </Stack>
        ) : (
          <Box sx={{ border: `1px solid ${brand.border}`, borderRadius: '12px', overflow: 'hidden' }}>{upcoming.map(row)}</Box>
        )}
      </Paper>

      {past.length > 0 && (
        <Paper sx={{ p: { xs: 2, sm: 2.5 } }}>
          <Typography component="h2" sx={{ fontSize: '15px', fontWeight: 700, mb: 1.5 }}>Past 30 days</Typography>
          <Box sx={{ border: `1px solid ${brand.border}`, borderRadius: '12px', overflow: 'hidden', opacity: 0.8 }}>{past.map(row)}</Box>
        </Paper>
      )}

      {editing && f && (
        <Dialog open onClose={() => setEditing(null)} maxWidth="sm" fullWidth>
          <DialogTitle sx={{ fontWeight: 700 }}>{editing.id ? 'Edit event' : 'Add event'}</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ pt: 1 }}>
              <TextField label="What's happening" placeholder="e.g. PTA meeting" value={f.title} onChange={(e) => set({ title: e.target.value })} inputProps={{ maxLength: 80 }} autoFocus required />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                <TextField label="Date" type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} InputLabelProps={{ shrink: true }} inputProps={{ min: editing.id ? undefined : today }} required fullWidth />
                <TextField label="Ends (if more than a day)" type="date" value={f.endDate ?? ''} onChange={(e) => set({ endDate: e.target.value || null })} InputLabelProps={{ shrink: true }} inputProps={{ min: f.date || today }} fullWidth />
              </Stack>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                <TextField label="Time (optional)" placeholder="10:00 AM" value={f.time ?? ''} onChange={(e) => set({ time: e.target.value })} inputProps={{ maxLength: 20 }} fullWidth />
                <TextField label="Where (optional)" placeholder="School hall" value={f.location ?? ''} onChange={(e) => set({ location: e.target.value })} inputProps={{ maxLength: 60 }} fullWidth />
              </Stack>
              <TextField label="Note for parents (optional)" placeholder="e.g. Wear house colours." value={f.details ?? ''} onChange={(e) => set({ details: e.target.value })} inputProps={{ maxLength: 300 }} multiline minRows={2} />
              <TextField select label="For" value={f.classIds}
                SelectProps={{ multiple: true, displayEmpty: true, renderValue: (v) => ((v as string[]).length ? (v as string[]).map((id) => labels.get(id) ?? '').join(', ') : 'Whole school') }}
                InputLabelProps={{ shrink: true }}
                onChange={(e) => set({ classIds: typeof e.target.value === 'string' ? e.target.value.split(',') : (e.target.value as string[]) })}
                helperText="Leave empty for the whole school, or choose classes.">
                {active.map((c) => <MenuItem key={c.id} value={c.id}><Checkbox size="small" checked={f.classIds.includes(c.id)} />{labels.get(c.id) ?? c.name}</MenuItem>)}
              </TextField>

              <Box>
                <Typography sx={{ fontSize: '13.5px', fontWeight: 700 }}>Remind parents</Typography>
                <FormGroup row>
                  {REMINDER_CHOICES.map((c) => (
                    <FormControlLabel key={c.days} label={c.label} control={<Checkbox size="small" checked={f.reminders.daysBefore.includes(c.days)}
                      onChange={(e) => set({ reminders: { ...f.reminders, daysBefore: e.target.checked ? [...f.reminders.daysBefore, c.days] : f.reminders.daysBefore.filter((d) => d !== c.days) } })} />} />
                  ))}
                </FormGroup>
                <Typography sx={{ fontSize: '13.5px', fontWeight: 700, mt: 1 }}>Send by</Typography>
                <FormGroup row>
                  <FormControlLabel label="Parent page (always)" control={<Checkbox size="small" checked disabled />} />
                  <FormControlLabel label="Email" control={<Checkbox size="small" checked={f.reminders.email} onChange={(e) => set({ reminders: { ...f.reminders, email: e.target.checked } })} />} />
                  <FormControlLabel label={smsReady ? 'SMS' : 'SMS (set up in School settings)'} disabled={!smsReady}
                    control={<Checkbox size="small" checked={f.reminders.sms && smsReady} onChange={(e) => set({ reminders: { ...f.reminders, sms: e.target.checked } })} />} />
                </FormGroup>
                <Typography sx={{ fontSize: '12.5px', color: brand.subtle }}>Reminders go out at 7am on the chosen days.</Typography>
              </Box>
              <FormControlLabel label="Also tell parents now" control={<Checkbox checked={!!f.announce} onChange={(e) => set({ announce: e.target.checked })} />} />
              {error && <Alert severity="error">{error}</Alert>}
            </Stack>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2.5 }}>
            <Button onClick={() => setEditing(null)}>Cancel</Button>
            <Button variant="contained" onClick={save} disabled={saving || !f.title.trim() || !f.date}>{saving ? 'Saving…' : f.announce ? 'Save and send' : 'Save'}</Button>
          </DialogActions>
        </Dialog>
      )}

      {deleting && (
        <Dialog open onClose={() => setDeleting(null)} maxWidth="xs" fullWidth>
          <DialogTitle sx={{ fontWeight: 700 }}>Delete “{deleting.title}”?</DialogTitle>
          <DialogContent><Typography sx={{ fontSize: '14px' }}>It disappears from parents' pages, and no more reminders go out. Messages already sent stay sent.</Typography></DialogContent>
          <DialogActions sx={{ px: 3, pb: 2.5 }}>
            <Button onClick={() => setDeleting(null)}>Cancel</Button>
            <Button variant="contained" color="error" onClick={remove}>Delete</Button>
          </DialogActions>
        </Dialog>
      )}

      <Snackbar open={!!notice} autoHideDuration={5000} onClose={() => setNotice('')} message={notice} />
    </Box>
  )
}
