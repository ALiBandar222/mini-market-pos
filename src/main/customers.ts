import { pool } from './database'

export interface Customer {
  id: string
  full_name: string
  phone: string | null
  notes: string | null
  is_active: boolean
  created_at: string
  total_purchases_lbp: number
  total_paid_lbp: number
  outstanding_debt_lbp: number
}

// 1. Get and search customers with their financial balances.
export async function getCustomers(search = ''): Promise<Customer[]> {
  const result = await pool.query(
    `
    SELECT
      c.id,
      c.full_name,
      c.phone,
      c.notes,
      c.is_active,
      c.created_at,

      COALESCE((
        SELECT SUM(s.total_lbp)
        FROM sales s
        WHERE s.customer_id = c.id
          AND s.payment_status IN (
            'paid',
            'unpaid',
            'partially_paid'
          )
      ), 0) AS total_purchases_lbp,

     
      COALESCE((
        SELECT SUM(
          CASE
            WHEN s.payment_status = 'paid'
              THEN s.total_lbp

            WHEN s.payment_status IN ('unpaid', 'partially_paid')
              THEN COALESCE((
                SELECT SUM(p.total_lbp_equivalent)
                FROM customer_debt_payments p
                WHERE p.sale_id = s.id
                  AND p.customer_id = c.id
              ), 0)

            ELSE 0
          END
        )
        FROM sales s
        WHERE s.customer_id = c.id
          AND s.payment_status IN (
            'paid',
            'unpaid',
            'partially_paid'
          )
    
      ), 0) AS total_paid_lbp,

      COALESCE((
        SELECT SUM(
           GREATEST(
            s.total_lbp - (
                COALESCE((
                SELECT SUM(p.total_lbp_equivalent)
                FROM customer_debt_payments p
                WHERE p.sale_id = s.id
                    AND p.customer_id = s.customer_id
                ), 0)
            ),
            0
            )
        )
        FROM sales s
        WHERE s.customer_id = c.id
          AND s.payment_status IN ('unpaid', 'partially_paid')
      ), 0) AS outstanding_debt_lbp

    FROM customers c


    WHERE
      ($1 = ''
       OR c.full_name ILIKE '%' || $1 || '%'
       OR COALESCE(c.phone, '') ILIKE '%' || $1 || '%')

    ORDER BY c.full_name ASC
    `,
    [search.trim()]
  )

  return result.rows.map((row) => ({
    id: String(row.id),
    full_name: row.full_name,
    phone: row.phone,
    notes: row.notes,
    is_active: row.is_active,
    created_at: row.created_at,
    total_purchases_lbp: Number(row.total_purchases_lbp),
    total_paid_lbp: Number(row.total_paid_lbp),
    outstanding_debt_lbp: Number(row.outstanding_debt_lbp)
  }))
}

// 2. Register a new customer.

// 2. Register a new customer.
export async function createCustomer(
  fullName: string,
  phone?: string,
  notes?: string
): Promise<{ id: string; message: string }> {
  const cleanName = fullName.trim()
  const cleanPhone = phone?.trim() || null
  const cleanNotes = notes?.trim() || null

  if (!cleanName) {
    throw new Error('Customer name is required.')
  }

  if (cleanName.length > 150) {
    throw new Error('Customer name cannot exceed 150 characters.')
  }

  if (cleanPhone && !/^[0-9]+$/.test(cleanPhone)) {
    throw new Error('Phone number must contain digits only.')
  }

  if (cleanPhone && cleanPhone.length > 40) {
    throw new Error('Phone number cannot exceed 40 digits.')
  }

  if (cleanPhone) {
    const duplicate = await pool.query(
      `SELECT id
       FROM customers
       WHERE phone = $1
       LIMIT 1`,
      [cleanPhone]
    )

    if (duplicate.rowCount && duplicate.rowCount > 0) {
      throw new Error('This phone number is already registered to another customer.')
    }
  }

  try {
    const result = await pool.query(
      `
      INSERT INTO customers (
        full_name,
        phone,
        notes
      )
      VALUES ($1, $2, $3)
      RETURNING id
      `,
      [cleanName, cleanPhone, cleanNotes]
    )

    return {
      id: String(result.rows[0].id),
      message: 'Customer registered successfully.'
    }
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
      throw new Error('This phone number is already registered to another customer.')
    }

    throw error
  }
}

export interface CustomerReceipt {
  id: string
  sale_number: string
  cashier_name: string
  total_lbp: number
  original_subtotal_lbp: number
  discount_lbp: number
  payment_status: string
  created_at: string
  total_paid_lbp: number
  remaining_debt_lbp: number
}

export interface CustomerDebtPayment {
  id: string
  sale_id: string
  sale_number: string
  payment_type: 'initial' | 'repayment'
  amount_usd: number
  amount_lbp: number
  exchange_rate_lbp_per_usd: number
  total_lbp_equivalent: number
  notes: string | null
  cashier_name: string
  created_at: string
}

// 3. Get an individual customer account.
export async function getCustomerDetails(customerId: string) {
  const result = await pool.query(
    `
    SELECT *
    FROM customers
    WHERE id = $1
    `,
    [customerId]
  )

  if (result.rowCount === 0) {
    return null
  }

  const customer = await getCustomers()

  return customer.find((item) => item.id === String(customerId)) ?? null
}

