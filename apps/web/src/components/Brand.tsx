import { Box } from '@mui/material'

/** School Precise colours, from the brand board. */
export const brandColors = {
  night: '#0f2a24',
  forest: '#0e5c43',
  mint: '#3fb68b',
  gold: '#e0a52e',
  cream: '#faf4ea',
}

/** The SP badge's own colours (from the logo artwork). */
const badge = { fill: '#103221', ring: '#00be62', letters: '#fafafa' }

interface MarkProps {
  size?: number
  /** Kept for existing callers; the badge reads well on light and dark backgrounds alike. */
  variant?: 'default' | 'reversed'
  gap?: string
  title?: string
}

/**
 * The School Precise badge: a white serif "SP" on dark green, in a bright green ring.
 * The full artwork (with SCHOOL PRECISE under the letters) is used for app icons;
 * at the small sizes this mark is drawn, only the letters stay legible.
 */
export function BrandMark({ size = 32, title }: MarkProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true} style={{ display: 'block', flexShrink: 0 }}>
      <circle cx="32" cy="32" r="30" fill={badge.fill} stroke={badge.ring} strokeWidth="4" />
      <text x="32" y="43" textAnchor="middle" fontFamily="Georgia, 'Times New Roman', serif" fontWeight={700} fontSize="30" letterSpacing="-1" fill={badge.letters}>
        SP
      </text>
    </svg>
  )
}

interface WordmarkProps {
  fontSize?: number | string | Record<string, string>
  /** Colour of "School" and of "Precise". */
  first?: string
  second?: string
}

/** "School Precise", with the gold point dotting the i. */
export function Wordmark({ fontSize = 17, first = brandColors.night, second = brandColors.forest }: WordmarkProps) {
  return (
    <Box component="span" aria-label="School Precise" sx={{ fontSize, lineHeight: 1, letterSpacing: '-0.035em', whiteSpace: 'nowrap', fontFamily: '"Plus Jakarta Sans", sans-serif' }}>
      <Box component="span" aria-hidden sx={{ fontWeight: 600, color: first }}>School</Box>{' '}
      <Box component="span" aria-hidden sx={{ fontWeight: 800, color: second }}>
        Prec
        <Box component="span" sx={{ position: 'relative', display: 'inline-block', lineHeight: 1 }}>
          ı
          <Box component="span" sx={{ position: 'absolute', left: '50%', top: '0.12em', width: '0.17em', height: '0.17em', ml: '-0.085em', borderRadius: '50%', bgcolor: brandColors.gold }} />
        </Box>
        se
      </Box>
    </Box>
  )
}
