import { isCleanupDatabaseAllowed, requireVerifiedCleanupTransaction } from './dataCleanupContext'

import type { CleanupDatabaseIdentity } from './dataCleanupDatabaseIdentity'
import type { PoolClient } from 'pg'
import { cleanupCandidateSql, buildClassifiedCleanupCandidateSql } from './dataCleanupCandidateSql'

import { materializeModernLedgerCandidates } from './dataCleanupModernLedger'

/**
 * The caller owns the transaction and must acquire
 * all required database locks before materialization.
 *
 * This module must never delete permanent records.
 */

const temporaryTableSql = `
CREATE TEMP TABLE cleanup_candidate_sales (
    id bigint PRIMARY KEY
) ON COMMIT DROP;

CREATE TEMP TABLE cleanup_candidate_sale_items (
    id bigint PRIMARY KEY
) ON COMMIT DROP;

CREATE TEMP TABLE cleanup_candidate_fifo (
    id bigint PRIMARY KEY,
    batch_id bigint NOT NULL
) ON COMMIT DROP;

CREATE TEMP TABLE cleanup_candidate_cash (
    id bigint PRIMARY KEY
) ON COMMIT DROP;

CREATE TEMP TABLE cleanup_candidate_stock (
    id bigint PRIMARY KEY
) ON COMMIT DROP;

CREATE TEMP TABLE cleanup_candidate_batches (
    id bigint PRIMARY KEY
) ON COMMIT DROP;

CREATE TEMP TABLE cleanup_candidate_batch_additions (
    id bigint PRIMARY KEY
) ON COMMIT DROP;

CREATE TEMP TABLE cleanup_candidate_debt_payments (
    id bigint PRIMARY KEY
) ON COMMIT DROP;

CREATE TEMP TABLE cleanup_candidate_payments (
    id bigint PRIMARY KEY
) ON COMMIT DROP;

CREATE TEMP TABLE cleanup_candidate_sale_audits (
    id bigint PRIMARY KEY
) ON COMMIT DROP;

CREATE TEMP TABLE cleanup_candidate_debt_audits (
    id bigint PRIMARY KEY
) ON COMMIT DROP;

CREATE TEMP TABLE cleanup_candidate_offer_snapshots (
    id bigint PRIMARY KEY
) ON COMMIT DROP;

CREATE TEMP TABLE cleanup_candidate_offer_components (
    id bigint PRIMARY KEY
) ON COMMIT DROP;

CREATE TEMP TABLE cleanup_candidate_offer_allocations (
    id bigint PRIMARY KEY,
    batch_id bigint NOT NULL
) ON COMMIT DROP;

CREATE TEMP TABLE cleanup_candidate_offer_correction_lines (
    id bigint PRIMARY KEY
) ON COMMIT DROP;

CREATE TEMP TABLE cleanup_candidate_offer_correction_allocations (
    id bigint PRIMARY KEY
) ON COMMIT DROP;

-- Prepared archive summaries.

CREATE TEMP TABLE cleanup_fifo_summaries (
    batch_id bigint NOT NULL,
    product_id bigint NOT NULL,
    archive_year integer NOT NULL,
    remaining_quantity numeric NOT NULL,
    original_record_count bigint NOT NULL,
    quantity_removed numeric NOT NULL,
    removed_cost_lbp numeric NOT NULL,
    first_movement_at timestamptz NOT NULL,
   last_movement_at timestamptz NOT NULL,

source_kind text NOT NULL
    CHECK (
        source_kind IN (
            'standard_sale_allocation',
            'offer_sale_allocation'
        )
    ),

history_representation text NOT NULL
        CHECK (
            history_representation IN (
                'legacy_fifo',
                'modern_ledger'
            )
        ),
PRIMARY KEY (
    batch_id,
    archive_year,
    source_kind,
    history_representation
)
) ON COMMIT DROP;

CREATE TEMP TABLE cleanup_cash_summaries (
    drawer_id bigint NOT NULL,
    user_id bigint NOT NULL,
    archive_year integer NOT NULL,
    movement_type text NOT NULL,
    currency text NOT NULL,
    direction text NOT NULL,
    financial_category text NOT NULL,
    original_record_count bigint NOT NULL,
    total_amount numeric NOT NULL,
    first_movement_at timestamptz NOT NULL,
    last_movement_at timestamptz NOT NULL,
    PRIMARY KEY (
        drawer_id,
        user_id,
        archive_year,
        movement_type,
        currency,
        direction,
        financial_category
    )
) ON COMMIT DROP;

CREATE TEMP TABLE cleanup_stock_summaries (
    product_id bigint NOT NULL,
    archive_group bigint NOT NULL,
    original_record_count bigint NOT NULL,
    net_change numeric NOT NULL,
    first_movement_id bigint NOT NULL,
    last_movement_id bigint NOT NULL,
    first_movement_at timestamptz NOT NULL,
    last_movement_at timestamptz NOT NULL,
    quantity_before numeric NOT NULL,
    quantity_after numeric NOT NULL,
    PRIMARY KEY (product_id, archive_group)
) ON COMMIT DROP;

CREATE TEMP TABLE cleanup_batch_metadata
ON COMMIT DROP
AS
SELECT
    b.id AS batch_id,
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
    COALESCE(
        b.supplier_name_override,
        sp.supplier_name
    ) AS supplier_name,
    COALESCE(
        b.invoice_number_override,
        sp.invoice_number
    ) AS invoice_number,
    spi.id AS verified_purchase_item_id,
    sp.id AS verified_purchase_id
FROM product_batches b
LEFT JOIN supplier_purchase_items spi
    ON spi.id = b.purchase_item_id
LEFT JOIN supplier_purchases sp
    ON sp.id = spi.purchase_id
WITH NO DATA;

ALTER TABLE cleanup_batch_metadata
ADD PRIMARY KEY (batch_id);
`

