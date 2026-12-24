import { pool } from './database'
import type { Pool, PoolClient } from 'pg'

export type CashCurrency = 'USD' | 'LBP'
export type CashDirection = 'IN' | 'OUT'

export interface DrawerBalance {
  drawerId: string
  name: string
  status: 'open' | 'closed'
  openingUsd: number
  openingLbp: number
  expectedUsd: number
  expectedLbp: number
  openedAt: string
}

export interface DrawerResult {
  success: boolean
  message: string
  drawer?: DrawerBalance
}

function validAmount(value: number): boolean {
  return Number.isFinite(value) && value >= 0
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

export interface CombinedDrawerBalance {
  drawerId: string
  exchangeRate: number
  availableUsd: number
  availableLbp: number
  totalAvailableLbp: number
}

export async function getCombinedDrawerBalance(
  client: Pool | PoolClient,
  drawerId: string
): Promise<CombinedDrawerBalance> {
  const result = await client.query(
    `SELECT
       d.id,
       d.opening_usd,
       d.opening_lbp,
       d.exchange_rate_lbp_per_usd,

       COALESCE(
         SUM(
           CASE
             WHEN m.currency = 'USD' AND m.direction = 'IN'
               THEN m.amount
             WHEN m.currency = 'USD' AND m.direction = 'OUT'
               THEN -m.amount
             ELSE 0
           END
         ), 0
       ) AS net_usd,

       COALESCE(
         SUM(
           CASE
             WHEN m.currency = 'LBP' AND m.direction = 'IN'
               THEN m.amount
             WHEN m.currency = 'LBP' AND m.direction = 'OUT'
               THEN -m.amount
             ELSE 0
           END
         ), 0
       ) AS net_lbp

     FROM cash_drawers d
LEFT JOIN (
    SELECT
        drawer_id,
        currency,
        direction,
        amount
    FROM cash_movements

    UNION ALL

    SELECT
        acm.drawer_id,
        acm.currency,
        acm.direction,
        acm.total_amount AS amount
    FROM archived_cash_movements acm
    JOIN data_cleanup_runs dcr
        ON dcr.id = acm.cleanup_run_id
    WHERE dcr.status = 'completed'
) m ON m.drawer_id = d.id
      WHERE d.id = $1
     GROUP BY d.id`,
    [drawerId]
  )

  if (result.rowCount === 0) {
    throw new Error('Cash drawer not found.')
  }

  const row = result.rows[0]
  const exchangeRate = Number(row.exchange_rate_lbp_per_usd)

  if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
    throw new Error('The original drawer exchange rate is unavailable.')
  }

  const availableUsd = roundMoney(Number(row.opening_usd) + Number(row.net_usd))

  const availableLbp = roundMoney(Number(row.opening_lbp) + Number(row.net_lbp))

  const totalAvailableLbp = roundMoney(availableUsd * exchangeRate + availableLbp)

  return {
    drawerId: String(row.id),
    exchangeRate,
    availableUsd,
    availableLbp,
    totalAvailableLbp
  }
}

