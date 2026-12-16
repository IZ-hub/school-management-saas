import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Box, Button, CircularProgress, Paper, Stack, Typography } from '@mui/material'
import { CameraFrontOutlined as SelfieIcon, QrCodeScanner as ScanIcon } from '@mui/icons-material'
import QrScanner from 'qr-scanner'
import StudentAvatar from '../components/StudentAvatar'
import { ClockResult, METHOD_LABEL, MyClock, clockByQr, clockBySelfie, getMyClock, whereAmI } from '../lib/clockApi'
import { makeSelfie } from '../lib/studentPhoto'
import { brand } from '../theme'

const errorText = (err: any, fallback: string) => {
  const msg = err?.response?.data?.message ?? err?.message
  return Array.isArray(msg) ? msg[0] : msg || fallback
}
const RESULT_TEXT: Record<ClockResult['action'], (r: ClockResult) => string> = {
  IN: (r) => `Clocked in at ${r.time}${r.late ? ' (late)' : ''}. Have a good day!`,
  OUT: (r) => `Clocked out at ${r.time}. See you tomorrow!`,
  ALREADY_IN: (r) => `You clocked in at ${r.clockIn}. Scan again later to clock out.`,
  ALREADY_OUT: (r) => `You already clocked out at ${r.clockOut} today.`,
}