const materializationSql = `
${cleanupCandidateSql},
save_sales AS (
    INSERT INTO cleanup_candidate_sales
    SELECT id FROM candidate_sales
    RETURNING id
),

save_sale_items AS (
    INSERT INTO cleanup_candidate_sale_items
    SELECT id FROM candidate_sale_items
    RETURNING id
),

save_fifo AS (
    INSERT INTO cleanup_candidate_fifo
    SELECT id, batch_id
    FROM candidate_fifo_allocations
    RETURNING id
),

save_cash AS (
    INSERT INTO cleanup_candidate_cash
    SELECT id
    FROM cash_compaction_candidates
    WHERE NOT invalid_candidate
    RETURNING id
),

save_stock AS (
    INSERT INTO cleanup_candidate_stock
    SELECT id FROM candidate_stock_movements
    RETURNING id
),

save_batches AS (
    INSERT INTO cleanup_candidate_batches
    SELECT id FROM candidate_batch_records
    RETURNING id
),

save_batch_additions AS (
    INSERT INTO cleanup_candidate_batch_additions
    SELECT a.id
    FROM stock_movement_batch_additions a
    JOIN candidate_batch_records cb
        ON cb.id = a.batch_id
    RETURNING id
),

save_debt_payments AS (
    INSERT INTO cleanup_candidate_debt_payments
    SELECT id
    FROM candidate_debt_payment_records
    RETURNING id
),

save_payments AS (
    INSERT INTO cleanup_candidate_payments
    SELECT p.id
    FROM payments p
    JOIN candidate_sales cs
        ON cs.id = p.sale_id
    RETURNING id
),

save_sale_audits AS (
    INSERT INTO cleanup_candidate_sale_audits
    SELECT a.id
    FROM sale_audit_logs a
    JOIN candidate_sales cs
        ON cs.id = a.sale_id
    RETURNING id
),

save_debt_audits AS (
    INSERT INTO cleanup_candidate_debt_audits
    SELECT a.id
    FROM customer_debt_payment_audit a
    JOIN candidate_debt_payment_records dp
        ON dp.id = a.customer_debt_payment_id
    RETURNING id
),

save_offer_snapshots AS (
    INSERT INTO cleanup_candidate_offer_snapshots
    SELECT id FROM candidate_offer_snapshots
    RETURNING id
),

save_offer_components AS (
    INSERT INTO cleanup_candidate_offer_components
    SELECT id FROM candidate_offer_components
    RETURNING id
),

save_offer_allocations AS (
    INSERT INTO cleanup_candidate_offer_allocations
    SELECT id, batch_id
    FROM candidate_offer_allocations
    RETURNING id
),

save_offer_correction_lines AS (
    INSERT INTO cleanup_candidate_offer_correction_lines
    SELECT cl.id
    FROM sale_offer_correction_lines cl
    JOIN candidate_sale_items si
        ON si.id = cl.sale_item_id
    JOIN sale_audit_logs sal
        ON sal.id = cl.sale_audit_log_id
    JOIN candidate_sales cs
        ON cs.id = sal.sale_id
    RETURNING id
),

save_offer_correction_allocations AS (
    INSERT INTO cleanup_candidate_offer_correction_allocations
    SELECT a.id
    FROM sale_offer_correction_allocations a
    JOIN candidate_offer_components ocs
        ON ocs.id = a.component_snapshot_id
    JOIN sale_audit_logs sal
        ON sal.id = a.sale_audit_log_id
    JOIN candidate_sales cs
        ON cs.id = sal.sale_id
    RETURNING id
),

save_fifo_summaries AS (
    INSERT INTO cleanup_fifo_summaries
    SELECT
        batch_id,
        product_id,
        archive_year,
        remaining_quantity,
        original_record_count,
        quantity_removed,
        removed_cost_lbp,
       first_movement_at,
last_movement_at,
source_kind,
history_representation
FROM fifo_archive_groups
    RETURNING original_record_count
),

save_cash_summaries AS (
    INSERT INTO cleanup_cash_summaries
    SELECT
        drawer_id,
        user_id,
        EXTRACT(
            YEAR FROM created_at
            AT TIME ZONE 'Asia/Beirut'
        )::integer,
        movement_type,
        currency,
        direction,
        financial_category,
        COUNT(*),
        SUM(amount),
        MIN(created_at),
        MAX(created_at)
    FROM cash_compaction_candidates
    WHERE NOT invalid_candidate
    GROUP BY
        drawer_id,
        user_id,
        EXTRACT(
            YEAR FROM created_at
            AT TIME ZONE 'Asia/Beirut'
        )::integer,
        movement_type,
        currency,
        direction,
        financial_category
    RETURNING original_record_count
),

save_stock_summaries AS (
    INSERT INTO cleanup_stock_summaries
    SELECT
        product_id,
        archive_group,
        original_count,
        net_change,
        first_id,
        last_id,
        first_created_at,
        last_created_at,
        first_quantity,
        last_quantity
    FROM stock_archive_groups
    RETURNING original_record_count
),

save_batch_metadata AS (
    INSERT INTO cleanup_batch_metadata
    SELECT *
    FROM candidate_batch_metadata
    RETURNING batch_id
)

SELECT
    (SELECT COUNT(*) FROM save_sales)
        AS sales,

    (SELECT COUNT(*) FROM save_sale_items)
        AS sale_items,

    (SELECT COUNT(*) FROM save_fifo)
        AS fifo_allocations,

    (SELECT COUNT(*) FROM save_cash)
        AS cash_movements,

    (SELECT COUNT(*) FROM save_stock)
        AS stock_movements,

    (SELECT COUNT(*) FROM save_batches)
        AS batches,

    (SELECT COUNT(*) FROM save_batch_additions)
        AS batch_additions,

    (SELECT COUNT(*) FROM save_debt_payments)
        AS debt_payments,

    (SELECT COUNT(*) FROM save_payments)
        AS payments,

    (SELECT COUNT(*) FROM save_sale_audits)
        AS sale_audits,

    (SELECT COUNT(*) FROM save_debt_audits)
        AS debt_audits,

    (SELECT COUNT(*) FROM save_offer_snapshots)
        AS offer_snapshots,

    (SELECT COUNT(*) FROM save_offer_components)
        AS offer_components,

    (SELECT COUNT(*) FROM save_offer_allocations)
        AS offer_allocations,

    (SELECT COUNT(*) FROM save_offer_correction_lines)
        AS offer_correction_lines,

    (SELECT COUNT(*) FROM save_offer_correction_allocations)
        AS offer_correction_allocations,

    (SELECT COUNT(*) FROM save_fifo_summaries)
        AS fifo_summaries,

    (SELECT COUNT(*) FROM save_cash_summaries)
        AS cash_summaries,

    (SELECT COUNT(*) FROM save_stock_summaries)
        AS stock_summaries,

    (SELECT COUNT(*) FROM save_batch_metadata)
        AS batch_metadata,

    (SELECT ROW_TO_JSON(d)
     FROM dependency_integrity_stats d)
        AS dependency_integrity;
`

