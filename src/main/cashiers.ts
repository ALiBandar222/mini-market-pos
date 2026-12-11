import bcrypt from 'bcryptjs'
import { pool } from './database'

export interface Cashier {
  id: string
  full_name: string
  username: string
  is_active: boolean
  created_at: string
}

// 1. Get all cashiers
export async function getCashiers(): Promise<Cashier[]> {
  const result = await pool.query(`
    SELECT id, full_name, username, is_active, created_at
    FROM users
    WHERE role = 'cashier'
    ORDER BY full_name ASC
  `)

  return result.rows
}

// Get active cashier names for the login screen
export async function getActiveCashierOptions(): Promise<{ id: string; full_name: string }[]> {
  const result = await pool.query(`
    SELECT id, full_name
    FROM users
    WHERE role = 'cashier'
      AND is_active = TRUE
    ORDER BY full_name ASC
  `)

  return result.rows
}

// 2. Create a cashier
export async function addCashier(fullName: string, username: string, pin: string): Promise<void> {
  const cleanName = fullName.trim()
  const cleanUsername = username.trim()

  if (!cleanName || !cleanUsername || !pin) {
    throw new Error('All fields are required.')
  }

  if (!/^\d{4,6}$/.test(pin)) {
    throw new Error('PIN must contain 4 to 6 digits.')
  }

  const passwordHash = await bcrypt.hash(pin, 12)

  await pool.query(
    `INSERT INTO users
      (full_name, username, password_hash, role)
     VALUES ($1, $2, $3, 'cashier')`,
    [cleanName, cleanUsername, passwordHash]
  )
}

// 3. Update cashier information
export async function updateCashier(
  id: string,
  fullName: string,
  username: string,
  newPin?: string
): Promise<void> {
  const cleanName = fullName.trim()
  const cleanUsername = username.trim()

  if (!cleanName || !cleanUsername) {
    throw new Error('Name and username are required.')
  }

  if (newPin && !/^\d{4,6}$/.test(newPin)) {
    throw new Error('PIN must contain 4 to 6 digits.')
  }

  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    let result

    if (newPin) {
      const passwordHash = await bcrypt.hash(newPin, 12)

      result = await client.query(
        `UPDATE users
         SET full_name = $1,
             username = $2,
             password_hash = $3
         WHERE id = $4 AND role = 'cashier'`,
        [cleanName, cleanUsername, passwordHash, id]
      )
    } else {
      result = await client.query(
        `UPDATE users
         SET full_name = $1,
             username = $2
         WHERE id = $3 AND role = 'cashier'`,
        [cleanName, cleanUsername, id]
      )
    }

    if (result.rowCount === 0) {
      throw new Error('Cashier not found.')
    }

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

// 4. Activate or deactivate cashier
export async function toggleCashier(id: string): Promise<boolean> {
  const result = await pool.query(
    `UPDATE users
     SET is_active = NOT is_active
     WHERE id = $1 AND role = 'cashier'
     RETURNING is_active`,
    [id]
  )

  if (result.rowCount === 0) {
    throw new Error('Cashier not found.')
  }

  return result.rows[0].is_active
}
