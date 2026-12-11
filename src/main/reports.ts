import { pool } from './database'

// Sales recognized as revenue, regardless of payment collection status.
const REPORTABLE_SALE_STATUSES_SQL = "'paid', 'partially_paid', 'unpaid'"

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

export interface FinancialReport {
  sales: {
    transactionCount: number
    paidCount: number
    partiallyPaidCount: number
    unpaidCount: number
    refundedCount: number
    voidedCount: number
    totalSalesLbp: number
  }

  salesTrend: {
    date: string
    paidSalesLbp: number
    paidTransactions: number
    voidedTransactions: number
  }[]

  payments: {
    originalUsd: number
    originalLbp: number
    originalChangeLbp: number
  }

  cashMovements: {
    currency: 'USD' | 'LBP'
    movementType: string
    direction: 'IN' | 'OUT'
    total: number
  }[]

  cashOutBreakdown: {
    category:
      'customer_change' | 'correction_refunds' | 'void_reversals' | 'admin_withdrawals' | 'other'
    currency: 'USD' | 'LBP'
    total: number
  }[]

  cashiers: {
    cashierId: string
    cashierName: string
    transactionCount: number
    totalSalesLbp: number
  }[]

  currentDrawer: {
    drawerId: string
    openingUsd: number
    openingLbp: number
    expectedUsd: number
    expectedLbp: number
    exchangeRate: number | null
    totalOpeningLbp: number | null
    trueExpectedBalanceLbp: number | null
  } | null

  drawerHistory: {
    drawerId: string
    name: string
    status: 'open' | 'closed'
    openingUsd: number
    openingLbp: number
    expectedUsd: number
    expectedLbp: number
    actualUsd: number | null
    actualLbp: number | null
    exchangeRate: number | null
    expectedTotalLbp: number | null
    expectedTotalUsd: number | null
    actualTotalLbp: number | null
    actualTotalUsd: number | null
    differenceTotalLbp: number | null
    differenceTotalUsd: number | null
    openedAt: string
    closedAt: string | null
    openedByName: string
    closedByName: string | null
  }[]
}

