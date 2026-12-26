import {
  requireUnifiedCleanupTransactionAuthorization,
  requireAuthorizedTestCleanupRun,
  type CleanupTestRunAuthorization
} from './dataCleanupPolicy'
import { CLEANUP_TEST_DATABASES, isCleanupDatabaseAllowed } from './dataCleanupContext'
import { cleanupCashFinancialCategorySql } from './dataCleanupCreditEligibility'
import type { PoolClient } from 'pg'

const integrityBaselineSql = `
CREATE TEMP TABLE cleanup_baseline_inventory
ON COMMIT DROP AS
SELECT
    p.id AS product_id,
    p.stock_quantity,
    COALESCE(b.remaining_quantity, 0)
        AS fifo_remaining_quantity,
    COALESCE(b.inventory_value_lbp, 0)
        AS inventory_value_lbp,
    COALESCE(b.active_batch_count, 0)
        AS active_batch_count
FROM products p
LEFT JOIN (
    SELECT
        product_id,
        SUM(remaining_quantity) AS remaining_quantity,
        SUM(remaining_quantity * unit_cost_lbp)
            AS inventory_value_lbp,
        COUNT(*) FILTER (
            WHERE remaining_quantity > 0
        ) AS active_batch_count
    FROM product_batches
    GROUP BY product_id
) b ON b.product_id = p.id;

CREATE TEMP TABLE cleanup_baseline_active_batches
ON COMMIT DROP AS
SELECT *
FROM product_batches
WHERE remaining_quantity > 0;

CREATE TEMP TABLE cleanup_baseline_debt
ON COMMIT DROP AS
SELECT
    s.id AS sale_id,
    s.customer_id,
    s.payment_status,
    s.total_lbp,
    COALESCE(dp.total_paid_lbp, 0)
        AS total_paid_lbp,
    GREATEST(
        s.total_lbp - COALESCE(dp.total_paid_lbp, 0),
        0
    ) AS outstanding_lbp
FROM sales s
LEFT JOIN (
    SELECT
        sale_id,
        customer_id,
        SUM(total_lbp_equivalent) AS total_paid_lbp
    FROM customer_debt_payments
    GROUP BY sale_id, customer_id
) dp
    ON dp.sale_id = s.id
    AND dp.customer_id = s.customer_id
WHERE s.payment_status IN (
    'unpaid',
    'partially_paid'
);

CREATE TEMP TABLE cleanup_baseline_cash
ON COMMIT DROP AS
WITH combined AS (
    SELECT
        drawer_id,
        user_id,
        EXTRACT(
            YEAR FROM created_at
            AT TIME ZONE 'Asia/Beirut'
        )::integer AS archive_year,
        movement_type::text AS movement_type,
        currency::text AS currency,
        direction::text AS direction,
       ${cleanupCashFinancialCategorySql} AS financial_category,
        amount,
        1::bigint AS represented_count
    FROM cash_movements cm

UNION ALL

    SELECT
        a.drawer_id,
        a.user_id,
        a.archive_year,
        a.movement_type::text,
        a.currency::text,
        a.direction::text,
        a.financial_category::text,
        a.total_amount,
        a.original_record_count
    FROM archived_cash_movements a
    JOIN data_cleanup_runs r
        ON r.id = a.cleanup_run_id
    WHERE r.status = 'completed'
)
SELECT
    drawer_id,
    user_id,
    archive_year,
    movement_type,
    currency,
    direction,
    financial_category,
    SUM(amount) AS total_amount,
    SUM(represented_count) AS represented_count
FROM combined
GROUP BY 1,2,3,4,5,6,7;

CREATE TEMP TABLE cleanup_baseline_drawers
ON COMMIT DROP AS
SELECT *
FROM cash_drawers;

CREATE TEMP TABLE cleanup_baseline_stock
ON COMMIT DROP AS
WITH combined AS (
    SELECT
        product_id,
        id AS first_id,
        id AS last_id,
        created_at AS first_at,
        created_at AS last_at,
        quantity_before,
        quantity_change,
        quantity_after,
        1::bigint AS represented_count
    FROM stock_movements

    UNION ALL

    SELECT
        a.product_id,
        a.first_movement_id,
        a.last_movement_id,
        a.first_movement_at,
        a.last_movement_at,
        a.quantity_before,
        a.quantity_change,
        a.quantity_after,
        a.original_record_count
    FROM archived_stock_movements a
    JOIN data_cleanup_runs r
        ON r.id = a.cleanup_run_id
    WHERE r.status = 'completed'
),
ordered AS (
    SELECT
        *,
        ROW_NUMBER() OVER (
            PARTITION BY product_id
            ORDER BY first_at, first_id
        ) AS first_rank,
        ROW_NUMBER() OVER (
            PARTITION BY product_id
            ORDER BY last_at DESC, last_id DESC
        ) AS last_rank,
        LAG(quantity_after) OVER (
            PARTITION BY product_id
            ORDER BY first_at, first_id
        ) AS previous_quantity
    FROM combined
)
SELECT
    product_id,
    MAX(quantity_before) FILTER (
        WHERE first_rank = 1
    ) AS opening_quantity,
    MAX(quantity_after) FILTER (
        WHERE last_rank = 1
    ) AS latest_quantity,
    SUM(quantity_change) AS net_change,
    SUM(represented_count) AS represented_count,
    COUNT(*) FILTER (
        WHERE first_rank > 1
          AND previous_quantity
              IS DISTINCT FROM quantity_before
    ) AS continuity_gaps,
    COUNT(*) FILTER (
        WHERE quantity_before + quantity_change
              IS DISTINCT FROM quantity_after
    ) AS arithmetic_errors
FROM ordered
GROUP BY product_id;

CREATE TEMP TABLE cleanup_baseline_fifo
ON COMMIT DROP AS

WITH combined AS (
    -- Live ordinary allocations.
    SELECT
        batch_id,
        EXTRACT(
            YEAR FROM created_at
            AT TIME ZONE 'Asia/Beirut'
        )::integer AS archive_year,
        'standard_sale_allocation'::text AS source_kind,
        quantity AS quantity_removed,
        quantity * unit_cost_lbp AS removed_cost_lbp,
        1::bigint AS represented_count
    FROM sale_batch_allocations

    UNION ALL

    -- Live offer component allocations.
    SELECT
        batch_id,
        EXTRACT(
            YEAR FROM created_at
            AT TIME ZONE 'Asia/Beirut'
        )::integer AS archive_year,
        'offer_sale_allocation'::text AS source_kind,
        quantity AS quantity_removed,
        quantity * unit_cost_lbp AS removed_cost_lbp,
        1::bigint AS represented_count
    FROM sale_offer_component_allocations

    UNION ALL

    -- Previously archived allocations.
    SELECT
        a.original_batch_id,
        a.archive_year,
        a.source_kind::text,
        a.quantity_removed,
        a.removed_cost_lbp,
        a.original_record_count
    FROM archived_batch_movements a
    JOIN data_cleanup_runs r
        ON r.id = a.cleanup_run_id
    WHERE r.status = 'completed'
      AND a.source_kind IN (
        'standard_sale_allocation',
        'offer_sale_allocation'
      )
      AND a.movement_type = 'sale'
)

SELECT
    batch_id,
    archive_year,
    source_kind,
    SUM(quantity_removed) AS quantity_removed,
    SUM(removed_cost_lbp) AS removed_cost_lbp,
    SUM(represented_count) AS represented_count
FROM combined
GROUP BY batch_id, archive_year, source_kind;

CREATE TEMP TABLE cleanup_baseline_supplier_purchases
ON COMMIT DROP AS
SELECT *
FROM supplier_purchases;

CREATE TEMP TABLE cleanup_baseline_supplier_items
ON COMMIT DROP AS
SELECT *
FROM supplier_purchase_items;

CREATE TEMP TABLE cleanup_baseline_supplier_returns
ON COMMIT DROP AS
SELECT *
FROM supplier_returns;

CREATE TEMP TABLE cleanup_baseline_supplier_corrections
ON COMMIT DROP AS
SELECT *
FROM supplier_return_corrections;

CREATE TEMP TABLE cleanup_baseline_retained_sales
ON COMMIT DROP AS
SELECT s.*
FROM sales s
WHERE NOT EXISTS (
    SELECT 1
    FROM cleanup_candidate_sales c
    WHERE c.id = s.id
);

CREATE TEMP TABLE cleanup_baseline_batch_ledger
ON COMMIT DROP AS
SELECT *
FROM product_batch_movements;

CREATE TEMP TABLE cleanup_baseline_existing_fifo
ON COMMIT DROP AS
SELECT *
FROM archived_batch_movements;

CREATE TEMP TABLE cleanup_baseline_existing_stock
ON COMMIT DROP AS
SELECT *
FROM archived_stock_movements;

CREATE TEMP TABLE cleanup_baseline_existing_cash
ON COMMIT DROP AS
SELECT *
FROM archived_cash_movements;

CREATE TEMP TABLE cleanup_baseline_existing_runs
ON COMMIT DROP AS
SELECT *
FROM data_cleanup_runs;

CREATE TEMP TABLE cleanup_fifo_batch_metadata
ON COMMIT DROP AS
SELECT
    b.*,
    COALESCE(
        b.supplier_name_override,
        sp.supplier_name
    ) AS resolved_supplier_name,
    COALESCE(
        b.invoice_number_override,
        sp.invoice_number
    ) AS resolved_invoice_number
FROM product_batches b
LEFT JOIN supplier_purchase_items spi
    ON spi.id = b.purchase_item_id
LEFT JOIN supplier_purchases sp
    ON sp.id = spi.purchase_id
JOIN (
    SELECT DISTINCT batch_id
    FROM cleanup_fifo_summaries
) c ON c.batch_id = b.id;

ALTER TABLE cleanup_fifo_batch_metadata
ADD PRIMARY KEY (id);
`

