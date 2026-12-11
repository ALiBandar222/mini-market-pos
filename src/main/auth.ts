import bcrypt from 'bcryptjs'
import { pool } from './database'

export async function hasAdmin(): Promise<boolean> {
  const result = await pool.query("SELECT id FROM users WHERE role = 'admin' LIMIT 1")

  return result.rowCount !== null && result.rowCount > 0
}

export async function createInitialAdmin(
  fullName: string,
  username: string,
  password: string
): Promise<{ success: boolean; message: string }> {
  const client = await pool.connect()

  try {
    const cleanName = fullName.trim()
    const cleanUsername = username.trim()

    if (!cleanName || !cleanUsername || !password) {
      return { success: false, message: 'All fields are required.' }
    }

    if (password.length < 8) {
      return {
        success: false,
        message: 'Password must contain at least 8 characters.'
      }
    }

    await client.query('BEGIN')

    // Prevent two first-admin registrations at the same time.
    await client.query('SELECT pg_advisory_xact_lock($1)', [741852963])

    const existingAdmin = await client.query("SELECT id FROM users WHERE role = 'admin' LIMIT 1")

    if (existingAdmin.rowCount && existingAdmin.rowCount > 0) {
      await client.query('ROLLBACK')
      return {
        success: false,
        message: 'An Admin account already exists.'
      }
    }

    const passwordHash = await bcrypt.hash(password, 12)

    await client.query(
      `INSERT INTO users
       (full_name, username, password_hash, role)
       VALUES ($1, $2, $3, 'admin')`,
      [cleanName, cleanUsername, passwordHash]
    )

    await client.query('COMMIT')

    return {
      success: true,
      message: 'Admin account created successfully!'
    }
  } catch (error) {
    await client.query('ROLLBACK')

    console.error('Admin registration error:', error)

    return {
      success: false,
      message: 'Could not create Admin account. Check the username and try again.'
    }
  } finally {
    client.release()
  }
}

export async function loginAdmin(
  username: string,
  password: string
): Promise<{
  success: boolean
  message: string
  user?: {
    id: string
    fullName: string
    username: string
    role: string
  }
}> {
  try {
    const result = await pool.query(
      `SELECT id, full_name, username, password_hash, role
       FROM users
       WHERE LOWER(username) = LOWER($1)
       AND role = 'admin'
       AND is_active = TRUE
       LIMIT 1`,
      [username.trim()]
    )

    if (result.rows.length === 0) {
      return {
        success: false,
        message: 'Invalid username or password.'
      }
    }

    const admin = result.rows[0]

    const passwordMatches = await bcrypt.compare(password, admin.password_hash)

    if (!passwordMatches) {
      return {
        success: false,
        message: 'Invalid username or password.'
      }
    }

    return {
      success: true,
      message: 'Login successful.',
      user: {
        id: String(admin.id),
        fullName: admin.full_name,
        username: admin.username,
        role: admin.role
      }
    }
  } catch (error) {
    console.error('Admin login error:', error)

    return {
      success: false,
      message: 'Unable to complete login. Please try again.'
    }
  }
}

export async function loginCashier(
  fullName: string,
  pin: string
): Promise<{
  success: boolean
  message: string
  user?: {
    id: string
    fullName: string
    username: string
    role: string
  }
}> {
  try {
    const cleanName = fullName.trim()

    if (!cleanName || !/^\d{4,6}$/.test(pin)) {
      return {
        success: false,
        message: 'Invalid cashier name or PIN.'
      }
    }

    const result = await pool.query(
      `SELECT id, full_name, username, password_hash, role
       FROM users
       WHERE LOWER(TRIM(full_name)) = LOWER(TRIM($1))
       AND role = 'cashier'
       AND is_active = TRUE`,
      [cleanName]
    )

    if (result.rows.length === 0) {
      return {
        success: false,
        message: 'Invalid cashier name or PIN.'
      }
    }

    if (result.rows.length > 1) {
      return {
        success: false,
        message: 'Multiple active cashiers have this name. Contact the Admin.'
      }
    }

    const cashier = result.rows[0]

    const pinMatches = await bcrypt.compare(pin, cashier.password_hash)

    if (!pinMatches) {
      return {
        success: false,
        message: 'Invalid cashier name or PIN.'
      }
    }

    return {
      success: true,
      message: 'Login successful.',
      user: {
        id: String(cashier.id),
        fullName: cashier.full_name,
        username: cashier.username,
        role: cashier.role
      }
    }
  } catch (error) {
    console.error('Cashier login error:', error)

    return {
      success: false,
      message: 'Unable to complete login. Please try again.'
    }
  }
}