export interface CleanupMaterializationCounts {
  sales: number
  sale_items: number
  fifo_allocations: number
  cash_movements: number
  stock_movements: number
  batches: number
  batch_additions: number
  debt_payments: number
  payments: number
  sale_audits: number
  debt_audits: number
  offer_snapshots: number
  offer_components: number
  offer_allocations: number
  offer_correction_lines: number
  offer_correction_allocations: number
  fifo_summaries: number
  cash_summaries: number
  stock_summaries: number
  batch_metadata: number
  dependency_integrity: Record<string, number>
}

const countKeys = [
  'sales',
  'sale_items',
  'fifo_allocations',
  'cash_movements',
  'stock_movements',
  'batches',
  'batch_additions',
  'debt_payments',
  'payments',
  'sale_audits',
  'debt_audits',
  'offer_snapshots',
  'offer_components',
  'offer_allocations',
  'offer_correction_lines',
  'offer_correction_allocations',
  'fifo_summaries',
  'cash_summaries',
  'stock_summaries',
  'batch_metadata'
] as const

function parseCount(value: unknown, name: string): number {
  if (value === null || value === undefined) {
    throw new Error(`Missing cleanup count: ${name}`)
  }

  const result = Number(value)

  if (!Number.isSafeInteger(result) || result < 0) {
    throw new Error(`Invalid cleanup count: ${name}`)
  }

  return result
}