export async function captureCleanupIntegrityBaselines(
  client: PoolClient,
  includeModernLedger = false,
  authorization?: CleanupTestRunAuthorization
) {
  let baselineSql = integrityBaselineSql

  if (includeModernLedger) {
    if (authorization)
      await requireUnifiedCleanupTransactionAuthorization(
        client,
        authorization.databaseIdentity,
        authorization.transactionOutcome
      )
    const guard = await client.query(`
      SELECT
        current_database() AS database_name,
        current_setting('transaction_read_only')
          AS transaction_read_only,
        to_regclass(
          'pg_temp.cleanup_modern_ledger_candidates'
        ) IS NOT NULL AS candidates_exist,
        to_regclass(
          'pg_temp.cleanup_modern_ledger_segments'
        ) IS NOT NULL AS segments_exist
    `)

    const state = guard.rows[0]

    if (
      (!authorization && !isCleanupDatabaseAllowed(state.database_name)) ||
      state.transaction_read_only !== 'off' ||
      state.candidates_exist !== true ||
      state.segments_exist !== true
    ) {
      throw new Error('Modern integrity baselines require isolated materialization.')
    }

    const anchor = `CREATE TEMP TABLE cleanup_baseline_batch_ledger
ON COMMIT DROP AS
SELECT *
FROM product_batch_movements;`

    const replacement = `CREATE TEMP TABLE cleanup_baseline_batch_ledger
ON COMMIT DROP AS
SELECT pbm.*
FROM product_batch_movements pbm
WHERE NOT EXISTS (
  SELECT 1
  FROM pg_temp.cleanup_modern_ledger_candidates ml
  WHERE ml.ledger_id = pbm.id
);`

    if (baselineSql.split(anchor).length !== 2) {
      throw new Error('Retained ledger baseline anchor mismatch.')
    }

    baselineSql = baselineSql.replace(anchor, replacement)

    await client.query(`
      CREATE TEMP TABLE cleanup_baseline_modern_full_ledger
      ON COMMIT DROP AS
      SELECT *
      FROM public.product_batch_movements;

      CREATE TEMP TABLE cleanup_baseline_modern_existing_archives
      ON COMMIT DROP AS
      SELECT *
      FROM public.archived_batch_ledger_segments;

      CREATE TEMP TABLE cleanup_baseline_modern_candidates
      ON COMMIT DROP AS
      SELECT *
      FROM pg_temp.cleanup_modern_ledger_candidates;

      CREATE TEMP TABLE cleanup_baseline_modern_segments
      ON COMMIT DROP AS
      SELECT *
      FROM pg_temp.cleanup_modern_ledger_segments;

      CREATE TEMP TABLE cleanup_baseline_modern_batches
      ON COMMIT DROP AS
      SELECT b.*
      FROM public.product_batches b
      WHERE EXISTS (
        SELECT 1
        FROM pg_temp.cleanup_modern_ledger_candidates ml
        WHERE ml.batch_id = b.id
      );

      ALTER TABLE cleanup_baseline_modern_full_ledger
      ADD PRIMARY KEY (id);

      ALTER TABLE cleanup_baseline_modern_existing_archives
      ADD PRIMARY KEY (id);

      ALTER TABLE cleanup_baseline_modern_candidates
      ADD PRIMARY KEY (ledger_id);

      ALTER TABLE cleanup_baseline_modern_segments
      ADD PRIMARY KEY (batch_id, segment_group);

      ALTER TABLE cleanup_baseline_modern_batches
      ADD PRIMARY KEY (id);
    `)
  }

  await client.query(baselineSql)

  if (includeModernLedger) {
    const verification = await client.query(`
      SELECT
        (
          SELECT COUNT(*)
          FROM pg_temp.cleanup_baseline_modern_full_ledger
        ) AS original_ledger_records,

        (
          SELECT COUNT(*)
          FROM pg_temp.cleanup_baseline_batch_ledger
        ) AS retained_ledger_records,

        (
          SELECT COUNT(*)
          FROM pg_temp.cleanup_baseline_modern_candidates
        ) AS candidate_ledger_records,

        (
          SELECT COUNT(*)
          FROM pg_temp.cleanup_baseline_modern_segments
        ) AS expected_archive_segments,

        (
          SELECT COALESCE(SUM(original_record_count), 0)
          FROM pg_temp.cleanup_baseline_modern_segments
        ) AS represented_ledger_records,

        (
          SELECT COUNT(*)
          FROM pg_temp.cleanup_baseline_modern_batches
        ) AS affected_batches,

        (
          SELECT COUNT(*)
          FROM pg_temp.cleanup_baseline_modern_existing_archives
        ) AS existing_archive_records,

        (
          SELECT COUNT(*)
          FROM pg_temp.cleanup_baseline_modern_candidates ml
          LEFT JOIN pg_temp.cleanup_baseline_modern_full_ledger pbm
            ON pbm.id = ml.ledger_id
          WHERE pbm.id IS NULL
             OR pbm.batch_id IS DISTINCT FROM ml.batch_id
             OR pbm.sale_id IS DISTINCT FROM ml.sale_id
             OR pbm.source_id IS DISTINCT FROM ml.allocation_id
             OR pbm.stock_movement_id
                IS DISTINCT FROM ml.stock_movement_id
             OR pbm.previous_quantity
                IS DISTINCT FROM ml.previous_quantity
             OR pbm.quantity_change
                IS DISTINCT FROM ml.quantity_change
             OR pbm.resulting_quantity
                IS DISTINCT FROM ml.resulting_quantity
             OR pbm.created_at
                IS DISTINCT FROM ml.created_at
OR pbm.source_type
   IS DISTINCT FROM ml.source_type
             OR pbm.movement_type
                IS DISTINCT FROM 'sale'
        ) AS candidate_content_mismatches,

        (
          SELECT COUNT(*)
          FROM pg_temp.cleanup_baseline_modern_candidates ml
          JOIN pg_temp.cleanup_baseline_batch_ledger pbm
            ON pbm.id = ml.ledger_id
        ) AS retained_candidate_conflicts,

        (
          SELECT COUNT(DISTINCT batch_id)
          FROM pg_temp.cleanup_baseline_modern_candidates
        ) = (
          SELECT COUNT(*)
          FROM pg_temp.cleanup_baseline_modern_batches
        ) AS affected_batches_match,

        (
          SELECT COALESCE(SUM(quantity_change), 0)
          FROM pg_temp.cleanup_baseline_modern_candidates
        ) = (
          SELECT COALESCE(SUM(quantity_change), 0)
          FROM pg_temp.cleanup_baseline_modern_segments
        ) AS quantity_matches
    `)

    const modern = verification.rows[0]

    if (
      Number(modern.original_ledger_records) !==
        Number(modern.retained_ledger_records) + Number(modern.candidate_ledger_records) ||
      Number(modern.candidate_ledger_records) !== Number(modern.represented_ledger_records) ||
      Number(modern.candidate_content_mismatches) !== 0 ||
      Number(modern.retained_candidate_conflicts) !== 0 ||
      modern.affected_batches_match !== true ||
      modern.quantity_matches !== true
    ) {
      throw new Error('Modern integrity baseline verification failed.')
    }

    console.log('===== MODERN INTEGRITY BASELINES =====')

    console.table(modern)
  }

  const result = await client.query(`
    SELECT
        (
            SELECT COUNT(*)
            FROM cleanup_baseline_inventory
        ) AS products,

        (
            SELECT COUNT(*)
            FROM cleanup_baseline_inventory
            WHERE stock_quantity
                IS DISTINCT FROM fifo_remaining_quantity
        ) AS inventory_mismatches,

        (
            SELECT COUNT(*)
            FROM cleanup_baseline_active_batches
        ) AS active_batches,

        (
            SELECT SUM(fifo_remaining_quantity)
            FROM cleanup_baseline_inventory
        ) AS inventory_quantity,

        (
            SELECT SUM(inventory_value_lbp)
            FROM cleanup_baseline_inventory
        ) AS inventory_value_lbp,

        (
            SELECT COUNT(*)
            FROM cleanup_baseline_debt
        ) AS outstanding_receipts,

        (
            SELECT COUNT(DISTINCT customer_id)
            FROM cleanup_baseline_debt
            WHERE outstanding_lbp > 0
        ) AS customers_with_debt,

        (
            SELECT COALESCE(SUM(outstanding_lbp), 0)
            FROM cleanup_baseline_debt
        ) AS outstanding_lbp,

        (
            SELECT COUNT(*)
            FROM cleanup_baseline_cash
        ) AS cash_financial_groups,

        (
            SELECT SUM(represented_count)
            FROM cleanup_baseline_cash
        ) AS represented_cash_movements,

        (
            SELECT COUNT(*)
            FROM cleanup_baseline_drawers
        ) AS drawers,

        (
            SELECT COUNT(*)
            FROM cleanup_baseline_stock
        ) AS stock_history_products,

        (
            SELECT COALESCE(SUM(continuity_gaps), 0)
            FROM cleanup_baseline_stock
        ) AS stock_continuity_gaps,

        (
            SELECT COALESCE(SUM(arithmetic_errors), 0)
            FROM cleanup_baseline_stock
        ) AS stock_arithmetic_errors,

        (
            SELECT SUM(represented_count)
            FROM cleanup_baseline_stock
        ) AS represented_stock_movements,

        (
            SELECT COUNT(*)
            FROM cleanup_baseline_stock s
            JOIN products p ON p.id = s.product_id
            WHERE s.latest_quantity
                IS DISTINCT FROM p.stock_quantity
        ) AS stock_latest_mismatches,

        (
            SELECT COUNT(*)
            FROM cleanup_baseline_fifo
        ) AS fifo_financial_groups,

        (
            SELECT SUM(represented_count)
            FROM cleanup_baseline_fifo
        ) AS represented_fifo_allocations,

        (
            SELECT COUNT(*)
            FROM cleanup_baseline_supplier_purchases
        ) AS supplier_purchases,

        (
            SELECT COUNT(*)
            FROM cleanup_baseline_supplier_items
        ) AS supplier_items,

        (
            SELECT COUNT(*)
            FROM cleanup_baseline_supplier_returns
        ) AS supplier_returns,

        (
            SELECT COUNT(*)
            FROM cleanup_baseline_supplier_corrections
        ) AS supplier_corrections,

        (
            SELECT COUNT(*)
            FROM cleanup_baseline_retained_sales
        ) AS retained_sales,

        (
            SELECT COUNT(*)
            FROM cleanup_baseline_batch_ledger
        ) AS retained_batch_ledger,

        (
            SELECT COUNT(*)
            FROM cleanup_fifo_batch_metadata
        ) AS fifo_archive_batch_metadata,

        (
            SELECT COUNT(*)
            FROM cleanup_fifo_summaries s
            LEFT JOIN cleanup_fifo_batch_metadata b
                ON b.id = s.batch_id
            WHERE b.id IS NULL
               OR b.product_id
                    IS DISTINCT FROM s.product_id
               OR b.remaining_quantity
                    IS DISTINCT FROM s.remaining_quantity
        ) AS fifo_metadata_mismatches
  `)

  const baseline = result.rows[0]

  const zeroRequired = [
    'inventory_mismatches',
    'stock_continuity_gaps',
    'stock_arithmetic_errors',
    'stock_latest_mismatches',
    'fifo_metadata_mismatches'
  ]

  for (const key of zeroRequired) {
    if (baseline[key] === null || baseline[key] === undefined || Number(baseline[key]) !== 0) {
      throw new Error('Cleanup integrity baseline failed: ' + key + ' = ' + baseline[key])
    }
  }

  return baseline
}

