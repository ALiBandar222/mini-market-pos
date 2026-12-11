
import { pool } from './database'

export interface Category {
  id: string
  name: string
  description: string | null
  is_active: boolean
  created_at: string
  updated_at: string
}

// Get all categories
export async function getCategories(): Promise<Category[]> {
  const result = await pool.query(`
    SELECT *
    FROM categories
    ORDER BY name ASC
  `)

  return result.rows
}
// Add a category
export async function addCategory(
  name: string,
  description: string
): Promise<void> {
  const cleanName = name.trim()

  if (!cleanName) {
    throw new Error('Category name is required.')
  }

  await pool.query(
    `INSERT INTO categories (name, description)
     VALUES ($1, $2)`,
    [cleanName, description.trim() || null]
  )
}

// Edit a category
export async function updateCategory(
  id: string,
  name: string,
  description: string
): Promise<void> {
  const cleanName = name.trim()

  if (!cleanName) {
    throw new Error('Category name is required.')
  }

  const result = await pool.query(
    `UPDATE categories
     SET name = $1,
         description = $2,
         updated_at = NOW()
     WHERE id = $3`,
    [cleanName, description.trim() || null, id]
  )

  if (result.rowCount === 0) {
    throw new Error('Category not found.')
  }
}

// Activate or deactivate a category
export async function toggleCategory(
  id: string
): Promise<void> {
  const result = await pool.query(
    `UPDATE categories
     SET is_active = NOT is_active,
         updated_at = NOW()
     WHERE id = $1`,
    [id]
  )

  if (result.rowCount === 0) {
    throw new Error('Category not found.')
  }
}
