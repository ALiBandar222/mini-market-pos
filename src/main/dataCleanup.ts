import { pool } from './database'
import type { PoolClient } from 'pg'
import { cleanupCandidateSql } from './dataCleanupCandidateSql'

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
    existingArchiveSummaries: number
    existingArchivedOriginalMovements: number
    originalPhysicalRecords: number
    originalRepresentedMovements: number
    projectedPhysicalRecords: number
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
    originalLiveMovements: number
    existingArchiveSummaries: number
    existingArchivedOriginalMovements: number
    originalPhysicalRecords: number
    originalRepresentedMovements: number
    projectedPhysicalRecords: number
    invalidExistingArchiveSummaries: number
    uncompletedArchiveSummaries: number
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

  fifoCompaction: {
    originalLiveAllocations: number
    existingArchiveSummaries: number
    existingArchivedAllocations: number
    originalPhysicalRecords: number
    originalRepresentedAllocations: number
    simulatedRepresentedAllocations: number
    retainedLiveAllocations: number
    projectedPhysicalRecords: number
    invalidExistingArchiveSummaries: number
    uncompletedArchiveSummaries: number
    globalAllocationCountMismatches: number
    globalQuantityMismatches: number
    globalCostMismatches: number
    candidateAllocations: number
    archiveSummaryRecords: number
    representedAllocations: number
    affectedBatches: number
    affectedActiveBatches: number
    activeBatchAllocations: number
    activeBatchArchiveRecords: number
    originalQuantityRemoved: string
    archivedQuantityRemoved: string
    originalCostLbp: string
    archivedCostLbp: string
    allocationCountMismatches: number
    quantityMismatches: number
    costMismatches: number
    invalidAllocations: number
    invalidArchivePeriods: number
    ledgerConflicts: number
    unsupportedOfferAllocations: number
    netRecordsRemoved: number
    passed: boolean
  }

  cashCompaction: {
    existingArchiveSummaries: number
    existingArchivedOriginalMovements: number
    originalPhysicalRecords: number
    originalRepresentedMovements: number
    projectedPhysicalRecords: number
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
    originalLiveMovements: number
    existingArchiveSummaries: number
    existingArchivedOriginalMovements: number
    retainedExistingArchiveSummaries: number
    originalPhysicalRecords: number
    originalRepresentedMovements: number
    simulatedRepresentedMovements: number
    projectedPhysicalRecords: number
    invalidExistingArchiveSummaries: number
    uncompletedArchiveSummaries: number
    overlappingArchivePairs: number
    overlappingLiveMovements: number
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

  batchMetadataIntegrity: {
    matchingExistingArchiveSummaries: number
    batchesWithExistingArchiveMetadata: number
    batchesCoveredOnlyByExistingArchives: number
    fullMetadataMismatches: number
    candidateBatches: number
    candidatePurchaseBatches: number
    batchesWithArchiveCoverage: number
    batchesWithoutArchiveCoverage: number
    batchesWithMultipleSummaries: number
    invalidBatchMetadata: number
    missingSupplierReferences: number
    productReferenceMismatches: number
    originalQuantity: string
    deduplicatedQuantity: string
    duplicatedQuantity: string
    potentialQuantityOverstatement: string
    quantityMismatches: number
    passed: boolean
  }

  overallIntegrity: {
    batchMetadata: boolean
    fifo: boolean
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
    // Explicit database-wide batch counters
    totalBatches: number
    totalActiveBatches: number
    totalEmptyBatches: number

    // Historical and recent batch counters
    historicalTotal: number
    recentTotal: number
    historicalActive: number
    recentActive: number
    historicalEmptyBatches: number
    recentEmptyBatches: number

    // Advanced historical cleanup eligibility
    provisionalCandidates: number
    protectedHistoricalEmptyBatches: number
    protectedRetainedSales: number
    protectedSpecializedHistory: number
    protectedStockDependencies: number
    provisionalPurchaseBatches: number
    provisionalNonPurchaseBatches: number
    projectedRetainedBatches: number

    // Legacy classification counters retained for compatibility
    total: number
    emptyCandidates: number
    protectedActive: number
    protectedDependencies: number
  }
}

function validateCleanupDate(cutoffDate: string): void {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(cutoffDate) ||
    !Number.isFinite(Date.parse(cutoffDate)) ||
    new Date(cutoffDate).toISOString().slice(0, 10) !== cutoffDate
  ) {
    throw new Error('Invalid cleanup date.')
  }

}

