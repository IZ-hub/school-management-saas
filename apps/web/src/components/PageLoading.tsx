import { Box, CircularProgress } from '@mui/material'

/** Shown for the moment a page's code is downloading. */
export default function PageLoading() {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '40vh' }}>
      <CircularProgress size={32} />
    </Box>
  )
}