async function getDrawerBalance(
  client: Pool | PoolClient,
  drawerId: string
): Promise<DrawerBalance | null> {
  const result = await client.query(
    `SELECT
       d.id,
       d.name,
       d.status,
       d.opening_usd,
       d.opening_lbp,
       d.opened_at,

       d.opening_usd
         + COALESCE(SUM(
             CASE
               WHEN m.currency = 'USD' AND m.direction = 'IN'
               THEN m.amount
               WHEN m.currency = 'USD' AND m.direction = 'OUT'
               THEN -m.amount
               ELSE 0
             END
           ), 0) AS expected_usd,

       d.opening_lbp
         + COALESCE(SUM(
             CASE
               WHEN m.currency = 'LBP' AND m.direction = 'IN'
               THEN m.amount
               WHEN m.currency = 'LBP' AND m.direction = 'OUT'
               THEN -m.amount
               ELSE 0
             END
           ), 0) AS expected_lbp

     FROM cash_drawers d
LEFT JOIN (
    SELECT
        drawer_id,
        currency,
        direction,
        amount
    FROM cash_movements

    UNION ALL

    SELECT
        acm.drawer_id,
        acm.currency,
        acm.direction,
        acm.total_amount AS amount
    FROM archived_cash_movements acm
    JOIN data_cleanup_runs dcr
        ON dcr.id = acm.cleanup_run_id
    WHERE dcr.status = 'completed'
) m ON m.drawer_id = d.id
      WHERE d.id = $1
     GROUP BY d.id`,
    [drawerId]
  )

  if (result.rows.length === 0) return null

  const row = result.rows[0]

  return {
    drawerId: String(row.id),
    name: row.name,
    status: row.status,
    openingUsd: Number(row.opening_usd),
    openingLbp: Number(row.opening_lbp),
    expectedUsd: roundMoney(Number(row.expected_usd)),
    expectedLbp: roundMoney(Number(row.expected_lbp)),
    openedAt: new Date(row.opened_at).toISOString()
  }
}

// Open the shared cash drawer
export async function openCashDrawer(
  adminId: string,
  openingUsd: number,
  openingLbp: number
): Promise<DrawerResult> {
  if (!validAmount(openingUsd) || !validAmount(openingLbp)) {
    return { success: false, message: 'Invalid opening cash amounts.' }
  }

  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const admin = await client.query(
      `SELECT id FROM users
       WHERE id = $1 AND role = 'admin' AND is_active = TRUE`,
      [adminId]
    )

    if (admin.rowCount === 0) {
      throw new Error('Only an active Admin can open the cash drawer.')
    }

    const existing = await client.query(
      `SELECT id FROM cash_drawers
       WHERE status = 'open'
       LIMIT 1
       FOR UPDATE`
    )

    if (existing.rowCount && existing.rowCount > 0) {
      throw new Error('The shared cash drawer is already open.')
    }

    // Retrieve the exchange rate configured in Settings.
    const settingsResult = await client.query(
      `SELECT exchange_rate_lbp_per_usd
        FROM store_settings
        WHERE id = 1
        FOR UPDATE`
    )

    const exchangeRate = Number(settingsResult.rows[0]?.exchange_rate_lbp_per_usd)

    if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
      throw new Error('Please configure a valid exchange rate in Settings.')
    }

    const result = await client.query(
      `INSERT INTO cash_drawers (
    name,
    opening_usd,
    opening_lbp,
    opened_by,
    exchange_rate_lbp_per_usd
  )
  VALUES ('Main Cash Drawer', $1, $2, $3, $4)
  RETURNING id`,
      [roundMoney(openingUsd), roundMoney(openingLbp), adminId, exchangeRate]
    )

    const drawer = await getDrawerBalance(client, String(result.rows[0].id))

    await client.query('COMMIT')

    return {
      success: true,
      message: 'Shared cash drawer opened successfully.',
      drawer: drawer || undefined
    }
  } catch (error) {
    await client.query('ROLLBACK')

    console.error('Open cash drawer error:', error)

    return {
      success: false,
      message: error instanceof Error ? error.message : 'Could not open the cash drawer.'
    }
  } finally {
    client.release()
  }
}

// Retrieve the current shared drawer
export async function getCurrentCashDrawer(): Promise<DrawerResult> {
  try {
    const result = await pool.query(
      `SELECT id
       FROM cash_drawers
       WHERE status = 'open'
       LIMIT 1`
    )

    if (result.rows.length === 0) {
      return {
        success: true,
        message: 'No cash drawer is currently open.'
      }
    }

    const drawer = await getDrawerBalance(pool, String(result.rows[0].id))

    return {
      success: true,
      message: 'Cash drawer retrieved successfully.',
      drawer: drawer || undefined
    }
  } catch (error) {
    console.error('Get cash drawer error:', error)

    return {
      success: false,
      message: 'Could not retrieve the cash drawer.'
    }
  }
}

