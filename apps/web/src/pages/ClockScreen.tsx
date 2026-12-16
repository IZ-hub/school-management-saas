import { useEffect, useRef, useState } from 'react'
import { Alert, Box, Button, Stack, Typography } from '@mui/material'
import { Fullscreen as FullscreenIcon } from '@mui/icons-material'
import QRCode from 'qrcode'
import { getScreenCode } from '../lib/clockApi'
import { brand } from '../theme'

/**
 * The school's clock-in screen: a QR code that changes every 30 seconds, for a tablet or computer at the
 * entrance. Staff scan it on their own phone to clock in, so a photo of it is no use from home.
 */
export default function ClockScreen() {
  const [qr, setQr] = useState<string | null>(null)
  const [school, setSchool] = useState('')
  const [error, setError] = useState('')
  const [now, setNow] = useState(new Date())
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    let stopped = false
    const tick = async () => {
      try {
        const c = await getScreenCode()
        if (stopped) return
        setQr(await QRCode.toDataURL(c.code, { margin: 1, width: 520, errorCorrectionLevel: 'M' }))
        setSchool(c.school.name)
        setError('')
        timer = setTimeout(tick, Math.max(1000, c.changesInMs + 300))
      } catch (err: any) {
        if (stopped) return
        setError(err?.response?.status === 403 ? 'Only school leaders can show the clock-in screen.' : 'Connection lost. Retrying…')
        timer = setTimeout(tick, 5000)
      }
    }
    tick()
    const clock = setInterval(() => setNow(new Date()), 1000)
    return () => { stopped = true; clearTimeout(timer); clearInterval(clock) }
  }, [])

  return (
    <Box ref={boxRef} sx={{ flexGrow: 1, minHeight: '100%', bgcolor: brand.surface, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', p: 3, textAlign: 'center' }}>
      <Typography sx={{ fontSize: { xs: '22px', md: '30px' }, fontWeight: 800 }}>{school || 'Staff clock-in'}</Typography>
      <Typography sx={{ fontSize: { xs: '34px', md: '48px' }, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: brand.green }}>
        {now.toLocaleTimeString('en-GB', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit' })}
      </Typography>
      {error && <Alert severity="warning" sx={{ my: 2 }}>{error}</Alert>}
      <Box sx={{ my: 2, p: 2, bgcolor: '#fff', borderRadius: '20px', border: `1px solid ${brand.border}`, width: { xs: 280, sm: 400, md: 480 }, height: { xs: 280, sm: 400, md: 480 } }}>
        {qr && <Box component="img" src={qr} alt="Staff clock-in QR code" sx={{ width: '100%', height: '100%' }} />}
      </Box>
      <Typography sx={{ fontSize: { xs: '16px', md: '20px' }, fontWeight: 600 }}>Staff: open School Precise on your phone, tap Clock in, and scan this code.</Typography>
      <Typography sx={{ fontSize: '14px', color: brand.muted, mt: 0.5 }}>The code changes every 30 seconds.</Typography>
      <Stack direction="row" sx={{ mt: 2 }}>
        <Button startIcon={<FullscreenIcon />} onClick={() => boxRef.current?.requestFullscreen?.().catch(() => {})}>Full screen</Button>
      </Stack>
    </Box>
  )
}