export async function getFinancialReport(
  startDate?: string,
  endDate?: string
): Promise<FinancialReport> {
  const dateParams = [startDate || null, endDate || null]
  // 1. Sales overview
  const salesResult = await pool.query(
    `SELECT
     COUNT(*) FILTER (
       WHERE payment_status IN (${REPORTABLE_SALE_STATUSES_SQL})
     ) AS transaction_count,

    COUNT(*) FILTER (
      WHERE payment_status = 'paid'
    ) AS paid_count,

    COUNT(*) FILTER (
      WHERE payment_status = 'partially_paid'
    ) AS partially_paid_count,

    COUNT(*) FILTER (
      WHERE payment_status = 'unpaid'
    ) AS unpaid_count,

     COUNT(*) FILTER (
       WHERE payment_status = 'refunded'
     ) AS refunded_count,

     COUNT(*) FILTER (
       WHERE payment_status = 'voided'
     ) AS voided_count,

     COALESCE(
       SUM(total_lbp) FILTER (
         WHERE payment_status IN (${REPORTABLE_SALE_STATUSES_SQL})
       ), 0
     ) AS total_sales_lbp

   FROM sales

   WHERE
     ($1::date IS NULL OR created_at >= $1::date)
     AND
     ($2::date IS NULL OR created_at < ($2::date + INTERVAL '1 day'))`,
    dateParams
  )
  // 2. Daily sales trend with exact FIFO batch costs.
  const salesTrendResult = await pool.query(
    `
WITH reportable_sales AS MATERIALIZED (
  SELECT
    id,
    created_at
  FROM sales
  WHERE payment_status IN (${REPORTABLE_SALE_STATUSES_SQL})
    AND ($1::date IS NULL OR created_at >= $1::date)
    AND ($2::date IS NULL OR created_at < ($2::date + INTERVAL '1 day'))
),

period_sale_items AS MATERIALIZED (
  SELECT
    si.id,
    si.sale_id,
    si.offer_id,
    si.quantity,
    si.unit_cost_lbp
  FROM sale_items si
  JOIN reportable_sales rs ON rs.id = si.sale_id
),

allocation_costs AS (
  SELECT
    a.sale_item_id,
    SUM(a.quantity) AS allocated_quantity,
    BOOL_OR(a.unit_cost_lbp IS NULL) AS has_missing_cost,
    SUM(a.quantity * a.unit_cost_lbp)
      FILTER (WHERE a.unit_cost_lbp IS NOT NULL) AS cogs
  FROM period_sale_items psi
  JOIN sale_batch_allocations a
    ON a.sale_item_id = psi.id
  WHERE psi.offer_id IS NULL
  GROUP BY a.sale_item_id
),

latest_offer_corrections AS (
  SELECT DISTINCT ON (cl.sale_item_id)
    cl.sale_item_id,
    cl.quantity
  FROM period_sale_items psi
  JOIN sale_offer_correction_lines cl
    ON cl.sale_item_id = psi.id
  JOIN sale_audit_logs al
    ON al.id = cl.sale_audit_log_id
  WHERE psi.offer_id IS NOT NULL
    AND al.action_type = 'correction'
  ORDER BY cl.sale_item_id, al.id DESC, cl.id DESC
),

offer_original_costs AS (
  SELECT
    os.sale_item_id,
    SUM(a.quantity) AS allocated_quantity,
    BOOL_OR(a.unit_cost_lbp IS NULL) AS has_missing_cost,
    SUM(a.quantity * a.unit_cost_lbp)
      FILTER (WHERE a.unit_cost_lbp IS NOT NULL) AS original_cogs
  FROM period_sale_items psi
  JOIN sale_offer_snapshots os
    ON os.sale_item_id = psi.id
  JOIN sale_offer_component_snapshots cs
    ON cs.snapshot_id = os.id
  JOIN sale_offer_component_allocations a
    ON a.component_snapshot_id = cs.id
  WHERE psi.offer_id IS NOT NULL
  GROUP BY os.sale_item_id
),

offer_correction_costs AS (
  SELECT
    os.sale_item_id,
    SUM(c.quantity_change) AS corrected_quantity,
    BOOL_OR(c.unit_cost_lbp IS NULL) AS has_missing_cost,
    SUM(c.quantity_change * c.unit_cost_lbp)
      FILTER (WHERE c.unit_cost_lbp IS NOT NULL) AS correction_cost
  FROM period_sale_items psi
  JOIN sale_offer_snapshots os
    ON os.sale_item_id = psi.id
  JOIN sale_offer_component_snapshots cs
    ON cs.snapshot_id = os.id
  JOIN sale_offer_correction_allocations c
    ON c.component_snapshot_id = cs.id
  JOIN sale_audit_logs al
    ON al.id = c.sale_audit_log_id
  WHERE psi.offer_id IS NOT NULL
    AND al.action_type = 'correction'
  GROUP BY os.sale_item_id
),

offer_expected_quantities AS (
  SELECT
    os.sale_item_id,
    SUM(
      COALESCE(lc.quantity, os.offer_quantity)
      * cs.quantity_per_offer
    ) AS expected_quantity
  FROM period_sale_items psi
  JOIN sale_offer_snapshots os
    ON os.sale_item_id = psi.id
  JOIN sale_offer_component_snapshots cs
    ON cs.snapshot_id = os.id
  LEFT JOIN latest_offer_corrections lc
    ON lc.sale_item_id = os.sale_item_id
  WHERE psi.offer_id IS NOT NULL
  GROUP BY os.sale_item_id
),

offer_item_costs AS (
  SELECT
    o.sale_item_id,
    CASE
      WHEN o.allocated_quantity IS NULL
        OR oq.expected_quantity IS NULL
        THEN NULL

      WHEN ABS(
        o.allocated_quantity
        - COALESCE(oc.corrected_quantity, 0)
        - oq.expected_quantity
      ) > 0.000001
        THEN NULL

      WHEN o.has_missing_cost
        OR COALESCE(oc.has_missing_cost, FALSE)
        THEN NULL

      ELSE
        COALESCE(o.original_cogs, 0)
        - COALESCE(oc.correction_cost, 0)
    END AS cogs
  FROM offer_original_costs o
  LEFT JOIN offer_correction_costs oc
    ON oc.sale_item_id = o.sale_item_id
  LEFT JOIN offer_expected_quantities oq
    ON oq.sale_item_id = o.sale_item_id
),

sale_item_costs AS (
  SELECT
    psi.id,
    psi.sale_id,

    CASE
      WHEN psi.offer_id IS NOT NULL
        THEN oic.cogs

      WHEN ac.sale_item_id IS NULL
        THEN psi.quantity * psi.unit_cost_lbp

      WHEN ABS(ac.allocated_quantity - psi.quantity) > 0.000001
        OR ac.has_missing_cost
        THEN NULL

      ELSE ac.cogs
    END AS cogs

  FROM period_sale_items psi

  LEFT JOIN allocation_costs ac
    ON ac.sale_item_id = psi.id

  LEFT JOIN offer_item_costs oic
    ON oic.sale_item_id = psi.id
),

daily_costs AS (
  SELECT
    rs.created_at::date AS sale_date,

    COALESCE(
      SUM(sc.cogs) FILTER (WHERE sc.cogs IS NOT NULL),
      0
    ) AS cogs,

    COUNT(*) FILTER (
      WHERE sc.cogs IS NULL
    ) AS missing_cost_items

  FROM reportable_sales rs
  JOIN sale_item_costs sc
    ON sc.sale_id = rs.id

  GROUP BY rs.created_at::date
)

SELECT
  TO_CHAR(s.created_at::date, 'YYYY-MM-DD') AS sale_date,

  COALESCE(
    SUM(s.total_lbp) FILTER (
      WHERE s.payment_status IN (${REPORTABLE_SALE_STATUSES_SQL})
    ), 0
  ) AS paid_sales_lbp,

  COUNT(*) FILTER (
    WHERE s.payment_status IN (${REPORTABLE_SALE_STATUSES_SQL})
  ) AS paid_transactions,

  COUNT(*) FILTER (
    WHERE s.payment_status = 'voided'
  ) AS voided_transactions,

  CASE
    WHEN COALESCE(MAX(c.missing_cost_items), 0) > 0
      THEN NULL
    ELSE
      COALESCE(
        SUM(s.total_lbp) FILTER (
          WHERE s.payment_status IN (${REPORTABLE_SALE_STATUSES_SQL})
        ), 0
      ) - COALESCE(MAX(c.cogs), 0)
  END AS gross_profit_lbp

FROM sales s

LEFT JOIN daily_costs c
  ON c.sale_date = s.created_at::date

WHERE
  ($1::date IS NULL OR s.created_at >= $1::date)
  AND ($2::date IS NULL OR s.created_at < ($2::date + INTERVAL '1 day'))

GROUP BY s.created_at::date
ORDER BY sale_date ASC
`,
    dateParams
  )

  // 2. Original payment information
  const paymentResult = await pool.query(
    `SELECT
       COALESCE(SUM(original_usd), 0) AS original_usd,
       COALESCE(SUM(original_lbp), 0) AS original_lbp,
       COALESCE(SUM(original_change_lbp), 0) AS original_change_lbp
     FROM (
       -- Ordinary cash sales paid at checkout.
       SELECT
         p.amount_usd AS original_usd,
         p.amount_lbp AS original_lbp,
         p.change_lbp AS original_change_lbp
       FROM payments p
       JOIN sales s ON s.id = p.sale_id
       WHERE s.payment_status IN (${REPORTABLE_SALE_STATUSES_SQL})
         AND ($1::date IS NULL OR s.created_at >= $1::date)
         AND ($2::date IS NULL OR s.created_at < ($2::date + INTERVAL '1 day'))

       UNION ALL

       -- Initial payments received when credit sales were created.
       SELECT
         cdp.amount_usd AS original_usd,
         cdp.amount_lbp AS original_lbp,
         0::numeric AS original_change_lbp
       FROM customer_debt_payments cdp
       JOIN sales s ON s.id = cdp.sale_id
       WHERE cdp.payment_type = 'initial'
         AND s.payment_status IN (${REPORTABLE_SALE_STATUSES_SQL})
         AND ($1::date IS NULL OR s.created_at >= $1::date)
         AND ($2::date IS NULL OR s.created_at < ($2::date + INTERVAL '1 day'))
     ) AS original_payments`,
    dateParams
  )

  // 3. Actual cash movements, classified by their source.
  const movementsResult = await pool.query(
    `SELECT
       cm.currency,

       CASE
         WHEN cm.reason LIKE 'Void reversal for Sale #%'
           THEN 'void_reversal'

         WHEN cm.reason LIKE 'Correction settlement for Sale #%'
           THEN 'correction_settlement'

         WHEN cm.movement_type = 'change_returned'
           THEN 'change_returned'

         WHEN cm.movement_type = 'cash_in'
           THEN 'cash_in'

         WHEN cm.movement_type = 'cash_out'
           THEN 'cash_out'

         WHEN cdp.payment_type = 'initial'
           THEN 'initial_credit_payment'

         WHEN cdp.payment_type = 'repayment'
           THEN 'customer_debt_repayment'

         WHEN cm.reason LIKE 'Customer debt repayment for Sale #%'
           THEN 'customer_debt_repayment'

         ELSE 'sale_payment'
       END AS movement_type,

       cm.direction,
       COALESCE(SUM(cm.amount), 0) AS total

     FROM cash_movements cm

     LEFT JOIN customer_debt_payments cdp
       ON cdp.id = cm.customer_debt_payment_id

     WHERE
       ($1::date IS NULL OR cm.created_at >= $1::date)
       AND
       ($2::date IS NULL OR cm.created_at < ($2::date + INTERVAL '1 day'))

     GROUP BY
       cm.currency,
       CASE
         WHEN cm.reason LIKE 'Void reversal for Sale #%'
           THEN 'void_reversal'
         WHEN cm.reason LIKE 'Correction settlement for Sale #%'
           THEN 'correction_settlement'
         WHEN cm.movement_type = 'change_returned'
           THEN 'change_returned'
         WHEN cm.movement_type = 'cash_in'
           THEN 'cash_in'
         WHEN cm.movement_type = 'cash_out'
           THEN 'cash_out'
         WHEN cdp.payment_type = 'initial'
           THEN 'initial_credit_payment'
         WHEN cdp.payment_type = 'repayment'
           THEN 'customer_debt_repayment'
         WHEN cm.reason LIKE 'Customer debt repayment for Sale #%'
           THEN 'customer_debt_repayment'
         ELSE 'sale_payment'
       END,
       cm.direction

     ORDER BY cm.currency, movement_type, cm.direction`,
    dateParams
  )

  // 4. Cash-out breakdown by category and currency
  const cashOutResult = await pool.query(
    `SELECT
       CASE
         WHEN reason LIKE 'Correction settlement for Sale #%'
           THEN 'correction_refunds'

         WHEN reason LIKE 'Void reversal for Sale #%'
           THEN 'void_reversals'

         WHEN movement_type = 'change_returned'
           THEN 'customer_change'

         WHEN movement_type = 'cash_out'
           THEN 'admin_withdrawals'

         ELSE 'other'
       END AS category,

       currency,
       SUM(amount) AS total

     FROM cash_movements

     WHERE direction = 'OUT'
       AND ($1::date IS NULL OR created_at >= $1::date)
       AND ($2::date IS NULL OR created_at < ($2::date + INTERVAL '1 day'))

     GROUP BY category, currency
     ORDER BY category, currency`,
    dateParams
  )

  // 4. Individual cashier performance
  const cashierResult = await pool.query(
    `SELECT
       u.id,
       u.full_name,

       COUNT(s.id) FILTER (
         WHERE s.payment_status IN (${REPORTABLE_SALE_STATUSES_SQL})
       ) AS transaction_count,

       COALESCE(
         SUM(s.total_lbp) FILTER (
           WHERE s.payment_status IN (${REPORTABLE_SALE_STATUSES_SQL})
         ), 0
       ) AS total_sales_lbp

     FROM users u

     LEFT JOIN sales s
       ON s.cashier_id = u.id
       AND s.created_at >= COALESCE($1::date, '-infinity'::date)
       AND s.created_at < COALESCE(
         $2::date + INTERVAL '1 day',
         'infinity'::timestamp
       )

     WHERE u.role = 'cashier'

     GROUP BY u.id, u.full_name
     ORDER BY u.full_name ASC`,
    dateParams
  )

  // 5. Current shared drawer position
  const drawerResult = await pool.query(
    `SELECT
       d.id,
       d.opening_usd,
       d.opening_lbp,
       d.exchange_rate_lbp_per_usd,

       d.opening_usd + COALESCE(SUM(
         CASE
           WHEN m.currency = 'USD' AND m.direction = 'IN'
             THEN m.amount
           WHEN m.currency = 'USD' AND m.direction = 'OUT'
             THEN -m.amount
           ELSE 0
         END
       ), 0) AS expected_usd,

       d.opening_lbp + COALESCE(SUM(
         CASE
           WHEN m.currency = 'LBP' AND m.direction = 'IN'
             THEN m.amount
           WHEN m.currency = 'LBP' AND m.direction = 'OUT'
             THEN -m.amount
           ELSE 0
         END
       ), 0) AS expected_lbp

     FROM cash_drawers d
     LEFT JOIN cash_movements m ON m.drawer_id = d.id

     WHERE d.status = 'open'

     GROUP BY d.id
     LIMIT 1`
  )

  // All drawer sessions opened during the last 28 days
  const drawerHistoryResult = await pool.query(
    `
  SELECT
    d.id,
    d.name,
    d.status,

    d.opening_usd,
    d.opening_lbp,

    d.closing_usd,
    d.closing_lbp,

    d.exchange_rate_lbp_per_usd,

    d.opened_at,
    d.closed_at,

    opened.full_name AS opened_by_name,
    closed.full_name AS closed_by_name,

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

  LEFT JOIN cash_movements m
    ON m.drawer_id = d.id

  LEFT JOIN users opened
    ON opened.id = d.opened_by

  LEFT JOIN users closed
    ON closed.id = d.closed_by

WHERE
  d.status = 'open'
  OR (
    ($1::date IS NULL OR d.opened_at >= $1::date)
    AND
    ($2::date IS NULL OR d.opened_at < ($2::date + INTERVAL '1 day'))
  )

  GROUP BY d.id, opened.full_name, closed.full_name

ORDER BY d.opened_at DESC
`,
    dateParams
  )

  const sales = salesResult.rows[0]
  const payments = paymentResult.rows[0]
  const drawer = drawerResult.rows[0]

  return {
    sales: {
      transactionCount: Number(sales.transaction_count),
      refundedCount: Number(sales.refunded_count),
      voidedCount: Number(sales.voided_count),
      totalSalesLbp: Number(sales.total_sales_lbp),
      paidCount: Number(sales.paid_count),
      partiallyPaidCount: Number(sales.partially_paid_count),
      unpaidCount: Number(sales.unpaid_count)
    },

    payments: {
      originalUsd: Number(payments.original_usd),
      originalLbp: Number(payments.original_lbp),
      originalChangeLbp: Number(payments.original_change_lbp)
    },

    cashMovements: movementsResult.rows.map((row) => ({
      currency: row.currency,
      movementType: row.movement_type,
      direction: row.direction,
      total: Number(row.total)
    })),

    cashiers: cashierResult.rows.map((row) => ({
      cashierId: String(row.id),
      cashierName: row.full_name,
      transactionCount: Number(row.transaction_count),
      totalSalesLbp: Number(row.total_sales_lbp)
    })),

    salesTrend: salesTrendResult.rows.map((row) => ({
      date: row.sale_date,
      paidSalesLbp: Number(row.paid_sales_lbp),
      paidTransactions: Number(row.paid_transactions),
      voidedTransactions: Number(row.voided_transactions),
      grossProfitLbp: row.gross_profit_lbp == null ? null : Number(row.gross_profit_lbp)
    })),

    cashOutBreakdown: cashOutResult.rows.map((row) => ({
      category: row.category,
      currency: row.currency,
      total: Number(row.total)
    })),
    currentDrawer: drawer
      ? {
          drawerId: String(drawer.id),
          openingUsd: Number(drawer.opening_usd),
          openingLbp: Number(drawer.opening_lbp),
          expectedUsd: Number(drawer.expected_usd),
          expectedLbp: Number(drawer.expected_lbp),

          exchangeRate:
            drawer.exchange_rate_lbp_per_usd == null
              ? null
              : Number(drawer.exchange_rate_lbp_per_usd),

          totalOpeningLbp:
            drawer.exchange_rate_lbp_per_usd != null
              ? roundMoney(
                  Number(drawer.opening_usd) * Number(drawer.exchange_rate_lbp_per_usd) +
                    Number(drawer.opening_lbp)
                )
              : null,

          trueExpectedBalanceLbp:
            drawer.exchange_rate_lbp_per_usd != null
              ? roundMoney(
                  Number(drawer.expected_usd) * Number(drawer.exchange_rate_lbp_per_usd) +
                    Number(drawer.expected_lbp)
                )
              : null
        }
      : null,

    drawerHistory: drawerHistoryResult.rows.map((row) => {
      const rate =
        row.exchange_rate_lbp_per_usd == null ? null : Number(row.exchange_rate_lbp_per_usd)

      const openingUsd = Number(row.opening_usd)
      const openingLbp = Number(row.opening_lbp)
      const expectedUsd = Number(row.expected_usd)
      const expectedLbp = Number(row.expected_lbp)

      const actualUsd = row.closing_usd == null ? null : Number(row.closing_usd)
      const actualLbp = row.closing_lbp == null ? null : Number(row.closing_lbp)

      const expectedTotalLbp = rate !== null ? roundMoney(expectedUsd * rate + expectedLbp) : null

      const expectedTotalUsd =
        expectedTotalLbp !== null && rate !== null ? roundMoney(expectedTotalLbp / rate) : null

      const actualTotalLbp =
        rate !== null && actualUsd !== null && actualLbp !== null
          ? roundMoney(actualUsd * rate + actualLbp)
          : null

      const actualTotalUsd =
        actualTotalLbp !== null && rate !== null ? roundMoney(actualTotalLbp / rate) : null

      const differenceTotalLbp =
        actualTotalLbp !== null && expectedTotalLbp !== null
          ? roundMoney(actualTotalLbp - expectedTotalLbp)
          : null

      const differenceTotalUsd =
        differenceTotalLbp !== null && rate !== null ? roundMoney(differenceTotalLbp / rate) : null

      return {
        drawerId: String(row.id),
        name: row.name,
        status: row.status,
        openingUsd,
        openingLbp,
        expectedUsd,
        expectedLbp,
        actualUsd,
        actualLbp,
        exchangeRate: rate,
        expectedTotalLbp,
        expectedTotalUsd,
        actualTotalLbp,
        actualTotalUsd,
        differenceTotalLbp,
        differenceTotalUsd,
        openedAt: new Date(row.opened_at).toISOString(),
        closedAt: row.closed_at ? new Date(row.closed_at).toISOString() : null,
        openedByName: row.opened_by_name || 'Unknown',
        closedByName: row.closed_by_name || null
      }
    })
  }
}
export interface ProfitLossReport {
  period: {
    startDate: string | null
    endDate: string | null
  }