// Add cash or withdraw cash manually
export async function recordCashMovement(
  adminId: string,
  movementType: 'cash_in' | 'cash_out',
  currency: CashCurrency,
  amount: number,
  reason: string
): Promise<DrawerResult> {
  if (!['cash_in', 'cash_out'].includes(movementType)) {
    return { success: false, message: 'Invalid cash movement type.' }
  }

  if (!['USD', 'LBP'].includes(currency)) {
    return { success: false, message: 'Invalid currency.' }
  }

  if (!Number.isFinite(amount) || amount <= 0) {
    return { success: false, message: 'Amount must be greater than zero.' }
  }

  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const admin = await client.query(
      `SELECT id FROM users
       WHERE id = $1 AND role = 'admin' AND is_active = TRUE`,
      [adminId]
    )

    if (admin.rowCount === 0) {
      throw new Error('Only an active Admin can record manual cash movements.')
    }

    const drawerResult = await client.query(
      `SELECT id, exchange_rate_lbp_per_usd
          FROM cash_drawers
          WHERE status = 'open'
          LIMIT 1
          FOR UPDATE`
    )

    if (drawerResult.rowCount === 0) {
      throw new Error('Open the shared cash drawer first.')
    }

    const drawerId = String(drawerResult.rows[0].id)

    const direction: CashDirection = movementType === 'cash_in' ? 'IN' : 'OUT'

    if (direction === 'OUT') {
      const balance = await getCombinedDrawerBalance(client, drawerId)

      const withdrawalValueLbp = currency === 'USD' ? amount * balance.exchangeRate : amount

      if (withdrawalValueLbp > balance.totalAvailableLbp) {
        throw new Error('Withdrawal exceeds the combined expected drawer balance.')
      }
    }

    await client.query(
      `INSERT INTO cash_movements (
        drawer_id,
        user_id,
        movement_type,
        currency,
        direction,
        amount,
        reason
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        drawerId,
        adminId,
        movementType,
        currency,
        direction,
        roundMoney(amount),
        reason.trim() || null
      ]
    )

    const drawer = await getDrawerBalance(client, drawerId)

    await client.query('COMMIT')

    return {
      success: true,
      message:
        movementType === 'cash_in' ? 'Cash added successfully.' : 'Cash withdrawn successfully.',
      drawer: drawer || undefined
    }
  } catch (error) {
    await client.query('ROLLBACK')

    console.error('Cash movement error:', error)

    return {
      success: false,
      message: error instanceof Error ? error.message : 'Could not record cash movement.'
    }
  } finally {
    client.release()
  }
}

// Close the shared drawer and reconcile actual cash
export async function closeCashDrawer(
  adminId: string,
  actualUsd: number,
  actualLbp: number
): Promise<{
  success: boolean
  message: string
  expectedUsd?: number
  expectedLbp?: number
  actualUsd?: number
  actualLbp?: number
  differenceUsd?: number
  differenceLbp?: number
  exchangeRate?: number
  expectedTotalLbp?: number
  expectedTotalUsd?: number
  actualTotalLbp?: number
  actualTotalUsd?: number
  differenceTotalLbp?: number
  differenceTotalUsd?: number
}> {
  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const admin = await client.query(
      `SELECT id FROM users
       WHERE id = $1 AND role = 'admin' AND is_active = TRUE`,
      [adminId]
    )

    if (admin.rowCount === 0) {
      throw new Error('Only an active Admin can close the cash drawer.')
    }

    const drawerResult = await client.query(
      `SELECT id, exchange_rate_lbp_per_usd
        FROM cash_drawers
        WHERE status = 'open'
        LIMIT 1
        FOR UPDATE`
    )

    const drawerId = String(drawerResult.rows[0].id)

    const drawer = await getDrawerBalance(client, drawerId)

    if (!drawer) {
      throw new Error('Could not retrieve drawer balances.')
    }

    const exchangeRate = Number(drawerResult.rows[0].exchange_rate_lbp_per_usd)

    if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
      throw new Error('The original drawer exchange rate is unavailable.')
    }

    if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
      throw new Error('Please configure a valid exchange rate in Settings.')
    }

    const countedUsd = roundMoney(actualUsd)
    const countedLbp = roundMoney(actualLbp)

    // Combine expected physical USD and LBP into LBP.
    const expectedTotalLbp = roundMoney(drawer.expectedUsd * exchangeRate + drawer.expectedLbp)

    // Combine actual physical USD and LBP into LBP.
    const actualTotalLbp = roundMoney(countedUsd * exchangeRate + countedLbp)

    // Calculate the combined difference.
    const differenceTotalLbp = roundMoney(actualTotalLbp - expectedTotalLbp)

    // USD equivalents are for display only.
    const expectedTotalUsd = roundMoney(expectedTotalLbp / exchangeRate)
    const actualTotalUsd = roundMoney(actualTotalLbp / exchangeRate)
    const differenceTotalUsd = roundMoney(differenceTotalLbp / exchangeRate)
    // Preserve the original physical currency differences.
    const differenceUsd = roundMoney(countedUsd - drawer.expectedUsd)
    const differenceLbp = roundMoney(countedLbp - drawer.expectedLbp)

    await client.query(
      `UPDATE cash_drawers
       SET status = 'closed',
           closing_usd = $1,
           closing_lbp = $2,
           closed_by = $3,
           closed_at = NOW()
       WHERE id = $4`,
      [countedUsd, countedLbp, adminId, drawerId]
    )

    await client.query('COMMIT')
    return {
      success: true,
      message: 'Cash drawer closed and reconciled successfully.',

      // Original physical currency amounts
      expectedUsd: drawer.expectedUsd,
      expectedLbp: drawer.expectedLbp,
      actualUsd: countedUsd,
      actualLbp: countedLbp,
      differenceUsd,
      differenceLbp,

      // Combined reconciliation
      exchangeRate,
      expectedTotalLbp,
      expectedTotalUsd,
      actualTotalLbp,
      actualTotalUsd,
      differenceTotalLbp,
      differenceTotalUsd
    }
  } catch (error) {
    await client.query('ROLLBACK')

    console.error('Close cash drawer error:', error)

    return {
      success: false,
      message: error instanceof Error ? error.message : 'Could not close the cash drawer.'
    }
  } finally {
    client.release()
  }
}

export interface ManualCashMovement {
  id: string
  movementType: 'cash_in' | 'cash_out'
  currency: 'USD' | 'LBP'
  amount: number
  reason: string | null
  createdAt: string
}

export async function getManualCashMovementsByDate(date: string): Promise<ManualCashMovement[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Invalid movement date.')
  }

  const result = await pool.query(
    `SELECT
       id,
       movement_type,
       currency,
       amount,
       reason,
       created_at
     FROM cash_movements
     WHERE movement_type IN ('cash_in', 'cash_out')
       AND (created_at AT TIME ZONE 'Asia/Beirut')::date = $1::date
     ORDER BY created_at DESC`,
    [date]
  )

  return result.rows.map((row) => ({
    id: String(row.id),
    movementType: row.movement_type,
    currency: row.currency,
    amount: Number(row.amount),
    reason: row.reason,
    createdAt: new Date(row.created_at).toISOString()
  }))
}

export interface DetailedCashMovement {
  id: string
  movementType: string
  currency: 'USD' | 'LBP'
  direction: 'IN' | 'OUT'
  amount: number
  reason: string | null
  createdAt: string
  saleNumber: number | null
  userName: string
}

export async function getDetailedCashMovementsByDate(
  fromDate: string,
  toDate: string
): Promise<DetailedCashMovement[]> {
  const validDate = /^\d{4}-\d{2}-\d{2}$/

  if (!validDate.test(fromDate) || !validDate.test(toDate)) {
    throw new Error('Invalid transaction date range.')
  }

  if (fromDate > toDate) {
    throw new Error('The start date cannot be after the end date.')
  }

  const result = await pool.query(
    `SELECT
       m.id,
       m.movement_type,
       m.currency,
       m.direction,
       m.amount,
       m.reason,
       m.created_at,
       s.sale_number,
       u.full_name AS user_name
     FROM cash_movements m
     LEFT JOIN sales s ON s.id = m.sale_id
     LEFT JOIN users u ON u.id = m.user_id
     WHERE (m.created_at AT TIME ZONE 'Asia/Beirut') >= $1::date
       AND (m.created_at AT TIME ZONE 'Asia/Beirut') < ($2::date + INTERVAL '1 day')
       AND (
         m.sale_id IS NOT NULL
         OR m.movement_type = 'change_returned'
       )
     ORDER BY m.created_at DESC, m.id DESC`,
    [fromDate, toDate]
  )

  return result.rows.map((row) => ({
    id: String(row.id),
    movementType: row.movement_type,
    currency: row.currency,
    direction: row.direction,
    amount: Number(row.amount),
    reason: row.reason,
    createdAt: new Date(row.created_at).toISOString(),
    saleNumber: row.sale_number === null ? null : Number(row.sale_number),
    userName: row.user_name || 'Unknown'
  }))
}

export interface CashDrawerSessionHistory {
  id: string
  name: string
  status: 'open' | 'closed'
  openedAt: string
  closedAt: string | null
  openingUsd: number
  openingLbp: number
  expectedUsd: number
  expectedLbp: number
  actualUsd: number | null
  actualLbp: number | null
  differenceUsd: number | null
  differenceLbp: number | null
  exchangeRate: number
  expectedTotalLbp: number
  actualTotalLbp: number | null
  differenceTotalLbp: number | null
}

export async function getCashDrawerSessionsByDate(
  date: string
): Promise<CashDrawerSessionHistory[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Invalid drawer session date.')
  }

  const result = await pool.query(
    `SELECT
       d.id,
       d.name,
       d.status,
       d.opened_at,
       d.closed_at,
       d.opening_usd,
       d.opening_lbp,
       d.closing_usd,
       d.closing_lbp,
       d.exchange_rate_lbp_per_usd,

       d.opening_usd + COALESCE(
         SUM(
           CASE
             WHEN m.currency = 'USD' AND m.direction = 'IN'
               THEN m.amount
             WHEN m.currency = 'USD' AND m.direction = 'OUT'
               THEN -m.amount
             ELSE 0
           END
         ), 0
       ) AS expected_usd,

       d.opening_lbp + COALESCE(
         SUM(
           CASE
             WHEN m.currency = 'LBP' AND m.direction = 'IN'
               THEN m.amount
             WHEN m.currency = 'LBP' AND m.direction = 'OUT'
               THEN -m.amount
             ELSE 0
           END
         ), 0
       ) AS expected_lbp

     FROM cash_drawers d
LEFT JOIN (
    SELECT
        drawer_id,
        currency,
        direction,
        amount
    FROM cash_movements

    UNION ALL

    SELECT
        acm.drawer_id,
        acm.currency,
        acm.direction,
        acm.total_amount AS amount
    FROM archived_cash_movements acm
    JOIN data_cleanup_runs dcr
        ON dcr.id = acm.cleanup_run_id
    WHERE dcr.status = 'completed'
) m ON m.drawer_id = d.id

     WHERE (d.opened_at AT TIME ZONE 'Asia/Beirut')::date = $1::date

     GROUP BY d.id
     ORDER BY d.opened_at DESC`,
    [date]
  )

  return result.rows.map((row) => {
    const openingUsd = Number(row.opening_usd)
    const openingLbp = Number(row.opening_lbp)
    const expectedUsd = roundMoney(Number(row.expected_usd))
    const expectedLbp = roundMoney(Number(row.expected_lbp))
    const exchangeRate = Number(row.exchange_rate_lbp_per_usd)

    const isClosed = row.status === 'closed'

    const actualUsd = isClosed ? Number(row.closing_usd) : null
    const actualLbp = isClosed ? Number(row.closing_lbp) : null

    const expectedTotalLbp = roundMoney(expectedUsd * exchangeRate + expectedLbp)

    const actualTotalLbp =
      isClosed && actualUsd !== null && actualLbp !== null
        ? roundMoney(actualUsd * exchangeRate + actualLbp)
        : null

    return {
      id: String(row.id),
      name: row.name,
      status: row.status,
      openedAt: new Date(row.opened_at).toISOString(),
      closedAt: row.closed_at ? new Date(row.closed_at).toISOString() : null,

      openingUsd,
      openingLbp,
      expectedUsd,
      expectedLbp,

      actualUsd,
      actualLbp,

      differenceUsd: isClosed ? roundMoney(actualUsd! - expectedUsd) : null,

      differenceLbp: isClosed ? roundMoney(actualLbp! - expectedLbp) : null,

      exchangeRate,
      expectedTotalLbp,
      actualTotalLbp,

      differenceTotalLbp:
        actualTotalLbp !== null ? roundMoney(actualTotalLbp - expectedTotalLbp) : null
    }
  })
}

export async function updateCashDrawerSession(
  adminId: string,
  drawerId: string,
  openingUsd: number,
  openingLbp: number,
  actualUsd: number | null,
  actualLbp: number | null
): Promise<{ success: boolean; message: string }> {
  if (!validAmount(openingUsd) || !validAmount(openingLbp)) {
    return {
      success: false,
      message: 'Invalid opening cash amounts.'
    }
  }

  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const admin = await client.query(
      `SELECT id FROM users
       WHERE id = $1 AND role = 'admin' AND is_active = TRUE`,
      [adminId]
    )

    if (admin.rowCount === 0) {
      throw new Error('Only an active Admin can edit drawer sessions.')
    }

    const sessionResult = await client.query(
      `SELECT id, status
       FROM cash_drawers
       WHERE id = $1
       FOR UPDATE`,
      [drawerId]
    )

    if (sessionResult.rowCount === 0) {
      throw new Error('Cash drawer session not found.')
    }

    const status = sessionResult.rows[0].status

    if (status === 'closed') {
      if (
        actualUsd === null ||
        actualLbp === null ||
        !validAmount(actualUsd) ||
        !validAmount(actualLbp)
      ) {
        throw new Error('Valid closing cash amounts are required.')
      }
    }

    await client.query(
      `UPDATE cash_drawers
       SET opening_usd = $1,
           opening_lbp = $2,
        closing_usd = CASE
          WHEN status = 'closed' THEN $3::NUMERIC
          ELSE NULL
      END,
        closing_lbp = CASE
          WHEN status = 'closed' THEN $4::NUMERIC
          ELSE NULL
      END
       WHERE id = $5`,
      [
        roundMoney(openingUsd),
        roundMoney(openingLbp),
        actualUsd === null ? null : roundMoney(actualUsd),
        actualLbp === null ? null : roundMoney(actualLbp),
        drawerId
      ]
    )

    await client.query('COMMIT')

    return {
      success: true,
      message: 'Cash drawer session updated successfully.'
    }
  } catch (error) {
    await client.query('ROLLBACK')

    console.error('Update cash drawer session error:', error)

    return {
      success: false,
      message: error instanceof Error ? error.message : 'Could not update cash drawer session.'
    }
  } finally {
    client.release()
  }
}
