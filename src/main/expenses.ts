import { pool } from './database'
import { getCombinedDrawerBalance } from './cashDrawer'
export type ExpenseCurrency = 'USD' | 'LBP'
export type ExpensePaymentSource = 'drawer' | 'external'

export interface Expense {
  id: string
  description: string
  category: string
  amount: number
  currency: ExpenseCurrency
  exchangeRateLbpPerUsd: number | null
  paymentSource: ExpensePaymentSource
  expenseDate: string
  notes: string | null
  drawerId: string | null
  createdBy: string
  createdByName: string
  createdAt: string
}

export interface ExpenseInput {
  description: string
  category: string
  amount: number
  currency: ExpenseCurrency
  paymentSource: ExpensePaymentSource
  expenseDate: string
  notes?: string
  reason?: string
}

export interface ExpenseAuditEntry {
  id: string
  expenseId: string
  adminId: string
  actionType: 'created' | 'updated' | 'voided'
  reason: string | null
  oldData: unknown
  newData: unknown
  createdAt: string
}

export interface ExpenseFilters {
  startDate?: string
  endDate?: string
  category?: string
  currency?: ExpenseCurrency
}

export interface ExpenseResult {
  success: boolean
  message: string
  expense?: Expense
}

function mapExpense(row: Record<string, any>): Expense {
  return {
    id: String(row.id),
    description: row.description,
    category: row.category,
    amount: Number(row.amount),
    currency: row.currency,
    exchangeRateLbpPerUsd:
      row.exchange_rate_lbp_per_usd == null ? null : Number(row.exchange_rate_lbp_per_usd),
    paymentSource: row.payment_source,
    expenseDate:
      row.expense_date instanceof Date
        ? [
            row.expense_date.getFullYear(),
            String(row.expense_date.getMonth() + 1).padStart(2, '0'),
            String(row.expense_date.getDate()).padStart(2, '0')
          ].join('-')
        : String(row.expense_date).slice(0, 10),
    notes: row.notes,
    drawerId: row.drawer_id ? String(row.drawer_id) : null,
    createdBy: String(row.created_by),
    createdByName: row.created_by_name,
    createdAt: new Date(row.created_at).toISOString()
  }
}

export async function getExpenses(filters: ExpenseFilters = {}): Promise<Expense[]> {
  const result = await pool.query(
    `SELECT
       e.*,
       u.full_name AS created_by_name
     FROM expenses e
     JOIN users u ON u.id = e.created_by
     WHERE ($1::date IS NULL OR e.expense_date >= $1::date)
       AND ($2::date IS NULL OR e.expense_date <= $2::date)
       AND ($3::text IS NULL OR e.category = $3)
       AND ($4::text IS NULL OR e.currency = $4)
       AND e.is_voided = FALSE
       AND e.is_voided = FALSE
     ORDER BY e.expense_date DESC, e.id DESC`,
    [
      filters.startDate || null,
      filters.endDate || null,
      filters.category || null,
      filters.currency || null
    ]
  )

  return result.rows.map(mapExpense)
}

