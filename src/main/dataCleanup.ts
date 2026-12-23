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

  stockCompaction: {
    originalMovements: number
    candidateMovements: number
    retainedMovements: number
    archiveSummaryRecords: number
    productsRequiringCompaction: number
    inconsistentArchiveGroups: number
    netRecordsRemoved: number
    projectedFinalMovements: number
  }

  cashIntegrity: {
    totalDrawers: number
    originalMovements: number
    simulatedMovements: number
    retainedOriginalMovements: number
    archiveSummaryMovements: number
    representedOriginalMovements: number
    usdInMismatches: number
    usdOutMismatches: number
    lbpInMismatches: number
    lbpOutMismatches: number
    usdBalanceMismatches: number
    lbpBalanceMismatches: number
    missingFinancialGroups: number
    unexpectedFinancialGroups: number
    protectedDrawerMovements: number
    invalidOriginalMovements: number
    invalidCandidateMovements: number
    passed: boolean
  }

  cashCompaction: {
    originalMovements: number
    candidateMovements: number
    retainedMovements: number
    archiveSummaryRecords: number
    drawersRequiringCompaction: number
    invalidCandidateMovements: number
    netRecordsRemoved: number
    projectedFinalMovements: number
  }

  stockContinuityIntegrity: {
    originalMovements: number
    simulatedMovements: number
    retainedOriginalMovements: number
    archiveSummaryMovements: number
    originalContinuityGaps: number
    simulatedContinuityGaps: number
    inconsistentMovements: number
    nullQuantityMovements: number
    productsWithoutHistory: number
    latestQuantityMismatches: number
    netQuantityMismatches: number
    originalInconsistentMovements: number
    passed: boolean
  }

  dependencyIntegrity: {
    candidateSales: number
    candidateBatches: number
    invalidCandidateSales: number
    invalidCandidateBatches: number
    retainedCashSaleReferences: number
    retainedExpenseReferences: number
    retainedLedgerSaleReferences: number
    retainedLedgerBatchReferences: number
    retainedLedgerStockReferences: number
    retainedStandardAllocationReferences: number
    retainedOfferAllocationReferences: number
    retainedOfferCorrectionReferences: number
    retainedSpecializedBatchReferences: number
    sharedStockMovementConflicts: number
    protectedStockMovementConflicts: number
    crossSaleCorrectionConflicts: number
    batchAdditionRecordsRequiringRemoval: number
    cashRepresentationMismatches: number
    stockRepresentationMismatches: number
    passed: boolean
  }

  overallIntegrity: {
    customerDebt: boolean
    inventory: boolean
    stockContinuity: boolean
    cash: boolean
    supplier: boolean
    dependencies: boolean
    passed: boolean
  }

  supplierIntegrity: {
    totalSupplierPurchases: number
    totalSupplierPurchaseItems: number
    totalSupplierReturns: number
    totalSupplierReturnCorrections: number
    candidatePurchaseBatches: number
    affectedPurchaseItems: number
    affectedSupplierPurchases: number
    purchaseItemsLosingAllBatches: number
    orphanPurchaseItems: number
    orphanRetainedPurchaseBatches: number
    affectedSupplierReturns: number
    affectedSupplierReturnCorrections: number
    invalidInvoiceAmounts: number
    passed: boolean
  }

  inventoryIntegrity: {
    totalProducts: number
    originalTotalBatches: number
    simulatedTotalBatches: number
    candidateBatches: number
    originalActiveBatches: number
    simulatedActiveBatches: number
    originalRemainingQuantity: string
    simulatedRemainingQuantity: string
    originalInventoryValueLbp: string
    simulatedInventoryValueLbp: string
    originalInventoryMismatches: number
    simulatedInventoryMismatches: number
    productQuantityMismatches: number
    productValuationMismatches: number
    activeBatchMismatches: number
    nonEmptyCandidateBatches: number
    invalidBatchValues: number
    passed: boolean
  }

  customerDebtIntegrity: {
    totalCustomers: number
    originalCustomersWithDebt: number
    simulatedCustomersWithDebt: number
    originalOutstandingReceipts: number
    simulatedOutstandingReceipts: number
    originalOutstandingDebtLbp: string
    simulatedOutstandingDebtLbp: string
    candidateDebtPayments: number
    retainedDebtPayments: number
    customerBalanceMismatches: number
    receiptBalanceMismatches: number
    missingOutstandingPayments: number
    orphanRetainedPayments: number
    passed: boolean
  }

  batches: {
    total: number
    emptyCandidates: number
    protectedActive: number
    protectedDependencies: number
    historicalEmptyBatches: number
    provisionalCandidates: number
    protectedRetainedSales: number
    protectedSpecializedHistory: number
    protectedStockDependencies: number
    provisionalPurchaseBatches: number
    provisionalNonPurchaseBatches: number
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
    await client.query("SET LOCAL statement_timeout = '120s'")
    await client.query("SET LOCAL work_mem = '32MB'")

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

  protected_stock_movements AS MATERIALIZED (
      SELECT id AS stock_movement_id
      FROM stock_movements
      WHERE created_at >= $1::date

      UNION

      SELECT stock_movement_id
      FROM product_batch_movements
      WHERE stock_movement_id IS NOT NULL

      UNION

      SELECT stock_movement_id
      FROM inventory_reconciliation_allocations
      WHERE stock_movement_id IS NOT NULL

      UNION

      SELECT stock_movement_id
      FROM supplier_returns
      WHERE stock_movement_id IS NOT NULL

      UNION

      SELECT stock_movement_id
      FROM supplier_return_corrections
      WHERE stock_movement_id IS NOT NULL

      UNION

      SELECT stock_movement_id
      FROM stock_movement_batch_additions

      UNION

      SELECT stock_movement_id
      FROM stock_movement_batch_allocations
  ),

  protected_sale_references AS MATERIALIZED (
    SELECT DISTINCT
      SPLIT_PART(sm.reason, '#', 2)::numeric AS sale_number
    FROM protected_stock_movements psm
    JOIN stock_movements sm ON sm.id = psm.stock_movement_id
    WHERE sm.reason ~
      '^(Sale|Voided Sale|Correction for Sale) #[0-9]+$'
  ),

  valid_sale_references AS MATERIALIZED (
    SELECT DISTINCT
      CASE
        WHEN sale_number BETWEEN 1 AND 9223372036854775807
        THEN sale_number::bigint
        ELSE NULL
      END AS sale_number
    FROM protected_sale_references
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


           UNION

    SELECT cm.sale_id
    FROM expenses e
    JOIN cash_movements cm
      ON cm.id = e.cash_movement_id
    WHERE cm.sale_id IS NOT NULL

    UNION

    SELECT cdp.sale_id
    FROM expenses e
    JOIN cash_movements cm
      ON cm.id = e.cash_movement_id
    JOIN customer_debt_payments cdp
      ON cdp.id = cm.customer_debt_payment_id

    UNION

    SELECT si.sale_id
    FROM sale_batch_allocations a
    JOIN sale_items si
      ON si.id = a.sale_item_id
    WHERE a.created_at >= $1::date

    UNION

    SELECT si.sale_id
    FROM sale_offer_snapshots os
    JOIN sale_items si
      ON si.id = os.sale_item_id
    WHERE os.created_at >= $1::date

    UNION

    SELECT si.sale_id
    FROM sale_offer_component_snapshots ocs
    JOIN sale_offer_snapshots os
      ON os.id = ocs.snapshot_id
    JOIN sale_items si
      ON si.id = os.sale_item_id
    WHERE ocs.created_at >= $1::date

    UNION

    SELECT si.sale_id
    FROM sale_offer_component_allocations a
    JOIN sale_offer_component_snapshots ocs
      ON ocs.id = a.component_snapshot_id
    JOIN sale_offer_snapshots os
      ON os.id = ocs.snapshot_id
    JOIN sale_items si
      ON si.id = os.sale_item_id
    WHERE a.created_at >= $1::date


        UNION

    SELECT si.sale_id
    FROM sale_offer_correction_lines cl
    JOIN sale_items si
      ON si.id = cl.sale_item_id
    JOIN sale_audit_logs sal
      ON sal.id = cl.sale_audit_log_id
    WHERE cl.created_at >= $1::date
       OR si.sale_id <> sal.sale_id

    UNION

    SELECT sal.sale_id
    FROM sale_offer_correction_lines cl
    JOIN sale_items si
      ON si.id = cl.sale_item_id
    JOIN sale_audit_logs sal
      ON sal.id = cl.sale_audit_log_id
    WHERE cl.created_at >= $1::date
       OR si.sale_id <> sal.sale_id

    UNION

    SELECT si.sale_id
    FROM sale_offer_correction_allocations ca
    JOIN sale_offer_component_snapshots ocs
      ON ocs.id = ca.component_snapshot_id
    JOIN sale_offer_snapshots os
      ON os.id = ocs.snapshot_id
    JOIN sale_items si
      ON si.id = os.sale_item_id
    JOIN sale_audit_logs sal
      ON sal.id = ca.sale_audit_log_id
    WHERE ca.created_at >= $1::date
       OR si.sale_id <> sal.sale_id

    UNION

    SELECT sal.sale_id
    FROM sale_offer_correction_allocations ca
    JOIN sale_offer_component_snapshots ocs
      ON ocs.id = ca.component_snapshot_id
    JOIN sale_offer_snapshots os
      ON os.id = ocs.snapshot_id
    JOIN sale_items si
      ON si.id = os.sale_item_id
    JOIN sale_audit_logs sal
      ON sal.id = ca.sale_audit_log_id
    WHERE ca.created_at >= $1::date
       OR si.sale_id <> sal.sale_id

    UNION

    SELECT cm.sale_id
    FROM cash_movements cm
    JOIN customer_debt_payments cdp
      ON cdp.id = cm.customer_debt_payment_id
    WHERE cm.sale_id IS NOT NULL
      AND cm.sale_id <> cdp.sale_id

    UNION

    SELECT cdp.sale_id
    FROM cash_movements cm
    JOIN customer_debt_payments cdp
      ON cdp.id = cm.customer_debt_payment_id
    WHERE cm.sale_id IS NOT NULL
      AND cm.sale_id <> cdp.sale_id

    UNION

    SELECT cm.sale_id
    FROM cash_movements cm
    WHERE cm.sale_id IS NOT NULL
      AND (
        cm.customer_debt_payment_id IS NOT NULL
        OR cm.movement_type IS NULL
        OR cm.movement_type NOT IN ('sale_payment', 'change_returned')
        OR cm.currency IS NULL
        OR cm.currency NOT IN ('USD', 'LBP')
        OR cm.direction IS NULL
        OR cm.direction NOT IN ('IN', 'OUT')
        OR cm.amount IS NULL
        OR cm.amount < 0
        OR cm.drawer_id IS NULL
        OR cm.user_id IS NULL
      )

    UNION

    SELECT cdp.sale_id
    FROM cash_movements cm
    JOIN customer_debt_payments cdp
      ON cdp.id = cm.customer_debt_payment_id

    UNION

    SELECT s.id AS sale_id
    FROM valid_sale_references vsr
    JOIN sales s ON s.sale_number = vsr.sale_number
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

  candidate_debt_payment_records AS MATERIALIZED (
    SELECT cdp.id
    FROM customer_debt_payments cdp
    JOIN candidate_sales cs
      ON cs.id = cdp.sale_id
  ),

  retained_debt_payment_records AS MATERIALIZED (
    SELECT cdp.*
    FROM customer_debt_payments cdp
    WHERE NOT EXISTS (
      SELECT 1
      FROM candidate_debt_payment_records cp
      WHERE cp.id = cdp.id
    )
  ),

  original_debt_payment_totals AS MATERIALIZED (
    SELECT
      sale_id,
      customer_id,
      SUM(total_lbp_equivalent) AS paid_lbp
    FROM customer_debt_payments
    GROUP BY sale_id, customer_id
  ),

  simulated_debt_payment_totals AS MATERIALIZED (
    SELECT
      sale_id,
      customer_id,
      SUM(total_lbp_equivalent) AS paid_lbp
    FROM retained_debt_payment_records
    GROUP BY sale_id, customer_id
  ),

  original_outstanding_receipts AS MATERIALIZED (
    SELECT
      s.id AS sale_id,
      s.customer_id,
      s.payment_status,
      s.total_lbp,
      GREATEST(
        s.total_lbp - COALESCE(p.paid_lbp, 0),
        0
      ) AS outstanding_lbp
    FROM sales s
    LEFT JOIN original_debt_payment_totals p
      ON p.sale_id = s.id
      AND p.customer_id = s.customer_id
    WHERE s.payment_status IN (
      'unpaid', 'partially_paid'
    )
  ),

  simulated_outstanding_receipts AS MATERIALIZED (
    SELECT
      s.id AS sale_id,
      s.customer_id,
      s.payment_status,
      s.total_lbp,
      GREATEST(
        s.total_lbp - COALESCE(p.paid_lbp, 0),
        0
      ) AS outstanding_lbp
    FROM sales s
    LEFT JOIN simulated_debt_payment_totals p
      ON p.sale_id = s.id
      AND p.customer_id = s.customer_id
    WHERE s.payment_status IN (
      'unpaid', 'partially_paid'
    )
    AND NOT EXISTS (
      SELECT 1
      FROM candidate_sales cs
      WHERE cs.id = s.id
    )
  ),

  original_customer_balances AS MATERIALIZED (
    SELECT
      c.id AS customer_id,
      COALESCE(
        SUM(r.outstanding_lbp), 0
      ) AS outstanding_lbp
    FROM customers c
    LEFT JOIN original_outstanding_receipts r
      ON r.customer_id = c.id
    GROUP BY c.id
  ),

  simulated_customer_balances AS MATERIALIZED (
    SELECT
      c.id AS customer_id,
      COALESCE(
        SUM(r.outstanding_lbp), 0
      ) AS outstanding_lbp
    FROM customers c
    LEFT JOIN simulated_outstanding_receipts r
      ON r.customer_id = c.id
    GROUP BY c.id
  ),

  customer_debt_integrity_stats AS MATERIALIZED (
    SELECT
      (
        SELECT COUNT(*)::int
        FROM customers
      ) AS total_customers,

      (
        SELECT COUNT(*)::int
        FROM original_customer_balances
        WHERE outstanding_lbp > 0
      ) AS original_customers_with_debt,

      (
        SELECT COUNT(*)::int
        FROM simulated_customer_balances
        WHERE outstanding_lbp > 0
      ) AS simulated_customers_with_debt,

      (
        SELECT COUNT(*)::int
        FROM original_outstanding_receipts
      ) AS original_outstanding_receipts,

      (
        SELECT COUNT(*)::int
        FROM simulated_outstanding_receipts
      ) AS simulated_outstanding_receipts,

      (
        SELECT COALESCE(
          SUM(outstanding_lbp), 0
        )::text
        FROM original_outstanding_receipts
      ) AS original_outstanding_debt_lbp,

      (
        SELECT COALESCE(
          SUM(outstanding_lbp), 0
        )::text
        FROM simulated_outstanding_receipts
      ) AS simulated_outstanding_debt_lbp,

      (
        SELECT COUNT(*)::int
        FROM candidate_debt_payment_records
      ) AS candidate_debt_payments,

      (
        SELECT COUNT(*)::int
        FROM retained_debt_payment_records
      ) AS retained_debt_payments,

      (
        SELECT COUNT(*)::int
        FROM original_customer_balances o
        FULL OUTER JOIN simulated_customer_balances s
          ON s.customer_id = o.customer_id
        WHERE o.customer_id IS NULL
           OR s.customer_id IS NULL
           OR o.outstanding_lbp IS DISTINCT FROM
              s.outstanding_lbp
      ) AS customer_balance_mismatches,

      (
        SELECT COUNT(*)::int
        FROM original_outstanding_receipts o
        FULL OUTER JOIN simulated_outstanding_receipts s
          ON s.sale_id = o.sale_id
        WHERE o.sale_id IS NULL
           OR s.sale_id IS NULL
           OR o.customer_id IS DISTINCT FROM s.customer_id
           OR o.payment_status IS DISTINCT FROM s.payment_status
           OR o.total_lbp IS DISTINCT FROM s.total_lbp
           OR o.outstanding_lbp IS DISTINCT FROM s.outstanding_lbp
      ) AS receipt_balance_mismatches,

      (
        SELECT COUNT(*)::int
        FROM customer_debt_payments cdp
        JOIN original_outstanding_receipts r
          ON r.sale_id = cdp.sale_id
        WHERE NOT EXISTS (
          SELECT 1
          FROM retained_debt_payment_records p
          WHERE p.id = cdp.id
        )
      ) AS missing_outstanding_payments,

      (
        SELECT COUNT(*)::int
        FROM retained_debt_payment_records p
        LEFT JOIN sales s
          ON s.id = p.sale_id
        LEFT JOIN candidate_sales cs
          ON cs.id = p.sale_id
        WHERE s.id IS NULL
           OR cs.id IS NOT NULL
      ) AS orphan_retained_payments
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
  ),

  candidate_cash_links AS MATERIALIZED (
    SELECT cm.id, TRUE AS direct_link, FALSE AS debt_link
    FROM cash_movements cm
    JOIN candidate_sales cs ON cs.id = cm.sale_id
    UNION ALL
    SELECT cm.id, FALSE AS direct_link, TRUE AS debt_link
    FROM cash_movements cm
    JOIN customer_debt_payments cdp ON cdp.id = cm.customer_debt_payment_id
    JOIN candidate_sales cs ON cs.id = cdp.sale_id
  ),

  candidate_cash_stats AS MATERIALIZED (
    SELECT COUNT(*) FILTER (WHERE direct_link)::int AS direct_count,
      COUNT(*) FILTER (WHERE debt_link)::int AS debt_count,
      COUNT(DISTINCT id)::int AS unique_count
    FROM candidate_cash_links
  ),

  cash_compaction_candidates AS MATERIALIZED (
    SELECT cm.id, cm.drawer_id, cm.user_id, cm.created_at,
      cm.movement_type, cm.currency, cm.direction, cm.amount,
      CASE
        WHEN cm.reason LIKE 'Void reversal for Sale #%' THEN 'void_reversal'
        WHEN cm.reason LIKE 'Correction settlement for Sale #%' THEN 'correction_settlement'
        WHEN cm.reason LIKE 'Customer debt repayment for Sale #%' THEN 'customer_debt_repayment'
        ELSE 'other'
      END AS financial_category,
      (cm.created_at IS NULL OR cm.created_at >= $1::date
        OR cm.customer_debt_payment_id IS NOT NULL
        OR cm.movement_type IS NULL
        OR cm.movement_type NOT IN ('sale_payment', 'change_returned')
        OR cm.currency IS NULL OR cm.currency NOT IN ('USD', 'LBP')
        OR cm.direction IS NULL OR cm.direction NOT IN ('IN', 'OUT')
        OR cm.amount IS NULL OR cm.amount < 0
        OR cm.drawer_id IS NULL OR cm.user_id IS NULL
        OR cd.id IS NULL OR cd.status IS DISTINCT FROM 'closed'
        OR cd.closed_at IS NULL OR cd.closed_at >= $1::date
        OR EXISTS (SELECT 1 FROM expenses e WHERE e.cash_movement_id = cm.id)
      ) AS invalid_candidate
    FROM cash_movements cm
    JOIN (SELECT DISTINCT id FROM candidate_cash_links) links ON links.id = cm.id
    LEFT JOIN cash_drawers cd ON cd.id = cm.drawer_id
  ),

  cash_archive_groups AS MATERIALIZED (
    SELECT drawer_id, user_id, EXTRACT(YEAR FROM created_at) AS archive_year,
      movement_type, currency, direction, financial_category,
      COUNT(*) AS original_count, SUM(amount) AS total_amount
    FROM cash_compaction_candidates
    WHERE NOT invalid_candidate
    GROUP BY drawer_id, user_id, EXTRACT(YEAR FROM created_at),
      movement_type, currency, direction, financial_category
  ),

  cash_compaction_stats AS (
    SELECT COUNT(*)::int AS archive_summary_records,
      COUNT(DISTINCT drawer_id)::int AS drawers_requiring_compaction,
      COALESCE(SUM(original_count), 0)::int AS candidate_movements,
      (SELECT COUNT(*)::int FROM cash_compaction_candidates WHERE invalid_candidate) AS invalid_candidate_movements,
      (SELECT COUNT(*)::int FROM cash_movements) AS original_movements
    FROM cash_archive_groups
  ),

    original_cash_integrity_rows AS MATERIALIZED (
    SELECT
      cm.id,
      cm.drawer_id,
      cm.user_id,
      EXTRACT(YEAR FROM cm.created_at) AS archive_year,
      cm.movement_type,
      cm.currency,
      cm.direction,
      cm.amount,
      CASE
        WHEN cm.reason LIKE 'Void reversal for Sale #%'
          THEN 'void_reversal'
        WHEN cm.reason LIKE 'Correction settlement for Sale #%'
          THEN 'correction_settlement'
        WHEN cm.reason LIKE 'Customer debt repayment for Sale #%'
          THEN 'customer_debt_repayment'
        ELSE 'other'
      END AS financial_category
    FROM cash_movements cm
  ),

  retained_cash_integrity_rows AS MATERIALIZED (
    SELECT o.*
    FROM original_cash_integrity_rows o
    WHERE NOT EXISTS (
      SELECT 1
      FROM cash_compaction_candidates c
      WHERE c.id = o.id
        AND NOT c.invalid_candidate
    )
  ),

  simulated_cash_integrity_rows AS MATERIALIZED (
    SELECT
      drawer_id,
      user_id,
      archive_year,
      movement_type,
      currency,
      direction,
      financial_category,
      amount AS total_amount,
      1::bigint AS represented_count
    FROM retained_cash_integrity_rows

    UNION ALL

    SELECT
      drawer_id,
      user_id,
      archive_year,
      movement_type,
      currency,
      direction,
      financial_category,
      total_amount,
      original_count AS represented_count
    FROM cash_archive_groups
  ),

  original_drawer_cash_totals AS MATERIALIZED (
    SELECT
      cd.id AS drawer_id,

      COALESCE(SUM(cm.amount) FILTER (
        WHERE cm.currency = 'USD'
          AND cm.direction = 'IN'
      ), 0) AS usd_in,

      COALESCE(SUM(cm.amount) FILTER (
        WHERE cm.currency = 'USD'
          AND cm.direction = 'OUT'
      ), 0) AS usd_out,

      COALESCE(SUM(cm.amount) FILTER (
        WHERE cm.currency = 'LBP'
          AND cm.direction = 'IN'
      ), 0) AS lbp_in,

      COALESCE(SUM(cm.amount) FILTER (
        WHERE cm.currency = 'LBP'
          AND cm.direction = 'OUT'
      ), 0) AS lbp_out

    FROM cash_drawers cd
    LEFT JOIN original_cash_integrity_rows cm
      ON cm.drawer_id = cd.id
    GROUP BY cd.id
  ),

  simulated_drawer_cash_totals AS MATERIALIZED (
    SELECT
      cd.id AS drawer_id,

      COALESCE(SUM(cm.total_amount) FILTER (
        WHERE cm.currency = 'USD'
          AND cm.direction = 'IN'
      ), 0) AS usd_in,

      COALESCE(SUM(cm.total_amount) FILTER (
        WHERE cm.currency = 'USD'
          AND cm.direction = 'OUT'
      ), 0) AS usd_out,

      COALESCE(SUM(cm.total_amount) FILTER (
        WHERE cm.currency = 'LBP'
          AND cm.direction = 'IN'
      ), 0) AS lbp_in,

      COALESCE(SUM(cm.total_amount) FILTER (
        WHERE cm.currency = 'LBP'
          AND cm.direction = 'OUT'
      ), 0) AS lbp_out

    FROM cash_drawers cd
    LEFT JOIN simulated_cash_integrity_rows cm
      ON cm.drawer_id = cd.id
    GROUP BY cd.id
  ),

  drawer_cash_comparison AS MATERIALIZED (
    SELECT
      o.drawer_id,

      o.usd_in IS DISTINCT FROM s.usd_in
        AS usd_in_mismatch,

      o.usd_out IS DISTINCT FROM s.usd_out
        AS usd_out_mismatch,

      o.lbp_in IS DISTINCT FROM s.lbp_in
        AS lbp_in_mismatch,

      o.lbp_out IS DISTINCT FROM s.lbp_out
        AS lbp_out_mismatch,

      (
        cd.opening_usd + o.usd_in - o.usd_out
      ) IS DISTINCT FROM (
        cd.opening_usd + s.usd_in - s.usd_out
      ) AS usd_balance_mismatch,

      (
        cd.opening_lbp + o.lbp_in - o.lbp_out
      ) IS DISTINCT FROM (
        cd.opening_lbp + s.lbp_in - s.lbp_out
      ) AS lbp_balance_mismatch

    FROM original_drawer_cash_totals o
    JOIN simulated_drawer_cash_totals s
      ON s.drawer_id = o.drawer_id
    JOIN cash_drawers cd
      ON cd.id = o.drawer_id
  ),

  original_cash_financial_groups AS MATERIALIZED (
    SELECT
      drawer_id,
      user_id,
      archive_year,
      movement_type,
      currency,
      direction,
      financial_category,
      SUM(amount) AS total_amount,
      COUNT(*)::numeric AS represented_count
    FROM original_cash_integrity_rows
    GROUP BY
      drawer_id,
      user_id,
      archive_year,
      movement_type,
      currency,
      direction,
      financial_category
  ),

  simulated_cash_financial_groups AS MATERIALIZED (
    SELECT
      drawer_id,
      user_id,
      archive_year,
      movement_type,
      currency,
      direction,
      financial_category,
      SUM(total_amount) AS total_amount,
      SUM(represented_count)::numeric AS represented_count
    FROM simulated_cash_integrity_rows
    GROUP BY
      drawer_id,
      user_id,
      archive_year,
      movement_type,
      currency,
      direction,
      financial_category
  ),

  cash_integrity_stats AS MATERIALIZED (
    SELECT

      (
        SELECT COUNT(*)::int
        FROM cash_drawers
      ) AS total_drawers,

      (
        SELECT COUNT(*)::int
        FROM original_cash_integrity_rows
      ) AS original_movements,

      (
        SELECT COUNT(*)::int
        FROM simulated_cash_integrity_rows
      ) AS simulated_movements,

      (
        SELECT COUNT(*)::int
        FROM retained_cash_integrity_rows
      ) AS retained_original_movements,

      (
        SELECT COUNT(*)::int
        FROM cash_archive_groups
      ) AS archive_summary_movements,

      (
        SELECT COALESCE(
          SUM(represented_count), 0
        )::int
        FROM simulated_cash_integrity_rows
      ) AS represented_original_movements,

      (
        SELECT COUNT(*)::int
        FROM drawer_cash_comparison
        WHERE usd_in_mismatch
      ) AS usd_in_mismatches,

      (
        SELECT COUNT(*)::int
        FROM drawer_cash_comparison
        WHERE usd_out_mismatch
      ) AS usd_out_mismatches,

      (
        SELECT COUNT(*)::int
        FROM drawer_cash_comparison
        WHERE lbp_in_mismatch
      ) AS lbp_in_mismatches,

      (
        SELECT COUNT(*)::int
        FROM drawer_cash_comparison
        WHERE lbp_out_mismatch
      ) AS lbp_out_mismatches,

      (
        SELECT COUNT(*)::int
        FROM drawer_cash_comparison
        WHERE usd_balance_mismatch
      ) AS usd_balance_mismatches,

      (
        SELECT COUNT(*)::int
        FROM drawer_cash_comparison
        WHERE lbp_balance_mismatch
      ) AS lbp_balance_mismatches,

      (
        SELECT COUNT(*)::int
        FROM (
          SELECT *
          FROM original_cash_financial_groups

          EXCEPT

          SELECT *
          FROM simulated_cash_financial_groups
        ) missing_groups
      ) AS missing_financial_groups,

      (
        SELECT COUNT(*)::int
        FROM (
          SELECT *
          FROM simulated_cash_financial_groups

          EXCEPT

          SELECT *
          FROM original_cash_financial_groups
        ) unexpected_groups
      ) AS unexpected_financial_groups,

      (
        SELECT COUNT(*)::int
        FROM cash_compaction_candidates c
        JOIN protected_drawers pd
          ON pd.id = c.drawer_id
        WHERE NOT c.invalid_candidate
      ) AS protected_drawer_movements,

      (
        SELECT COUNT(*)::int
        FROM original_cash_integrity_rows o
        LEFT JOIN cash_drawers cd
          ON cd.id = o.drawer_id
        WHERE o.currency IS NULL
           OR o.currency NOT IN ('USD', 'LBP')
           OR o.direction IS NULL
           OR o.direction NOT IN ('IN', 'OUT')
           OR o.amount IS NULL
           OR o.amount < 0
           OR o.drawer_id IS NULL
           OR cd.id IS NULL
      ) AS invalid_original_movements,

      (
        SELECT COUNT(*)::int
        FROM cash_compaction_candidates
        WHERE invalid_candidate
      ) AS invalid_candidate_movements
  ),

  candidate_offer_snapshots AS MATERIALIZED (
    SELECT os.id
    FROM sale_offer_snapshots os
    JOIN sale_items si ON si.id = os.sale_item_id
    JOIN candidate_sales cs ON cs.id = si.sale_id
  ),

  candidate_offer_components AS MATERIALIZED (
    SELECT ocs.id
    FROM sale_offer_component_snapshots ocs
    JOIN candidate_offer_snapshots os ON os.id = ocs.snapshot_id
  ),

  candidate_offer_allocations AS MATERIALIZED (
    SELECT a.id, a.batch_id
    FROM sale_offer_component_allocations a
    JOIN candidate_offer_components ocs ON ocs.id = a.component_snapshot_id
  ),

  stock_sale_references AS MATERIALIZED (
    SELECT sm.id,
      CASE WHEN r.sale_number BETWEEN 1 AND 9223372036854775807
        THEN r.sale_number::bigint ELSE NULL END AS sale_number
    FROM stock_movements sm
    CROSS JOIN LATERAL (
      SELECT SPLIT_PART(sm.reason, '#', 2)::numeric AS sale_number
    ) r
    WHERE sm.created_at < $1::date
      AND sm.reason ~ '^(Sale|Voided Sale|Correction for Sale) #[0-9]+$'
  ),

  candidate_stock_movements AS MATERIALIZED (
    SELECT r.id
    FROM stock_sale_references r
    JOIN sales s ON s.sale_number = r.sale_number
    JOIN candidate_sales cs ON cs.id = s.id
    LEFT JOIN protected_stock_movements psm ON psm.stock_movement_id = r.id
    WHERE psm.stock_movement_id IS NULL
  ),

  classified_stock_movements AS MATERIALIZED (
    SELECT sm.id, sm.product_id, sm.created_at,
      sm.quantity_before, sm.quantity_change, sm.quantity_after,
      (csm.id IS NOT NULL) AS is_candidate
    FROM stock_movements sm
    LEFT JOIN candidate_stock_movements csm ON csm.id = sm.id
  ),

  stock_runs AS (
    SELECT *, SUM(CASE WHEN is_candidate THEN 0 ELSE 1 END) OVER (
      PARTITION BY product_id ORDER BY created_at, id
      ROWS UNBOUNDED PRECEDING
    ) AS archive_group
    FROM classified_stock_movements
  ),

  stock_archive_groups AS MATERIALIZED (
    SELECT product_id, archive_group, COUNT(*) AS original_count,
      SUM(quantity_change) AS net_change,
      (ARRAY_AGG(id ORDER BY created_at, id))[1] AS first_id,
      MIN(created_at) AS first_created_at,
      (ARRAY_AGG(quantity_before ORDER BY created_at, id))[1] AS first_quantity,
      (ARRAY_AGG(quantity_after ORDER BY created_at DESC, id DESC))[1] AS last_quantity,
      COUNT(*) FILTER (WHERE quantity_before IS NULL OR quantity_after IS NULL
        OR quantity_change IS NULL) AS null_quantity_count
    FROM stock_runs
    WHERE is_candidate
    GROUP BY product_id, archive_group
  ),

  stock_compaction_stats AS (
    SELECT COUNT(*)::int AS archive_summary_records,
      COUNT(DISTINCT product_id)::int AS products_requiring_compaction,
      COALESCE(SUM(original_count), 0)::int AS candidate_movements,
      COUNT(*) FILTER (WHERE null_quantity_count > 0 OR
        ABS(first_quantity + net_change - last_quantity) > 0.000001)::int AS inconsistent_archive_groups,
      (SELECT COUNT(*)::int FROM stock_movements) AS original_movements
    FROM stock_archive_groups
  ),

  simulated_stock_chain AS MATERIALIZED (
    SELECT id, product_id, created_at, quantity_before, quantity_change, quantity_after,
      FALSE AS is_summary
    FROM classified_stock_movements WHERE NOT is_candidate
    UNION ALL
    SELECT first_id, product_id, first_created_at, first_quantity, net_change, last_quantity,
      TRUE AS is_summary
    FROM stock_archive_groups
  ),
  original_stock_chain_checks AS MATERIALIZED (
    SELECT *, LAG(quantity_after) OVER (PARTITION BY product_id ORDER BY created_at, id) AS previous_after,
      ROW_NUMBER() OVER (PARTITION BY product_id ORDER BY created_at, id) AS position
    FROM classified_stock_movements
  ),
  simulated_stock_chain_checks AS MATERIALIZED (
    SELECT *, LAG(quantity_after) OVER (PARTITION BY product_id ORDER BY created_at, id) AS previous_after,
      ROW_NUMBER() OVER (PARTITION BY product_id ORDER BY created_at, id) AS position,
      ROW_NUMBER() OVER (PARTITION BY product_id ORDER BY created_at DESC, id DESC) AS latest_position
    FROM simulated_stock_chain
  ),
  original_stock_net AS (
    SELECT product_id, SUM(quantity_change) AS net FROM classified_stock_movements GROUP BY product_id
  ),
  simulated_stock_net AS (
    SELECT product_id, SUM(quantity_change) AS net FROM simulated_stock_chain GROUP BY product_id
  ),
  stock_continuity_stats AS MATERIALIZED (
    SELECT
      (SELECT COUNT(*)::int FROM classified_stock_movements) AS original_movements,
      COUNT(*)::int AS simulated_movements,
      COUNT(*) FILTER (WHERE NOT is_summary)::int AS retained_original_movements,
      COUNT(*) FILTER (WHERE is_summary)::int AS archive_summary_movements,
      (SELECT COUNT(*)::int FROM original_stock_chain_checks WHERE position > 1 AND quantity_before IS DISTINCT FROM previous_after) AS original_continuity_gaps,
      COUNT(*) FILTER (WHERE position > 1 AND quantity_before IS DISTINCT FROM previous_after)::int AS simulated_continuity_gaps,
      COUNT(*) FILTER (WHERE ABS(quantity_before + quantity_change - quantity_after) > 0.000001)::int AS inconsistent_movements,
      COUNT(*) FILTER (WHERE quantity_before IS NULL OR quantity_change IS NULL OR quantity_after IS NULL OR created_at IS NULL)::int AS null_quantity_movements,
      (SELECT COUNT(*)::int FROM products p WHERE NOT EXISTS (SELECT 1 FROM simulated_stock_chain_checks c WHERE c.product_id = p.id)) AS products_without_history,
      (SELECT COUNT(*)::int FROM products p JOIN simulated_stock_chain_checks c ON c.product_id = p.id AND c.latest_position = 1 WHERE p.stock_quantity IS NULL OR c.quantity_after IS NULL OR ABS(p.stock_quantity - c.quantity_after) > 0.000001) AS latest_quantity_mismatches,
      (SELECT COUNT(*)::int FROM original_stock_net o FULL JOIN simulated_stock_net s USING (product_id) WHERE o.product_id IS NULL OR s.product_id IS NULL OR o.net IS DISTINCT FROM s.net) AS net_quantity_mismatches,
      (SELECT COUNT(*)::int FROM original_stock_chain_checks WHERE quantity_before IS NULL OR quantity_change IS NULL OR quantity_after IS NULL OR created_at IS NULL OR ABS(quantity_before + quantity_change - quantity_after) > 0.000001) AS original_inconsistent_movements
    FROM simulated_stock_chain_checks
  ),

  historical_empty_batches AS MATERIALIZED (
    SELECT b.id, b.purchase_item_id
    FROM product_batches b
    WHERE b.created_at < $1::date
      AND b.remaining_quantity = 0
  ),

  protected_standard_sale_batches AS MATERIALIZED (
    SELECT DISTINCT a.batch_id
    FROM sale_batch_allocations a
    JOIN historical_empty_batches b
      ON b.id = a.batch_id
    LEFT JOIN candidate_sale_items csi
      ON csi.id = a.sale_item_id
    WHERE csi.id IS NULL
       OR a.created_at IS NULL
       OR a.created_at >= $1::date
  ),

  protected_offer_batches AS MATERIALIZED (
    SELECT a.batch_id
    FROM sale_offer_component_allocations a
    JOIN historical_empty_batches b
      ON b.id = a.batch_id
    LEFT JOIN candidate_offer_allocations ca
      ON ca.id = a.id
    WHERE ca.id IS NULL
       OR a.created_at IS NULL
       OR a.created_at >= $1::date

    UNION

    SELECT a.batch_id
    FROM sale_offer_correction_allocations a
    JOIN historical_empty_batches b
      ON b.id = a.batch_id
    JOIN sale_offer_component_snapshots ocs
      ON ocs.id = a.component_snapshot_id
    JOIN sale_offer_snapshots os
      ON os.id = ocs.snapshot_id
    JOIN sale_items si
      ON si.id = os.sale_item_id
    JOIN sale_audit_logs sal
      ON sal.id = a.sale_audit_log_id
    LEFT JOIN candidate_sales cs1
      ON cs1.id = si.sale_id
    LEFT JOIN candidate_sales cs2
      ON cs2.id = sal.sale_id
    WHERE cs1.id IS NULL
       OR cs2.id IS NULL
       OR a.created_at IS NULL
       OR a.created_at >= $1::date
  ),

  protected_specialized_batches AS MATERIALIZED (
    SELECT batch_id
    FROM product_batch_movements

    UNION

    SELECT batch_id
    FROM supplier_returns

    UNION

    SELECT batch_id
    FROM inventory_reconciliation_allocations

    UNION

    SELECT batch_id
    FROM product_batch_adjustment_history

    UNION

    SELECT related_batch_id AS batch_id
    FROM product_batch_adjustment_history
    WHERE related_batch_id IS NOT NULL

    UNION

    SELECT batch_id
    FROM product_batch_expiry_history

    UNION

    SELECT batch_id
    FROM product_batch_metadata_history

    UNION

    SELECT batch_id
    FROM stock_movement_batch_allocations

    UNION

    SELECT batch_id
    FROM stock_movement_batch_additions
    WHERE created_at IS NULL
       OR created_at >= $1::date
  ),

  related_batch_stock_movements AS MATERIALIZED (
    SELECT DISTINCT a.stock_movement_id
    FROM stock_movement_batch_additions a
    JOIN historical_empty_batches b
      ON b.id = a.batch_id
  ),

  protected_batch_stock_movements AS MATERIALIZED (
    SELECT r.stock_movement_id
    FROM related_batch_stock_movements r
    JOIN stock_movements sm
      ON sm.id = r.stock_movement_id
    WHERE sm.created_at IS NULL
       OR sm.created_at >= $1::date

    UNION

    SELECT stock_movement_id
    FROM product_batch_movements
    WHERE stock_movement_id IS NOT NULL

    UNION

    SELECT stock_movement_id
    FROM inventory_reconciliation_allocations
    WHERE stock_movement_id IS NOT NULL

    UNION

    SELECT stock_movement_id
    FROM supplier_returns
    WHERE stock_movement_id IS NOT NULL

    UNION

    SELECT stock_movement_id
    FROM supplier_return_corrections
    WHERE stock_movement_id IS NOT NULL

    UNION

    SELECT stock_movement_id
    FROM stock_movement_batch_allocations

    UNION

    SELECT a.stock_movement_id
    FROM stock_movement_batch_additions a
    JOIN related_batch_stock_movements r
      ON r.stock_movement_id = a.stock_movement_id
    LEFT JOIN historical_empty_batches b
      ON b.id = a.batch_id
    WHERE b.id IS NULL
       OR a.created_at IS NULL
       OR a.created_at >= $1::date
  ),

  protected_stock_batches AS MATERIALIZED (
    SELECT DISTINCT a.batch_id
    FROM stock_movement_batch_additions a
    JOIN protected_batch_stock_movements p
      ON p.stock_movement_id = a.stock_movement_id
  ),

  classified_empty_batches AS MATERIALIZED (
    SELECT
      b.id,
      b.purchase_item_id,
      CASE
        WHEN EXISTS (
          SELECT 1
          FROM protected_standard_sale_batches p
          WHERE p.batch_id = b.id
        )
        OR EXISTS (
          SELECT 1
          FROM protected_offer_batches p
          WHERE p.batch_id = b.id
        )
        THEN 'retained_sales'

        WHEN EXISTS (
          SELECT 1
          FROM protected_specialized_batches p
          WHERE p.batch_id = b.id
        )
        THEN 'specialized_history'

        WHEN EXISTS (
          SELECT 1
          FROM protected_stock_batches p
          WHERE p.batch_id = b.id
        )
        THEN 'stock_dependencies'

        ELSE 'provisional_candidate'
      END AS cleanup_status
    FROM historical_empty_batches b
  ),

    candidate_batch_records AS MATERIALIZED (
    SELECT id
    FROM classified_empty_batches
    WHERE cleanup_status = 'provisional_candidate'
  ),

  simulated_product_batches AS MATERIALIZED (
    SELECT b.*
    FROM product_batches b
    WHERE NOT EXISTS (
      SELECT 1
      FROM candidate_batch_records cb
      WHERE cb.id = b.id
    )
  ),

  original_product_inventory AS MATERIALIZED (
    SELECT
      p.id AS product_id,
      p.stock_quantity,

      COALESCE(
        SUM(b.remaining_quantity), 0
      ) AS remaining_quantity,

      COALESCE(
        SUM(
          b.remaining_quantity * b.unit_cost_lbp
        ), 0
      ) AS inventory_value_lbp,

      COUNT(b.id) FILTER (
        WHERE b.remaining_quantity > 0
      ) AS active_batches

    FROM products p
    LEFT JOIN product_batches b
      ON b.product_id = p.id
    GROUP BY p.id, p.stock_quantity
  ),

  simulated_product_inventory AS MATERIALIZED (
    SELECT
      p.id AS product_id,
      p.stock_quantity,

      COALESCE(
        SUM(b.remaining_quantity), 0
      ) AS remaining_quantity,

      COALESCE(
        SUM(
          b.remaining_quantity * b.unit_cost_lbp
        ), 0
      ) AS inventory_value_lbp,

      COUNT(b.id) FILTER (
        WHERE b.remaining_quantity > 0
      ) AS active_batches

    FROM products p
    LEFT JOIN simulated_product_batches b
      ON b.product_id = p.id
    GROUP BY p.id, p.stock_quantity
  ),

  inventory_integrity_stats AS MATERIALIZED (
    SELECT
      (
        SELECT COUNT(*)::int
        FROM products
      ) AS total_products,

      (
        SELECT COUNT(*)::int
        FROM product_batches
      ) AS original_total_batches,

      (
        SELECT COUNT(*)::int
        FROM simulated_product_batches
      ) AS simulated_total_batches,

      (
        SELECT COUNT(*)::int
        FROM candidate_batch_records
      ) AS candidate_batches,

      (
        SELECT COUNT(*)::int
        FROM product_batches
        WHERE remaining_quantity > 0
      ) AS original_active_batches,

      (
        SELECT COUNT(*)::int
        FROM simulated_product_batches
        WHERE remaining_quantity > 0
      ) AS simulated_active_batches,

      (
        SELECT COALESCE(
          SUM(remaining_quantity), 0
        )::text
        FROM product_batches
      ) AS original_remaining_quantity,

      (
        SELECT COALESCE(
          SUM(remaining_quantity), 0
        )::text
        FROM simulated_product_batches
      ) AS simulated_remaining_quantity,

      (
        SELECT COALESCE(
          SUM(remaining_quantity * unit_cost_lbp), 0
        )::text
        FROM product_batches
      ) AS original_inventory_value_lbp,

      (
        SELECT COALESCE(
          SUM(remaining_quantity * unit_cost_lbp), 0
        )::text
        FROM simulated_product_batches
      ) AS simulated_inventory_value_lbp,

      (
        SELECT COUNT(*)::int
        FROM original_product_inventory
        WHERE stock_quantity IS NULL
           OR ABS(
             stock_quantity - remaining_quantity
           ) > 0.000001
      ) AS original_inventory_mismatches,

      (
        SELECT COUNT(*)::int
        FROM simulated_product_inventory
        WHERE stock_quantity IS NULL
           OR ABS(
             stock_quantity - remaining_quantity
           ) > 0.000001
      ) AS simulated_inventory_mismatches,

      (
        SELECT COUNT(*)::int
        FROM original_product_inventory o
        FULL OUTER JOIN simulated_product_inventory s
          ON s.product_id = o.product_id
        WHERE o.product_id IS NULL
           OR s.product_id IS NULL
           OR o.remaining_quantity IS DISTINCT FROM
              s.remaining_quantity
      ) AS product_quantity_mismatches,

      (
        SELECT COUNT(*)::int
        FROM original_product_inventory o
        FULL OUTER JOIN simulated_product_inventory s
          ON s.product_id = o.product_id
        WHERE o.product_id IS NULL
           OR s.product_id IS NULL
           OR o.inventory_value_lbp IS DISTINCT FROM
              s.inventory_value_lbp
      ) AS product_valuation_mismatches,

      (
        SELECT COUNT(*)::int
        FROM product_batches b
        LEFT JOIN simulated_product_batches s
          ON s.id = b.id
        WHERE b.remaining_quantity > 0
          AND (
            s.id IS NULL
            OR s.remaining_quantity IS DISTINCT FROM
               b.remaining_quantity
            OR s.unit_cost_lbp IS DISTINCT FROM
               b.unit_cost_lbp
            OR s.product_id IS DISTINCT FROM
               b.product_id
          )
      ) AS active_batch_mismatches,

      (
        SELECT COUNT(*)::int
        FROM candidate_batch_records cb
        JOIN product_batches b
          ON b.id = cb.id
        WHERE b.remaining_quantity IS DISTINCT FROM 0
      ) AS non_empty_candidate_batches,

      (
        SELECT COUNT(*)::int
        FROM product_batches
        WHERE remaining_quantity IS NULL
           OR remaining_quantity < 0
           OR (
             remaining_quantity > 0
             AND (
               unit_cost_lbp IS NULL
               OR unit_cost_lbp < 0
             )
           )
      ) AS invalid_batch_values
  ),

    candidate_supplier_batches AS MATERIALIZED (
    SELECT
      b.id,
      b.purchase_item_id
    FROM product_batches b
    JOIN candidate_batch_records cb
      ON cb.id = b.id
    WHERE b.purchase_item_id IS NOT NULL
  ),

  affected_supplier_purchase_items AS MATERIALIZED (
    SELECT DISTINCT
      purchase_item_id
    FROM candidate_supplier_batches
  ),

  affected_supplier_purchases AS MATERIALIZED (
    SELECT DISTINCT
      spi.purchase_id
    FROM supplier_purchase_items spi
    JOIN affected_supplier_purchase_items a
      ON a.purchase_item_id = spi.id
  ),

  supplier_integrity_stats AS MATERIALIZED (
    SELECT

      (
        SELECT COUNT(*)::int
        FROM supplier_purchases
      ) AS total_supplier_purchases,

      (
        SELECT COUNT(*)::int
        FROM supplier_purchase_items
      ) AS total_supplier_purchase_items,

      (
        SELECT COUNT(*)::int
        FROM supplier_returns
      ) AS total_supplier_returns,

      (
        SELECT COUNT(*)::int
        FROM supplier_return_corrections
      ) AS total_supplier_return_corrections,

      (
        SELECT COUNT(*)::int
        FROM candidate_supplier_batches
      ) AS candidate_purchase_batches,

      (
        SELECT COUNT(*)::int
        FROM affected_supplier_purchase_items
      ) AS affected_purchase_items,

      (
        SELECT COUNT(*)::int
        FROM affected_supplier_purchases
      ) AS affected_supplier_purchases,

      (
        SELECT COUNT(*)::int
        FROM affected_supplier_purchase_items a
        WHERE NOT EXISTS (
          SELECT 1
          FROM simulated_product_batches b
          WHERE b.purchase_item_id = a.purchase_item_id
        )
      ) AS purchase_items_losing_all_batches,

      (
        SELECT COUNT(*)::int
        FROM supplier_purchase_items spi
        LEFT JOIN supplier_purchases sp
          ON sp.id = spi.purchase_id
        WHERE sp.id IS NULL
      ) AS orphan_purchase_items,

      (
        SELECT COUNT(*)::int
        FROM simulated_product_batches b
        LEFT JOIN supplier_purchase_items spi
          ON spi.id = b.purchase_item_id
        WHERE b.purchase_item_id IS NOT NULL
          AND spi.id IS NULL
      ) AS orphan_retained_purchase_batches,

      (
        SELECT COUNT(*)::int
        FROM supplier_returns sr
        JOIN candidate_batch_records cb
          ON cb.id = sr.batch_id
      ) AS affected_supplier_returns,

      (
        SELECT COUNT(*)::int
        FROM supplier_return_corrections src
        JOIN supplier_returns sr
          ON sr.id = src.supplier_return_id
        JOIN candidate_batch_records cb
          ON cb.id = sr.batch_id
      ) AS affected_supplier_return_corrections,

      (
        SELECT COUNT(*)::int
        FROM supplier_purchases
        WHERE invoice_total_original IS NULL
           OR invoice_total_original < 0
           OR invoice_total_lbp IS NULL
           OR invoice_total_lbp < 0
      ) AS invalid_invoice_amounts
  ),

    dependency_integrity_stats AS MATERIALIZED (
    SELECT
      (
        SELECT COUNT(*)::int
        FROM candidate_sales
      ) AS candidate_sales,

      (
        SELECT COUNT(*)::int
        FROM candidate_batch_records
      ) AS candidate_batches,

      (
        SELECT COUNT(*)::int
        FROM candidate_sales cs
        JOIN sales s ON s.id = cs.id
        WHERE s.payment_status IS DISTINCT FROM 'paid'
           OR s.created_at IS NULL
           OR s.created_at >= $1::date
      ) AS invalid_candidate_sales,

      (
        SELECT COUNT(*)::int
        FROM candidate_batch_records cb
        JOIN product_batches b ON b.id = cb.id
        WHERE b.remaining_quantity IS DISTINCT FROM 0
           OR b.created_at IS NULL
           OR b.created_at >= $1::date
      ) AS invalid_candidate_batches,

      (
        SELECT COUNT(*)::int
        FROM cash_movements cm
        LEFT JOIN candidate_sales cs
          ON cs.id = cm.sale_id
        LEFT JOIN candidate_debt_payment_records dp
          ON dp.id = cm.customer_debt_payment_id
        WHERE (
          cs.id IS NOT NULL
          OR dp.id IS NOT NULL
        )
        AND NOT EXISTS (
          SELECT 1
          FROM cash_compaction_candidates c
          WHERE c.id = cm.id
            AND NOT c.invalid_candidate
        )
      ) AS retained_cash_sale_references,

      (
        SELECT COUNT(*)::int
        FROM expenses e
        JOIN cash_compaction_candidates c
          ON c.id = e.cash_movement_id
        WHERE NOT c.invalid_candidate
      ) AS retained_expense_references,

      (
        SELECT COUNT(*)::int
        FROM product_batch_movements m
        JOIN candidate_sales cs
          ON cs.id = m.sale_id
      ) AS retained_ledger_sale_references,

      (
        SELECT COUNT(*)::int
        FROM product_batch_movements m
        JOIN candidate_batch_records cb
          ON cb.id = m.batch_id
      ) AS retained_ledger_batch_references,

      (
        SELECT COUNT(*)::int
        FROM product_batch_movements m
        JOIN candidate_stock_movements csm
          ON csm.id = m.stock_movement_id
      ) AS retained_ledger_stock_references,

      (
        SELECT COUNT(*)::int
        FROM sale_batch_allocations a
        JOIN candidate_batch_records cb
          ON cb.id = a.batch_id
        LEFT JOIN candidate_fifo_allocations ca
          ON ca.id = a.id
        WHERE ca.id IS NULL
           OR a.created_at IS NULL
           OR a.created_at >= $1::date
      ) AS retained_standard_allocation_references,

      (
        SELECT COUNT(*)::int
        FROM sale_offer_component_allocations a
        JOIN candidate_batch_records cb
          ON cb.id = a.batch_id
        LEFT JOIN candidate_offer_allocations ca
          ON ca.id = a.id
        WHERE ca.id IS NULL
           OR a.created_at IS NULL
           OR a.created_at >= $1::date
      ) AS retained_offer_allocation_references,

      (
        SELECT COUNT(*)::int
        FROM sale_offer_correction_allocations a
        JOIN candidate_batch_records cb
          ON cb.id = a.batch_id
        JOIN sale_offer_component_snapshots ocs
          ON ocs.id = a.component_snapshot_id
        JOIN sale_offer_snapshots os
          ON os.id = ocs.snapshot_id
        JOIN sale_items si
          ON si.id = os.sale_item_id
        JOIN sale_audit_logs sal
          ON sal.id = a.sale_audit_log_id
        LEFT JOIN candidate_sales cs1
          ON cs1.id = si.sale_id
        LEFT JOIN candidate_sales cs2
          ON cs2.id = sal.sale_id
        WHERE cs1.id IS NULL
           OR cs2.id IS NULL
           OR a.created_at IS NULL
           OR a.created_at >= $1::date
      ) AS retained_offer_correction_references,

      (
        SELECT COUNT(*)::int
        FROM candidate_batch_records cb
        JOIN protected_specialized_batches p
          ON p.batch_id = cb.id
      ) AS retained_specialized_batch_references,

      (
        SELECT COUNT(*)::int
        FROM (
          SELECT a.stock_movement_id
          FROM stock_movement_batch_additions a
          LEFT JOIN candidate_batch_records cb
            ON cb.id = a.batch_id
          GROUP BY a.stock_movement_id
          HAVING BOOL_OR(cb.id IS NOT NULL)
             AND BOOL_OR(cb.id IS NULL)
        ) conflicts
      ) AS shared_stock_movement_conflicts,

      (
        SELECT COUNT(*)::int
        FROM candidate_stock_movements csm
        JOIN protected_stock_movements psm
          ON psm.stock_movement_id = csm.id
      ) AS protected_stock_movement_conflicts,

      (
        SELECT COUNT(*)::int
        FROM (
          SELECT cl.id
          FROM sale_offer_correction_lines cl
          JOIN sale_items si
            ON si.id = cl.sale_item_id
          JOIN sale_audit_logs sal
            ON sal.id = cl.sale_audit_log_id
          LEFT JOIN candidate_sales cs1
            ON cs1.id = si.sale_id
          LEFT JOIN candidate_sales cs2
            ON cs2.id = sal.sale_id
          WHERE (cs1.id IS NULL) <>
                (cs2.id IS NULL)

          UNION ALL

          SELECT a.id
          FROM sale_offer_correction_allocations a
          JOIN sale_offer_component_snapshots ocs
            ON ocs.id = a.component_snapshot_id
          JOIN sale_offer_snapshots os
            ON os.id = ocs.snapshot_id
          JOIN sale_items si
            ON si.id = os.sale_item_id
          JOIN sale_audit_logs sal
            ON sal.id = a.sale_audit_log_id
          LEFT JOIN candidate_sales cs1
            ON cs1.id = si.sale_id
          LEFT JOIN candidate_sales cs2
            ON cs2.id = sal.sale_id
          WHERE (cs1.id IS NULL) <>
                (cs2.id IS NULL)
        ) conflicts
      ) AS cross_sale_correction_conflicts,

      (
        SELECT COUNT(*)::int
        FROM stock_movement_batch_additions a
        JOIN candidate_batch_records cb
          ON cb.id = a.batch_id
      ) AS batch_addition_records_requiring_removal,

      (
        SELECT ABS(
          original_movements -
          represented_original_movements
        )::int
        FROM cash_integrity_stats
      ) AS cash_representation_mismatches,

      (
        SELECT ABS(
          (SELECT COUNT(*) FROM candidate_stock_movements)
          -
          (
            SELECT COALESCE(SUM(original_count), 0)
            FROM stock_archive_groups
          )
        )::int
      ) AS stock_representation_mismatches
  ),

  batch_eligibility_stats AS MATERIALIZED (
    SELECT
      COUNT(*)::int AS historical_empty_batches,

      COUNT(*) FILTER (
        WHERE cleanup_status = 'provisional_candidate'
      )::int AS provisional_candidates,

      COUNT(*) FILTER (
        WHERE cleanup_status = 'retained_sales'
      )::int AS protected_retained_sales,

      COUNT(*) FILTER (
        WHERE cleanup_status = 'specialized_history'
      )::int AS protected_specialized_history,

      COUNT(*) FILTER (
        WHERE cleanup_status = 'stock_dependencies'
      )::int AS protected_stock_dependencies,

      COUNT(*) FILTER (
        WHERE cleanup_status = 'provisional_candidate'
          AND purchase_item_id IS NOT NULL
      )::int AS provisional_purchase_batches,

      COUNT(*) FILTER (
        WHERE cleanup_status = 'provisional_candidate'
          AND purchase_item_id IS NULL
      )::int AS provisional_non_purchase_batches

    FROM classified_empty_batches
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
  SELECT direct_count FROM candidate_cash_stats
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
  SELECT debt_count FROM candidate_cash_stats
) AS candidate_debt_cash_movements,

(
  SELECT unique_count FROM candidate_cash_stats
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
  SELECT COUNT(*)::int FROM expenses e WHERE EXISTS (SELECT 1 FROM candidate_cash_links c WHERE c.id = e.cash_movement_id)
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
  SELECT COUNT(*)::int FROM candidate_offer_snapshots
) AS candidate_offer_snapshots,

(
  SELECT COUNT(*)::int FROM candidate_offer_components
) AS candidate_offer_component_snapshots,

(
  SELECT COUNT(*)::int FROM candidate_offer_allocations
) AS candidate_offer_fifo_allocations,

(
  SELECT COUNT(*)::int FROM candidate_offer_allocations a JOIN product_batches b ON b.id = a.batch_id WHERE b.remaining_quantity > 0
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
  , (SELECT original_movements FROM stock_compaction_stats) AS original_movements
  , (SELECT candidate_movements FROM stock_compaction_stats) AS candidate_movements
  , (SELECT original_movements - candidate_movements FROM stock_compaction_stats) AS retained_movements
  , (SELECT archive_summary_records FROM stock_compaction_stats) AS archive_summary_records
  , (SELECT products_requiring_compaction FROM stock_compaction_stats) AS products_requiring_compaction
  , (SELECT inconsistent_archive_groups FROM stock_compaction_stats) AS inconsistent_archive_groups
  , (SELECT candidate_movements - archive_summary_records FROM stock_compaction_stats) AS net_records_removed
  , (SELECT original_movements - candidate_movements + archive_summary_records FROM stock_compaction_stats) AS projected_final_movements
   , (SELECT original_movements FROM cash_compaction_stats) AS cash_original_movements
   , (SELECT candidate_movements FROM cash_compaction_stats) AS cash_candidate_movements
   , (SELECT original_movements - candidate_movements FROM cash_compaction_stats) AS cash_retained_movements
   , (SELECT archive_summary_records FROM cash_compaction_stats) AS cash_archive_summary_records
   , (SELECT drawers_requiring_compaction FROM cash_compaction_stats) AS cash_drawers_requiring_compaction
   , (SELECT invalid_candidate_movements FROM cash_compaction_stats) AS cash_invalid_candidate_movements
   , (SELECT candidate_movements - archive_summary_records FROM cash_compaction_stats) AS cash_net_records_removed
   , (SELECT original_movements - candidate_movements + archive_summary_records FROM cash_compaction_stats) AS cash_projected_final_movements
   , (
       SELECT ROW_TO_JSON(c)
       FROM cash_integrity_stats c
     ) AS cash_integrity

   , (
       SELECT ROW_TO_JSON(s)
       FROM supplier_integrity_stats s
     ) AS supplier_integrity

   , (SELECT historical_empty_batches
      FROM batch_eligibility_stats)
      AS historical_empty_batches

   , (SELECT provisional_candidates
      FROM batch_eligibility_stats)
      AS provisional_batch_candidates

   , (SELECT protected_retained_sales
      FROM batch_eligibility_stats)
      AS protected_batch_retained_sales

   , (SELECT protected_specialized_history
      FROM batch_eligibility_stats)
      AS protected_batch_specialized_history

   , (SELECT protected_stock_dependencies
      FROM batch_eligibility_stats)
      AS protected_batch_stock_dependencies

   , (SELECT provisional_purchase_batches
      FROM batch_eligibility_stats)
      AS provisional_purchase_batches

   , (SELECT provisional_non_purchase_batches
      FROM batch_eligibility_stats)
           AS provisional_non_purchase_batches

   , (
       SELECT total_customers
       FROM customer_debt_integrity_stats
     ) AS debt_total_customers

   , (
       SELECT original_customers_with_debt
       FROM customer_debt_integrity_stats
     ) AS original_customers_with_debt

   , (
       SELECT simulated_customers_with_debt
       FROM customer_debt_integrity_stats
     ) AS simulated_customers_with_debt

   , (
       SELECT original_outstanding_receipts
       FROM customer_debt_integrity_stats
     ) AS original_outstanding_receipts

   , (
       SELECT simulated_outstanding_receipts
       FROM customer_debt_integrity_stats
     ) AS simulated_outstanding_receipts

   , (
       SELECT original_outstanding_debt_lbp
       FROM customer_debt_integrity_stats
     ) AS original_outstanding_debt_lbp

   , (
       SELECT simulated_outstanding_debt_lbp
       FROM customer_debt_integrity_stats
     ) AS simulated_outstanding_debt_lbp

   , (
       SELECT candidate_debt_payments
       FROM customer_debt_integrity_stats
     ) AS integrity_candidate_debt_payments

   , (
       SELECT retained_debt_payments
       FROM customer_debt_integrity_stats
     ) AS integrity_retained_debt_payments

   , (
       SELECT customer_balance_mismatches
       FROM customer_debt_integrity_stats
     ) AS customer_balance_mismatches

   , (
       SELECT receipt_balance_mismatches
       FROM customer_debt_integrity_stats
     ) AS receipt_balance_mismatches

   , (
       SELECT missing_outstanding_payments
       FROM customer_debt_integrity_stats
     ) AS missing_outstanding_payments

   , (
       SELECT orphan_retained_payments
       FROM customer_debt_integrity_stats
     ) AS orphan_retained_payments

   , (
       SELECT total_products
       FROM inventory_integrity_stats
     ) AS inventory_total_products

   , (
       SELECT original_total_batches
       FROM inventory_integrity_stats
     ) AS inventory_original_total_batches

   , (
       SELECT simulated_total_batches
       FROM inventory_integrity_stats
     ) AS inventory_simulated_total_batches

   , (
       SELECT candidate_batches
       FROM inventory_integrity_stats
     ) AS inventory_candidate_batches

   , (
       SELECT original_active_batches
       FROM inventory_integrity_stats
     ) AS inventory_original_active_batches

   , (
       SELECT simulated_active_batches
       FROM inventory_integrity_stats
     ) AS inventory_simulated_active_batches

   , (
       SELECT original_remaining_quantity
       FROM inventory_integrity_stats
     ) AS inventory_original_remaining_quantity

   , (
       SELECT simulated_remaining_quantity
       FROM inventory_integrity_stats
     ) AS inventory_simulated_remaining_quantity

   , (
       SELECT original_inventory_value_lbp
       FROM inventory_integrity_stats
     ) AS inventory_original_value_lbp

   , (
       SELECT simulated_inventory_value_lbp
       FROM inventory_integrity_stats
     ) AS inventory_simulated_value_lbp

   , (
       SELECT original_inventory_mismatches
       FROM inventory_integrity_stats
     ) AS inventory_original_mismatches

   , (
       SELECT simulated_inventory_mismatches
       FROM inventory_integrity_stats
     ) AS inventory_simulated_mismatches

   , (
       SELECT product_quantity_mismatches
       FROM inventory_integrity_stats
     ) AS inventory_product_quantity_mismatches

   , (
       SELECT product_valuation_mismatches
       FROM inventory_integrity_stats
     ) AS inventory_product_valuation_mismatches

   , (
       SELECT active_batch_mismatches
       FROM inventory_integrity_stats
     ) AS inventory_active_batch_mismatches

   , (
       SELECT non_empty_candidate_batches
       FROM inventory_integrity_stats
     ) AS inventory_non_empty_candidate_batches

   , (
       SELECT invalid_batch_values
       FROM inventory_integrity_stats
     ) AS inventory_invalid_batch_values

   , (SELECT original_movements FROM stock_continuity_stats) AS continuity_original_movements
   , (SELECT simulated_movements FROM stock_continuity_stats) AS continuity_simulated_movements
   , (SELECT retained_original_movements FROM stock_continuity_stats) AS continuity_retained_original_movements
   , (SELECT archive_summary_movements FROM stock_continuity_stats) AS continuity_archive_summary_movements
   , (SELECT original_continuity_gaps FROM stock_continuity_stats) AS continuity_original_continuity_gaps
   , (SELECT simulated_continuity_gaps FROM stock_continuity_stats) AS continuity_simulated_continuity_gaps
   , (SELECT inconsistent_movements FROM stock_continuity_stats) AS continuity_inconsistent_movements
   , (SELECT null_quantity_movements FROM stock_continuity_stats) AS continuity_null_quantity_movements
   , (SELECT products_without_history FROM stock_continuity_stats) AS continuity_products_without_history
   , (SELECT latest_quantity_mismatches FROM stock_continuity_stats) AS continuity_latest_quantity_mismatches
   , (SELECT net_quantity_mismatches FROM stock_continuity_stats) AS continuity_net_quantity_mismatches
   , (SELECT original_inconsistent_movements FROM stock_continuity_stats) AS continuity_original_inconsistent_movements

      , (
       SELECT ROW_TO_JSON(d)
       FROM dependency_integrity_stats d
     ) AS dependency_integrity

  FROM classified_sales  `,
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
    const d = sales.dependency_integrity

    const dependencyIntegrity = {
      candidateSales: d.candidate_sales,
      candidateBatches: d.candidate_batches,

      invalidCandidateSales: d.invalid_candidate_sales,

      invalidCandidateBatches: d.invalid_candidate_batches,

      retainedCashSaleReferences: d.retained_cash_sale_references,

      retainedExpenseReferences: d.retained_expense_references,

      retainedLedgerSaleReferences: d.retained_ledger_sale_references,

      retainedLedgerBatchReferences: d.retained_ledger_batch_references,

      retainedLedgerStockReferences: d.retained_ledger_stock_references,

      retainedStandardAllocationReferences: d.retained_standard_allocation_references,

      retainedOfferAllocationReferences: d.retained_offer_allocation_references,

      retainedOfferCorrectionReferences: d.retained_offer_correction_references,

      retainedSpecializedBatchReferences: d.retained_specialized_batch_references,

      sharedStockMovementConflicts: d.shared_stock_movement_conflicts,

      protectedStockMovementConflicts: d.protected_stock_movement_conflicts,

      crossSaleCorrectionConflicts: d.cross_sale_correction_conflicts,

      batchAdditionRecordsRequiringRemoval: d.batch_addition_records_requiring_removal,

      cashRepresentationMismatches: d.cash_representation_mismatches,

      stockRepresentationMismatches: d.stock_representation_mismatches,

      passed:
        d.invalid_candidate_sales === 0 &&
        d.invalid_candidate_batches === 0 &&
        d.retained_cash_sale_references === 0 &&
        d.retained_expense_references === 0 &&
        d.retained_ledger_sale_references === 0 &&
        d.retained_ledger_batch_references === 0 &&
        d.retained_ledger_stock_references === 0 &&
        d.retained_standard_allocation_references === 0 &&
        d.retained_offer_allocation_references === 0 &&
        d.retained_offer_correction_references === 0 &&
        d.retained_specialized_batch_references === 0 &&
        d.shared_stock_movement_conflicts === 0 &&
        d.protected_stock_movement_conflicts === 0 &&
        d.cross_sale_correction_conflicts === 0 &&
        d.cash_representation_mismatches === 0 &&
        d.stock_representation_mismatches === 0 &&
        d.candidate_sales === sales.paid_candidates &&
        d.candidate_batches === sales.provisional_batch_candidates
    }
    const batches = batchesResult.rows[0]

    await client.query('COMMIT')

    const preview: Omit<DataCleanupPreview, 'overallIntegrity'> = {
      cutoffDate,
      dependencyIntegrity,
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

      stockCompaction: {
        originalMovements: sales.original_movements,
        candidateMovements: sales.candidate_movements,
        retainedMovements: sales.retained_movements,
        archiveSummaryRecords: sales.archive_summary_records,
        productsRequiringCompaction: sales.products_requiring_compaction,
        inconsistentArchiveGroups: sales.inconsistent_archive_groups,
        netRecordsRemoved: sales.net_records_removed,
        projectedFinalMovements: sales.projected_final_movements
      },
      cashIntegrity: {
        totalDrawers: sales.cash_integrity.total_drawers,

        originalMovements: sales.cash_integrity.original_movements,

        simulatedMovements: sales.cash_integrity.simulated_movements,

        retainedOriginalMovements: sales.cash_integrity.retained_original_movements,

        archiveSummaryMovements: sales.cash_integrity.archive_summary_movements,

        representedOriginalMovements: sales.cash_integrity.represented_original_movements,

        usdInMismatches: sales.cash_integrity.usd_in_mismatches,

        usdOutMismatches: sales.cash_integrity.usd_out_mismatches,

        lbpInMismatches: sales.cash_integrity.lbp_in_mismatches,

        lbpOutMismatches: sales.cash_integrity.lbp_out_mismatches,

        usdBalanceMismatches: sales.cash_integrity.usd_balance_mismatches,

        lbpBalanceMismatches: sales.cash_integrity.lbp_balance_mismatches,

        missingFinancialGroups: sales.cash_integrity.missing_financial_groups,

        unexpectedFinancialGroups: sales.cash_integrity.unexpected_financial_groups,

        protectedDrawerMovements: sales.cash_integrity.protected_drawer_movements,

        invalidOriginalMovements: sales.cash_integrity.invalid_original_movements,

        invalidCandidateMovements: sales.cash_integrity.invalid_candidate_movements,

        passed:
          sales.cash_integrity.usd_in_mismatches === 0 &&
          sales.cash_integrity.usd_out_mismatches === 0 &&
          sales.cash_integrity.lbp_in_mismatches === 0 &&
          sales.cash_integrity.lbp_out_mismatches === 0 &&
          sales.cash_integrity.usd_balance_mismatches === 0 &&
          sales.cash_integrity.lbp_balance_mismatches === 0 &&
          sales.cash_integrity.missing_financial_groups === 0 &&
          sales.cash_integrity.unexpected_financial_groups === 0 &&
          sales.cash_integrity.protected_drawer_movements === 0 &&
          sales.cash_integrity.invalid_original_movements === 0 &&
          sales.cash_integrity.invalid_candidate_movements === 0 &&
          sales.cash_integrity.original_movements ===
            sales.cash_integrity.represented_original_movements &&
          sales.cash_integrity.simulated_movements ===
            sales.cash_integrity.retained_original_movements +
              sales.cash_integrity.archive_summary_movements &&
          sales.cash_integrity.simulated_movements === sales.cash_projected_final_movements
      },

      cashCompaction: {
        originalMovements: sales.cash_original_movements,
        candidateMovements: sales.cash_candidate_movements,
        retainedMovements: sales.cash_retained_movements,
        archiveSummaryRecords: sales.cash_archive_summary_records,
        drawersRequiringCompaction: sales.cash_drawers_requiring_compaction,
        invalidCandidateMovements: sales.cash_invalid_candidate_movements,
        netRecordsRemoved: sales.cash_net_records_removed,
        projectedFinalMovements: sales.cash_projected_final_movements
      },

      stockContinuityIntegrity: {
        originalMovements: sales.continuity_original_movements,
        simulatedMovements: sales.continuity_simulated_movements,
        retainedOriginalMovements: sales.continuity_retained_original_movements,
        archiveSummaryMovements: sales.continuity_archive_summary_movements,
        originalContinuityGaps: sales.continuity_original_continuity_gaps,
        simulatedContinuityGaps: sales.continuity_simulated_continuity_gaps,
        inconsistentMovements: sales.continuity_inconsistent_movements,
        nullQuantityMovements: sales.continuity_null_quantity_movements,
        productsWithoutHistory: sales.continuity_products_without_history,
        latestQuantityMismatches: sales.continuity_latest_quantity_mismatches,
        netQuantityMismatches: sales.continuity_net_quantity_mismatches,
        originalInconsistentMovements: sales.continuity_original_inconsistent_movements,
        passed:
          sales.continuity_original_continuity_gaps === 0 &&
          sales.continuity_simulated_continuity_gaps === 0 &&
          sales.continuity_inconsistent_movements === 0 &&
          sales.continuity_null_quantity_movements === 0 &&
          sales.continuity_products_without_history === 0 &&
          sales.continuity_latest_quantity_mismatches === 0 &&
          sales.continuity_net_quantity_mismatches === 0 &&
          sales.continuity_original_inconsistent_movements === 0 &&
          sales.continuity_simulated_movements === sales.projected_final_movements &&
          sales.continuity_archive_summary_movements === sales.archive_summary_records &&
          sales.continuity_retained_original_movements === sales.retained_movements &&
          sales.inconsistent_archive_groups === 0
      },

      supplierIntegrity: {
        totalSupplierPurchases: sales.supplier_integrity.total_supplier_purchases,

        totalSupplierPurchaseItems: sales.supplier_integrity.total_supplier_purchase_items,

        totalSupplierReturns: sales.supplier_integrity.total_supplier_returns,

        totalSupplierReturnCorrections: sales.supplier_integrity.total_supplier_return_corrections,

        candidatePurchaseBatches: sales.supplier_integrity.candidate_purchase_batches,

        affectedPurchaseItems: sales.supplier_integrity.affected_purchase_items,

        affectedSupplierPurchases: sales.supplier_integrity.affected_supplier_purchases,

        purchaseItemsLosingAllBatches: sales.supplier_integrity.purchase_items_losing_all_batches,

        orphanPurchaseItems: sales.supplier_integrity.orphan_purchase_items,

        orphanRetainedPurchaseBatches: sales.supplier_integrity.orphan_retained_purchase_batches,

        affectedSupplierReturns: sales.supplier_integrity.affected_supplier_returns,

        affectedSupplierReturnCorrections:
          sales.supplier_integrity.affected_supplier_return_corrections,

        invalidInvoiceAmounts: sales.supplier_integrity.invalid_invoice_amounts,

        passed:
          sales.supplier_integrity.orphan_purchase_items === 0 &&
          sales.supplier_integrity.orphan_retained_purchase_batches === 0 &&
          sales.supplier_integrity.affected_supplier_returns === 0 &&
          sales.supplier_integrity.affected_supplier_return_corrections === 0 &&
          sales.supplier_integrity.invalid_invoice_amounts === 0 &&
          sales.supplier_integrity.candidate_purchase_batches === sales.provisional_purchase_batches
      },

      inventoryIntegrity: {
        totalProducts: sales.inventory_total_products,

        originalTotalBatches: sales.inventory_original_total_batches,

        simulatedTotalBatches: sales.inventory_simulated_total_batches,

        candidateBatches: sales.inventory_candidate_batches,

        originalActiveBatches: sales.inventory_original_active_batches,

        simulatedActiveBatches: sales.inventory_simulated_active_batches,

        originalRemainingQuantity: sales.inventory_original_remaining_quantity,

        simulatedRemainingQuantity: sales.inventory_simulated_remaining_quantity,

        originalInventoryValueLbp: sales.inventory_original_value_lbp,

        simulatedInventoryValueLbp: sales.inventory_simulated_value_lbp,

        originalInventoryMismatches: sales.inventory_original_mismatches,

        simulatedInventoryMismatches: sales.inventory_simulated_mismatches,

        productQuantityMismatches: sales.inventory_product_quantity_mismatches,

        productValuationMismatches: sales.inventory_product_valuation_mismatches,

        activeBatchMismatches: sales.inventory_active_batch_mismatches,

        nonEmptyCandidateBatches: sales.inventory_non_empty_candidate_batches,

        invalidBatchValues: sales.inventory_invalid_batch_values,

        passed:
          sales.inventory_original_mismatches === 0 &&
          sales.inventory_simulated_mismatches === 0 &&
          sales.inventory_product_quantity_mismatches === 0 &&
          sales.inventory_product_valuation_mismatches === 0 &&
          sales.inventory_active_batch_mismatches === 0 &&
          sales.inventory_non_empty_candidate_batches === 0 &&
          sales.inventory_invalid_batch_values === 0 &&
          sales.inventory_original_active_batches === sales.inventory_simulated_active_batches &&
          sales.inventory_original_total_batches - sales.inventory_candidate_batches ===
            sales.inventory_simulated_total_batches
      },

      customerDebtIntegrity: {
        totalCustomers: sales.debt_total_customers,

        originalCustomersWithDebt: sales.original_customers_with_debt,

        simulatedCustomersWithDebt: sales.simulated_customers_with_debt,

        originalOutstandingReceipts: sales.original_outstanding_receipts,

        simulatedOutstandingReceipts: sales.simulated_outstanding_receipts,

        originalOutstandingDebtLbp: sales.original_outstanding_debt_lbp,

        simulatedOutstandingDebtLbp: sales.simulated_outstanding_debt_lbp,

        candidateDebtPayments: sales.integrity_candidate_debt_payments,

        retainedDebtPayments: sales.integrity_retained_debt_payments,

        customerBalanceMismatches: sales.customer_balance_mismatches,

        receiptBalanceMismatches: sales.receipt_balance_mismatches,

        missingOutstandingPayments: sales.missing_outstanding_payments,

        orphanRetainedPayments: sales.orphan_retained_payments,

        passed:
          sales.customer_balance_mismatches === 0 &&
          sales.receipt_balance_mismatches === 0 &&
          sales.missing_outstanding_payments === 0 &&
          sales.orphan_retained_payments === 0 &&
          sales.original_customers_with_debt === sales.simulated_customers_with_debt &&
          sales.original_outstanding_receipts === sales.simulated_outstanding_receipts &&
          sales.original_outstanding_debt_lbp === sales.simulated_outstanding_debt_lbp
      },

      batches: {
        total: batches.total,
        emptyCandidates: batches.empty_candidates,
        protectedActive: batches.protected_active,
        protectedDependencies: batches.protected_dependencies,
        historicalEmptyBatches: sales.historical_empty_batches,
        provisionalCandidates: sales.provisional_batch_candidates,
        protectedRetainedSales: sales.protected_batch_retained_sales,
        protectedSpecializedHistory: sales.protected_batch_specialized_history,
        protectedStockDependencies: sales.protected_batch_stock_dependencies,
        provisionalPurchaseBatches: sales.provisional_purchase_batches,
        provisionalNonPurchaseBatches: sales.provisional_non_purchase_batches
      }
    }

    const overallIntegrity = {
      customerDebt: preview.customerDebtIntegrity.passed,
      inventory: preview.inventoryIntegrity.passed,
      stockContinuity: preview.stockContinuityIntegrity.passed,
      cash: preview.cashIntegrity.passed,
      supplier: preview.supplierIntegrity.passed,
      dependencies: preview.dependencyIntegrity.passed,

      passed:
        preview.customerDebtIntegrity.passed &&
        preview.inventoryIntegrity.passed &&
        preview.stockContinuityIntegrity.passed &&
        preview.cashIntegrity.passed &&
        preview.supplierIntegrity.passed &&
        preview.dependencyIntegrity.passed
    }

    return {
      ...preview,
      overallIntegrity
    }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
