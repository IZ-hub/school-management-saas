import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Alert, Box, Button, ButtonBase, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Paper, Stack, Switch, TextField, Typography } from '@mui/material'
import { AddOutlined as AddIcon, CelebrationOutlined as FestiveIcon } from '@mui/icons-material'
import { Festive, getFestive, getSmsSettings, saveFestive } from '../lib/messagesApi'
import { brand } from '../theme'

const lagosToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })
const longDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/** What is open in the dialog: one of the standard occasions, or one of the school's own (id empty when new). */
type Editing = { kind: 'standard'; key: string; name: string; text: string; date: string; choosesDate: boolean } | { kind: 'custom'; id: string; name: string; text: string; date: string }

/** Greetings to parents on festive days. Each occasion is off until the school turns it on. School leaders only. */
export default function FestiveGreetings() {
  const navigate = useNavigate()
  const [data, setData] = useState<Festive | null>(null)
  const [smsReady, setSmsReady] = useState(false)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    getFestive().then(setData).catch(() => {})
    getSmsSettings().then((s) => setSmsReady(s.enabled)).catch(() => {})
  }, [])

  if (!data) return null
  const today = lagosToday()

  const save = async (next: Festive) => {
    setSaving(true)
    setError('')
    try {
      setData(await saveFestive(next))
      setEditing(null)
    } catch (err: any) {
      const msg = err?.response?.data?.message
      setError((Array.isArray(msg) ? msg[0] : msg) || 'Could not save')
    } finally {
      setSaving(false)
    }
  }
  const openStandard = (key: string) => {
    const o = data.occasions.find((x) => x.key === key)!
    setError('')
    setEditing({ kind: 'standard', key, name: o.name, text: o.text, date: o.date ?? '', choosesDate: o.choosesDate })
  }
  const toggle = (key: string, on: boolean) => {
    const o = data.occasions.find((x) => x.key === key)!
    // Eid needs its day first.
    if (on && o.choosesDate && !o.date) return openStandard(key)
    save({ ...data, occasions: data.occasions.map((x) => (x.key === key ? { ...x, on } : x)) })
  }
  const saveEditing = () => {
    if (!editing) return
    if (editing.kind === 'standard') {
      save({ ...data, occasions: data.occasions.map((x) => (x.key === editing.key ? { ...x, text: editing.text, on: true, date: editing.choosesDate ? editing.date : x.date } : x)) })
    } else {
      const c = { id: editing.id || `c${Date.now().toString(36)}`, name: editing.name.trim(), date: editing.date, text: editing.text }
      save({ ...data, custom: editing.id ? data.custom.map((x) => (x.id === c.id ? c : x)) : [...data.custom, c] })
    }
  }
  const removeCustom = (id: string) => {
    if (window.confirm('Remove this greeting?')) save({ ...data, custom: data.custom.filter((c) => c.id !== id) })
  }

  const anyOn = data.occasions.some((o) => o.on) || data.custom.length > 0
  const reach = [data.email && `${data.families.withEmail} by email`, data.sms && smsReady && `${data.families.withPhone} by SMS`].filter(Boolean).join(', ')
  const rowSx = { px: 1.75, py: 1, borderTop: `1px solid ${brand.border}`, '&:first-of-type': { borderTop: 'none' } }

  return (
    <Paper sx={{ p: { xs: 2, sm: 3 }, mb: 2 }}>
      <Stack direction="row" spacing={1.25} alignItems="flex-start">
        <FestiveIcon sx={{ color: brand.green, mt: '2px' }} />
        <Box>
          <Typography component="h2" sx={{ fontSize: '15px', fontWeight: 700 }}>Festive greetings</Typography>
          <Typography sx={{ fontSize: '13.5px', color: brand.muted }}>Turn on the days your school celebrates. Each family gets one greeting at 7am on the day, however many children they have with you.</Typography>
        </Box>
      </Stack>

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ sm: 2 }} alignItems={{ sm: 'center' }} sx={{ mt: 1.5 }}>
        <Typography sx={{ fontSize: '14px' }}>Parent page (always)</Typography>
        <FormControlLabel control={<Checkbox checked={data.email} disabled={saving} onChange={(e) => save({ ...data, email: e.target.checked })} />} label="Email (free)" />
        <FormControlLabel disabled={!smsReady || saving} control={<Checkbox checked={data.sms && smsReady} onChange={(e) => save({ ...data, sms: e.target.checked })} />} label="SMS (from your Termii balance)" />
        {!smsReady && <ButtonBase onClick={() => navigate('/settings')} sx={{ fontSize: '13px', color: brand.green, fontWeight: 600 }}>Set up SMS</ButtonBase>}
      </Stack>
      {anyOn && <Typography sx={{ fontSize: '12.5px', color: brand.subtle, mb: 0.5 }}>Each greeting goes to {data.families.total} {data.families.total === 1 ? 'family' : 'families'}{reach ? `: ${reach}` : ' on their parent page'}.</Typography>}
      {error && !editing && <Alert severity="error" sx={{ my: 1 }} onClose={() => setError('')}>{error}</Alert>}

      <Box sx={{ border: `1px solid ${brand.border}`, borderRadius: '12px', overflow: 'hidden', mt: 1 }}>
        {data.occasions.map((o) => (
          <Stack key={o.key} direction="row" alignItems="center" spacing={1} sx={rowSx}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontSize: '14px', fontWeight: 600 }}>{o.name}</Typography>
              <Typography sx={{ fontSize: '12.5px', color: brand.muted }}>{o.date ? longDate(o.date) : 'Choose the date when it is announced'}</Typography>
            </Box>
            <Button size="small" onClick={() => openStandard(o.key)}>Edit</Button>
            <Switch checked={o.on && !!o.date} disabled={saving} inputProps={{ 'aria-label': `${o.name} greeting` }} onChange={(e) => toggle(o.key, e.target.checked)} />
          </Stack>
        ))}
        {data.custom.map((c) => (
          <Stack key={c.id} direction="row" alignItems="center" spacing={1} sx={rowSx}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontSize: '14px', fontWeight: 600 }}>{c.name}</Typography>
              <Typography sx={{ fontSize: '12.5px', color: brand.muted }}>{longDate(c.date)} · once</Typography>
            </Box>
            <Button size="small" onClick={() => { setError(''); setEditing({ kind: 'custom', ...c }) }}>Edit</Button>
            <Button size="small" color="error" disabled={saving} onClick={() => removeCustom(c.id)}>Remove</Button>
          </Stack>
        ))}
      </Box>
      <Button size="small" startIcon={<AddIcon />} sx={{ mt: 1 }} onClick={() => { setError(''); setEditing({ kind: 'custom', id: '', name: '', date: '', text: 'Dear {parent}, ' }) }}>Add your own occasion</Button>

      {editing && (
        <Dialog open onClose={() => setEditing(null)} maxWidth="sm" fullWidth>
          <DialogTitle sx={{ fontWeight: 700 }}>{editing.kind === 'standard' ? `${editing.name} greeting` : editing.id ? 'Edit occasion' : 'Add your own occasion'}</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ pt: 1 }}>
              {editing.kind === 'custom' && <TextField label="Occasion" placeholder="e.g. Founders' Day" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} inputProps={{ maxLength: 60 }} />}
              {(editing.kind === 'custom' || editing.choosesDate) && (
                <TextField label="Date" type="date" value={editing.date} onChange={(e) => setEditing({ ...editing, date: e.target.value })} InputLabelProps={{ shrink: true }} inputProps={{ min: today }}
                  helperText={editing.kind === 'standard' ? 'You can change this if the announced day moves. Set it again each year.' : 'Sent once, on this day.'} />
              )}
              <TextField label="Greeting" value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} multiline minRows={4} inputProps={{ maxLength: 612 }}
                helperText={`${editing.text.length}/612 characters. Use {parent} for the parent's name and {school} for your school's. Emoji make SMS cost more.`} />
              {editing.date === today && <Alert severity="info">Greetings go out at 7am, so choosing today after 7am is too late. Use the form at the top of this page instead.</Alert>}
              {error && <Alert severity="error">{error}</Alert>}
            </Stack>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2.5 }}>
            <Button onClick={() => setEditing(null)}>Cancel</Button>
            <Button variant="contained" onClick={saveEditing} disabled={saving || !editing.text.trim() || (editing.kind === 'custom' && (!editing.name.trim() || !editing.date)) || (editing.kind === 'standard' && editing.choosesDate && !editing.date)}>
              {saving ? 'Saving…' : editing.kind === 'standard' ? 'Save and turn on' : 'Save'}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </Paper>
  )
}
