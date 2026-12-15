import { ChangeEvent, useEffect, useRef, useState } from 'react'
import {
  Box,
  Typography,
  Paper,
  Table,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  TableContainer,
  Button,
  IconButton,
  TextField,
  InputAdornment,
  Chip,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  MenuItem,
  Alert,
  Stack,
  Tooltip,
  CircularProgress,
} from '@mui/material'
import {
  Add as AddIcon,
  Search as SearchIcon,
  Edit as EditIcon,
  Delete as DeleteIcon,
  FileUpload as ImportIcon,
  PhotoCameraOutlined as CameraIcon,
} from '@mui/icons-material'
import { useNavigate } from 'react-router-dom'
import { BadgeOutlined as BadgeIcon } from '@mui/icons-material'
import { api } from '../lib/api'
import { useAuthStore } from '../store/authStore'
import { ADMIN_ROLES, PAYROLL_ROLES } from '../lib/roles'
import BulkImportDialog, { ColumnDef } from '../components/BulkImportDialog'
import DateOfBirthField from '../components/DateOfBirthField'
import StudentAvatar from '../components/StudentAvatar'
import { makeStudentPhoto, removeTeacherPhoto, setTeacherPhoto } from '../lib/studentPhoto'

interface Teacher {
  id: string
  firstName: string
  lastName: string
  dateOfBirth: string
  gender: string
  employeeNumber: string
  email: string
  phone: string
  address?: string | null
  qualification?: string | null
  department?: string | null
  joiningDate?: string | null
  salary?: number | null
  photoThumb?: string | null
  status: string
}

/** The photo in the form: what is on file, a new one picked, or removed. */
type PhotoState = { kind: 'keep'; thumb: string | null } | { kind: 'new'; photo: string; thumb: string } | { kind: 'remove' }

const emptyForm = {
  firstName: '',
  lastName: '',
  dateOfBirth: '',
  gender: 'MALE',
  employeeNumber: '',
  email: '',
  phone: '',
  address: '',
  qualification: '',
  department: '',
  joiningDate: '',
  salary: '',
}