  revenueLbp: number
  costOfGoodsSoldLbp: number
  grossProfitLbp: number | null
  grossMarginPercent: number | null

  totalSaleItems: number
  missingCostItems: number
  costCoveragePercent: number

  operatingExpensesLbp: number
  operatingExpensesUsd: number
  operatingExpensesUsdLbp: number
  totalOperatingExpensesLbp: number
  missingUsdRates: number

  netProfitLbpBeforeUsdExpenses: number | null
  netProfitLbp: number | null

  expenseCount: number

  monthly: {
    month: string
    revenueLbp: number
    costOfGoodsSoldLbp: number
    grossProfitLbp: number | null
    operatingExpensesLbp: number
    netProfitLbp: number | null
    missingCostItems: number
    missingUsdRates: number
    operatingExpensesUsd: number
    operatingExpensesUsdLbp: number
    totalOperatingExpensesLbp: number
  }[]

  products: {
    productId: string
    productName: string
    quantitySold: number
    revenueLbp: number
    costOfGoodsSoldLbp: number
    grossProfitLbp: number | null
    profitMarginPercent: number | null
    missingCostItems: number
  }[]
}

export async function getProfitLossReport(
  startDate?: string,
  endDate?: string
): Promise<ProfitLossReport> {
  const dateParams = [startDate || null, endDate || null]

  // 1. Revenue from completed sales
  const revenueResult = await pool.query(
    `SELECT
       COALESCE(SUM(total_lbp), 0) AS revenue_lbp,
       COUNT(*) AS transaction_count
     FROM sales
     WHERE payment_status IN (${REPORTABLE_SALE_STATUSES_SQL})
       AND ($1::date IS NULL OR created_at >= $1::date)
       AND ($2::date IS NULL OR created_at < ($2::date + INTERVAL '1 day'))`,
    dateParams
  )

  // 2. Historical FIFO cost of goods sold
  const costResult = await pool.query(
    `
WITH allocation_costs AS (
  -- Ordinary product FIFO costs.
  SELECT
    sale_item_id,
    SUM(quantity) AS allocated_quantity,
    BOOL_OR(unit_cost_lbp IS NULL) AS has_missing_cost,
    SUM(quantity * unit_cost_lbp)
      FILTER (WHERE unit_cost_lbp IS NOT NULL) AS cogs
  FROM sale_batch_allocations
  GROUP BY sale_item_id
),

latest_offer_corrections AS (
  -- Latest effective selling quantity for each original offer line.
  SELECT DISTINCT ON (cl.sale_item_id)
    cl.sale_item_id,
    cl.quantity,
    cl.selling_price_lbp,
    cl.subtotal_lbp
  FROM sale_offer_correction_lines cl
  JOIN sale_audit_logs al
    ON al.id = cl.sale_audit_log_id
  WHERE al.action_type = 'correction'
  ORDER BY cl.sale_item_id, al.id DESC, cl.id DESC
),

offer_original_costs AS (
  -- Original FIFO component allocations for each offer.
  SELECT
    os.sale_item_id,
    SUM(a.quantity) AS allocated_quantity,
    BOOL_OR(a.unit_cost_lbp IS NULL) AS has_missing_cost,
    SUM(a.quantity * a.unit_cost_lbp)
      FILTER (WHERE a.unit_cost_lbp IS NOT NULL) AS original_cogs
  FROM sale_offer_component_allocations a
  JOIN sale_offer_component_snapshots cs
    ON cs.id = a.component_snapshot_id
  JOIN sale_offer_snapshots os
    ON os.id = cs.snapshot_id
  GROUP BY os.sale_item_id
),

offer_correction_costs AS (
  -- Signed FIFO adjustments:
  -- Positive quantity_change means stock was restored.
  -- Negative quantity_change means additional stock was consumed.
  SELECT
    os.sale_item_id,
    SUM(c.quantity_change) AS corrected_quantity,
    BOOL_OR(c.unit_cost_lbp IS NULL) AS has_missing_cost,
    SUM(c.quantity_change * c.unit_cost_lbp)
      FILTER (WHERE c.unit_cost_lbp IS NOT NULL) AS correction_cost
  FROM sale_offer_correction_allocations c
  JOIN sale_offer_component_snapshots cs
    ON cs.id = c.component_snapshot_id
  JOIN sale_offer_snapshots os
    ON os.id = cs.snapshot_id
  JOIN sale_audit_logs al
    ON al.id = c.sale_audit_log_id
  WHERE al.action_type = 'correction'
  GROUP BY os.sale_item_id
),

offer_expected_quantities AS (
  -- Expected component quantity using the latest corrected offer quantity.
  SELECT
    os.sale_item_id,
    SUM(
      COALESCE(lc.quantity, os.offer_quantity)
      * cs.quantity_per_offer
    ) AS expected_quantity
  FROM sale_offer_snapshots os
  JOIN sale_offer_component_snapshots cs
    ON cs.snapshot_id = os.id
  LEFT JOIN latest_offer_corrections lc
    ON lc.sale_item_id = os.sale_item_id
  GROUP BY os.sale_item_id
),

offer_item_costs AS (
  SELECT
    o.sale_item_id,
    CASE
      WHEN o.allocated_quantity IS NULL
        OR oq.expected_quantity IS NULL
        THEN NULL

      WHEN ABS(
        o.allocated_quantity -
        COALESCE(oc.corrected_quantity, 0) -
        oq.expected_quantity
      ) > 0.000001
        THEN NULL

      WHEN o.has_missing_cost
        OR COALESCE(oc.has_missing_cost, FALSE)
        THEN NULL

      ELSE
        COALESCE(o.original_cogs, 0)
        - COALESCE(oc.correction_cost, 0)
    END AS cogs
  FROM offer_original_costs o
  LEFT JOIN offer_correction_costs oc
    ON oc.sale_item_id = o.sale_item_id
  LEFT JOIN offer_expected_quantities oq
    ON oq.sale_item_id = o.sale_item_id
),

sale_item_costs AS (
  SELECT
    si.id,
    si.sale_id,

    CASE
      -- Virtual offer: use original FIFO cost
      -- adjusted by all historical offer corrections.
      WHEN si.offer_id IS NOT NULL
        THEN oic.cogs

      -- Ordinary product: preserve existing FIFO calculation.
      WHEN ac.sale_item_id IS NULL
        THEN si.quantity * si.unit_cost_lbp

      WHEN ABS(ac.allocated_quantity - si.quantity) > 0.000001
        OR ac.has_missing_cost
        THEN NULL

      ELSE ac.cogs
    END AS cogs

  FROM sale_items si

  LEFT JOIN allocation_costs ac
    ON ac.sale_item_id = si.id

  LEFT JOIN offer_item_costs oic
    ON oic.sale_item_id = si.id
)

SELECT
  COUNT(*) AS total_items,

  COUNT(*) FILTER (
    WHERE sc.cogs IS NULL
  ) AS missing_cost_items,

  COALESCE(
    SUM(sc.cogs) FILTER (
      WHERE sc.cogs IS NOT NULL
    ), 0
  ) AS cost_of_goods_sold

FROM sale_item_costs sc
JOIN sales s ON s.id = sc.sale_id

WHERE s.payment_status IN (${REPORTABLE_SALE_STATUSES_SQL})
  AND ($1::date IS NULL OR s.created_at >= $1::date)
  AND ($2::date IS NULL OR s.created_at < ($2::date + INTERVAL '1 day'))
`,
    dateParams
  )

  const expensesResult = await pool.query(
    `SELECT
     COUNT(*) AS expense_count,

     COALESCE(
       SUM(amount) FILTER (
         WHERE currency = 'LBP'
       ), 0
     ) AS expenses_lbp,

     COALESCE(
       SUM(amount) FILTER (
         WHERE currency = 'USD'
       ), 0
     ) AS expenses_usd,

     COALESCE(
       SUM(
         amount * exchange_rate_lbp_per_usd
       ) FILTER (
         WHERE currency = 'USD'
           AND exchange_rate_lbp_per_usd IS NOT NULL
       ), 0
     ) AS expenses_usd_lbp,

     COUNT(*) FILTER (
       WHERE currency = 'USD'
         AND exchange_rate_lbp_per_usd IS NULL
     ) AS missing_usd_rates

   FROM expenses

   WHERE is_voided = FALSE
     AND expense_date >= COALESCE($1::date, '-infinity'::date)
     AND expense_date <= COALESCE($2::date, 'infinity'::date)`,
    dateParams
  )

  const revenue = Number(revenueResult.rows[0].revenue_lbp)
  const cogs = Number(costResult.rows[0].cost_of_goods_sold)

  const totalItems = Number(costResult.rows[0].total_items)
  const missingItems = Number(costResult.rows[0].missing_cost_items)

  const expenseLbp = Number(expensesResult.rows[0].expenses_lbp)

  const expenseUsd = Number(expensesResult.rows[0].expenses_usd)

  const expenseUsdLbp = Number(expensesResult.rows[0].expenses_usd_lbp)

  const missingUsdRates = Number(expensesResult.rows[0].missing_usd_rates)

  const totalOperatingExpensesLbp = expenseLbp + expenseUsdLbp

  const allExpenseRatesAvailable = missingUsdRates === 0

  const costCoverage = totalItems > 0 ? ((totalItems - missingItems) / totalItems) * 100 : 100

  const costsComplete = missingItems === 0

  const grossProfit = costsComplete ? revenue - cogs : null

  const grossMargin = grossProfit !== null && revenue > 0 ? (grossProfit / revenue) * 100 : null

  // 4. Monthly profitability
  const monthlyResult = await pool.query(
    `
WITH monthly_sales AS (
  SELECT
    DATE_TRUNC('month', created_at)::date AS month,
    SUM(total_lbp) AS revenue
  FROM sales
  WHERE payment_status IN (${REPORTABLE_SALE_STATUSES_SQL})
    AND ($1::date IS NULL OR created_at >= $1::date)
    AND ($2::date IS NULL OR created_at < ($2::date + INTERVAL '1 day'))
  GROUP BY 1
),

allocation_costs AS (
  SELECT
    sale_item_id,
    SUM(quantity) AS allocated_quantity,
    BOOL_OR(unit_cost_lbp IS NULL) AS has_missing_cost,
    SUM(quantity * unit_cost_lbp)
      FILTER (WHERE unit_cost_lbp IS NOT NULL) AS cogs
  FROM sale_batch_allocations
  GROUP BY sale_item_id
),

latest_offer_corrections AS (
  SELECT DISTINCT ON (cl.sale_item_id)
    cl.sale_item_id,
    cl.quantity
  FROM sale_offer_correction_lines cl
  JOIN sale_audit_logs al
    ON al.id = cl.sale_audit_log_id
  WHERE al.action_type = 'correction'
  ORDER BY cl.sale_item_id, al.id DESC, cl.id DESC
),

offer_original_costs AS (
  SELECT
    os.sale_item_id,
    SUM(a.quantity) AS allocated_quantity,
    BOOL_OR(a.unit_cost_lbp IS NULL) AS has_missing_cost,
    SUM(a.quantity * a.unit_cost_lbp)
      FILTER (WHERE a.unit_cost_lbp IS NOT NULL) AS original_cogs
  FROM sale_offer_component_allocations a
  JOIN sale_offer_component_snapshots cs
    ON cs.id = a.component_snapshot_id
  JOIN sale_offer_snapshots os
    ON os.id = cs.snapshot_id
  GROUP BY os.sale_item_id
),

offer_correction_costs AS (
  SELECT
    os.sale_item_id,
    SUM(c.quantity_change) AS corrected_quantity,
    BOOL_OR(c.unit_cost_lbp IS NULL) AS has_missing_cost,
    SUM(c.quantity_change * c.unit_cost_lbp)
      FILTER (WHERE c.unit_cost_lbp IS NOT NULL) AS correction_cost
  FROM sale_offer_correction_allocations c
  JOIN sale_offer_component_snapshots cs
    ON cs.id = c.component_snapshot_id
  JOIN sale_offer_snapshots os
    ON os.id = cs.snapshot_id
  JOIN sale_audit_logs al
    ON al.id = c.sale_audit_log_id
  WHERE al.action_type = 'correction'
  GROUP BY os.sale_item_id
),

offer_expected_quantities AS (
  SELECT
    os.sale_item_id,
    SUM(
      COALESCE(lc.quantity, os.offer_quantity)
      * cs.quantity_per_offer
    ) AS expected_quantity
  FROM sale_offer_snapshots os
  JOIN sale_offer_component_snapshots cs
    ON cs.snapshot_id = os.id
  LEFT JOIN latest_offer_corrections lc
    ON lc.sale_item_id = os.sale_item_id
  GROUP BY os.sale_item_id
),

offer_item_costs AS (
  SELECT
    o.sale_item_id,
    CASE
      WHEN o.allocated_quantity IS NULL
        OR oq.expected_quantity IS NULL
        THEN NULL

      WHEN ABS(
        o.allocated_quantity
        - COALESCE(oc.corrected_quantity, 0)
        - oq.expected_quantity
      ) > 0.000001
        THEN NULL

      WHEN o.has_missing_cost
        OR COALESCE(oc.has_missing_cost, FALSE)
        THEN NULL

      ELSE
        COALESCE(o.original_cogs, 0)
        - COALESCE(oc.correction_cost, 0)
    END AS cogs
  FROM offer_original_costs o
  LEFT JOIN offer_correction_costs oc
    ON oc.sale_item_id = o.sale_item_id
  LEFT JOIN offer_expected_quantities oq
    ON oq.sale_item_id = o.sale_item_id
),

sale_item_costs AS (
  SELECT
    si.id,
    si.sale_id,
    CASE
      WHEN si.offer_id IS NOT NULL
        THEN oic.cogs

      WHEN ac.sale_item_id IS NULL
        THEN si.quantity * si.unit_cost_lbp

      WHEN ABS(ac.allocated_quantity - si.quantity) > 0.000001
        OR ac.has_missing_cost
        THEN NULL

      ELSE ac.cogs
    END AS cogs
  FROM sale_items si
  LEFT JOIN allocation_costs ac
    ON ac.sale_item_id = si.id
  LEFT JOIN offer_item_costs oic
    ON oic.sale_item_id = si.id
),

monthly_costs AS (
  SELECT
    DATE_TRUNC('month', s.created_at)::date AS month,

    COUNT(*) FILTER (
      WHERE sic.cogs IS NULL
    ) AS missing_items,

    COALESCE(
      SUM(sic.cogs) FILTER (
        WHERE sic.cogs IS NOT NULL
      ), 0
    ) AS cogs

  FROM sales s
  JOIN sale_item_costs sic
    ON sic.sale_id = s.id

  WHERE s.payment_status IN (${REPORTABLE_SALE_STATUSES_SQL})
    AND ($1::date IS NULL OR s.created_at >= $1::date)
    AND ($2::date IS NULL OR s.created_at < ($2::date + INTERVAL '1 day'))

  GROUP BY 1
),

monthly_expenses AS (
  SELECT
    DATE_TRUNC('month', expense_date)::date AS month,

    COALESCE(
      SUM(amount) FILTER (WHERE currency = 'LBP'),
      0
    ) AS expenses_lbp,

    COALESCE(
      SUM(amount) FILTER (WHERE currency = 'USD'),
      0
    ) AS expenses_usd,

    COALESCE(
      SUM(amount * exchange_rate_lbp_per_usd)
        FILTER (
          WHERE currency = 'USD'
            AND exchange_rate_lbp_per_usd IS NOT NULL
        ), 0
    ) AS expenses_usd_lbp,

    COUNT(*) FILTER (
      WHERE currency = 'USD'
        AND exchange_rate_lbp_per_usd IS NULL
    ) AS missing_usd_rates

  FROM expenses
  WHERE is_voided = FALSE
    AND expense_date >= COALESCE($1::date, '-infinity'::date)
    AND expense_date <= COALESCE($2::date, 'infinity'::date)
  GROUP BY 1
),

all_months AS (
  SELECT month FROM monthly_sales
  UNION
  SELECT month FROM monthly_costs
  UNION
  SELECT month FROM monthly_expenses
)

SELECT
  TO_CHAR(m.month, 'YYYY-MM') AS month,
  COALESCE(s.revenue, 0) AS revenue,
  COALESCE(c.cogs, 0) AS cogs,
  COALESCE(c.missing_items, 0) AS missing_items,
  COALESCE(e.expenses_lbp, 0) AS expenses_lbp,
  COALESCE(e.expenses_usd, 0) AS expenses_usd,
  COALESCE(e.expenses_usd_lbp, 0) AS expenses_usd_lbp,
  COALESCE(e.missing_usd_rates, 0) AS missing_usd_rates

FROM all_months m
LEFT JOIN monthly_sales s ON s.month = m.month
LEFT JOIN monthly_costs c ON c.month = m.month
LEFT JOIN monthly_expenses e ON e.month = m.month
ORDER BY m.month
`,
    dateParams
  )

  // 5. Product profitability using exact FIFO batch costs.
  const productResult = await pool.query(
    `
WITH allocation_costs AS (
  SELECT
    sale_item_id,
    SUM(quantity) AS allocated_quantity,
    BOOL_OR(unit_cost_lbp IS NULL) AS has_missing_cost,
    SUM(quantity * unit_cost_lbp)
      FILTER (WHERE unit_cost_lbp IS NOT NULL) AS cogs
  FROM sale_batch_allocations
  GROUP BY sale_item_id
),

latest_offer_corrections AS (
  SELECT DISTINCT ON (cl.sale_item_id)
    cl.sale_item_id,
    cl.quantity,
    cl.selling_price_lbp,
    cl.subtotal_lbp
  FROM sale_offer_correction_lines cl
  JOIN sale_audit_logs al
    ON al.id = cl.sale_audit_log_id
  WHERE al.action_type = 'correction'
  ORDER BY cl.sale_item_id, al.id DESC, cl.id DESC
),

offer_component_original_costs AS (
  SELECT
    component_snapshot_id,
    SUM(quantity) AS allocated_quantity,
    BOOL_OR(unit_cost_lbp IS NULL) AS has_missing_cost,
    SUM(quantity * unit_cost_lbp)
      FILTER (WHERE unit_cost_lbp IS NOT NULL) AS original_cogs
  FROM sale_offer_component_allocations
  GROUP BY component_snapshot_id
),

offer_component_correction_costs AS (
  SELECT
    c.component_snapshot_id,
    SUM(c.quantity_change) AS corrected_quantity,
    BOOL_OR(c.unit_cost_lbp IS NULL) AS has_missing_cost,
    SUM(c.quantity_change * c.unit_cost_lbp)
      FILTER (WHERE c.unit_cost_lbp IS NOT NULL) AS correction_cost
  FROM sale_offer_correction_allocations c
  JOIN sale_audit_logs al
    ON al.id = c.sale_audit_log_id
  WHERE al.action_type = 'correction'
  GROUP BY c.component_snapshot_id
),

offer_component_costs AS (
  SELECT
    cs.snapshot_id,
    cs.id AS component_snapshot_id,
    CASE
      WHEN oc.allocated_quantity IS NULL
        THEN NULL

      WHEN ABS(
        oc.allocated_quantity
        - COALESCE(cc.corrected_quantity, 0)
        - (
          COALESCE(lc.quantity, os.offer_quantity)
          * cs.quantity_per_offer
        )
      ) > 0.000001
        THEN NULL

      WHEN oc.has_missing_cost
        OR COALESCE(cc.has_missing_cost, FALSE)
        THEN NULL

      ELSE
        COALESCE(oc.original_cogs, 0)
        - COALESCE(cc.correction_cost, 0)
    END AS cogs

  FROM sale_offer_component_snapshots cs

  JOIN sale_offer_snapshots os
    ON os.id = cs.snapshot_id

  LEFT JOIN latest_offer_corrections lc
    ON lc.sale_item_id = os.sale_item_id

  LEFT JOIN offer_component_original_costs oc
    ON oc.component_snapshot_id = cs.id

  LEFT JOIN offer_component_correction_costs cc
    ON cc.component_snapshot_id = cs.id
),

offer_item_costs AS (
  SELECT
    os.sale_item_id,
    CASE
      WHEN COUNT(occ.component_snapshot_id) = 0
        OR COUNT(occ.cogs) <> COUNT(occ.component_snapshot_id)
        THEN NULL
      ELSE SUM(occ.cogs)
    END AS cogs

  FROM sale_offer_snapshots os

  LEFT JOIN offer_component_costs occ
    ON occ.snapshot_id = os.id

  GROUP BY os.sale_item_id
),

sale_item_costs AS (
  SELECT
    si.id,
    si.product_id,
    si.product_name,
    si.offer_id,
    si.sale_id,
    si.quantity,
    si.subtotal_lbp,

    CASE
      WHEN si.offer_id IS NOT NULL
        THEN oic.cogs

      WHEN ac.sale_item_id IS NULL
        THEN si.quantity * si.unit_cost_lbp

      WHEN ABS(ac.allocated_quantity - si.quantity) > 0.000001
        OR ac.has_missing_cost
        THEN NULL

      ELSE ac.cogs
    END AS cogs

  FROM sale_items si

  LEFT JOIN allocation_costs ac
    ON ac.sale_item_id = si.id

  LEFT JOIN offer_item_costs oic
    ON oic.sale_item_id = si.id
),

profitability_lines AS (
  -- Ordinary product sales.
  SELECT
    sic.product_id::text AS product_id,
    sic.product_name,
    sic.quantity,
    sic.subtotal_lbp,
    sic.cogs

  FROM sale_item_costs sic
  JOIN sales s ON s.id = sic.sale_id

  WHERE sic.product_id IS NOT NULL
    AND s.payment_status IN (${REPORTABLE_SALE_STATUSES_SQL})
    AND ($1::date IS NULL OR s.created_at >= $1::date)
    AND ($2::date IS NULL OR s.created_at < ($2::date + INTERVAL '1 day'))

  UNION ALL

  -- Virtual offers as separate commercial sale lines.
  SELECT
    CONCAT('offer:', os.offer_id::text) AS product_id,
    os.offer_name AS product_name,
    COALESCE(lc.quantity, os.offer_quantity) AS quantity,
    COALESCE(lc.subtotal_lbp, os.subtotal_lbp) AS subtotal_lbp,
    oic.cogs

  FROM sale_offer_snapshots os

  JOIN sale_items si
    ON si.id = os.sale_item_id

  JOIN sales s
    ON s.id = si.sale_id

  LEFT JOIN latest_offer_corrections lc
    ON lc.sale_item_id = si.id

  LEFT JOIN offer_item_costs oic
    ON oic.sale_item_id = si.id

  WHERE s.payment_status IN (${REPORTABLE_SALE_STATUSES_SQL})
    AND ($1::date IS NULL OR s.created_at >= $1::date)
    AND ($2::date IS NULL OR s.created_at < ($2::date + INTERVAL '1 day'))
),

profitability_totals AS (
  SELECT
    product_id,
    product_name,
    SUM(quantity) AS quantity_sold,
    SUM(subtotal_lbp) AS revenue_lbp,

    COALESCE(
      SUM(cogs) FILTER (WHERE cogs IS NOT NULL),
      0
    ) AS cogs,

    COUNT(*) FILTER (
      WHERE cogs IS NULL
    ) AS missing_items

  FROM profitability_lines

  GROUP BY product_id, product_name
)

SELECT *
FROM profitability_totals

ORDER BY
  CASE WHEN missing_items > 0 THEN 1 ELSE 0 END ASC,
  (revenue_lbp - cogs) DESC NULLS LAST

LIMIT 20
`,
    dateParams
  )

  return {
    period: {
      startDate: startDate || null,
      endDate: endDate || null
    },

    revenueLbp: revenue,
    costOfGoodsSoldLbp: cogs,

    grossProfitLbp: grossProfit,
    grossMarginPercent: grossMargin,

    totalSaleItems: totalItems,
    missingCostItems: missingItems,
    costCoveragePercent: costCoverage,

    operatingExpensesLbp: expenseLbp,
    operatingExpensesUsd: expenseUsd,
    operatingExpensesUsdLbp: expenseUsdLbp,
    totalOperatingExpensesLbp: totalOperatingExpensesLbp,
    missingUsdRates: missingUsdRates,

    netProfitLbpBeforeUsdExpenses: grossProfit !== null ? grossProfit - expenseLbp : null,

    netProfitLbp:
      grossProfit !== null && allExpenseRatesAvailable
        ? grossProfit - totalOperatingExpensesLbp
        : null,

    expenseCount: Number(expensesResult.rows[0].expense_count),

    monthly: monthlyResult.rows.map((row) => {
      const revenue = Number(row.revenue)
      const cogs = Number(row.cogs)
      const expensesLbp = Number(row.expenses_lbp)
      const expensesUsd = Number(row.expenses_usd)
      const expensesUsdLbp = Number(row.expenses_usd_lbp)

      const totalExpenses = expensesLbp + expensesUsdLbp

      const missing = Number(row.missing_items)
      const missingUsdRates = Number(row.missing_usd_rates)

      const grossProfit = missing === 0 ? revenue - cogs : null

      return {
        month: row.month,
        revenueLbp: revenue,
        costOfGoodsSoldLbp: cogs,
        grossProfitLbp: grossProfit,

        operatingExpensesLbp: expensesLbp,
        operatingExpensesUsd: expensesUsd,
        operatingExpensesUsdLbp: expensesUsdLbp,
        totalOperatingExpensesLbp: totalExpenses,

        netProfitLbp:
          grossProfit === null || missingUsdRates > 0 ? null : grossProfit - totalExpenses,

        missingCostItems: missing,
        missingUsdRates
      }
    }),

    products: productResult.rows.map((row) => {
      const revenue = Number(row.revenue_lbp)
      const cogs = Number(row.cogs)
      const missing = Number(row.missing_items)

      const grossProfit = missing === 0 ? revenue - cogs : null

      return {
        productId: String(row.product_id),
        productName: row.product_name,
        quantitySold: Number(row.quantity_sold),
        revenueLbp: revenue,
        costOfGoodsSoldLbp: cogs,
        grossProfitLbp: grossProfit,
        profitMarginPercent:
          grossProfit !== null && revenue > 0 ? (grossProfit / revenue) * 100 : null,
        missingCostItems: missing
      }
    })
  }
}