/** Staff clock themselves in and out on their own phone: scan the school's clock-in screen, or take a selfie. */
export default function ClockIn() {
  const [me, setMe] = useState<MyClock | null>(null)
  const [error, setError] = useState('')
  const [mode, setMode] = useState<'QR' | 'SELFIE' | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const doneRef = useRef(false)

  const load = useCallback(() => getMyClock().then(setMe).catch((err) => setError(errorText(err, "Couldn't load your day."))), [])
  useEffect(() => { load() }, [load])

  const finish = useCallback(async (send: () => Promise<ClockResult>) => {
    setBusy(true)
    try {
      const r = await send()
      setResult({ ok: r.action === 'IN' || r.action === 'OUT', text: RESULT_TEXT[r.action](r) })
      setMode(null)
      load()
    } catch (err) {
      setResult({ ok: false, text: errorText(err, "That didn't work. Try again.") })
      doneRef.current = false
    } finally {
      setBusy(false)
    }
  }, [load])

  // Scanning the school's clock-in screen with the back camera.
  useEffect(() => {
    if (mode !== 'QR' || !videoRef.current) return
    doneRef.current = false
    const scanner = new QrScanner(videoRef.current, (res) => {
      if (doneRef.current) return
      doneRef.current = true
      finish(() => clockByQr(res.data))
    }, { preferredCamera: 'environment', highlightScanRegion: true, maxScansPerSecond: 5 })
    scanner.start().catch(() => { setResult({ ok: false, text: 'The camera could not be opened. Allow camera access for this site.' }); setMode(null) })
    return () => { scanner.stop(); scanner.destroy() }
  }, [mode, finish])

  // A live front camera for the selfie: no file picker, so an old photo can't be used.
  useEffect(() => {
    if (mode !== 'SELFIE' || !videoRef.current) return
    let stream: MediaStream | null = null
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 } }, audio: false })
      .then((s) => { stream = s; if (videoRef.current) { videoRef.current.srcObject = s; videoRef.current.play().catch(() => {}) } })
      .catch(() => { setResult({ ok: false, text: 'The camera could not be opened. Allow camera access for this site.' }); setMode(null) })
    return () => stream?.getTracks().forEach((t) => t.stop())
  }, [mode])

  const snap = () => {
    if (!videoRef.current) return
    try {
      const { selfie, thumb } = makeSelfie(videoRef.current)
      finish(async () => clockBySelfie(selfie, thumb, me?.selfieNeedsLocation ? await whereAmI() : undefined))
    } catch (err) {
      setResult({ ok: false, text: errorText(err, 'Could not take the selfie.') })
    }
  }

  if (error) return <Box sx={{ p: 3 }}><Alert severity="error">{error}</Alert></Box>
  if (!me) return <Box sx={{ p: 6, textAlign: 'center' }}><CircularProgress /></Box>

  const done = !!me.clockOut
  const next = me.clockIn ? 'Clock out' : 'Clock in'
  const none = !me.options.qr && !me.options.selfie

  return (
    <Box sx={{ flexGrow: 1, maxWidth: 560, mx: 'auto', px: { xs: 2, sm: 3 }, py: { xs: 3, md: 4.5 } }}>
      <Typography variant="h4">Clock in</Typography>
      <Typography sx={{ color: brand.muted, fontSize: '14.5px', mb: 3 }}>Scan the QR code on the school's clock-in screen, or take a selfie.</Typography>

      <Paper sx={{ p: { xs: 2, sm: 3 }, mb: 2 }}>
        <Stack direction="row" spacing={2} alignItems="center">
          <StudentAvatar src={me.photo} firstName={me.name.split(' ')[0]} lastName={me.name.split(' ').slice(-1)[0]} size={56} />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontSize: '16px', fontWeight: 700 }}>{me.name}</Typography>
            <Typography sx={{ fontSize: '13.5px', color: brand.muted }}>
              {new Date(`${me.date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}
            </Typography>
          </Box>
        </Stack>
        <Stack direction="row" spacing={3} sx={{ mt: 2, fontVariantNumeric: 'tabular-nums' }}>
          <Box>
            <Typography sx={{ fontSize: '12px', color: brand.subtle }}>In</Typography>
            <Typography sx={{ fontSize: '18px', fontWeight: 700 }}>{me.clockIn ?? '—'}</Typography>
            {me.inMethod && <Typography sx={{ fontSize: '12px', color: me.late ? '#7a4c00' : brand.muted }}>{METHOD_LABEL[me.inMethod]}{me.late ? ' · late' : ''}</Typography>}
          </Box>
          <Box>
            <Typography sx={{ fontSize: '12px', color: brand.subtle }}>Out</Typography>
            <Typography sx={{ fontSize: '18px', fontWeight: 700 }}>{me.clockOut ?? '—'}</Typography>
            {me.outMethod && <Typography sx={{ fontSize: '12px', color: brand.muted }}>{METHOD_LABEL[me.outMethod]}</Typography>}
          </Box>
        </Stack>
      </Paper>

      {result && <Alert severity={result.ok ? 'success' : 'warning'} sx={{ mb: 2 }} onClose={() => setResult(null)}>{result.text}</Alert>}

      {none ? (
        <Alert severity="info">Your school clocks staff in with ID cards at the gate.</Alert>
      ) : done ? (
        <Alert severity="info">You're done for today.</Alert>
      ) : mode ? (
        <Paper sx={{ p: { xs: 1.5, sm: 2 }, textAlign: 'center' }}>
          <Box sx={{ position: 'relative', borderRadius: '12px', overflow: 'hidden', bgcolor: '#000', aspectRatio: mode === 'SELFIE' ? '1 / 1' : '4 / 3', maxWidth: 420, mx: 'auto' }}>
            <video ref={videoRef} playsInline muted style={{ width: '100%', height: '100%', objectFit: 'cover', transform: mode === 'SELFIE' ? 'scaleX(-1)' : undefined }} />
          </Box>
          <Typography sx={{ fontSize: '13.5px', color: brand.muted, my: 1.5 }}>
            {mode === 'QR' ? "Point your camera at the QR code on the school's clock-in screen." : `Face the camera in good light, then take your selfie.${me.selfieNeedsLocation ? ' Your location is checked once, to confirm you are at school.' : ''}`}
          </Typography>
          <Stack direction="row" spacing={1} justifyContent="center">
            <Button onClick={() => setMode(null)} disabled={busy}>Cancel</Button>
            {mode === 'SELFIE' && <Button variant="contained" onClick={snap} disabled={busy} startIcon={busy ? <CircularProgress size={16} /> : <SelfieIcon />}>{busy ? 'Sending…' : `Take selfie and ${next.toLowerCase()}`}</Button>}
            {mode === 'QR' && busy && <CircularProgress size={24} />}
          </Stack>
        </Paper>
      ) : (
        <Stack spacing={1.5}>
          {me.options.qr && (
            <Button size="large" variant="contained" startIcon={<ScanIcon />} onClick={() => { setResult(null); setMode('QR') }} sx={{ py: 1.75, fontSize: '16px' }}>
              {next} by scanning the school QR
            </Button>
          )}
          {me.options.selfie && (
            <Button size="large" variant={me.options.qr ? 'outlined' : 'contained'} startIcon={<SelfieIcon />} onClick={() => { setResult(null); setMode('SELFIE') }} sx={{ py: 1.75, fontSize: '16px' }}>
              {next} with a selfie
            </Button>
          )}
        </Stack>
      )}
    </Box>
  )
}
