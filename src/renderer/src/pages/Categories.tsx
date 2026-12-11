
import { useEffect, useState } from 'react'
import { Search, Plus, Pencil, Power, Tags, X, RefreshCw } from 'lucide-react'
import '../assets/categories.css'

interface Category {
  id: string
  name: string
  description: string | null
  is_active: boolean
  created_at: string
  updated_at: string
}

function Categories(): React.JSX.Element {
  const [categories, setCategories] = useState<Category[]>([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState(false)

  const [modalOpen, setModalOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')

  // Load categories from PostgreSQL
  const loadCategories = async (): Promise<void> => {
    setLoading(true)
    setError(false)

    try {
      const result = await window.api.getCategories()
      setCategories(result)
    } catch (err) {
      console.error(err)
      setError(true)
      setMessage('Could not load categories. Check your database connection.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadCategories()
  }, [])

  // Open the form for a new category
  const openAddForm = (): void => {
    setEditingId(null)
    setName('')
    setDescription('')
    setMessage('')
    setModalOpen(true)
  }

  // Open the form for editing
  const openEditForm = (category: Category): void => {
    setEditingId(category.id)
    setName(category.name)
    setDescription(category.description || '')
    setMessage('')
    setModalOpen(true)
  }

  // Save a new or updated category
  const handleSave = async (): Promise<void> => {
    setMessage('')

    if (!name.trim()) {
      setMessage('Category name is required.')
      return
    }

    setSaving(true)

    try {
      const result = editingId
        ? await window.api.updateCategory(editingId, name, description)
        : await window.api.addCategory(name, description)

      setMessage(result.message)

      if (result.success) {
        setModalOpen(false)
        setName('')
        setDescription('')
        await loadCategories()
      }
    } catch (err) {
      console.error(err)
      setMessage('Something went wrong. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  // Activate or deactivate a category
  const handleToggle = async (id: string): Promise<void> => {
    try {
      const result = await window.api.toggleCategory(id)

      if (!result.success) {
        setMessage(result.message)
        return
      }

      await loadCategories()
    } catch (err) {
      console.error(err)
      setMessage('Could not update category status.')
    }
  }

  const filteredCategories = categories.filter((category) =>
    category.name.toLowerCase().includes(search.toLowerCase())
  )

  return (
    <div className="categories-page">
      <div className="categories-heading">
        <div>
          <h1>Categories</h1>
          <p>Organize and manage your mini market products.</p>
        </div>

        <button className="add-category-btn" onClick={openAddForm}>
          <Plus size={18} />
          Add Category
        </button>
      </div>

      <div className="category-summary">
        <div className="category-summary-icon">
          <Tags size={25} />
        </div>
        <div>
          <span>Total Categories</span>
          <strong>{categories.length}</strong>
        </div>
      </div>

      <div className="categories-table-card">
        <div className="categories-toolbar">
          <h3>All Categories</h3>

          <div className="category-search">
            <Search size={18} />
            <input
              placeholder="Search categories..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <button
            className="refresh-btn"
            onClick={() => void loadCategories()}
            title="Refresh categories"
          >
            <RefreshCw size={18} />
          </button>
        </div>

        {error && <p className="category-error">{message}</p>}

        {loading ? (
          <div className="category-empty">Loading categories...</div>
        ) : filteredCategories.length === 0 ? (
          <div className="category-empty">
            <Tags size={35} />
            <strong>No categories found</strong>
            <span>Add your first category to get started.</span>
          </div>
        ) : (
          <div className="category-table-wrapper">
            <table className="category-table">
              <thead>
                <tr>
                  <th>Category Name</th>
                  <th>Description</th>
                  <th>Status</th>
                  <th>Created</th>
                  <th>Actions</th>
                </tr>
              </thead>

              <tbody>
                {filteredCategories.map((category) => (
                  <tr key={category.id}>
                    <td className="category-name">{category.name}</td>
                    <td>{category.description || '—'}</td>
                    <td>
                      <span
                        className={`category-status ${
                          category.is_active ? 'active' : 'inactive'
                        }`}
                      >
                        {category.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td>
                      {new Date(category.created_at).toLocaleDateString()}
                    </td>
                    <td>
                      <div className="category-actions">
                        <button
                          className="edit-category-btn"
                          onClick={() => openEditForm(category)}
                          title="Edit category"
                        >
                          <Pencil size={16} />
                        </button>

                        <button
                          className="toggle-category-btn"
                          onClick={() => void handleToggle(category.id)}
                          title={category.is_active ? 'Deactivate' : 'Activate'}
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

      {message && !modalOpen && !error && (
        <p className="category-message">{message}</p>
      )}

      {modalOpen && (
        <div className="category-modal-overlay">
          <div className="category-modal">
            <div className="category-modal-header">
              <div>
                <h2>{editingId ? 'Edit Category' : 'Add Category'}</h2>
                <p>
                  {editingId
                    ? 'Update category information.'
                    : 'Enter the new category information.'}
                </p>
              </div>

              <button
                className="close-modal-btn"
                onClick={() => setModalOpen(false)}
                title="Close"
              >
                <X size={20} />
              </button>
            </div>

            <label>Category Name *</label>
            <input
              className="category-form-input"
              placeholder="e.g. Drinks"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />

            <label>Description</label>
            <textarea
              className="category-form-input category-description-input"
              placeholder="Optional description..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />

            {message && <p className="category-error">{message}</p>}

            <div className="category-modal-actions">
              <button
                className="cancel-category-btn"
                onClick={() => setModalOpen(false)}
              >
                Cancel
              </button>

              <button
                className="save-category-btn"
                onClick={() => void handleSave()}
                disabled={saving}
              >
                {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Add Category'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default Categories
