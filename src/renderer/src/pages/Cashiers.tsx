
import { useEffect, useMemo, useState } from 'react'
import {
  Users,
  Plus,
  Search,
  Pencil,
  Power,
  X,
  RefreshCw,
  UserRound
} from 'lucide-react'
import '../assets/cashiers.css'

interface Cashier {
  id: string
  full_name: string
  username: string
  is_active: boolean
  created_at: string
}

function Cashiers(): React.JSX.Element {
  const [cashiers, setCashiers] = useState<Cashier[]>([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [isError, setIsError] = useState(false)

  const [modalOpen, setModalOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)

  const [fullName, setFullName] = useState('')
  const [username, setUsername] = useState('')
  const [pin, setPin] = useState('')

  // Retrieve cashier accounts from PostgreSQL
  const loadCashiers = async (): Promise<void> => {
    setLoading(true)

    try {
      const result = await window.api.getCashiers()
      setCashiers(result)
      setMessage('')
    } catch (error) {
      console.error(error)
      setMessage('Could not load cashier accounts.')
      setIsError(true)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadCashiers()
  }, [])

  const filteredCashiers = useMemo(() => {
    const term = search.toLowerCase().trim()

    return cashiers.filter(
      (cashier) =>
        cashier.full_name.toLowerCase().includes(term) ||
        cashier.username.toLowerCase().includes(term)
    )
  }, [cashiers, search])

  const openAddForm = (): void => {
    setEditingId(null)
    setFullName('')
    setUsername('')
    setPin('')
    setMessage('')
    setIsError(false)
    setModalOpen(true)
  }

  const openEditForm = (cashier: Cashier): void => {
    setEditingId(cashier.id)
    setFullName(cashier.full_name)
    setUsername(cashier.username)
    setPin('')
    setMessage('')
    setIsError(false)
    setModalOpen(true)
  }

  const handleSave = async (): Promise<void> => {
    setMessage('')
    setIsError(false)

    if (!fullName.trim() || !username.trim()) {
      setMessage('Full name and username are required.')
      setIsError(true)
      return
    }

    if (!editingId && !/^\d{4,6}$/.test(pin)) {
      setMessage('PIN must contain 4 to 6 digits.')
      setIsError(true)
      return
    }

    if (editingId && pin && !/^\d{4,6}$/.test(pin)) {
      setMessage('New PIN must contain 4 to 6 digits.')
      setIsError(true)
      return
    }

    setSaving(true)

    try {
      const result = editingId
        ? await window.api.updateCashier(
            editingId,
            fullName,
            username,
            pin || undefined
          )
        : await window.api.addCashier(fullName, username, pin)

      setMessage(result.message)
      setIsError(!result.success)

      if (result.success) {
        setModalOpen(false)
        await loadCashiers()
      }
    } catch (error) {
      console.error(error)
      setMessage('Could not save cashier account.')
      setIsError(true)
    } finally {
      setSaving(false)
    }
  }

  const handleToggle = async (id: string): Promise<void> => {
    try {
      const result = await window.api.toggleCashier(id)

      setMessage(result.message)
      setIsError(!result.success)

      if (result.success) {
        await loadCashiers()
      }
    } catch (error) {
      console.error(error)
      setMessage('Could not update cashier account.')
      setIsError(true)
    }
  }

  return (
    <div className="cashiers-page">
      <div className="cashiers-heading">
        <div>
          <h1>Cashier Management</h1>
          <p>Create and manage individual cashier accounts.</p>
        </div>

        <button className="add-cashier-btn" onClick={openAddForm}>
          <Plus size={18} />
          Add Cashier
        </button>
      </div>

      <div className="cashier-stats">
        <div className="cashier-stat-card">
          <div className="cashier-stat-icon">
            <Users size={23} />
          </div>
          <div>
            <span>Total Cashiers</span>
            <strong>{cashiers.length}</strong>
          </div>
        </div>

        <div className="cashier-stat-card">
          <div className="cashier-stat-icon active-icon">
            <UserRound size={23} />
          </div>
          <div>
            <span>Active Cashiers</span>
            <strong>{cashiers.filter((c) => c.is_active).length}</strong>
          </div>
        </div>
      </div>

      <div className="cashiers-card">
        <div className="cashiers-toolbar">
          <h3>All Cashiers</h3>

          <div className="cashier-search">
            <Search size={18} />
            <input
              placeholder="Search by name or username..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>

          <button
            className="cashier-refresh-btn"
            onClick={() => void loadCashiers()}
            title="Refresh"
          >
            <RefreshCw size={18} />
          </button>
        </div>

        {message && !modalOpen && (
          <p className={isError ? 'cashier-error' : 'cashier-success'}>
            {message}
          </p>
        )}

        {loading ? (
          <div className="cashier-empty">Loading cashiers...</div>
        ) : filteredCashiers.length === 0 ? (
          <div className="cashier-empty">
            <Users size={36} />
            <strong>No cashiers found</strong>
            <span>Create your first cashier account.</span>
          </div>
        ) : (
          <div className="cashier-table-wrapper">
            <table className="cashier-table">
              <thead>
                <tr>
                  <th>Full Name</th>
                  <th>Username</th>
                  <th>Created</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>

              <tbody>
                {filteredCashiers.map((cashier) => (
                  <tr key={cashier.id}>
                    <td className="cashier-name">{cashier.full_name}</td>
                    <td>{cashier.username}</td>
                    <td>
                      {new Date(cashier.created_at).toLocaleDateString()}
                    </td>
                    <td>
                      <span
                        className={`cashier-status ${
                          cashier.is_active ? 'active' : 'inactive'
                        }`}
                      >
                        {cashier.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td>
                      <div className="cashier-actions">
                        <button
                          className="cashier-edit-btn"
                          onClick={() => openEditForm(cashier)}
                          title="Edit cashier"
                        >
                          <Pencil size={16} />
                        </button>

                        <button
                          className="cashier-toggle-btn"
                          onClick={() => void handleToggle(cashier.id)}
                          title={cashier.is_active ? 'Deactivate' : 'Activate'}
                        >
                          <Power size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modalOpen && (
        <div className="cashier-modal-overlay">
          <div className="cashier-modal">
            <div className="cashier-modal-header">
              <div>
                <h2>{editingId ? 'Edit Cashier' : 'Add Cashier'}</h2>
                <p>
                  {editingId
                    ? 'Update account information or reset the PIN.'
                    : 'Create an individual cashier account.'}
                </p>
              </div>

              <button
                className="cashier-close-btn"
                onClick={() => setModalOpen(false)}
                title="Close"
              >
                <X size={20} />
              </button>
            </div>

            <label>Full Name *</label>
            <input
              className="cashier-form-input"
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              placeholder="e.g. Ahmad Hassan"
            />

            <label>Username *</label>
            <input
              className="cashier-form-input"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="e.g. ahmad"
            />

            <label>{editingId ? 'New PIN (optional)' : 'PIN *'}</label>
            <input
              className="cashier-form-input"
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={pin}
              onChange={(event) =>
                setPin(event.target.value.replace(/\D/g, '').slice(0, 6))
              }
              placeholder={
                editingId ? 'Leave empty to keep current PIN' : '4 to 6 digits'
              }
            />

            <p className="cashier-pin-note">
              PINs are securely hashed. The existing PIN cannot be viewed.
            </p>

            {message && modalOpen && (
              <p className={isError ? 'cashier-error' : 'cashier-success'}>
                {message}
              </p>
            )}

            <div className="cashier-modal-actions">
              <button
                className="cashier-cancel-btn"
                onClick={() => setModalOpen(false)}
              >
                Cancel
              </button>

              <button
                className="cashier-save-btn"
                onClick={() => void handleSave()}
                disabled={saving}
              >
                {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Create Cashier'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default Cashiers