export async function addExpense(adminId: string, data: ExpenseInput): Promise<ExpenseResult> {
  const description = data.description?.trim()
  const category = data.category?.trim()
  const amount = Number(data.amount)

  if (!description || description.length > 200) {
    return {
      success: false,
      message: 'Enter a valid expense description.'
    }
  }

  if (!category || category.length > 50) {
    return {
      success: false,
      message: 'Select a valid expense category.'
    }
  }

  if (!Number.isFinite(amount) || amount <= 0) {
    return {
      success: false,
      message: 'Expense amount must be greater than zero.'
    }
  }

  if (!['USD', 'LBP'].includes(data.currency)) {
    return {
      success: false,
      message: 'Invalid expense currency.'
    }
  }

  if (!['drawer', 'external'].includes(data.paymentSource)) {
    return {
      success: false,
      message: 'Invalid payment source.'
    }
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.expenseDate)) {
    return {
      success: false,
      message: 'Invalid expense date.'
    }
  }

  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const adminResult = await client.query(
      `SELECT id
       FROM users
       WHERE id = $1
         AND role = 'admin'
         AND is_active = TRUE`,
      [adminId]
    )

    if (adminResult.rowCount === 0) {
      throw new Error('Only an active Admin can add expenses.')
    }

    let exchangeRateLbpPerUsd: number | null = null

    let drawerId: string | null = null
    let cashMovementId: string | null = null

    if (data.paymentSource === 'drawer') {
      const drawerResult = await client.query(
        `SELECT id, exchange_rate_lbp_per_usd
     FROM cash_drawers
     WHERE status = 'open'
     LIMIT 1
     FOR UPDATE`
      )

      if (drawerResult.rowCount === 0) {
        throw new Error('Open the shared cash drawer before recording a drawer expense.')
      }

      drawerId = String(drawerResult.rows[0].id)

      const drawerBalance = await getCombinedDrawerBalance(client, drawerId)

      // Use the original exchange rate saved with this drawer.
      exchangeRateLbpPerUsd = drawerBalance.exchangeRate

      // Validate the expense against the combined drawer value.
      const expenseValueLbp =
        Math.round(
          ((data.currency === 'USD' ? amount * drawerBalance.exchangeRate : amount) +
            Number.EPSILON) *
            100
        ) / 100

      if (expenseValueLbp > drawerBalance.totalAvailableLbp) {
        throw new Error('Insufficient combined cash value in the shared drawer.')
      }
    } else if (data.currency === 'USD') {
      // External USD expenses use the current Settings rate.
      const rateResult = await client.query(
        `SELECT exchange_rate_lbp_per_usd
     FROM store_settings
     WHERE id = 1`
      )

      if (rateResult.rowCount === 0) {
        throw new Error('Store exchange rate was not found.')
      }

      exchangeRateLbpPerUsd = Number(rateResult.rows[0].exchange_rate_lbp_per_usd)

      if (!Number.isFinite(exchangeRateLbpPerUsd) || exchangeRateLbpPerUsd <= 0) {
        throw new Error('Invalid store exchange rate.')
      }
    }

    const expenseResult = await client.query(
      `INSERT INTO expenses (
     description,
     category,
     amount,
     currency,
     exchange_rate_lbp_per_usd,
     payment_source,
     expense_date,
     notes,
     drawer_id,
     created_by
   )
   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
   RETURNING *`,
      [
        description,
        category,
        amount,
        data.currency,
        exchangeRateLbpPerUsd,
        data.paymentSource,
        data.expenseDate,
        data.notes?.trim() || null,
        drawerId,
        adminId
      ]
    )

    const expense = expenseResult.rows[0]

    if (drawerId) {
      const movementResult = await client.query(
        `INSERT INTO cash_movements (
           drawer_id,
           user_id,
           movement_type,
           currency,
           direction,
           amount,
           reason
         )
         VALUES ($1, $2, 'cash_out', $3, 'OUT', $4, $5)
         RETURNING id`,
        [drawerId, adminId, data.currency, amount, `Expense #${expense.id}: ${description}`]
      )

      cashMovementId = String(movementResult.rows[0].id)

      await client.query(
        `UPDATE expenses
         SET cash_movement_id = $1
         WHERE id = $2`,
        [cashMovementId, expense.id]
      )
    }

    await client.query('COMMIT')

    const saved = await pool.query(
      `SELECT e.*, u.full_name AS created_by_name
       FROM expenses e
       JOIN users u ON u.id = e.created_by
       WHERE e.id = $1`,
      [expense.id]
    )

    return {
      success: true,
      message: 'Expense recorded successfully.',
      expense: mapExpense(saved.rows[0])
    }
  } catch (error) {
    await client.query('ROLLBACK')

    console.error('Add expense error:', error)

    return {
      success: false,
      message: error instanceof Error ? error.message : 'Could not record expense.'
    }
  } finally {
    client.release()
  }
}

// Validate expense data

function validateExpenseInput(data: ExpenseInput): string | null {
  if (!data.category?.trim() || data.category.trim().length > 50) {
    return 'Select a valid expense category.'
  }

  if (!Number.isFinite(Number(data.amount)) || Number(data.amount) <= 0) {
    return 'Expense amount must be greater than zero.'
  }

  if (!['USD', 'LBP'].includes(data.currency)) {
    return 'Invalid expense currency.'
  }

  if (!['drawer', 'external'].includes(data.paymentSource)) {
    return 'Invalid payment source.'
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.expenseDate)) {
    return 'Invalid expense date.'
  }
  return null
}

