import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Alert, Box, Button, ButtonBase, Checkbox, FormControlLabel, Paper, Stack, Switch, TextField, Typography } from '@mui/material'
import { CakeOutlined as CakeIcon } from '@mui/icons-material'
import { Automations, BirthdayGreetings as Settings, getAutomations, getSmsSettings, saveAutomations } from '../lib/messagesApi'
import StudentAvatar from './StudentAvatar'
import { brand } from '../theme'

const dayLabel = (iso: string, today: string) => {
  if (iso === today) return 'Today'
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
}

/** Turns on automatic birthday greetings to parents, sent every morning at 7am. School leaders only. */
export default function BirthdayGreetings() {
  const navigate = useNavigate()
  const [data, setData] = useState<Automations | null>(null)
  const [form, setForm] = useState<Settings | null>(null)
  const [smsReady, setSmsReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    getAutomations().then((a) => { setData(a); setForm(a.birthdays) }).catch(() => {})
    getSmsSettings().then((s) => setSmsReady(s.enabled)).catch(() => {})
  }, [])

  if (!data || !form) return null
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })
  const dirty = JSON.stringify(form) !== JSON.stringify(data.birthdays)

  const insert = (field: string) => {
    const el = textRef.current
    const at = el?.selectionStart ?? form.text.length
    setForm({ ...form, text: form.text.slice(0, at) + field + form.text.slice(el?.selectionEnd ?? at) })
    setTimeout(() => { el?.focus(); el?.setSelectionRange(at + field.length, at + field.length) }, 0)
  }

  const save = async (next = form) => {
    setSaving(true)
    setMessage(null)
    try {
      const saved = await saveAutomations(next)
      setData(saved)
      setForm(saved.birthdays)
      setMessage({ ok: true, text: saved.birthdays.enabled ? 'Saved. Greetings go out every morning at 7am.' : 'Saved. Birthday greetings are off.' })
    } catch (err: any) {
      const msg = err?.response?.data?.message
      setMessage({ ok: false, text: (Array.isArray(msg) ? msg[0] : msg) || 'Could not save' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Paper sx={{ p: { xs: 2, sm: 3 }, mb: 2 }}>
      <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={2}>
        <Stack direction="row" spacing={1.25} alignItems="flex-start">
          <CakeIcon sx={{ color: brand.green, mt: '2px' }} />
          <Box>
            <Typography component="h2" sx={{ fontSize: '15px', fontWeight: 700 }}>Automatic birthday greetings</Typography>
            <Typography sx={{ fontSize: '13.5px', color: brand.muted }}>
              Every morning at 7am, parents of children born on that day get your greeting on their parent page, and by email or SMS if you choose.
            </Typography>
          </Box>
        </Stack>
        <Switch checked={form.enabled} disabled={saving} inputProps={{ 'aria-label': 'Automatic birthday greetings' }}
          onChange={(e) => { const next = { ...form, enabled: e.target.checked }; setForm(next); save(next) }} />
      </Stack>

      {form.enabled && (
        <Stack spacing={1.5} sx={{ mt: 2 }}>
          <TextField inputRef={textRef} label="Greeting" value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} multiline minRows={3} fullWidth inputProps={{ maxLength: 612 }}
            helperText={`${form.text.length}/612 characters. Emoji make SMS cost more, so they are best left out.`} />
          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
            <Typography sx={{ fontSize: '12.5px', color: brand.muted, mr: 0.5, alignSelf: 'center' }}>Insert:</Typography>
            {['{parent}', '{student}', '{class}', '{school}'].map((f) => (
              <ButtonBase key={f} onClick={() => insert(f)} sx={{ px: 0.9, py: 0.3, borderRadius: '6px', fontSize: '12.5px', fontFamily: 'ui-monospace, Menlo, monospace', bgcolor: '#f4f3ee', color: brand.text }}>{f}</ButtonBase>
            ))}
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ sm: 2 }} alignItems={{ sm: 'center' }}>
            <Typography sx={{ fontSize: '14px' }}>Parent page (always)</Typography>
            <FormControlLabel control={<Checkbox checked={form.email} onChange={(e) => setForm({ ...form, email: e.target.checked })} />} label="Email (free)" />
            <FormControlLabel disabled={!smsReady} control={<Checkbox checked={form.sms && smsReady} onChange={(e) => setForm({ ...form, sms: e.target.checked })} />} label="SMS (from your Termii balance)" />
            {!smsReady && <ButtonBase onClick={() => navigate('/settings')} sx={{ fontSize: '13px', color: brand.green, fontWeight: 600 }}>Set up SMS</ButtonBase>}
          </Stack>
          {dirty && (
            <Stack direction="row" justifyContent="flex-end" spacing={1}>
              <Button onClick={() => setForm(data.birthdays)}>Cancel</Button>
              <Button variant="contained" onClick={() => save()} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
            </Stack>
          )}

          <Box>
            <Typography sx={{ fontSize: '13px', fontWeight: 700, mb: 0.75 }}>Birthdays this week</Typography>
            {data.upcoming.length === 0 ? (
              <Typography sx={{ fontSize: '13.5px', color: brand.muted }}>No birthdays in the next 7 days. Birthdays come from each student's date of birth.</Typography>
            ) : (
              <Box sx={{ border: `1px solid ${brand.border}`, borderRadius: '12px', overflow: 'hidden' }}>
                {data.upcoming.map((u, i) => {
                  const reach = [u.onParentPage && 'parent page', form.email && u.hasEmail && 'email', form.sms && smsReady && u.hasPhone && 'SMS'].filter(Boolean)
                  return (
                    <Stack key={i} direction="row" justifyContent="space-between" alignItems="center" spacing={2} sx={{ px: 1.75, py: 1, borderTop: i ? `1px solid ${brand.border}` : 'none' }}>
                      <Stack direction="row" spacing={1.25} alignItems="center" sx={{ minWidth: 0 }}>
                      <StudentAvatar src={u.photo} firstName={u.studentName.split(' ')[0]} lastName={u.studentName.split(' ').slice(-1)[0]} size={32} />
                      <Typography sx={{ fontSize: '14px' }}>
                        <Box component="span" sx={{ fontWeight: u.date === today ? 700 : 400 }}>{dayLabel(u.date, today)}</Box> · {u.studentName} <Box component="span" sx={{ color: brand.subtle }}>· {u.className}</Box>
                      </Typography>
                      </Stack>
                      <Typography sx={{ fontSize: '12.5px', color: reach.length ? brand.muted : '#9b2a22', textAlign: 'right' }}>
                        {reach.length ? `By ${reach.join(', ')}` : 'No way to reach this family'}
                      </Typography>
                    </Stack>
                  )
                })}
              </Box>
            )}
          </Box>
        </Stack>
      )}
      {message && <Alert severity={message.ok ? 'success' : 'error'} sx={{ mt: 1.5 }} onClose={() => setMessage(null)}>{message.text}</Alert>}
    </Paper>
  )
}