export async function materializeCleanupCandidates(
  client: PoolClient,
  cutoffDate: string,
  includeModernLedger = false,
  expectedDatabaseIdentity?: CleanupDatabaseIdentity
): Promise<CleanupMaterializationCounts> {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(cutoffDate) ||
    !Number.isFinite(Date.parse(cutoffDate)) ||
    new Date(cutoffDate).toISOString().slice(0, 10) !== cutoffDate
  ) {
    throw new Error('Invalid cleanup cutoff date.')
  }

  if (expectedDatabaseIdentity) {
    await requireVerifiedCleanupTransaction(client, expectedDatabaseIdentity)
  } else {
    const database = await client.query('SELECT current_database() AS database_name')

    if (!isCleanupDatabaseAllowed(database.rows[0]?.database_name)) {
      throw new Error('Legacy cleanup materialization is restricted to the test database.')
    }
  }

  let selectedMaterializationSql = materializationSql.replace(cleanupCandidateSql, () =>
    buildClassifiedCleanupCandidateSql(false)
  )

  if (includeModernLedger) {
    const modern = await materializeModernLedgerCandidates(
      client,
      cutoffDate,
      expectedDatabaseIdentity
    )
    if (modern.passed !== true) {
      throw new Error('Modern ledger materialization failed.')
    }

    const modernSql = buildClassifiedCleanupCandidateSql(true)

    if (!materializationSql.includes(cleanupCandidateSql)) {
      throw new Error('Unified materialization SQL anchor missing.')
    }

    selectedMaterializationSql = materializationSql.replace(cleanupCandidateSql, () => modernSql)

    const conflicts = await client.query(
      `
      ${modernSql}

      SELECT ledger_conflicts
      FROM fifo_compaction_stats
    `,
      [cutoffDate]
    )

    if (conflicts.rows.length !== 1 || Number(conflicts.rows[0].ledger_conflicts) !== 0) {
      throw new Error('Unified FIFO ledger conflicts remain.')
    }
  }

  await client.query(temporaryTableSql)

  const result = await client.query(selectedMaterializationSql, [cutoffDate])

  if (result.rows.length !== 1) {
    throw new Error('Unexpected cleanup materialization result.')
  }

  const row = result.rows[0]

  const counts = Object.fromEntries(
    countKeys.map((key) => [key, parseCount(row[key], key)])
  ) as Omit<CleanupMaterializationCounts, 'dependency_integrity'>

  console.log('===== STANDARD CLEANUP CANDIDATE BREAKDOWN =====')
  console.table(
    Object.entries(counts).map(([table, count]) => ({
      table,
      count
    }))
  )

  if (
    !row.dependency_integrity ||
    typeof row.dependency_integrity !== 'object' ||
    Array.isArray(row.dependency_integrity)
  ) {
    throw new Error('Missing cleanup dependency integrity results.')
  }

  const dependencyIntegrity: Record<string, number> = {}

  const expectedNonzeroKeys = new Set([
    'candidate_sales',
    'candidate_batches',
    'batch_addition_records_requiring_removal'
  ])

  const requiredDependencyKeys = [
    'candidate_sales',
    'candidate_batches',
    'invalid_candidate_sales',
    'invalid_candidate_batches',
    'retained_cash_sale_references',
    'retained_expense_references',
    'retained_ledger_sale_references',
    'retained_ledger_batch_references',
    'retained_ledger_stock_references',
    'retained_standard_allocation_references',
    'retained_offer_allocation_references',
    'retained_offer_correction_references',
    'retained_specialized_batch_references',
    'shared_stock_movement_conflicts',
    'protected_stock_movement_conflicts',
    'cross_sale_correction_conflicts',
    'batch_addition_records_requiring_removal',
    'cash_representation_mismatches',
    'stock_representation_mismatches'
  ]

  for (const key of requiredDependencyKeys) {
    if (!Object.prototype.hasOwnProperty.call(row.dependency_integrity, key)) {
      throw new Error(`Missing dependency integrity field: ${key}`)
    }
  }

  for (const [key, value] of Object.entries(row.dependency_integrity)) {
    const count = parseCount(value, key)

    dependencyIntegrity[key] = count

    if (!expectedNonzeroKeys.has(key) && count !== 0) {
      throw new Error(`Cleanup dependency conflict: ${key} = ${count}`)
    }
  }

  console.log('===== CLEANUP DEPENDENCY BREAKDOWN =====')

  console.table(
    Object.entries(dependencyIntegrity).map(([name, count]) => ({
      dependency: name,
      count
    }))
  )

  if (
    dependencyIntegrity.candidate_sales !== counts.sales ||
    dependencyIntegrity.candidate_batches !== counts.batches ||
    dependencyIntegrity.batch_addition_records_requiring_removal !== counts.batch_additions ||
    counts.batch_metadata !== counts.batches
  ) {
    throw new Error('Materialized candidate counts do not match dependency counts.')
  }

  // Offer corrections remain protected.
  // Ordinary offer history requires verified modern ledger representation.
  const hasOfferHistory =
    counts.offer_snapshots !== 0 || counts.offer_components !== 0 || counts.offer_allocations !== 0

  if (
    counts.offer_correction_lines !== 0 ||
    counts.offer_correction_allocations !== 0 ||
    (hasOfferHistory &&
      (!includeModernLedger ||
        counts.offer_snapshots === 0 ||
        counts.offer_components === 0 ||
        counts.offer_allocations === 0))
  ) {
    throw new Error('Cleanup contains unsupported or incomplete offer history.')
  }

  const representation = await client.query(`
    SELECT
     (
  SELECT COALESCE(SUM(original_record_count), 0)
  FROM cleanup_fifo_summaries
) AS fifo_count,

(
  SELECT COALESCE(SUM(original_record_count), 0)
  FROM cleanup_fifo_summaries
  WHERE source_kind = 'standard_sale_allocation'
) AS standard_fifo_count,

(
  SELECT COALESCE(SUM(original_record_count), 0)
  FROM cleanup_fifo_summaries
  WHERE source_kind = 'offer_sale_allocation'
) AS offer_fifo_count,
      (
        SELECT COALESCE(SUM(original_record_count), 0)
        FROM cleanup_cash_summaries
      ) AS cash_count,
      (
        SELECT COALESCE(SUM(original_record_count), 0)
        FROM cleanup_stock_summaries
      ) AS stock_count,
      (
        SELECT COUNT(*)
        FROM cleanup_stock_summaries
        WHERE quantity_before + net_change
          IS DISTINCT FROM quantity_after
      ) AS invalid_stock_arithmetic
  `)

  const represented = representation.rows[0]

  if (
    parseCount(represented.fifo_count, 'fifo_count') !==
      counts.fifo_allocations + counts.offer_allocations ||
    parseCount(represented.standard_fifo_count, 'standard_fifo_count') !==
      counts.fifo_allocations ||
    parseCount(represented.offer_fifo_count, 'offer_fifo_count') !== counts.offer_allocations ||
    parseCount(represented.cash_count, 'cash_count') !== counts.cash_movements ||
    parseCount(represented.stock_count, 'stock_count') !== counts.stock_movements ||
    parseCount(represented.invalid_stock_arithmetic, 'invalid_stock_arithmetic') !== 0
  ) {
    throw new Error('Cleanup archive representation validation failed.')
  }

  if (includeModernLedger) {
    const reconciliation = await client.query(`
      SELECT
        (
          SELECT COUNT(*)
          FROM pg_temp.cleanup_modern_ledger_candidates ml
          LEFT JOIN pg_temp.cleanup_candidate_sales s
            ON s.id = ml.sale_id
          LEFT JOIN pg_temp.cleanup_candidate_fifo f
  ON ml.source_type = 'sale_batch_allocation'
 AND f.id = ml.allocation_id
 AND f.batch_id = ml.batch_id

LEFT JOIN pg_temp.cleanup_candidate_offer_allocations fo
  ON ml.source_type = 'sale_offer_component_allocation'
 AND fo.id = ml.allocation_id
 AND fo.batch_id = ml.batch_id
          LEFT JOIN pg_temp.cleanup_candidate_stock sm
            ON sm.id = ml.stock_movement_id
      WHERE s.id IS NULL
   OR (f.id IS NULL AND fo.id IS NULL)
   OR sm.id IS NULL
        ) AS incomplete_modern_candidates,

        (
          SELECT COUNT(*)
          FROM pg_temp.cleanup_modern_ledger_candidates ml
          JOIN pg_temp.cleanup_candidate_batches b
            ON b.id = ml.batch_id
        ) AS affected_batches_selected,

        (
          SELECT COUNT(*)
          FROM product_batch_movements pbm
          JOIN pg_temp.cleanup_candidate_sales s
            ON s.id = pbm.sale_id
          WHERE NOT EXISTS (
            SELECT 1
            FROM pg_temp.cleanup_modern_ledger_candidates ml
            WHERE ml.ledger_id = pbm.id
          )
        ) AS retained_sale_ledger_references,

        (
          SELECT COUNT(*)
          FROM product_batch_movements pbm
          JOIN pg_temp.cleanup_candidate_stock sm
            ON sm.id = pbm.stock_movement_id
          WHERE NOT EXISTS (
            SELECT 1
            FROM pg_temp.cleanup_modern_ledger_candidates ml
            WHERE ml.ledger_id = pbm.id
          )
        ) AS retained_stock_ledger_references,

(
  SELECT COUNT(*)
  FROM product_batch_movements pbm
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_temp.cleanup_modern_ledger_candidates ml
    WHERE ml.ledger_id = pbm.id
  )
  AND (
    (
      pbm.source_type = 'sale_batch_allocation'
      AND EXISTS (
        SELECT 1
        FROM pg_temp.cleanup_candidate_fifo f
        WHERE f.id = pbm.source_id
      )
    )
    OR
    (
      pbm.source_type = 'sale_offer_component_allocation'
      AND EXISTS (
        SELECT 1
        FROM pg_temp.cleanup_candidate_offer_allocations fo
        WHERE fo.id = pbm.source_id
      )
    )
  )
) AS retained_fifo_ledger_references,

(
  SELECT COUNT(*)
  FROM pg_temp.cleanup_candidate_offer_allocations fo
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_temp.cleanup_modern_ledger_candidates ml
    WHERE ml.source_type = 'sale_offer_component_allocation'
      AND ml.allocation_id = fo.id
      AND ml.batch_id = fo.batch_id
  )
) AS unrepresented_offer_allocations,

        (
          SELECT COUNT(*)
          FROM product_batch_movements pbm
          JOIN pg_temp.cleanup_candidate_batches b
            ON b.id = pbm.batch_id
        ) AS retained_batch_ledger_references,

        (
          SELECT COUNT(*)
          FROM pg_temp.cleanup_modern_ledger_candidates
        ) AS modern_ledger_records,

        (
          SELECT COUNT(*)
          FROM pg_temp.cleanup_modern_ledger_segments
        ) AS modern_ledger_segments,

        (
          SELECT COALESCE(SUM(original_record_count), 0)
          FROM pg_temp.cleanup_modern_ledger_segments
        ) AS represented_ledger_records
    `)

    const modern = reconciliation.rows[0]

    if (!modern) {
      throw new Error('Missing unified reconciliation result.')
    }

    const requiredZeroKeys = [
      'incomplete_modern_candidates',
      'affected_batches_selected',
      'retained_sale_ledger_references',
      'retained_stock_ledger_references',
      'retained_fifo_ledger_references',
      'retained_batch_ledger_references',
      'unrepresented_offer_allocations'
    ]

    for (const key of requiredZeroKeys) {
      if (parseCount(modern[key], key) !== 0) {
        throw new Error('Unified ledger dependency conflict: ' + key)
      }
    }

    if (
      parseCount(modern.modern_ledger_records, 'modern_ledger_records') !==
      parseCount(modern.represented_ledger_records, 'represented_ledger_records')
    ) {
      throw new Error('Unified ledger representation mismatch.')
    }

    console.log('===== UNIFIED MODERN MATERIALIZATION =====')

    console.table(modern)
  }

  return {
    ...counts,
    dependency_integrity: dependencyIntegrity
  }
}