export async function updateExpense(
  adminId: string,
  expenseId: string,
  data: ExpenseInput
): Promise<ExpenseResult> {
  const validationError = validateExpenseInput(data)

  if (validationError) {
    return { success: false, message: validationError }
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
      throw new Error('Only an active Admin can edit expenses.')
    }

    const expenseResult = await client.query(
      `SELECT * FROM expenses
       WHERE id = $1 AND is_voided = FALSE
       FOR UPDATE`,
      [expenseId]
    )

    if (expenseResult.rowCount === 0) {
      throw new Error('Expense not found or already cancelled.')
    }

    const old = expenseResult.rows[0]
    let exchangeRateLbpPerUsd: number | null = null

    if (data.currency === 'USD') {
      if (old.currency === 'USD') {
        // Preserve the original historical rate.
        exchangeRateLbpPerUsd =
          old.exchange_rate_lbp_per_usd == null ? null : Number(old.exchange_rate_lbp_per_usd)
      } else {
        // Switching from LBP to USD: capture current Admin rate.
        const rateResult = await client.query(
          `SELECT exchange_rate_lbp_per_usd
       FROM store_settings
       WHERE id = 1`
        )

        if (rateResult.rowCount === 0) {
          throw new Error('Store exchange rate was not found.')
        }

        exchangeRateLbpPerUsd = Number(rateResult.rows[0].exchange_rate_lbp_per_usd)

        if (!Number.isFinite(exchangeRateLbpPerUsd) || exchangeRateLbpPerUsd <= 0) {
          throw new Error('Invalid store exchange rate.')
        }
      }
    }
    let newDrawerId: string | null = null
    let newMovementId: string | null = null

    // Reverse the original drawer payment, if applicable.
    if (old.payment_source === 'drawer') {
      const oldDrawer = await client.query(
        `SELECT id FROM cash_drawers
         WHERE id = $1 AND status = 'open'
         FOR UPDATE`,
        [old.drawer_id]
      )

      if (oldDrawer.rowCount === 0) {
        throw new Error(
          'This expense belongs to a closed drawer. Its financial details cannot be changed.'
        )
      }

      await client.query(
        `INSERT INTO cash_movements (
           drawer_id, user_id, movement_type,
           currency, direction, amount, reason
         )
         VALUES ($1, $2, 'cash_in', $3, 'IN', $4, $5)`,
        [
          old.drawer_id,
          adminId,
          old.currency,
          old.amount,
          `Reversal of Expense #${expenseId}: ${old.description}`
        ]
      )
    }

    // Record the corrected payment in the current open drawer.
    if (data.paymentSource === 'drawer') {
      const drawerResult = await client.query(
        `SELECT id
         FROM cash_drawers
         WHERE status = 'open'
         LIMIT 1
         FOR UPDATE`
      )

      if (drawerResult.rowCount === 0) {
        throw new Error('Open the shared cash drawer first.')
      }

      newDrawerId = String(drawerResult.rows[0].id)

      // Calculate the combined available drawer balance.
      const drawerBalance = await getCombinedDrawerBalance(client, newDrawerId)

      // Preserve the original session rate for USD drawer expenses.
      if (data.currency === 'USD') {
        exchangeRateLbpPerUsd = drawerBalance.exchangeRate
      }

      const expenseValueLbp =
        Math.round(
          ((data.currency === 'USD'
            ? Number(data.amount) * drawerBalance.exchangeRate
            : Number(data.amount)) +
            Number.EPSILON) *
            100
        ) / 100

      if (expenseValueLbp > drawerBalance.totalAvailableLbp) {
        throw new Error('Insufficient combined cash value in the shared drawer.')
      }

      const movement = await client.query(
        `INSERT INTO cash_movements (
           drawer_id,
           user_id,
           movement_type,
           currency,
           direction,
           amount,
           reason
         )
         VALUES ($1, $2, 'cash_out', $3, 'OUT', $4, $5)
         RETURNING id`,
        [
          newDrawerId,
          adminId,
          data.currency,
          data.amount,
          `Expense #${expenseId}: ${data.description.trim()}`
        ]
      )

      newMovementId = String(movement.rows[0].id)
    }

    const newData = {
      description: data.description.trim(),
      category: data.category.trim(),
      amount: Number(data.amount),
      currency: data.currency,
      exchange_rate_lbp_per_usd: exchangeRateLbpPerUsd,
      payment_source: data.paymentSource,
      expense_date: data.expenseDate,
      notes: data.notes?.trim() || null,
      drawer_id: newDrawerId,
      cash_movement_id: newMovementId
    }

    await client.query(
      `UPDATE expenses
   SET description = $1,
       category = $2,
       amount = $3,
       currency = $4,
       exchange_rate_lbp_per_usd = $5,
       payment_source = $6,
       expense_date = $7,
       notes = $8,
       drawer_id = $9,
       cash_movement_id = $10,
       updated_at = NOW()
   WHERE id = $11`,
      [
        newData.description,
        newData.category,
        newData.amount,
        newData.currency,
        newData.exchange_rate_lbp_per_usd,
        newData.payment_source,
        newData.expense_date,
        newData.notes,
        newData.drawer_id,
        newData.cash_movement_id,
        expenseId
      ]
    )

    await client.query(
      `INSERT INTO expense_audit_logs (
         expense_id, admin_id, action_type,
         reason, old_data, new_data
       )
       VALUES ($1, $2, 'updated', $3, $4::jsonb, $5::jsonb)`,
      [
        expenseId,
        adminId,
        data.reason?.trim() || null,
        JSON.stringify(old),
        JSON.stringify(newData)
      ]
    )

    await client.query('COMMIT')

    const saved = await pool.query(
      `SELECT e.*, u.full_name AS created_by_name
       FROM expenses e
       JOIN users u ON u.id = e.created_by
       WHERE e.id = $1`,
      [expenseId]
    )

    return {
      success: true,
      message: 'Expense updated successfully.',
      expense: mapExpense(saved.rows[0])
    }
  } catch (error) {
    await client.query('ROLLBACK')
    console.error('Update expense error:', error)

    return {
      success: false,
      message: error instanceof Error ? error.message : 'Could not update expense.'
    }
  } finally {
    client.release()
  }
}

