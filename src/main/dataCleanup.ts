import { pool } from './database'

export interface DataCleanupPreview {
  cutoffDate: string
  sales: {
    total: number
    paidCandidates: number
    protectedOutstanding: number
    protectedRecentActivity: number
    other: number
  }

  dependencies: {
    saleItems: number
    payments: number
    directCashMovements: number
    customerDebtPayments: number
    saleAuditLogs: number
    productBatchMovements: number
    debtRelatedCashMovements: number
    uniqueCashMovements: number
    customerDebtPaymentAudits: number
    linkedExpenses: number
    fifoAllocations: number
    fifoActiveBatchAllocations: number
    offerSnapshots: number
    offerComponentSnapshots: number
    offerFifoAllocations: number
    offerActiveBatchAllocations: number
    offerCorrectionLines: number
    offerCorrectionAllocations: number
  }

  batches: {
    total: number
    emptyCandidates: number
    protectedActive: number
    protectedDependencies: number
  }
}

export async function previewDataCleanup(cutoffDate: string): Promise<DataCleanupPreview> {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(cutoffDate) ||
    !Number.isFinite(Date.parse(cutoffDate)) ||
    new Date(cutoffDate).toISOString().slice(0, 10) !== cutoffDate
  ) {
    throw new Error('Invalid cleanup date.')
  }

  if (!pool) {
    throw new Error('Database connection is not initialized.')
  }

  const client = await pool.connect()

  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    await client.query("SET LOCAL statement_timeout = '30s'")

    console.time('Cleanup sales preview')

    const salesResult = await client.query(
      `
  WITH protected_drawers AS (
    SELECT id
    FROM cash_drawers
    WHERE status IS DISTINCT FROM 'closed'
       OR closed_at IS NULL
       OR closed_at >= $1::date
  ),

  protected_sales AS (

    SELECT sale_id
    FROM payments
    WHERE created_at >= $1::date

    UNION

    SELECT sale_id
    FROM customer_debt_payments
    WHERE created_at >= $1::date

    UNION

    SELECT sale_id
    FROM sale_audit_logs
    WHERE created_at >= $1::date

    UNION

    SELECT s.id AS sale_id
    FROM sales s
    JOIN protected_drawers pd
      ON pd.id = s.drawer_id

    UNION

    SELECT sale_id
    FROM cash_movements
    WHERE sale_id IS NOT NULL
      AND created_at >= $1::date

    UNION

    SELECT cdp.sale_id
    FROM customer_debt_payments cdp
    JOIN customer_debt_payment_audit cdpa
      ON cdpa.customer_debt_payment_id = cdp.id
    WHERE cdpa.created_at >= $1::date

    UNION

    SELECT sale_id
    FROM product_batch_movements
    WHERE sale_id IS NOT NULL
      AND created_at >= $1::date

    UNION

    SELECT cdp.sale_id
    FROM customer_debt_payments cdp
    JOIN protected_drawers pd
      ON pd.id = cdp.drawer_id

    UNION

    SELECT cm.sale_id
    FROM cash_movements cm
    JOIN protected_drawers pd
      ON pd.id = cm.drawer_id
    WHERE cm.sale_id IS NOT NULL

    UNION

    SELECT cdp.sale_id
    FROM customer_debt_payments cdp
    JOIN cash_movements cm
      ON cm.customer_debt_payment_id = cdp.id
    JOIN cash_drawers cd
      ON cd.id = cm.drawer_id
    WHERE cm.created_at >= $1::date
       OR cd.status IS DISTINCT FROM 'closed'
       OR cd.closed_at IS NULL
       OR cd.closed_at >= $1::date
  ),

  classified_sales AS (
    SELECT
      s.id,
      CASE
        WHEN s.payment_status IN (
          'unpaid', 'partially_paid'
        )
        THEN 'outstanding'

        WHEN ps.sale_id IS NOT NULL
        THEN 'recent_activity'

        WHEN s.payment_status = 'paid'
        THEN 'candidate'

        ELSE 'other'
      END AS cleanup_status

    FROM sales s
    LEFT JOIN protected_sales ps
      ON ps.sale_id = s.id

    WHERE s.created_at < $1::date
  ),

  candidate_sales AS MATERIALIZED (
    SELECT id
    FROM classified_sales
    WHERE cleanup_status = 'candidate'
  ),

  candidate_sale_items AS MATERIALIZED (
    SELECT si.id
    FROM sale_items si
    JOIN candidate_sales cs
      ON cs.id = si.sale_id
  ),

  candidate_fifo_allocations AS MATERIALIZED (
    SELECT a.id, a.batch_id
    FROM sale_batch_allocations a
    JOIN candidate_sale_items csi
      ON csi.id = a.sale_item_id
  )

  SELECT
    COUNT(*)::int AS total,

    COUNT(*) FILTER (
      WHERE cleanup_status = 'candidate'
    )::int AS paid_candidates,

    COUNT(*) FILTER (
      WHERE cleanup_status = 'outstanding'
    )::int AS protected_outstanding,

    COUNT(*) FILTER (
      WHERE cleanup_status = 'recent_activity'
    )::int AS protected_recent_activity,

COUNT(*) FILTER (
  WHERE cleanup_status = 'other'
)::int AS other,

(
  SELECT COUNT(*)::int
  FROM candidate_sale_items
) AS candidate_sale_items,

(
  SELECT COUNT(*)::int
  FROM payments p
  JOIN classified_sales cs ON cs.id = p.sale_id
  WHERE cs.cleanup_status = 'candidate'
) AS candidate_payments,

(
  SELECT COUNT(*)::int
  FROM cash_movements cm
  JOIN classified_sales cs ON cs.id = cm.sale_id
  WHERE cs.cleanup_status = 'candidate'
) AS candidate_direct_cash_movements,

(
  SELECT COUNT(*)::int
  FROM customer_debt_payments cdp
  JOIN classified_sales cs ON cs.id = cdp.sale_id
  WHERE cs.cleanup_status = 'candidate'
) AS candidate_debt_payments,

(
  SELECT COUNT(*)::int
  FROM sale_audit_logs sal
  JOIN classified_sales cs ON cs.id = sal.sale_id
  WHERE cs.cleanup_status = 'candidate'
) AS candidate_sale_audit_logs,

(
  SELECT COUNT(*)::int
  FROM product_batch_movements pbm
  JOIN classified_sales cs ON cs.id = pbm.sale_id
  WHERE cs.cleanup_status = 'candidate'
) AS candidate_batch_movements,

(
  SELECT COUNT(*)::int
  FROM cash_movements cm
  JOIN customer_debt_payments cdp
    ON cdp.id = cm.customer_debt_payment_id
  JOIN classified_sales cs
    ON cs.id = cdp.sale_id
  WHERE cs.cleanup_status = 'candidate'
) AS candidate_debt_cash_movements,

(
  SELECT COUNT(*)::int
  FROM cash_movements cm
  WHERE EXISTS (
    SELECT 1
    FROM classified_sales cs
    WHERE cs.id = cm.sale_id
      AND cs.cleanup_status = 'candidate'
  )
  OR EXISTS (
    SELECT 1
    FROM customer_debt_payments cdp
    JOIN classified_sales cs
      ON cs.id = cdp.sale_id
    WHERE cdp.id = cm.customer_debt_payment_id
      AND cs.cleanup_status = 'candidate'
  )
) AS candidate_unique_cash_movements,

(
  SELECT COUNT(*)::int
  FROM customer_debt_payment_audit cdpa
  JOIN customer_debt_payments cdp
    ON cdp.id = cdpa.customer_debt_payment_id
  JOIN classified_sales cs
    ON cs.id = cdp.sale_id
  WHERE cs.cleanup_status = 'candidate'
) AS candidate_debt_payment_audits,

(
  SELECT COUNT(*)::int
  FROM expenses e
  JOIN cash_movements cm
    ON cm.id = e.cash_movement_id
  WHERE EXISTS (
    SELECT 1
    FROM classified_sales cs
    WHERE cs.id = cm.sale_id
      AND cs.cleanup_status = 'candidate'
  )
  OR EXISTS (
    SELECT 1
    FROM customer_debt_payments cdp
    JOIN classified_sales cs
      ON cs.id = cdp.sale_id
    WHERE cdp.id = cm.customer_debt_payment_id
      AND cs.cleanup_status = 'candidate'
  )
) AS linked_expenses,

(
  SELECT COUNT(*)::int
  FROM candidate_fifo_allocations
) AS candidate_fifo_allocations,

(
  SELECT COUNT(*)::int
  FROM candidate_fifo_allocations a
  JOIN product_batches b ON b.id = a.batch_id
  WHERE b.remaining_quantity > 0
) AS candidate_fifo_active_batch_allocations,

(
  SELECT COUNT(*)::int
  FROM sale_offer_snapshots os
  JOIN sale_items si ON si.id = os.sale_item_id
  JOIN classified_sales cs ON cs.id = si.sale_id
  WHERE cs.cleanup_status = 'candidate'
) AS candidate_offer_snapshots,

(
  SELECT COUNT(*)::int
  FROM sale_offer_component_snapshots ocs
  JOIN sale_offer_snapshots os
    ON os.id = ocs.snapshot_id
  JOIN sale_items si ON si.id = os.sale_item_id
  JOIN classified_sales cs ON cs.id = si.sale_id
  WHERE cs.cleanup_status = 'candidate'
) AS candidate_offer_component_snapshots,

(
  SELECT COUNT(*)::int
  FROM sale_offer_component_allocations a
  JOIN sale_offer_component_snapshots ocs
    ON ocs.id = a.component_snapshot_id
  JOIN sale_offer_snapshots os
    ON os.id = ocs.snapshot_id
  JOIN sale_items si ON si.id = os.sale_item_id
  JOIN classified_sales cs ON cs.id = si.sale_id
  WHERE cs.cleanup_status = 'candidate'
) AS candidate_offer_fifo_allocations,

(
  SELECT COUNT(*)::int
  FROM sale_offer_component_allocations a
  JOIN sale_offer_component_snapshots ocs
    ON ocs.id = a.component_snapshot_id
  JOIN sale_offer_snapshots os
    ON os.id = ocs.snapshot_id
  JOIN sale_items si ON si.id = os.sale_item_id
  JOIN classified_sales cs ON cs.id = si.sale_id
  JOIN product_batches b ON b.id = a.batch_id
  WHERE cs.cleanup_status = 'candidate'
    AND b.remaining_quantity > 0
) AS candidate_offer_active_batch_allocations,

(
  SELECT COUNT(*)::int
  FROM sale_offer_correction_lines cl
  JOIN sale_items si
    ON si.id = cl.sale_item_id
  JOIN sale_audit_logs sal
    ON sal.id = cl.sale_audit_log_id
  WHERE si.sale_id IN (
    SELECT id FROM candidate_sales
  )
  AND sal.sale_id IN (
    SELECT id FROM candidate_sales
  )
) AS candidate_offer_correction_lines,

(
  SELECT COUNT(*)::int
  FROM sale_offer_correction_allocations a
  JOIN sale_offer_component_snapshots ocs
    ON ocs.id = a.component_snapshot_id
  JOIN sale_offer_snapshots os
    ON os.id = ocs.snapshot_id
  JOIN sale_items si
    ON si.id = os.sale_item_id
  JOIN sale_audit_logs sal
    ON sal.id = a.sale_audit_log_id
  WHERE si.sale_id IN (
    SELECT id FROM candidate_sales
  )
  AND sal.sale_id IN (
    SELECT id FROM candidate_sales
  )
) AS candidate_offer_correction_allocations
  FROM classified_sales
  `,
      [cutoffDate]
    )

    console.timeEnd('Cleanup sales preview')

    console.time('Cleanup batches preview')

    const batchesResult = await client.query(
      `
  WITH classified_batches AS (
    SELECT
      b.id,
      CASE
        WHEN b.remaining_quantity > 0
        THEN 'active'

        WHEN EXISTS (
          SELECT 1
          FROM sale_batch_allocations a
          WHERE a.batch_id = b.id
        )
        OR EXISTS (
          SELECT 1
          FROM sale_offer_component_allocations a
          WHERE a.batch_id = b.id
        )
        OR EXISTS (
          SELECT 1
          FROM sale_offer_correction_allocations a
          WHERE a.batch_id = b.id
        )
        OR EXISTS (
          SELECT 1
          FROM supplier_returns r
          WHERE r.batch_id = b.id
        )
        OR EXISTS (
          SELECT 1
          FROM inventory_reconciliation_allocations a
          WHERE a.batch_id = b.id
        )
        OR EXISTS (
          SELECT 1
          FROM product_batch_movements m
          WHERE m.batch_id = b.id
        )
        OR EXISTS (
          SELECT 1
          FROM stock_movement_batch_allocations a
          WHERE a.batch_id = b.id
        )
        OR EXISTS (
          SELECT 1
          FROM stock_movement_batch_additions a
          WHERE a.batch_id = b.id
        )
        OR EXISTS (
          SELECT 1
          FROM product_batch_expiry_history h
          WHERE h.batch_id = b.id
        )
     OR EXISTS (
        SELECT 1
        FROM product_batch_adjustment_history h
        WHERE h.batch_id = b.id
            OR h.related_batch_id = b.id
        )
        OR EXISTS (
          SELECT 1
          FROM product_batch_metadata_history h
          WHERE h.batch_id = b.id
        )
        THEN 'dependency'

        WHEN b.remaining_quantity = 0
        THEN 'candidate'

        ELSE 'dependency'
      END AS cleanup_status

    FROM product_batches b
    WHERE b.created_at < $1::date
  )

  SELECT
    COUNT(*)::int AS total,

    COUNT(*) FILTER (
      WHERE cleanup_status = 'candidate'
    )::int AS empty_candidates,

    COUNT(*) FILTER (
      WHERE cleanup_status = 'active'
    )::int AS protected_active,

    COUNT(*) FILTER (
      WHERE cleanup_status = 'dependency'
    )::int AS protected_dependencies

  FROM classified_batches
  `,
      [cutoffDate]
    )

    console.timeEnd('Cleanup batches preview')

    const sales = salesResult.rows[0]
    const batches = batchesResult.rows[0]

    await client.query('COMMIT')

    return {
      cutoffDate,
      sales: {
        total: sales.total,
        paidCandidates: sales.paid_candidates,
        protectedOutstanding: sales.protected_outstanding,
        protectedRecentActivity: sales.protected_recent_activity,
        other: sales.other
      },
      dependencies: {
        saleItems: sales.candidate_sale_items,
        payments: sales.candidate_payments,
        directCashMovements: sales.candidate_direct_cash_movements,
        customerDebtPayments: sales.candidate_debt_payments,
        saleAuditLogs: sales.candidate_sale_audit_logs,
        productBatchMovements: sales.candidate_batch_movements,
        debtRelatedCashMovements: sales.candidate_debt_cash_movements,
        uniqueCashMovements: sales.candidate_unique_cash_movements,
        customerDebtPaymentAudits: sales.candidate_debt_payment_audits,
        linkedExpenses: sales.linked_expenses,
        fifoAllocations: sales.candidate_fifo_allocations,
        fifoActiveBatchAllocations: sales.candidate_fifo_active_batch_allocations,
        offerSnapshots: sales.candidate_offer_snapshots,
        offerComponentSnapshots: sales.candidate_offer_component_snapshots,
        offerFifoAllocations: sales.candidate_offer_fifo_allocations,
        offerActiveBatchAllocations: sales.candidate_offer_active_batch_allocations,
        offerCorrectionLines: sales.candidate_offer_correction_lines,
        offerCorrectionAllocations: sales.candidate_offer_correction_allocations
      },

      batches: {
        total: batches.total,
        emptyCandidates: batches.empty_candidates,
        protectedActive: batches.protected_active,
        protectedDependencies: batches.protected_dependencies
      }
    }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
