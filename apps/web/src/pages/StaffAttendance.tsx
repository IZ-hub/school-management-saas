import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Alert, Box, Button, ButtonBase, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, Menu, MenuItem, Paper, Stack, Switch, TextField, Typography } from '@mui/material'
import {
  BadgeOutlined as BadgeIcon,
  ChevronLeft as PrevIcon,
  ChevronRight as NextIcon,
  Download as DownloadIcon,
  MoreVert as MoreIcon,
  QrCode2 as QrIcon,
} from '@mui/icons-material'
import Papa from 'papaparse'
import StudentAvatar from '../components/StudentAvatar'
import { brand } from '../theme'
import { StaffDay, getStaffDay, reissueStaffCard } from '../lib/gateApi'
import { ClockOptions, METHOD_LABEL, SchoolPlace, getClockOptions, getPlace, getSelfie, saveClockOptions, savePlace, whereAmI } from '../lib/clockApi'

const lagosToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })
const shiftDay = (iso: string, days: number) => {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
const longDay = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

type Row = StaffDay['staff'][number]
const STATUS = {
  LATE: { label: 'Late', bg: '#fdf0d5', fg: '#7a4c00' },
  ON_TIME: { label: 'On time', bg: '#e3f4ec', fg: '#0b4a36' },
  ON_LEAVE: { label: 'On leave', bg: '#e4ecfb', fg: '#1f4b99' },
  NOT_IN: { label: 'Not in', bg: '#efeee8', fg: '#646b64' },
}
const statusOf = (r: Row) => (r.late ? STATUS.LATE : r.clockIn || r.clockOut ? STATUS.ON_TIME : r.onLeave ? STATUS.ON_LEAVE : STATUS.NOT_IN)

/** Staff clock-in and clock-out for a day, from the gate scans of their ID cards. */
export default function StaffAttendance() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const today = lagosToday()
  const date = params.get('date') || today
  const setDate = (d: string) => setParams(d && d !== today ? { date: d } : {}, { replace: true })
  const [day, setDay] = useState<StaffDay | null>(null)
  const [error, setError] = useState('')
  const [menu, setMenu] = useState<{ el: HTMLElement; row: Row } | null>(null)
  const [options, setOptions] = useState<ClockOptions | null>(null)
  const [selfie, setSelfie] = useState<{ row: Row; side: 'IN' | 'OUT'; photo: string | null; at?: string; distanceM?: number | null; error?: string } | null>(null)
  const [place, setPlace] = useState<SchoolPlace | null>(null)
  const [placeBusy, setPlaceBusy] = useState(false)

  useEffect(() => { getClockOptions().then(setOptions).catch(() => {}); getPlace().then(setPlace).catch(() => {}) }, [])
  const changePlace = async (make: () => Promise<SchoolPlace | null>) => {
    setPlaceBusy(true)
    setError('')
    try {
      setPlace(await savePlace(await make()))
    } catch (err: any) {
      setError(err.response?.data?.message || err.message || "Couldn't save the school's location.")
    } finally {
      setPlaceBusy(false)
    }
  }
  const setHere = () => {
    if (!window.confirm("Use where you are standing now as the school's location? Do this while you are at school.")) return
    changePlace(async () => {
      const p = await whereAmI()
      if ((p.accuracy ?? 0) > 150) throw new Error(`Your phone is only sure to within ${p.accuracy} m. Step outside, turn on GPS and try again.`)
      return { lat: p.lat, lng: p.lng, radiusM: place?.radiusM ?? 300 }
    })
  }
  const toggle = (k: keyof ClockOptions, v: boolean) => {
    if (!options) return
    const next = { ...options, [k]: v }
    setOptions(next)
    saveClockOptions(next).then(setOptions).catch((err) => { setOptions(options); setError(err.response?.data?.message || "Couldn't save.") })
  }
  const openSelfie = (row: Row, side: 'IN' | 'OUT') => {
    setSelfie({ row, side, photo: null })
    getSelfie(row.key, date, side).then((s) => setSelfie({ row, side, photo: s.photo, at: s.at, distanceM: s.distanceM })).catch(() => setSelfie({ row, side, photo: null, error: "Couldn't load the selfie." }))
  }

  useEffect(() => {
    setDay(null)
    setError('')
    getStaffDay(date).then(setDay).catch((err) => setError(err.response?.data?.message || "Couldn't load staff attendance."))
  }, [date])

  // Who arrived first at the top; those not in yet after them.
  const rows = useMemo(() => [...(day?.staff ?? [])].sort((a, b) =>
    (a.clockIn ?? a.clockOut ?? '99').localeCompare(b.clockIn ?? b.clockOut ?? '99') || `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`)), [day])

  const download = () => {
    if (!day) return
    const csv = '﻿' + Papa.unparse({
      fields: ['Name', 'Role', 'Staff no.', 'Clocked in', 'In by', 'Clocked out', 'Out by', 'Status'],
      data: rows.map((r) => [`${r.firstName} ${r.lastName}`.trim(), r.role, r.number, r.clockIn ?? '', r.inMethod ? METHOD_LABEL[r.inMethod] : '', r.clockOut ?? '', r.outMethod ? METHOD_LABEL[r.outMethod] : '', statusOf(r).label]),
    })
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `staff-attendance-${day.date}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const replaceCard = async (r: Row) => {
    setMenu(null)
    if (!window.confirm(`Replace ${r.firstName}'s ID card? The old card will stop working at the gate, and you'll print a new one.`)) return
    try {
      await reissueStaffCard(r.key)
      navigate(`/staff/id-cards?person=${r.key}`)
    } catch (err: any) {
      setError(err.response?.data?.message || "Couldn't replace the card.")
    }
  }

  return (
    <Box sx={{ flexGrow: 1, maxWidth: 1000, mx: 'auto', px: { xs: 2, sm: 3, md: 4 }, py: { xs: 3, md: 4.5 } }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ mb: 2.5 }}>
        <Box sx={{ flexGrow: 1 }}>
          <Typography variant="h4">Staff attendance</Typography>
          <Typography sx={{ color: brand.muted, fontSize: '14.5px' }}>When each member of staff clocked in and out: with their ID card at the gate, the school's clock-in QR, or a selfie.</Typography>
        </Box>
        <Button variant="outlined" startIcon={<BadgeIcon />} onClick={() => navigate('/staff/id-cards')} sx={{ whiteSpace: 'nowrap' }}>Staff ID cards</Button>
      </Stack>

      {options && (
        <Paper sx={{ p: 2, mb: 2 }}>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 1, md: 2 }} alignItems={{ md: 'center' }}>
            <Box sx={{ flexGrow: 1 }}>
              <Typography sx={{ fontSize: '14.5px', fontWeight: 700 }}>Clocking in on their own phone</Typography>
              <Typography sx={{ fontSize: '13px', color: brand.muted }}>Staff tap Clock in in School Precise. ID cards at the gate always work too.</Typography>
            </Box>
            <FormControlLabel control={<Switch checked={options.qr} onChange={(e) => toggle('qr', e.target.checked)} />} label="Scan the school QR" />
            <FormControlLabel control={<Switch checked={options.selfie} onChange={(e) => toggle('selfie', e.target.checked)} />} label="Selfie" />
            <Button variant="outlined" startIcon={<QrIcon />} disabled={!options.qr} onClick={() => navigate('/clock-screen')} sx={{ whiteSpace: 'nowrap' }}>Open clock-in screen</Button>
          </Stack>
          {options.qr && <Typography sx={{ fontSize: '12.5px', color: brand.subtle, mt: 1 }}>Open the clock-in screen on a tablet or computer at the entrance. Its QR code changes every 30 seconds, so a photo of it won't work from home.</Typography>}
          {options.selfie && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ mt: 1.5, pt: 1.5, borderTop: `1px solid ${brand.border}` }}>
              <Typography sx={{ flexGrow: 1, fontSize: '13px', color: brand.muted }}>
                {place ? 'Selfies only work near the school.' : "Selfies work anywhere. Set the school's location so they only work at school."}
              </Typography>
              {place && (
                <TextField select size="small" label="Within" value={place.radiusM} disabled={placeBusy} onChange={(e) => changePlace(async () => ({ ...place, radiusM: Number(e.target.value) }))} sx={{ minWidth: 110 }}>
                  {[100, 200, 300, 500, 1000].map((m) => <MenuItem key={m} value={m}>{m >= 1000 ? '1 km' : `${m} m`}</MenuItem>)}
                </TextField>
              )}
              <Button size="small" variant={place ? 'text' : 'outlined'} disabled={placeBusy} onClick={setHere} sx={{ whiteSpace: 'nowrap' }}>{placeBusy ? 'Saving…' : place ? 'Reset to where I am' : "I'm at school: set location"}</Button>
              {place && <Button size="small" color="error" disabled={placeBusy} onClick={() => changePlace(async () => null)}>Remove</Button>}
            </Stack>
          )}
        </Paper>
      )}

      <Paper sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
          <Stack direction="row" spacing={0.5} alignItems="center">
            <IconButton aria-label="Previous day" onClick={() => setDate(shiftDay(date, -1))}><PrevIcon /></IconButton>
            <TextField type="date" size="small" label="Date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ max: today }} />
            <IconButton aria-label="Next day" disabled={date >= today} onClick={() => setDate(shiftDay(date, 1))}><NextIcon /></IconButton>
          </Stack>
          <Typography sx={{ flexGrow: 1, fontWeight: 600 }}>{date === today ? `Today · ${longDay(date)}` : longDay(date)}</Typography>
          <Button size="small" startIcon={<DownloadIcon />} onClick={download} disabled={!day || rows.length === 0}>Download</Button>
        </Stack>
      </Paper>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {!day && !error ? (
        <Stack alignItems="center" sx={{ py: 6 }}><CircularProgress size={28} /></Stack>
      ) : day && (
        <>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', sm: 'repeat(5, minmax(0, 1fr))' }, gap: 1.5, mb: 2 }}>
            {[
              { label: 'Staff', value: day.total },
              { label: 'Clocked in', value: day.arrived },
              { label: 'Late', value: day.late },
              { label: 'On leave', value: day.onLeave },
              { label: date === today ? 'Not in yet' : 'Did not clock in', value: day.notIn },
            ].map((t) => (
              <Paper key={t.label} sx={{ p: { xs: 1.5, sm: 2 } }}>
                <Typography sx={{ fontSize: { xs: '24px', sm: '28px' }, fontWeight: 800, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>{t.value}</Typography>
                <Typography sx={{ fontSize: '12.5px', color: brand.muted }}>{t.label}</Typography>
              </Paper>
            ))}
          </Box>

          <Paper>
            {rows.length === 0 ? (
              <Typography sx={{ p: 3, color: brand.muted, textAlign: 'center' }}>No staff yet. Add teachers on the Teachers page, or staff accounts on the Staff accounts page.</Typography>
            ) : rows.map((r, i) => {
              const st = statusOf(r)
              return (
                <Stack key={r.key} direction="row" alignItems="center" spacing={1.5} sx={{ px: { xs: 1.5, sm: 2.5 }, py: 1.25, borderTop: i ? `1px solid ${brand.border}` : 'none' }}>
                  <StudentAvatar src={r.photo} firstName={r.firstName} lastName={r.lastName} size={38} />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography noWrap sx={{ fontWeight: 600, fontSize: '14.5px' }}>{r.firstName} {r.lastName}</Typography>
                    <Typography noWrap sx={{ fontSize: '12.5px', color: brand.muted }}>{[r.role, r.number].filter(Boolean).join(' · ')}</Typography>
                  </Box>
                  {(['IN', 'OUT'] as const).map((side) => {
                    const thumb = side === 'IN' ? r.inSelfie : r.outSelfie
                    return thumb ? (
                      <ButtonBase key={side} onClick={() => openSelfie(r, side)} aria-label={`${r.firstName}'s clock-${side.toLowerCase()} selfie`} sx={{ borderRadius: '8px', overflow: 'hidden', flexShrink: 0, border: `2px solid ${brand.border}` }}>
                        <Box component="img" src={thumb} alt="" sx={{ width: 34, height: 34, display: 'block' }} />
                      </ButtonBase>
                    ) : null
                  })}
                  <Box sx={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                    <Typography sx={{ fontSize: '13.5px' }}>In <b>{r.clockIn ?? '—'}</b>{r.inMethod && r.inMethod !== 'CARD' && <Box component="span" sx={{ color: brand.subtle, fontSize: '11.5px' }}> · {METHOD_LABEL[r.inMethod]}</Box>}</Typography>
                    <Typography sx={{ fontSize: '13.5px', color: brand.muted }}>Out <b>{r.clockOut ?? '—'}</b>{r.outMethod && r.outMethod !== 'CARD' && <Box component="span" sx={{ color: brand.subtle, fontSize: '11.5px' }}> · {METHOD_LABEL[r.outMethod]}</Box>}</Typography>
                  </Box>
                  <Box component="span" sx={{ width: 72, textAlign: 'center', flexShrink: 0, px: 1, py: 0.3, borderRadius: 999, fontSize: '12px', fontWeight: 700, bgcolor: st.bg, color: st.fg }}>{st.label}</Box>
                  <IconButton size="small" aria-label={`Card options for ${r.firstName} ${r.lastName}`} onClick={(e) => setMenu({ el: e.currentTarget, row: r })}><MoreIcon fontSize="small" /></IconButton>
                </Stack>
              )
            })}
          </Paper>
        </>
      )}

      {selfie && (
        <Dialog open onClose={() => setSelfie(null)} maxWidth="xs" fullWidth>
          <DialogTitle sx={{ fontWeight: 700 }}>{selfie.row.firstName} {selfie.row.lastName} · clock-{selfie.side.toLowerCase()}{selfie.at ? ` at ${selfie.at}` : ''}</DialogTitle>
          <DialogContent>
            {selfie.error ? <Alert severity="error">{selfie.error}</Alert> : (
              <Stack direction="row" spacing={2} justifyContent="center">
                <Box sx={{ textAlign: 'center' }}>
                  {selfie.photo ? <Box component="img" src={selfie.photo} alt="Selfie" sx={{ width: 160, height: 160, borderRadius: '12px', display: 'block' }} /> : <Box sx={{ width: 160, height: 160, display: 'grid', placeItems: 'center' }}><CircularProgress size={24} /></Box>}
                  <Typography sx={{ fontSize: '12.5px', color: brand.muted, mt: 0.5 }}>Selfie{selfie.distanceM != null ? ` · ${selfie.distanceM} m from school` : ''}</Typography>
                </Box>
                <Box sx={{ textAlign: 'center' }}>
                  <Box sx={{ width: 160, height: 160, display: 'grid', placeItems: 'center' }}><StudentAvatar src={selfie.row.photo} firstName={selfie.row.firstName} lastName={selfie.row.lastName} size={160} /></Box>
                  <Typography sx={{ fontSize: '12.5px', color: brand.muted, mt: 0.5 }}>{selfie.row.photo ? 'Photo on file' : 'No photo on file'}</Typography>
                </Box>
              </Stack>
            )}
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2.5 }}><Button onClick={() => setSelfie(null)}>Close</Button></DialogActions>
        </Dialog>
      )}

      <Menu anchorEl={menu?.el} open={!!menu} onClose={() => setMenu(null)}>
        <MenuItem onClick={() => { const key = menu!.row.key; setMenu(null); navigate(`/staff/id-cards?person=${key}`) }}>Print ID card</MenuItem>
        <MenuItem onClick={() => replaceCard(menu!.row)}>Replace lost card</MenuItem>
      </Menu>
    </Box>
  )
}