export async function voidExpense(
  adminId: string,
  expenseId: string,
  reason: string
): Promise<ExpenseResult> {
  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const admin = await client.query(
      `SELECT id FROM users
       WHERE id = $1 AND role = 'admin' AND is_active = TRUE`,
      [adminId]
    )

    if (admin.rowCount === 0) {
      throw new Error('Only an active Admin can cancel expenses.')
    }

    const result = await client.query(
      `SELECT * FROM expenses
       WHERE id = $1 AND is_voided = FALSE
       FOR UPDATE`,
      [expenseId]
    )

    if (result.rowCount === 0) {
      throw new Error('Expense not found or already cancelled.')
    }

    const expense = result.rows[0]

    if (expense.payment_source === 'drawer') {
      const drawer = await client.query(
        `SELECT id FROM cash_drawers
         WHERE id = $1 AND status = 'open'
         FOR UPDATE`,
        [expense.drawer_id]
      )

      if (drawer.rowCount === 0) {
        throw new Error(
          'This expense belongs to a closed drawer. It cannot be cancelled through this screen.'
        )
      }

      await client.query(
        `INSERT INTO cash_movements (
           drawer_id, user_id, movement_type,
           currency, direction, amount, reason
         )
         VALUES ($1, $2, 'cash_in', $3, 'IN', $4, $5)`,
        [
          expense.drawer_id,
          adminId,
          expense.currency,
          expense.amount,
          `Reversal of cancelled Expense #${expenseId}: ${expense.description}`
        ]
      )
    }

    await client.query(
      `UPDATE expenses
       SET is_voided = TRUE,
           voided_at = NOW(),
           voided_by = $1,
           updated_at = NOW()
       WHERE id = $2`,
      [adminId, expenseId]
    )

    await client.query(
      `INSERT INTO expense_audit_logs (
         expense_id, admin_id, action_type,
         reason, old_data, new_data
       )
       VALUES ($1, $2, 'voided', $3, $4::jsonb, NULL)`,
      [expenseId, adminId, reason?.trim() || null, JSON.stringify(expense)]
    )

    await client.query('COMMIT')

    return {
      success: true,
      message: 'Expense cancelled and audit record saved.'
    }
  } catch (error) {
    await client.query('ROLLBACK')
    console.error('Cancel expense error:', error)

    return {
      success: false,
      message: error instanceof Error ? error.message : 'Could not cancel expense.'
    }
  } finally {
    client.release()
  }
}

export async function getExpenseAuditHistory(expenseId: string): Promise<ExpenseAuditEntry[]> {
  const result = await pool.query(
    `SELECT *
     FROM expense_audit_logs
     WHERE expense_id = $1
     ORDER BY created_at DESC, id DESC`,
    [expenseId]
  )

  return result.rows.map((row) => ({
    id: String(row.id),
    expenseId: String(row.expense_id),
    adminId: String(row.admin_id),
    actionType: row.action_type,
    reason: row.reason,
    oldData: row.old_data,
    newData: row.new_data,
    createdAt: new Date(row.created_at).toISOString()
  }))
}