/**
 * Verify actual database integrity after archive insertion
 * and deletion, but before the transaction ends.
 */
export async function verifyPostDeletionIntegrity(
  client: PoolClient,
  runId: string,
  authorization?: CleanupTestRunAuthorization
) {
  if (authorization) await requireAuthorizedTestCleanupRun(client, runId, authorization)
  const database = await client.query('SELECT current_database() AS database_name')

  if (!authorization && !isCleanupDatabaseAllowed(database.rows[0]?.database_name)) {
    throw new Error('Post-deletion verification is restricted to the test database.')
  }

  if (!/^[1-9][0-9]*$/.test(runId)) {
    throw new Error('Invalid cleanup run ID.')
  }

  // Keep the run in 'running' until every verification, including
  // protected-record verification, has passed. The current run's
  // archives are included explicitly in the post-deletion SQL below.
  const running = await client.query(
    `
    SELECT id
    FROM data_cleanup_runs
    WHERE id = $1::bigint
      AND status = 'running'
      AND (
  (integrity_results->>'test_only' = 'true' AND integrity_results->>'mandatory_rollback' = 'true' AND integrity_results->>'commit_authorized' = 'false')
  OR (integrity_results->>'mandatory_rollback' = 'false' AND integrity_results->>'commit_authorized' = 'true' AND ((current_database() = 'mini_market_archive_fresh_test' AND integrity_results->>'test_only' = 'true') OR (current_database() = 'mini_market_db' AND integrity_results->>'test_only' = 'false')))
)
      AND integrity_results
          ->> 'deletion_count_checks_passed' = 'true'
  `,
    [runId]
  )

  if (running.rowCount !== 1) {
    throw new Error('Verified running test cleanup run was not found.')
  }

  // Reuse the exact same financial calculations.
  // Exclude archive metadata capture, which requires
  // the original batches that have now been deleted.

  const metadataAnchor = 'CREATE TEMP TABLE cleanup_fifo_batch_metadata'

  const metadataPosition = integrityBaselineSql.indexOf(metadataAnchor)

  if (metadataPosition < 0) {
    throw new Error('Integrity SQL metadata anchor was not found.')
  }

  // Baseline queries intentionally include only previously completed
  // runs. For the post-deletion view, include this transaction's own
  // archive rows while keeping its status 'running' until all checks pass.
  const archiveVisibilitySql = integrityBaselineSql
    .slice(0, metadataPosition)
    .replace(
      /WHERE r\.status = 'completed'/g,
      `WHERE (r.status = 'completed' OR r.id = ${runId}::bigint)`
    )

  const expectedArchiveVisibilityReplacements = 3
  const actualArchiveVisibilityReplacements =
    integrityBaselineSql.slice(0, metadataPosition).match(/WHERE r\.status = 'completed'/g)
      ?.length ?? 0

  if (actualArchiveVisibilityReplacements !== expectedArchiveVisibilityReplacements) {
    throw new Error('Post-deletion archive visibility anchor mismatch.')
  }

  const postDeletionSql = archiveVisibilitySql.replace(/cleanup_baseline_/g, 'cleanup_after_')

  await client.query(postDeletionSql)

  const comparisons = [
    'inventory',
    'active_batches',
    'debt',
    'cash',
    'drawers',
    'stock',
    'fifo',
    'supplier_purchases',
    'supplier_items',
    'supplier_returns',
    'supplier_corrections',
    'retained_sales',
    'batch_ledger'
  ] as const

  const checks: Array<{
    category: string
    mismatches: number
    passed: boolean
  }> = []

  // Compare every row in both directions.
  for (const category of comparisons) {
    const result = await client.query(`
      SELECT COUNT(*) AS mismatches
      FROM (
        (
          SELECT *
          FROM pg_temp.cleanup_baseline_${category}
          EXCEPT ALL
          SELECT *
          FROM pg_temp.cleanup_after_${category}
        )
        UNION ALL
        (
          SELECT *
          FROM pg_temp.cleanup_after_${category}
          EXCEPT ALL
          SELECT *
          FROM pg_temp.cleanup_baseline_${category}
        )
      ) differences
    `)

    const mismatches = Number(result.rows[0].mismatches)

    checks.push({
      category,
      mismatches,
      passed: mismatches === 0
    })
  }

  // Existing archives must remain exactly unchanged.
  const archiveTables = [
    {
      baseline: 'existing_fifo',
      table: 'archived_batch_movements',
      runColumn: 'cleanup_run_id'
    },
    {
      baseline: 'existing_stock',
      table: 'archived_stock_movements',
      runColumn: 'cleanup_run_id'
    },
    {
      baseline: 'existing_cash',
      table: 'archived_cash_movements',
      runColumn: 'cleanup_run_id'
    },
    {
      baseline: 'existing_runs',
      table: 'data_cleanup_runs',
      runColumn: 'id'
    }
  ] as const

  for (const archive of archiveTables) {
    const result = await client.query(
      `
      SELECT COUNT(*) AS mismatches
      FROM (
        (
          SELECT *
          FROM pg_temp.cleanup_baseline_${archive.baseline}
          EXCEPT ALL
          SELECT *
          FROM public.${archive.table}
          WHERE ${archive.runColumn} <> $1::bigint
        )
        UNION ALL
        (
          SELECT *
          FROM public.${archive.table}
          WHERE ${archive.runColumn} <> $1::bigint
          EXCEPT ALL
          SELECT *
          FROM pg_temp.cleanup_baseline_${archive.baseline}
        )
      ) differences
    `,
      [runId]
    )

    const mismatches = Number(result.rows[0].mismatches)

    checks.push({
      category: archive.baseline,
      mismatches,
      passed: mismatches === 0
    })
  }

  // Every exhausted batch removed from the live database
  // must have a complete matching archive metadata snapshot.
  const metadataResult = await client.query(
    `
    SELECT COUNT(*) AS mismatches
    FROM pg_temp.cleanup_batch_metadata b
    WHERE NOT EXISTS (
      SELECT 1
      FROM archived_batch_movements a
      JOIN data_cleanup_runs r
        ON r.id = a.cleanup_run_id
      WHERE (r.status = 'completed' OR r.id = $1::bigint)
        AND a.original_batch_id = b.batch_id
        AND ROW(
          a.product_id,
          a.purchase_item_id,
          a.batch_type,
          a.batch_original_quantity,
          a.batch_remaining_quantity_at_cleanup,
          a.batch_unit_cost_lbp,
          a.batch_received_at,
          a.batch_created_at,
          a.batch_expiry_date,
          a.batch_alert_date,
          a.batch_created_by,
          a.supplier_name_override,
          a.invoice_number_override,
          a.supplier_name,
          a.invoice_number
        ) IS NOT DISTINCT FROM ROW(
          b.product_id,
          b.purchase_item_id,
          b.batch_type,
          b.original_quantity,
          b.remaining_quantity,
          b.unit_cost_lbp,
          b.received_at,
          b.created_at,
          b.expiry_date,
          b.alert_date,
          b.created_by,
          b.supplier_name_override,
          b.invoice_number_override,
          b.supplier_name,
          b.invoice_number
        )
    )
  `,
    [runId]
  )

  const metadataMismatches = Number(metadataResult.rows[0].mismatches)

  checks.push({
    category: 'removed_batch_metadata',
    mismatches: metadataMismatches,
    passed: metadataMismatches === 0
  })

  console.table(checks)

  if (checks.some((check) => !check.passed)) {
    throw new Error('Post-deletion integrity verification failed.')
  }

  const summaryResult = await client.query(`
    SELECT
      (
        SELECT COUNT(*)
        FROM products
      ) AS products,

      (
        SELECT COUNT(*)
        FROM sales
      ) AS retained_sales,

      (
        SELECT COUNT(*)
        FROM product_batches
      ) AS retained_batches,

      (
        SELECT COUNT(*)
        FROM cleanup_after_active_batches
      ) AS active_batches,

      (
        SELECT SUM(fifo_remaining_quantity)
        FROM cleanup_after_inventory
      ) AS inventory_quantity,

      (
        SELECT SUM(inventory_value_lbp)
        FROM cleanup_after_inventory
      ) AS inventory_value_lbp,

      (
        SELECT COUNT(*)
        FROM cleanup_after_debt
      ) AS outstanding_receipts,

      (
        SELECT COALESCE(SUM(outstanding_lbp), 0)
        FROM cleanup_after_debt
      ) AS outstanding_lbp,

      (
        SELECT SUM(represented_count)
        FROM cleanup_after_fifo
      ) AS represented_fifo_allocations,

      (
        SELECT SUM(represented_count)
        FROM cleanup_after_stock
      ) AS represented_stock_movements,

      (
        SELECT SUM(represented_count)
        FROM cleanup_after_cash
      ) AS represented_cash_movements,

      (
        SELECT COALESCE(SUM(continuity_gaps), 0)
        FROM cleanup_after_stock
      ) AS stock_continuity_gaps,

      (
        SELECT COALESCE(SUM(arithmetic_errors), 0)
        FROM cleanup_after_stock
      ) AS stock_arithmetic_errors
  `)

  const summary = summaryResult.rows[0]

  const update = await client.query(
    `
    UPDATE data_cleanup_runs
    SET integrity_results =
      integrity_results || $2::jsonb
    WHERE id = $1::bigint
      AND status = 'running'
      AND (
  (integrity_results->>'test_only' = 'true' AND integrity_results->>'mandatory_rollback' = 'true' AND integrity_results->>'commit_authorized' = 'false')
  OR (integrity_results->>'mandatory_rollback' = 'false' AND integrity_results->>'commit_authorized' = 'true' AND ((current_database() = 'mini_market_archive_fresh_test' AND integrity_results->>'test_only' = 'true') OR (current_database() = 'mini_market_db' AND integrity_results->>'test_only' = 'false')))
)
  `,
    [
      runId,
      JSON.stringify({
        post_deletion_integrity_passed: true,
        post_deletion_checks: checks,
        post_deletion_summary: summary
      })
    ]
  )

  if (update.rowCount !== 1) {
    throw new Error('Failed to record post-deletion verification.')
  }

  return {
    checks,
    summary,
    passed: true
  }
}