export async function previewDataCleanup(
  cutoffDate: string
): Promise<DataCleanupPreview> {
  validateCleanupDate(cutoffDate)

  if (!pool) {
    throw new Error('Database connection is not initialized.')
  }

  const client = await pool.connect()
  let discardClient = false

  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    await client.query("SET LOCAL statement_timeout = '120s'")
    await client.query("SET LOCAL work_mem = '32MB'")
    await client.query("SET LOCAL TIME ZONE 'Asia/Beirut'")

    const preview = await calculateDataCleanupPreview(
      client,
      cutoffDate
    )

    await client.query('COMMIT')

    return preview
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch (rollbackError) {
      discardClient = true
      console.error(
        'Cleanup preview rollback failed:',
        rollbackError
      )
    }

    throw error
  } finally {
    client.release(discardClient)
  }
}

/**
 * Calculates cleanup eligibility and integrity using
 * a transaction owned by the caller.
 *
 * This function must never begin, commit, roll back,
 * or release the supplied database connection.
 */
async function calculateDataCleanupPreview(
  client: PoolClient,
  cutoffDate: string
): Promise<DataCleanupPreview> {
    validateCleanupDate(cutoffDate)

    console.time('Cleanup sales preview')

    const salesResult = await client.query(
      `
  ${cleanupCandidateSql},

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
       SELECT ROW_TO_JSON(combined)
       FROM (
         SELECT
           f.*,
           g.*,

           g.original_live_allocations
             + g.existing_archive_summaries
             AS original_physical_records,

           g.retained_live_allocations
             + g.existing_archive_summaries
             + f.archive_summary_records
             AS projected_physical_records

         FROM fifo_compaction_stats f

         CROSS JOIN global_fifo_integrity_stats g
       ) combined
     ) AS fifo_compaction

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

   , (
      SELECT ROW_TO_JSON(s)
      FROM stock_continuity_stats s
    ) AS stock_archive_integrity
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
            , (
        SELECT ROW_TO_JSON(m)
        FROM batch_metadata_integrity_stats m
      ) AS batch_metadata_integrity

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
    )::int AS protected_dependencies,

    (
      SELECT COUNT(*)::int
      FROM product_batches
    ) AS total_batches,

    (
      SELECT COUNT(*)::int
      FROM product_batches
      WHERE remaining_quantity > 0
    ) AS total_active_batches,

    (
      SELECT COUNT(*)::int
      FROM product_batches
      WHERE remaining_quantity = 0
    ) AS total_empty_batches,

    (
      SELECT COUNT(*)::int
      FROM product_batches
      WHERE created_at >= $1::date
    ) AS recent_total,

    (
      SELECT COUNT(*)::int
      FROM product_batches
      WHERE created_at >= $1::date
        AND remaining_quantity > 0
    ) AS recent_active,

    (
      SELECT COUNT(*)::int
      FROM product_batches
      WHERE created_at >= $1::date
        AND remaining_quantity = 0
    ) AS recent_empty_batches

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

    const preview: Omit<DataCleanupPreview, 'overallIntegrity'> = {
      cutoffDate,
      dependencyIntegrity,

      batchMetadataIntegrity: {
        matchingExistingArchiveSummaries:
          sales.batch_metadata_integrity.matching_existing_archive_summaries,

        batchesWithExistingArchiveMetadata:
          sales.batch_metadata_integrity.batches_with_existing_archive_metadata,

        batchesCoveredOnlyByExistingArchives:
          sales.batch_metadata_integrity.batches_covered_only_by_existing_archives,

        fullMetadataMismatches:
          sales.batch_metadata_integrity.full_metadata_mismatches,

        candidateBatches: sales.batch_metadata_integrity.candidate_batches,

        candidatePurchaseBatches: sales.batch_metadata_integrity.candidate_purchase_batches,

        batchesWithArchiveCoverage: sales.batch_metadata_integrity.batches_with_archive_coverage,

        batchesWithoutArchiveCoverage:
          sales.batch_metadata_integrity.batches_without_archive_coverage,

        batchesWithMultipleSummaries:
          sales.batch_metadata_integrity.batches_with_multiple_summaries,

        invalidBatchMetadata: sales.batch_metadata_integrity.invalid_batch_metadata,

        missingSupplierReferences: sales.batch_metadata_integrity.missing_supplier_references,

        productReferenceMismatches: sales.batch_metadata_integrity.product_reference_mismatches,

        originalQuantity: sales.batch_metadata_integrity.original_quantity,

        deduplicatedQuantity: sales.batch_metadata_integrity.deduplicated_quantity,

        duplicatedQuantity: sales.batch_metadata_integrity.duplicated_quantity,

        potentialQuantityOverstatement:
          sales.batch_metadata_integrity.potential_quantity_overstatement,

        quantityMismatches: sales.batch_metadata_integrity.quantity_mismatches,

        passed:
          sales.batch_metadata_integrity.full_metadata_mismatches === 0 &&
          sales.batch_metadata_integrity.batches_without_archive_coverage === 0 &&
          sales.batch_metadata_integrity.invalid_batch_metadata === 0 &&
          sales.batch_metadata_integrity.missing_supplier_references === 0 &&
          sales.batch_metadata_integrity.product_reference_mismatches === 0 &&
          sales.batch_metadata_integrity.quantity_mismatches === 0 &&
          sales.batch_metadata_integrity.candidate_batches ===
            sales.batch_metadata_integrity.batches_with_archive_coverage &&
          sales.batch_metadata_integrity.candidate_batches === sales.provisional_batch_candidates &&
          sales.batch_metadata_integrity.candidate_purchase_batches ===
            sales.provisional_purchase_batches
      },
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
        existingArchiveSummaries:
          sales.stock_archive_integrity.existing_archive_summaries,

        existingArchivedOriginalMovements:
          sales.stock_archive_integrity.existing_archived_original_movements,

        originalPhysicalRecords:
          sales.continuity_original_movements,

        originalRepresentedMovements:
          sales.stock_archive_integrity.original_represented_movements,

        projectedPhysicalRecords:
          sales.continuity_simulated_movements,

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
        originalLiveMovements: sales.cash_integrity.original_live_movements,

        existingArchiveSummaries: sales.cash_integrity.existing_archive_summaries,

        existingArchivedOriginalMovements:
          sales.cash_integrity.existing_archived_original_movements,

        originalPhysicalRecords: sales.cash_integrity.original_physical_records,

        originalRepresentedMovements: sales.cash_integrity.original_represented_movements,

        projectedPhysicalRecords: sales.cash_integrity.projected_physical_records,

        invalidExistingArchiveSummaries: sales.cash_integrity.invalid_existing_archive_summaries,

        uncompletedArchiveSummaries: sales.cash_integrity.uncompleted_archive_summaries,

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
          sales.cash_integrity.invalid_existing_archive_summaries === 0 &&
          sales.cash_integrity.uncompleted_archive_summaries === 0 &&
          sales.cash_integrity.original_live_movements === sales.cash_original_movements &&
          sales.cash_integrity.original_physical_records ===
            sales.cash_integrity.original_live_movements +
              sales.cash_integrity.existing_archive_summaries &&
          sales.cash_integrity.original_represented_movements ===
            sales.cash_integrity.original_live_movements +
              sales.cash_integrity.existing_archived_original_movements &&
          sales.cash_integrity.original_represented_movements ===
            sales.cash_integrity.represented_original_movements &&
          sales.cash_integrity.original_movements ===
            sales.cash_integrity.original_physical_records &&
          sales.cash_integrity.retained_original_movements === sales.cash_retained_movements &&
          sales.cash_integrity.archive_summary_movements === sales.cash_archive_summary_records &&
          sales.cash_integrity.simulated_movements ===
            sales.cash_integrity.retained_original_movements +
              sales.cash_integrity.archive_summary_movements +
              sales.cash_integrity.existing_archive_summaries &&
          sales.cash_integrity.projected_physical_records ===
            sales.cash_integrity.simulated_movements &&
          sales.cash_integrity.projected_physical_records ===
            sales.cash_projected_final_movements +
              sales.cash_integrity.existing_archive_summaries &&
          sales.cash_integrity.original_physical_records -
            sales.cash_integrity.projected_physical_records ===
            sales.cash_net_records_removed
      },
      fifoCompaction: {
        originalLiveAllocations:
          sales.fifo_compaction.original_live_allocations,

        existingArchiveSummaries:
          sales.fifo_compaction.existing_archive_summaries,

        existingArchivedAllocations:
          sales.fifo_compaction.existing_archived_allocations,

        originalPhysicalRecords:
          sales.fifo_compaction.original_physical_records,

        originalRepresentedAllocations:
          sales.fifo_compaction.original_represented_allocations,

        simulatedRepresentedAllocations:
          sales.fifo_compaction.simulated_represented_allocations,

        retainedLiveAllocations:
          sales.fifo_compaction.retained_live_allocations,

        projectedPhysicalRecords:
          sales.fifo_compaction.projected_physical_records,

        invalidExistingArchiveSummaries:
          sales.fifo_compaction.invalid_existing_archive_summaries,

        uncompletedArchiveSummaries:
          sales.fifo_compaction.uncompleted_archive_summaries,

        globalAllocationCountMismatches:
          sales.fifo_compaction.global_allocation_count_mismatches,

        globalQuantityMismatches:
          sales.fifo_compaction.global_quantity_mismatches,

        globalCostMismatches:
          sales.fifo_compaction.global_cost_mismatches,

        candidateAllocations: sales.fifo_compaction.candidate_allocations,

        archiveSummaryRecords: sales.fifo_compaction.archive_summary_records,

        representedAllocations: sales.fifo_compaction.represented_allocations,

        affectedBatches: sales.fifo_compaction.affected_batches,

        affectedActiveBatches: sales.fifo_compaction.affected_active_batches,

        activeBatchAllocations: sales.fifo_compaction.active_batch_allocations,

        activeBatchArchiveRecords: sales.fifo_compaction.active_batch_archive_records,

        originalQuantityRemoved: sales.fifo_compaction.original_quantity_removed,

        archivedQuantityRemoved: sales.fifo_compaction.archived_quantity_removed,

        originalCostLbp: sales.fifo_compaction.original_cost_lbp,

        archivedCostLbp: sales.fifo_compaction.archived_cost_lbp,

        allocationCountMismatches: sales.fifo_compaction.allocation_count_mismatches,

        quantityMismatches: sales.fifo_compaction.quantity_mismatches,

        costMismatches: sales.fifo_compaction.cost_mismatches,

        invalidAllocations: sales.fifo_compaction.invalid_allocations,

        invalidArchivePeriods: sales.fifo_compaction.invalid_archive_periods,

        ledgerConflicts: sales.fifo_compaction.ledger_conflicts,

        unsupportedOfferAllocations:
          sales.candidate_offer_fifo_allocations + sales.candidate_offer_correction_allocations,

        netRecordsRemoved: sales.fifo_compaction.net_records_removed,

        passed:
          sales.fifo_compaction.invalid_existing_archive_summaries === 0 &&
          sales.fifo_compaction.uncompleted_archive_summaries === 0 &&
          sales.fifo_compaction.global_allocation_count_mismatches === 0 &&
          sales.fifo_compaction.global_quantity_mismatches === 0 &&
          sales.fifo_compaction.global_cost_mismatches === 0 &&
          sales.fifo_compaction.original_represented_allocations ===
            sales.fifo_compaction.simulated_represented_allocations &&
          sales.fifo_compaction.original_live_allocations ===
            sales.fifo_compaction.retained_live_allocations +
              sales.fifo_compaction.candidate_allocations &&
          sales.fifo_compaction.original_represented_allocations ===
            sales.fifo_compaction.original_live_allocations +
              sales.fifo_compaction.existing_archived_allocations &&
          sales.fifo_compaction.original_physical_records -
            sales.fifo_compaction.projected_physical_records ===
              sales.fifo_compaction.net_records_removed &&
          sales.fifo_compaction.allocation_count_mismatches === 0 &&
          sales.fifo_compaction.quantity_mismatches === 0 &&
          sales.fifo_compaction.cost_mismatches === 0 &&
          sales.fifo_compaction.invalid_allocations === 0 &&
          sales.fifo_compaction.invalid_archive_periods === 0 &&
          sales.fifo_compaction.ledger_conflicts === 0 &&
          sales.candidate_offer_fifo_allocations === 0 &&
          sales.candidate_offer_correction_allocations === 0 &&
          sales.fifo_compaction.candidate_allocations ===
            sales.fifo_compaction.represented_allocations
      },

      cashCompaction: {
        existingArchiveSummaries: sales.cash_integrity.existing_archive_summaries,

        existingArchivedOriginalMovements:
          sales.cash_integrity.existing_archived_original_movements,

        originalPhysicalRecords: sales.cash_integrity.original_physical_records,

        originalRepresentedMovements: sales.cash_integrity.original_represented_movements,

        projectedPhysicalRecords: sales.cash_integrity.projected_physical_records,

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
        originalLiveMovements: sales.original_movements,

        existingArchiveSummaries:
          sales.stock_archive_integrity.existing_archive_summaries,

        existingArchivedOriginalMovements:
          sales.stock_archive_integrity.existing_archived_original_movements,

        retainedExistingArchiveSummaries:
          sales.stock_archive_integrity.retained_existing_archive_summaries,

        originalPhysicalRecords:
          sales.continuity_original_movements,

        originalRepresentedMovements:
          sales.stock_archive_integrity.original_represented_movements,

        simulatedRepresentedMovements:
          sales.stock_archive_integrity.simulated_represented_movements,

        projectedPhysicalRecords:
          sales.continuity_simulated_movements,

        invalidExistingArchiveSummaries:
          sales.stock_archive_integrity.invalid_existing_archive_summaries,

        uncompletedArchiveSummaries:
          sales.stock_archive_integrity.uncompleted_archive_summaries,

        overlappingArchivePairs:
          sales.stock_archive_integrity.overlapping_archive_pairs,

        overlappingLiveMovements:
          sales.stock_archive_integrity.overlapping_live_movements,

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
          sales.stock_archive_integrity.invalid_existing_archive_summaries === 0 &&
          sales.stock_archive_integrity.uncompleted_archive_summaries === 0 &&
          sales.stock_archive_integrity.overlapping_archive_pairs === 0 &&
          sales.stock_archive_integrity.overlapping_live_movements === 0 &&

          sales.stock_archive_integrity.retained_existing_archive_summaries ===
            sales.stock_archive_integrity.existing_archive_summaries &&

          sales.continuity_original_movements ===
            sales.original_movements +
              sales.stock_archive_integrity.existing_archive_summaries &&

          sales.stock_archive_integrity.original_represented_movements ===
            sales.original_movements +
              sales.stock_archive_integrity.existing_archived_original_movements &&

          sales.stock_archive_integrity.original_represented_movements ===
            sales.stock_archive_integrity.simulated_represented_movements &&

          sales.continuity_original_movements -
            sales.continuity_simulated_movements ===
              sales.net_records_removed &&

          sales.continuity_simulated_movements ===
            sales.projected_final_movements +
              sales.stock_archive_integrity.existing_archive_summaries &&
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
        // Explicit database-wide batch counters
        totalBatches: batches.total_batches,
        totalActiveBatches: batches.total_active_batches,
        totalEmptyBatches: batches.total_empty_batches,

        // Historical and recent batch counters
        historicalTotal: batches.total,
        recentTotal: batches.recent_total,
        historicalActive: batches.protected_active,
        recentActive: batches.recent_active,
        historicalEmptyBatches: sales.historical_empty_batches,
        recentEmptyBatches: batches.recent_empty_batches,

        // Advanced historical cleanup eligibility
        provisionalCandidates: sales.provisional_batch_candidates,

        protectedHistoricalEmptyBatches:
          sales.historical_empty_batches - sales.provisional_batch_candidates,

        protectedRetainedSales: sales.protected_batch_retained_sales,

        protectedSpecializedHistory: sales.protected_batch_specialized_history,

        protectedStockDependencies: sales.protected_batch_stock_dependencies,

        provisionalPurchaseBatches: sales.provisional_purchase_batches,

        provisionalNonPurchaseBatches: sales.provisional_non_purchase_batches,

        projectedRetainedBatches: batches.total_batches - sales.provisional_batch_candidates,

        // Legacy classification counters retained for compatibility
        total: batches.total,
        emptyCandidates: batches.empty_candidates,
        protectedActive: batches.protected_active,
        protectedDependencies: batches.protected_dependencies
      }
    }

    const overallIntegrity = {
      batchMetadata: preview.batchMetadataIntegrity.passed,
      fifo: preview.fifoCompaction.passed,
      customerDebt: preview.customerDebtIntegrity.passed,
      inventory: preview.inventoryIntegrity.passed,
      stockContinuity: preview.stockContinuityIntegrity.passed,
      cash: preview.cashIntegrity.passed,
      supplier: preview.supplierIntegrity.passed,
      dependencies: preview.dependencyIntegrity.passed,

      passed:
        preview.batchMetadataIntegrity.passed &&
        preview.fifoCompaction.passed &&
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
}