// 4. Get all original receipts belonging to a customer.
export async function getCustomerReceipts(customerId: string): Promise<CustomerReceipt[]> {
  const result = await pool.query(
    `
    SELECT
      s.id,
      s.sale_number,
      u.full_name AS cashier_name,
      s.total_lbp,
      s.discount_lbp,
      s.total_lbp + s.discount_lbp AS original_subtotal_lbp,
      s.payment_status,
      s.created_at,

      
      (
        COALESCE((
          SELECT SUM(
            p.amount_lbp
            + (p.amount_usd * s.exchange_rate)
            - p.change_lbp
            - (p.change_usd * s.exchange_rate)
          )
          FROM payments p
          WHERE p.sale_id = s.id
        ), 0)

        +

        COALESCE((
          SELECT SUM(p.total_lbp_equivalent)
          FROM customer_debt_payments p
          WHERE p.sale_id = s.id
            AND p.customer_id = s.customer_id
        ), 0)
      ) AS total_paid_lbp,


      CASE
        WHEN s.payment_status IN ('unpaid', 'partially_paid')
          THEN GREATEST(
            s.total_lbp - COALESCE((
              SELECT SUM(p.total_lbp_equivalent)
              FROM customer_debt_payments p
              WHERE p.sale_id = s.id
                AND p.customer_id = s.customer_id
            ), 0),
            0
          )
        ELSE 0
      END AS remaining_debt_lbp

    FROM sales s
    JOIN users u ON u.id = s.cashier_id

    WHERE s.customer_id = $1

    ORDER BY s.created_at DESC, s.id DESC
    `,
    [customerId]
  )

  return result.rows.map((row) => ({
    id: String(row.id),
    sale_number: String(row.sale_number),
    cashier_name: row.cashier_name,
    total_lbp: Number(row.total_lbp),
    original_subtotal_lbp: Number(row.original_subtotal_lbp),
    discount_lbp: Number(row.discount_lbp),
    payment_status: row.payment_status,
    created_at: new Date(row.created_at).toISOString(),
    total_paid_lbp: Number(row.total_paid_lbp),
    remaining_debt_lbp: Number(row.remaining_debt_lbp)
  }))
}

// 5. Get the complete repayment history of a customer.
export async function getCustomerPayments(customerId: string): Promise<CustomerDebtPayment[]> {
  const result = await pool.query(
    `
    SELECT
      p.id,
      p.sale_id,
      s.sale_number,
      p.payment_type,
      p.amount_usd,
      p.amount_lbp,
      p.exchange_rate_lbp_per_usd,
      p.total_lbp_equivalent,
      p.notes,
      u.full_name AS cashier_name,
      p.created_at

    FROM customer_debt_payments p

    JOIN sales s ON s.id = p.sale_id
    JOIN users u ON u.id = p.user_id

    WHERE p.customer_id = $1

    ORDER BY p.created_at DESC, p.id DESC
    `,
    [customerId]
  )

  return result.rows.map((row) => ({
    id: String(row.id),
    sale_id: String(row.sale_id),
    sale_number: String(row.sale_number),
    payment_type: row.payment_type,
    amount_usd: Number(row.amount_usd),
    amount_lbp: Number(row.amount_lbp),
    exchange_rate_lbp_per_usd: Number(row.exchange_rate_lbp_per_usd),
    total_lbp_equivalent: Number(row.total_lbp_equivalent),
    notes: row.notes,
    cashier_name: row.cashier_name,
    created_at: new Date(row.created_at).toISOString()
  }))
}

export async function getCustomerDebtPaymentAudit(paymentId: string) {
  if (!/^\d+$/.test(paymentId)) {
    throw new Error('Invalid customer payment ID.')
  }

  const result = await pool.query(
    `SELECT
       a.id,
       a.customer_debt_payment_id,
       a.original_amount_usd,
       a.original_amount_lbp,
       a.original_exchange_rate,
       a.original_total_lbp_equivalent,
       a.original_notes,
       a.corrected_amount_usd,
       a.corrected_amount_lbp,
       a.corrected_exchange_rate,
       a.corrected_total_lbp_equivalent,
       a.corrected_notes,
       a.correction_reason,
       a.created_at,
       u.full_name AS corrected_by_name
     FROM customer_debt_payment_audit a
     JOIN users u ON u.id = a.corrected_by
     WHERE a.customer_debt_payment_id = $1
     ORDER BY a.created_at DESC, a.id DESC`,
    [paymentId]
  )

  return result.rows.map((row) => ({
    id: String(row.id),
    payment_id: String(row.customer_debt_payment_id),
    original_amount_usd: Number(row.original_amount_usd),
    original_amount_lbp: Number(row.original_amount_lbp),
    original_exchange_rate: Number(row.original_exchange_rate),
    original_total_lbp_equivalent: Number(row.original_total_lbp_equivalent),
    original_notes: row.original_notes,
    corrected_amount_usd: Number(row.corrected_amount_usd),
    corrected_amount_lbp: Number(row.corrected_amount_lbp),
    corrected_exchange_rate: Number(row.corrected_exchange_rate),
    corrected_total_lbp_equivalent: Number(row.corrected_total_lbp_equivalent),
    corrected_notes: row.corrected_notes,
    correction_reason: row.correction_reason,
    corrected_by_name: row.corrected_by_name,
    created_at: new Date(row.created_at).toISOString()
  }))
}
