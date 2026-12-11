
import { pool } from './database'

export async function getStoreSettings() {
  const result = await pool.query(`
    SELECT exchange_rate_lbp_per_usd, updated_at
    FROM store_settings
    WHERE id = 1
  `)

  return result.rows[0] || null
}


export async function updateExchangeRate(rate: number): Promise<void> {
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error('Exchange rate must be greater than zero.')
  }

  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    // Lock the Settings row while checking and updating the rate.
    await client.query(
      `SELECT id
       FROM store_settings
       WHERE id = 1
       FOR UPDATE`
    )

    // Prevent exchange-rate changes while a drawer is open.
    const openDrawer = await client.query(
      `SELECT id
       FROM cash_drawers
       WHERE status = 'open'
       LIMIT 1`
    )

    if (openDrawer.rowCount && openDrawer.rowCount > 0) {
      throw new Error(
        'Close the shared cash drawer before changing the exchange rate.'
      )
    }

    const result = await client.query(
      `UPDATE store_settings
       SET exchange_rate_lbp_per_usd = $1,
           updated_at = NOW()
       WHERE id = 1`,
      [rate]
    )

    if (result.rowCount === 0) {
      throw new Error('Store settings were not found.')
    }

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