export default function Teachers() {
  const [teachers, setTeachers] = useState<Teacher[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [importOpen, setImportOpen] = useState(false)
  const [photo, setPhoto] = useState<PhotoState>({ kind: 'keep', thumb: null })
  const [photoBusy, setPhotoBusy] = useState(false)
  const photoInput = useRef<HTMLInputElement>(null)
  const photoShown = photo.kind === 'new' ? photo.thumb : photo.kind === 'keep' ? photo.thumb : null
  const role = useAuthStore((st) => st.user?.role) ?? ''
  const seesPay = PAYROLL_ROLES.includes(role)

  const teacherColumns: ColumnDef[] = [
    { key: 'firstName', label: 'First Name', required: true },
    { key: 'lastName', label: 'Last Name', required: true },
    { key: 'employeeNumber', label: 'Employee Number', required: true },
    { key: 'email', label: 'Email', required: true },
    { key: 'phone', label: 'Phone', required: true },
    { key: 'dateOfBirth', label: 'Date of Birth' },
    { key: 'gender', label: 'Gender' },
    { key: 'address', label: 'Address' },
    { key: 'qualification', label: 'Qualification' },
    { key: 'department', label: 'Department' },
    { key: 'joiningDate', label: 'Joining Date' },
    ...(seesPay ? [{ key: 'salary', label: 'Salary' }] : []),
  ]

  const fetchTeachers = async (searchTerm?: string) => {
    setLoading(true)
    setError('')
    try {
      const response = await api.get('/teachers', {
        params: searchTerm ? { search: searchTerm } : undefined,
      })
      setTeachers(response.data.data)
    } catch (err: any) {
      setError(err.response?.data?.message || 'Failed to load teachers')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchTeachers()
  }, [])

  useEffect(() => {
    const timeout = setTimeout(() => fetchTeachers(search), 400)
    return () => clearTimeout(timeout)
  }, [search])

  const openCreateDialog = () => {
    setEditingId(null)
    setForm(emptyForm)
    setPhoto({ kind: 'keep', thumb: null })
    setFormError('')
    setDialogOpen(true)
  }

  const openEditDialog = (teacher: Teacher) => {
    setEditingId(teacher.id)
    setForm({
      firstName: teacher.firstName,
      lastName: teacher.lastName,
      dateOfBirth: teacher.dateOfBirth,
      gender: teacher.gender,
      employeeNumber: teacher.employeeNumber,
      email: teacher.email,
      phone: teacher.phone,
      address: teacher.address || '',
      qualification: teacher.qualification || '',
      department: teacher.department || '',
      joiningDate: teacher.joiningDate || '',
      salary: teacher.salary != null ? String(teacher.salary) : '',
    })
    setPhoto({ kind: 'keep', thumb: teacher.photoThumb ?? null })
    setFormError('')
    setDialogOpen(true)
  }

  const handleSave = async () => {
    setSaving(true)
    setFormError('')
    try {
      const payload = {
        ...form,
        address: form.address || undefined,
        qualification: form.qualification || undefined,
        department: form.department || undefined,
        joiningDate: form.joiningDate || undefined,
        salary: form.salary ? Number(form.salary) : undefined,
      }
      const id: string = editingId
        ? (await api.patch(`/teachers/${editingId}`, payload), editingId)
        : (await api.post('/teachers', payload)).data.data.id
      if (photo.kind === 'new') {
        try {
          await setTeacherPhoto(id, photo)
        } catch (err: any) {
          // The teacher is saved; only the photo failed, so keep the dialog open on the edit view.
          setEditingId(id)
          setFormError(`The teacher was saved, but the photo wasn't: ${err.response?.data?.message || 'try again'}.`)
          fetchTeachers(search)
          return
        }
      } else if (photo.kind === 'remove') {
        await removeTeacherPhoto(id)
      }
      setDialogOpen(false)
      fetchTeachers(search)
    } catch (err: any) {
      setFormError(err.response?.data?.message || 'Failed to save teacher')
    } finally {
      setSaving(false)
    }
  }

  const pickPhoto = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setPhotoBusy(true)
    try {
      setPhoto({ kind: 'new', ...(await makeStudentPhoto(file)) })
      setFormError('')
    } catch (err: any) {
      setFormError(err.message)
    } finally {
      setPhotoBusy(false)
    }
  }

  const handleDelete = async (id: string) => {
    if (!window.confirm('Deactivate this teacher record?')) return
    try {
      await api.delete(`/teachers/${id}`)
      fetchTeachers(search)
    } catch (err: any) {
      setError(err.response?.data?.message || 'Failed to delete teacher')
    }
  }

  const navigate = useNavigate()
  const isAdmin = ADMIN_ROLES.includes(role)

  return (
    <Box sx={{ flexGrow: 1, p: { xs: 2, sm: 3 } }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'stretch', sm: 'center' }} spacing={{ xs: 1.5, sm: 2 }} sx={{ mb: 3 }}>
        <Typography variant="h4" sx={{ flexGrow: 1 }}>
          Teachers
        </Typography>
        <Stack direction="row" spacing={1}>
          {isAdmin && (
            <Button variant="outlined" startIcon={<BadgeIcon />} onClick={() => navigate('/staff/id-cards')} size="small"
              sx={{ borderColor: '#111', color: '#111', '&:hover': { borderColor: '#333', bgcolor: '#f5f5f5' }, whiteSpace: 'nowrap' }}>
              ID cards
            </Button>
          )}
          <Button variant="outlined" startIcon={<ImportIcon />} onClick={() => setImportOpen(true)} size="small"
            sx={{ borderColor: '#111', color: '#111', '&:hover': { borderColor: '#333', bgcolor: '#f5f5f5' }, whiteSpace: 'nowrap' }}>
            Import CSV
          </Button>
          <Button variant="contained" startIcon={<AddIcon />} onClick={openCreateDialog} size="small" sx={{ whiteSpace: 'nowrap' }}>
            Add Teacher
          </Button>
        </Stack>
      </Stack>

      <Paper sx={{ p: 2, mb: 2 }}>
        <TextField
          fullWidth
          placeholder="Search by name, employee number, or email"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <SearchIcon fontSize="small" color="action" />
              </InputAdornment>
            ),
          }}
        />
      </Paper>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      <Paper>
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
            <CircularProgress size={28} />
          </Box>
        ) : teachers.length === 0 ? (
          <Box sx={{ p: 4, textAlign: 'center' }}>
            <Typography color="text.secondary">No teachers found.</Typography>
          </Box>
        ) : (
          <TableContainer>
          <Table sx={{ minWidth: 750 }}>
            <TableHead>
              <TableRow>
                <TableCell>Employee #</TableCell>
                <TableCell>Name</TableCell>
                <TableCell>Email</TableCell>
                <TableCell>Phone</TableCell>
                <TableCell>Department</TableCell>
                <TableCell>Status</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {teachers.map((teacher) => (
                <TableRow key={teacher.id} hover>
                  <TableCell>{teacher.employeeNumber}</TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={1.25} alignItems="center">
                      <StudentAvatar src={teacher.photoThumb} firstName={teacher.firstName} lastName={teacher.lastName} size={32} />
                      <span>{teacher.firstName} {teacher.lastName}</span>
                    </Stack>
                  </TableCell>
                  <TableCell>{teacher.email}</TableCell>
                  <TableCell>{teacher.phone}</TableCell>
                  <TableCell>{teacher.department || '—'}</TableCell>
                  <TableCell>
                    <Chip
                      label={teacher.status}
                      size="small"
                      color={teacher.status === 'ACTIVE' ? 'success' : 'default'}
                    />
                  </TableCell>
                  <TableCell align="right">
                    <Tooltip title="Edit">
                      <IconButton size="small" onClick={() => openEditDialog(teacher)}>
                        <EditIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Deactivate">
                      <IconButton size="small" onClick={() => handleDelete(teacher.id)}>
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          </TableContainer>
        )}
      </Paper>

      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{editingId ? 'Edit Teacher' : 'Add Teacher'}</DialogTitle>
        <DialogContent>
          {formError && (
            <Alert severity="error" sx={{ mb: 2, mt: 1 }}>
              {formError}
            </Alert>
          )}
          <Stack direction="row" spacing={2} alignItems="center" sx={{ mt: 1, mb: 1 }}>
            <StudentAvatar src={photoShown} firstName={form.firstName} lastName={form.lastName} size={84} />
            <Box>
              <Typography sx={{ fontSize: '0.85rem', color: 'text.secondary', mb: 0.75 }}>Photo</Typography>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                <Button size="small" variant="outlined" startIcon={photoBusy ? <CircularProgress size={14} /> : <CameraIcon />} disabled={photoBusy} onClick={() => photoInput.current?.click()}>
                  {photoShown ? 'Change photo' : 'Take or upload photo'}
                </Button>
                {photoShown && <Button size="small" color="error" onClick={() => setPhoto({ kind: 'remove' })}>Remove</Button>}
              </Stack>
              <Typography sx={{ fontSize: '12px', color: 'text.secondary', mt: 0.5 }}>It shows on their ID card, at the gate and on birthday wishes.</Typography>
            </Box>
            <input ref={photoInput} type="file" accept="image/*" hidden onChange={pickPhoto} />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 1 }}>
            <TextField
              fullWidth
              label="First Name" placeholder="e.g. Tunde"
              value={form.firstName}
              onChange={(e) => setForm({ ...form, firstName: e.target.value })}
              required
              margin="dense"
            />
            <TextField
              fullWidth
              label="Last Name" placeholder="e.g. Bakare"
              value={form.lastName}
              onChange={(e) => setForm({ ...form, lastName: e.target.value })}
              required
              margin="dense"
            />
          </Stack>
          <Stack spacing={0.5}>
            <DateOfBirthField value={form.dateOfBirth} onChange={(v) => setForm({ ...form, dateOfBirth: v })} required minAge={16} maxAge={80} />
            <TextField
              fullWidth
              select
              label="Gender"
              value={form.gender}
              onChange={(e) => setForm({ ...form, gender: e.target.value })}
              margin="dense"
            >
              <MenuItem value="MALE">Male</MenuItem>
              <MenuItem value="FEMALE">Female</MenuItem>
              <MenuItem value="OTHER">Other</MenuItem>
            </TextField>
          </Stack>
          <TextField
            fullWidth
            label="Employee Number" placeholder="e.g. GFA-T-007"
            value={form.employeeNumber}
            onChange={(e) => setForm({ ...form, employeeNumber: e.target.value })}
            required
            margin="dense"
          />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <TextField
              fullWidth
              label="Email" placeholder="e.g. tunde.bakare@greenfield.ng"
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              required
              margin="dense"
            />
            <TextField
              fullWidth
              label="Phone" placeholder="e.g. 0803 123 4567"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              required
              margin="dense"
            />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <TextField
              fullWidth
              label="Qualification" placeholder="e.g. B.Sc. (Ed) Mathematics"
              value={form.qualification}
              onChange={(e) => setForm({ ...form, qualification: e.target.value })}
              margin="dense"
            />
            <TextField
              fullWidth
              label="Department" placeholder="e.g. Sciences"
              value={form.department}
              onChange={(e) => setForm({ ...form, department: e.target.value })}
              margin="dense"
            />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <TextField
              fullWidth
              label="Joining Date"
              type="date"
              value={form.joiningDate}
              onChange={(e) => setForm({ ...form, joiningDate: e.target.value })}
              margin="dense"
              InputLabelProps={{ shrink: true }}
            />
            {seesPay && (
              <TextField
                fullWidth
                label="Monthly salary" placeholder="e.g. 150000"
                type="number"
                value={form.salary}
                onChange={(e) => setForm({ ...form, salary: e.target.value })}
                margin="dense"
                helperText="Only the owner, principal and accountant can see this."
              />
            )}
          </Stack>
          <TextField
            fullWidth
            label="Address" placeholder="e.g. 4 Allen Avenue, Ikeja, Lagos"
            value={form.address}
            onChange={(e) => setForm({ ...form, address: e.target.value })}
            margin="dense"
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            onClick={handleSave}
            disabled={
              saving || photoBusy ||
              !form.firstName ||
              !form.lastName ||
              !form.dateOfBirth ||
              !form.employeeNumber ||
              !form.email ||
              !form.phone
            }
          >
            {saving ? 'Saving...' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>

      <BulkImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onSuccess={() => fetchTeachers(search)}
        title="Import Teachers"
        endpoint="/teachers/bulk-import"
        columns={teacherColumns}
        excelTemplate="/templates/school-precise-teacher-template.xlsx"
      />
    </Box>
  )
}