/**
 * Verify retained ledger rows and combined live/archive history.
 * Restricted to rollback-only cleanup tests.
 */
export async function verifyModernLedgerIntegrity(
  client: PoolClient,
  runId: string,
  authorization?: CleanupTestRunAuthorization
) {
  if (authorization) await requireAuthorizedTestCleanupRun(client, runId, authorization)
  if (!/^[1-9][0-9]*$/.test(runId)) {
    throw new Error('Invalid modern cleanup run ID.')
  }

  const guard = await client.query(
    `
    SELECT id
    FROM public.data_cleanup_runs
      WHERE current_database() = ANY($1::text[])
      AND id = $2::bigint
      AND status IN ('running', 'completed')
     AND (
  (integrity_results->>'test_only' = 'true' AND integrity_results->>'mandatory_rollback' = 'true' AND integrity_results->>'commit_authorized' = 'false')
  OR (integrity_results->>'mandatory_rollback' = 'false' AND integrity_results->>'commit_authorized' = 'true' AND ((current_database() = 'mini_market_archive_fresh_test' AND integrity_results->>'test_only' = 'true') OR (current_database() = 'mini_market_db' AND integrity_results->>'test_only' = 'false')))
)
      AND integrity_results
        ->> 'modern_ledger_archive_insertion_passed'
          = 'true'
      AND integrity_results
        ->> 'modern_ledger_deletion_passed'
          = 'true'
    FOR UPDATE
  `,
    [authorization ? [authorization.databaseIdentity.databaseName] : CLEANUP_TEST_DATABASES, runId]
  )

  if (guard.rowCount !== 1) {
    throw new Error('Verified rollback-only modern cleanup run required.')
  }

  const result = await client.query(
    `
    WITH expected_retained AS MATERIALIZED (
      SELECT pbm.*
      FROM pg_temp.cleanup_baseline_modern_full_ledger pbm
      WHERE NOT EXISTS (
        SELECT 1
        FROM pg_temp.cleanup_baseline_modern_candidates ml
        WHERE ml.ledger_id = pbm.id
      )
    ),

    retained_differences AS (
      (
        SELECT * FROM expected_retained
        EXCEPT ALL
        SELECT * FROM public.product_batch_movements
      )
      UNION ALL
      (
        SELECT * FROM public.product_batch_movements
        EXCEPT ALL
        SELECT * FROM expected_retained
      )
    ),

    existing_archive_differences AS (
      (
        SELECT *
        FROM pg_temp.cleanup_baseline_modern_existing_archives
        EXCEPT ALL
        SELECT *
        FROM public.archived_batch_ledger_segments
        WHERE cleanup_run_id <> $1::bigint
      )
      UNION ALL
      (
        SELECT *
        FROM public.archived_batch_ledger_segments
        WHERE cleanup_run_id <> $1::bigint
        EXCEPT ALL
        SELECT *
        FROM pg_temp.cleanup_baseline_modern_existing_archives
      )
    ),

    expected_segments AS (
      SELECT
        batch_id,
        product_id,
        previous_quantity,
        quantity_change,
        resulting_quantity,
        first_movement_id,
        last_movement_id,
        first_movement_at,
        last_movement_at,
        original_record_count
      FROM pg_temp.cleanup_baseline_modern_segments
    ),

    actual_segments AS (
      SELECT
        original_batch_id AS batch_id,
        product_id,
        previous_quantity,
        quantity_change,
        resulting_quantity,
        first_movement_id,
        last_movement_id,
        first_movement_at,
        last_movement_at,
        original_record_count
      FROM public.archived_batch_ledger_segments
      WHERE cleanup_run_id = $1::bigint
    ),

    segment_differences AS (
      (
        SELECT * FROM expected_segments
        EXCEPT ALL
        SELECT * FROM actual_segments
      )
      UNION ALL
      (
        SELECT * FROM actual_segments
        EXCEPT ALL
        SELECT * FROM expected_segments
      )
    ),

    affected_batch_differences AS (
      (
        SELECT *
        FROM pg_temp.cleanup_baseline_modern_batches
        EXCEPT ALL
        SELECT b.*
        FROM public.product_batches b
        JOIN pg_temp.cleanup_baseline_modern_batches old
          ON old.id = b.id
      )
      UNION ALL
      (
        SELECT b.*
        FROM public.product_batches b
        JOIN pg_temp.cleanup_baseline_modern_batches old
          ON old.id = b.id
        EXCEPT ALL
        SELECT *
        FROM pg_temp.cleanup_baseline_modern_batches
      )
    ),

    original_history AS (
      SELECT
        pbm.batch_id,
        pbm.id AS first_id,
        pbm.id AS last_id,
        pbm.created_at AS first_at,
        pbm.created_at AS last_at,
        pbm.previous_quantity,
        pbm.quantity_change,
        pbm.resulting_quantity,
        1::bigint AS represented_records
      FROM pg_temp.cleanup_baseline_modern_full_ledger pbm
      JOIN pg_temp.cleanup_baseline_modern_batches b
        ON b.id = pbm.batch_id

      UNION ALL

      SELECT
        a.original_batch_id,
        a.first_movement_id,
        a.last_movement_id,
        a.first_movement_at,
        a.last_movement_at,
        a.previous_quantity,
        a.quantity_change,
        a.resulting_quantity,
        a.original_record_count
      FROM pg_temp.cleanup_baseline_modern_existing_archives a
      JOIN public.data_cleanup_runs r
        ON r.id = a.cleanup_run_id
       AND r.status = 'completed'
      JOIN pg_temp.cleanup_baseline_modern_batches b
        ON b.id = a.original_batch_id
    ),

    current_history AS (
      SELECT
        pbm.batch_id,
        pbm.id AS first_id,
        pbm.id AS last_id,
        pbm.created_at AS first_at,
        pbm.created_at AS last_at,
        pbm.previous_quantity,
        pbm.quantity_change,
        pbm.resulting_quantity,
        1::bigint AS represented_records
      FROM public.product_batch_movements pbm
      JOIN pg_temp.cleanup_baseline_modern_batches b
        ON b.id = pbm.batch_id

      UNION ALL

      SELECT
        a.original_batch_id,
        a.first_movement_id,
        a.last_movement_id,
        a.first_movement_at,
        a.last_movement_at,
        a.previous_quantity,
        a.quantity_change,
        a.resulting_quantity,
        a.original_record_count
      FROM public.archived_batch_ledger_segments a
      JOIN public.data_cleanup_runs r
        ON r.id = a.cleanup_run_id
       AND (
         r.status = 'completed'
         OR r.id = $1::bigint
       )
      JOIN pg_temp.cleanup_baseline_modern_batches b
        ON b.id = a.original_batch_id
    ),

    ordered_history AS (
      SELECT
        h.*,

        LAG(resulting_quantity) OVER (
          PARTITION BY batch_id
          ORDER BY first_at, first_id
        ) AS preceding_quantity,

        LAG(last_at) OVER (
          PARTITION BY batch_id
          ORDER BY first_at, first_id
        ) AS preceding_last_at,

        LAG(last_id) OVER (
          PARTITION BY batch_id
          ORDER BY first_at, first_id
        ) AS preceding_last_id

      FROM current_history h
    ),

    original_totals AS (
      SELECT
        batch_id,
        SUM(quantity_change) AS net_quantity,
        SUM(represented_records) AS represented_records,

        (
          ARRAY_AGG(
            previous_quantity
            ORDER BY first_at, first_id
          )
        )[1] AS opening_quantity,

        (
          ARRAY_AGG(
            resulting_quantity
            ORDER BY last_at DESC, last_id DESC
          )
        )[1] AS closing_quantity

      FROM original_history
      GROUP BY batch_id
    ),

    current_totals AS (
      SELECT
        batch_id,
        SUM(quantity_change) AS net_quantity,
        SUM(represented_records) AS represented_records,

        (
          ARRAY_AGG(
            previous_quantity
            ORDER BY first_at, first_id
          )
        )[1] AS opening_quantity,

        (
          ARRAY_AGG(
            resulting_quantity
            ORDER BY last_at DESC, last_id DESC
          )
        )[1] AS closing_quantity

      FROM current_history
      GROUP BY batch_id
    ),

    total_differences AS (
      (
        SELECT * FROM original_totals
        EXCEPT ALL
        SELECT * FROM current_totals
      )
      UNION ALL
      (
        SELECT * FROM current_totals
        EXCEPT ALL
        SELECT * FROM original_totals
      )
    )

    SELECT
      (
        SELECT COUNT(*)
        FROM retained_differences
      ) AS retained_ledger_changes,

      (
        SELECT COUNT(*)
        FROM existing_archive_differences
      ) AS existing_archive_changes,

      (
        SELECT COUNT(*)
        FROM segment_differences
      ) AS archive_content_mismatches,

      (
        SELECT COUNT(*)
        FROM affected_batch_differences
      ) AS affected_batch_changes,

      (
        SELECT COUNT(*)
        FROM total_differences
      ) AS batch_history_total_mismatches,

      (
        SELECT COUNT(*)
        FROM ordered_history
        WHERE preceding_last_at IS NOT NULL
          AND preceding_quantity
            IS DISTINCT FROM previous_quantity
      ) AS continuity_errors,

      (
        SELECT COUNT(*)
        FROM ordered_history
        WHERE preceding_last_at IS NOT NULL
          AND (preceding_last_at, preceding_last_id)
            >= (first_at, first_id)
      ) AS overlap_errors,

      (
        SELECT COUNT(*)
        FROM current_history
        WHERE previous_quantity IS NULL
           OR quantity_change IS NULL
           OR resulting_quantity IS NULL
           OR first_at IS NULL
           OR last_at IS NULL
           OR first_id IS NULL
           OR last_id IS NULL
           OR previous_quantity < 0
           OR resulting_quantity < 0
           OR represented_records <= 0
           OR previous_quantity + quantity_change
              IS DISTINCT FROM resulting_quantity
           OR (first_at, first_id)
              > (last_at, last_id)
      ) AS arithmetic_errors,

      (
        SELECT COUNT(*)
        FROM pg_temp.cleanup_baseline_modern_batches old
        LEFT JOIN current_totals t
          ON t.batch_id = old.id
        LEFT JOIN public.product_batches b
          ON b.id = old.id
        WHERE t.batch_id IS NULL
           OR b.id IS NULL
           OR t.closing_quantity
              IS DISTINCT FROM b.remaining_quantity
      ) AS latest_quantity_errors,

      (
        SELECT COUNT(*)
        FROM actual_segments a
        LEFT JOIN public.product_batches b
          ON b.id = a.batch_id
        WHERE b.id IS NULL
           OR a.product_id
              IS DISTINCT FROM b.product_id
      ) AS archive_product_errors,

      (
        SELECT COUNT(*)
        FROM public.product_batch_movements pbm
        JOIN pg_temp.cleanup_baseline_modern_candidates ml
          ON ml.ledger_id = pbm.id
      ) AS remaining_candidate_records,

      (
        SELECT COUNT(*)
        FROM pg_temp.cleanup_baseline_modern_candidates
      ) AS original_candidate_records,

      (
        SELECT COUNT(*)
        FROM actual_segments
      ) AS inserted_archive_segments,

      (
        SELECT COALESCE(SUM(original_record_count), 0)
        FROM actual_segments
      ) AS represented_candidate_records,

      (
        SELECT COUNT(*)
        FROM pg_temp.cleanup_baseline_modern_batches
      ) AS affected_batches,

      (
        SELECT COALESCE(SUM(quantity_change), 0)
        FROM pg_temp.cleanup_baseline_modern_candidates
      ) = (
        SELECT COALESCE(SUM(quantity_change), 0)
        FROM actual_segments
      ) AS quantity_matches
  `,
    [runId]
  )

  const verification = result.rows[0]

  if (!verification) {
    throw new Error('Missing modern ledger integrity result.')
  }

  const requiredZeroKeys = [
    'retained_ledger_changes',
    'existing_archive_changes',
    'archive_content_mismatches',
    'affected_batch_changes',
    'batch_history_total_mismatches',
    'continuity_errors',
    'overlap_errors',
    'arithmetic_errors',
    'latest_quantity_errors',
    'archive_product_errors',
    'remaining_candidate_records'
  ]

  console.log('===== COMBINED MODERN LEDGER INTEGRITY =====')

  console.table(verification)

  for (const key of requiredZeroKeys) {
    if (Number(verification[key]) !== 0) {
      throw new Error('Modern ledger integrity failed: ' + key)
    }
  }

  if (
    Number(verification.original_candidate_records) !==
      Number(verification.represented_candidate_records) ||
    verification.quantity_matches !== true
  ) {
    throw new Error('Modern ledger representation integrity failed.')
  }

  const update = await client.query(
    `
    UPDATE public.data_cleanup_runs
    SET integrity_results =
      integrity_results || $2::jsonb
    WHERE id = $1::bigint
      AND status IN ('running', 'completed')
      AND (
  (integrity_results->>'test_only' = 'true' AND integrity_results->>'mandatory_rollback' = 'true' AND integrity_results->>'commit_authorized' = 'false')
  OR (integrity_results->>'mandatory_rollback' = 'false' AND integrity_results->>'commit_authorized' = 'true' AND ((current_database() = 'mini_market_archive_fresh_test' AND integrity_results->>'test_only' = 'true') OR (current_database() = 'mini_market_db' AND integrity_results->>'test_only' = 'false')))
)
  `,
    [
      runId,
      JSON.stringify({
        modern_ledger_post_integrity_passed: true,
        modern_ledger_post_integrity: verification
      })
    ]
  )

  if (update.rowCount !== 1) {
    throw new Error('Modern ledger integrity metadata update failed.')
  }

  return {
    ...verification,
    checksPassed: requiredZeroKeys.length + 2,
    passed: true
  }
}
