'use client'

import { Plus } from 'lucide-react'
import { useState, useEffect, useCallback } from 'react'
import TopNav from '@/components/layout/TopNav'
import { Alert, Badge, Button, EmptyRow, Modal, PageHeader, PhoneField, Select, SelectField, Table, Td, TextField, useConfirm, useToast } from '@/components/ui'
import { ROLES, ROLE_DESCRIPTIONS, ROLE_LABELS, type Role } from '@/lib/roles'
import { PASSWORD_RULES } from '@/lib/password-rules'
import { errorMessage, fetchJson, jsonRequest } from '@/lib/client/api'
import { formatDate } from '@/lib/format'
import { formatPhone, phoneFieldValue } from '@/lib/phone'

interface UserRow { id: string; name: string; email: string; role: Role; isActive: boolean; whatsappNumber: string | null; createdAt: string }

const PHONE_HINT = 'Optional. For WhatsApp messages about sales waiting for approval'

export default function UsersPage() {
  const toast = useToast()
  const confirm = useConfirm()
  const [users, setUsers] = useState<UserRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  // New user dialog
  const [showCreate, setShowCreate] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('SALES')
  const [password, setPassword] = useState('')
  const [phone, setPhone] = useState(phoneFieldValue(null))
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState('')

  // Edit dialog
  const [editing, setEditing] = useState<{ id: string; name: string; phone: string; error: string; saving: boolean } | null>(null)

  // Reset password dialog
  const [resetFor, setResetFor] = useState<{ id: string; name: string } | null>(null)
  const [newPassword, setNewPassword] = useState('')
  const [resetError, setResetError] = useState('')
  const [resetting, setResetting] = useState(false)

  const fetchUsers = useCallback(async () => {
    try {
      const res = await fetchJson<{ data: UserRow[] }>('/api/users')
      setUsers(res.data)
      setLoadError('')
    } catch (err) {
      setLoadError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { fetchUsers() }, [fetchUsers])

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault()
    setCreating(true)
    setCreateError('')
    try {
      await fetchJson('/api/users', jsonRequest('POST', { name, email, role, password, whatsappNumber: phone }))
      setShowCreate(false)
      setName(''); setEmail(''); setRole('SALES'); setPassword(''); setPhone(phoneFieldValue(null))
      toast.success('User created')
      fetchUsers()
    } catch (err) {
      setCreateError(errorMessage(err))
    } finally {
      setCreating(false)
    }
  }

  async function patchUser(id: string, body: Record<string, unknown>, done: string) {
    try {
      await fetchJson(`/api/users/${id}`, jsonRequest('PATCH', body))
      toast.success(done)
    } catch (err) {
      toast.error(errorMessage(err))
    }
    fetchUsers()
  }

  async function handleEdit(e: React.FormEvent) {
    e.preventDefault()
    if (!editing) return
    setEditing({ ...editing, saving: true, error: '' })
    try {
      await fetchJson(`/api/users/${editing.id}`, jsonRequest('PATCH', { name: editing.name, whatsappNumber: editing.phone }))
      setEditing(null)
      toast.success('Details saved')
      fetchUsers()
    } catch (err) {
      setEditing({ ...editing, saving: false, error: errorMessage(err) })
    }
  }

  async function toggleStatus(user: UserRow) {
    const suspending = user.isActive
    const ok = await confirm({
      title: suspending ? 'Suspend user' : 'Activate user',
      message: suspending ? `Suspend ${user.name}? They will be signed out immediately.` : `Activate ${user.name}?`,
      confirmLabel: suspending ? 'Suspend' : 'Activate',
      danger: suspending,
    })
    if (ok) await patchUser(user.id, { isActive: !user.isActive }, suspending ? 'User suspended' : 'User activated')
  }

  async function changeRole(user: UserRow, newRole: Role) {
    const ok = await confirm({
      title: 'Change role',
      message: `Change ${user.name} to ${ROLE_LABELS[newRole]}? They will be signed out, and the new role applies when they sign in again.`,
      confirmLabel: 'Change role',
    })
    if (ok) await patchUser(user.id, { role: newRole }, 'Role changed')
    else fetchUsers() // put the dropdown back
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault()
    if (!resetFor) return
    setResetting(true)
    setResetError('')
    try {
      await fetchJson(`/api/users/${resetFor.id}/password`, jsonRequest('POST', { newPassword }))
      setResetFor(null)
      setNewPassword('')
      toast.success('Password reset. They are signed out everywhere')
    } catch (err) {
      setResetError(errorMessage(err))
    } finally {
      setResetting(false)
    }
  }

  return (
    <>
      <TopNav title="Users" subtitle={`${users.length} team members`} />
      <div className="admin-content">
        <PageHeader
          actions={<Button variant="primary" onClick={() => setShowCreate(true)}><Plus /> Add User</Button>}
        />

        {loadError && <Alert variant="danger" className="mb-4">{loadError}</Alert>}

        <div className="card p-0 overflow-hidden">
          <Table flush stack>
            <thead>
              <tr><th>Name</th><th>Email and mobile</th><th>Role</th><th>Status</th><th>Joined</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {loading ? (
                <EmptyRow colSpan={6}>Loading…</EmptyRow>
              ) : users.length === 0 ? (
                <EmptyRow colSpan={6}>No users found</EmptyRow>
              ) : users.map((user) => (
                <tr key={user.id}>
                  <Td label="Name" className="font-medium">{user.name}</Td>
                  <Td label="Email and mobile" className="text-muted"><div>{user.email}{user.whatsappNumber && <div className="text-sm">{formatPhone(user.whatsappNumber)}</div>}</div></Td>
                  <Td label="Role">
                    <Select small className="w-auto" aria-label={`Role of ${user.name}`} value={user.role} onChange={(e) => changeRole(user, e.target.value as Role)}>
                      {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                    </Select>
                  </Td>
                  <Td label="Status"><Badge variant={user.isActive ? 'success' : 'danger'}>{user.isActive ? 'Active' : 'Suspended'}</Badge></Td>
                  <Td label="Joined" className="text-sm text-muted">{formatDate(user.createdAt)}</Td>
                  <Td label="" className="nowrap">
                    <Button size="sm" variant="ghost" onClick={() => setEditing({ id: user.id, name: user.name, phone: phoneFieldValue(user.whatsappNumber), error: '', saving: false })}>Edit</Button>
                    <Button size="sm" variant={user.isActive ? 'ghost' : 'primary'} onClick={() => toggleStatus(user)}>{user.isActive ? 'Suspend' : 'Activate'}</Button>
                    <Button size="sm" variant="ghost" onClick={() => { setResetFor({ id: user.id, name: user.name }); setNewPassword(''); setResetError('') }}>Reset password</Button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      </div>

      {showCreate && (
        <Modal
          title="Add New User"
          size="sm"
          onClose={() => setShowCreate(false)}
          dismissible={!creating}
          footer={
            <>
              <Button onClick={() => setShowCreate(false)}>Cancel</Button>
              <Button type="submit" form="create-user-form" variant="primary" loading={creating}>Create User</Button>
            </>
          }
        >
          <form id="create-user-form" className="stack" onSubmit={handleCreateUser}>
            {createError && <Alert variant="danger">{createError}</Alert>}
            <TextField label="Full Name" required value={name} onChange={(e) => setName(e.target.value)} />
            <TextField label="Email Address" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            <PhoneField label="Mobile Number" value={phone} onValueChange={setPhone} hint={PHONE_HINT} />
            <SelectField label="Role" required value={role} onChange={(e) => setRole(e.target.value as Role)} hint={ROLE_DESCRIPTIONS[role]}>
              {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </SelectField>
            <TextField label="Temporary Password" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} hint={PASSWORD_RULES} />
          </form>
        </Modal>
      )}

      {editing && (
        <Modal
          title="Edit user"
          size="sm"
          onClose={() => setEditing(null)}
          dismissible={!editing.saving}
          footer={
            <>
              <Button onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" form="edit-user-form" variant="primary" loading={editing.saving}>Save</Button>
            </>
          }
        >
          <form id="edit-user-form" className="stack" onSubmit={handleEdit}>
            {editing.error && <Alert variant="danger">{editing.error}</Alert>}
            <TextField label="Full Name" required value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            <PhoneField label="Mobile Number" value={editing.phone} onValueChange={(v) => setEditing({ ...editing, phone: v })} hint={PHONE_HINT} />
          </form>
        </Modal>
      )}

      {resetFor && (
        <Modal
          title="Reset password"
          subtitle={`Set a new password for ${resetFor.name}. They are signed out everywhere.`}
          size="sm"
          onClose={() => setResetFor(null)}
          dismissible={!resetting}
          footer={
            <>
              <Button onClick={() => setResetFor(null)}>Cancel</Button>
              <Button type="submit" form="reset-password-form" variant="primary" loading={resetting}>Set password</Button>
            </>
          }
        >
          <form id="reset-password-form" className="stack" onSubmit={handleResetPassword}>
            {resetError && <Alert variant="danger">{resetError}</Alert>}
            <TextField label="New password" type="password" autoComplete="new-password" required autoFocus value={newPassword} onChange={(e) => setNewPassword(e.target.value)} hint={PASSWORD_RULES} />
          </form>
        </Modal>
      )}
    </>
  )
}
