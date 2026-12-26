import {
  requireAuthorizedTestCleanupRun,
  type CleanupTestRunAuthorization
} from './dataCleanupPolicy'
import { isCleanupDatabaseAllowed, requireVerifiedCleanupTransaction } from './dataCleanupContext'

import type { CleanupDatabaseIdentity } from './dataCleanupDatabaseIdentity'
import { settledCreditEligibilitySql } from './dataCleanupCreditEligibility'
import type { PoolClient } from 'pg'
import { offerReceiptEligibilitySql } from './dataCleanupOfferEligibility'
/**
 * Preliminary modern ledger candidates.
 *
 * Read-only discovery module.
 * These candidates are NOT authorized for deletion.
 * Existing historical cleanup protections remain active.
 */
export const modernLedgerCandidateSql = `
WITH eligible_settled_credit_sales AS MATERIALIZED (
    ${settledCreditEligibilitySql}
),

eligible_offer_sales AS MATERIALIZED (
    ${offerReceiptEligibilitySql}
),

cutoff AS (
    SELECT
        $1::date::timestamp
        AT TIME ZONE 'Asia/Beirut' AS cutoff_at
),

standard_receipts AS (
    SELECT s.id
    FROM sales s
    JOIN cash_drawers cd
      ON cd.id = s.drawer_id
    CROSS JOIN cutoff c
    WHERE s.payment_status = 'paid'
      AND s.created_at < c.cutoff_at
      AND cd.status = 'closed'
      AND cd.closed_at < c.cutoff_at

      AND EXISTS (
          SELECT 1
          FROM product_batch_movements pbm
          WHERE pbm.sale_id = s.id
      )

      AND NOT EXISTS (
          SELECT 1
          FROM sale_audit_logs sal
          WHERE sal.sale_id = s.id
      )

 AND (
    (
        s.customer_id IS NULL
        AND NOT EXISTS (
            SELECT 1
            FROM customer_debt_payments dp
            WHERE dp.sale_id = s.id
        )
    )
    OR EXISTS (
        SELECT 1
        FROM eligible_settled_credit_sales ec
        WHERE ec.id = s.id
    )
)

      AND (
    NOT EXISTS (
        SELECT 1
        FROM sale_items si
        LEFT JOIN sale_offer_snapshots os
          ON os.sale_item_id = si.id
        WHERE si.sale_id = s.id
          AND (
            si.offer_id IS NOT NULL
            OR os.id IS NOT NULL
          )
    )

    OR EXISTS (
        SELECT 1
        FROM eligible_offer_sales eo
        WHERE eo.id = s.id
    )
)

      AND NOT EXISTS (
          SELECT 1
          FROM payments p
          WHERE p.sale_id = s.id
            AND (
                p.created_at IS NULL
                OR p.created_at >= c.cutoff_at
            )
      )

      AND NOT EXISTS (
          SELECT 1
          FROM cash_movements cm
          LEFT JOIN cash_drawers pd
            ON pd.id = cm.drawer_id
          WHERE cm.sale_id = s.id
            AND (
                cm.created_at IS NULL
                OR cm.created_at >= c.cutoff_at
                OR pd.status IS DISTINCT FROM 'closed'
                OR pd.closed_at IS NULL
                OR pd.closed_at >= c.cutoff_at
OR (
    cm.customer_debt_payment_id IS NOT NULL
    AND NOT EXISTS (
        SELECT 1
        FROM eligible_settled_credit_sales ec
        WHERE ec.id = s.id
    )
)
                )
      )

      AND NOT EXISTS (
          SELECT 1
          FROM cash_movements cm
          JOIN expenses e
            ON e.cash_movement_id = cm.id
          WHERE cm.sale_id = s.id
      )
),

receipt_allocations AS (
    -- Ordinary product allocations.
    SELECT
        si.sale_id,
        a.id AS allocation_id,
        'sale_batch_allocation'::text AS source_type,
        a.batch_id,
        si.product_id,
        a.quantity,
        a.unit_cost_lbp,
        a.created_at

    FROM standard_receipts sr
    JOIN sale_items si
      ON si.sale_id = sr.id
    JOIN sale_batch_allocations a
      ON a.sale_item_id = si.id

    UNION ALL

    -- Offer component allocations.
    SELECT
        si.sale_id,
        a.id AS allocation_id,
        'sale_offer_component_allocation'::text AS source_type,
        a.batch_id,
        ocs.product_id,
        a.quantity,
        a.unit_cost_lbp,
        a.created_at

    FROM standard_receipts sr
    JOIN eligible_offer_sales eo
      ON eo.id = sr.id
    JOIN sale_items si
      ON si.sale_id = sr.id
    JOIN sale_offer_snapshots os
      ON os.sale_item_id = si.id
    JOIN sale_offer_component_snapshots ocs
      ON ocs.snapshot_id = os.id
    JOIN sale_offer_component_allocations a
      ON a.component_snapshot_id = ocs.id
),

matched_ledger AS (
    SELECT
        pbm.id AS ledger_id,
        pbm.sale_id,
        pbm.batch_id,
       pbm.source_id AS allocation_id,
pbm.source_type,
pbm.stock_movement_id,
        pbm.previous_quantity,
        pbm.quantity_change,
        pbm.resulting_quantity,
        pbm.created_at,
        b.product_id,
        a.quantity,
        a.unit_cost_lbp
    FROM standard_receipts sr
    JOIN sales s
      ON s.id = sr.id
    JOIN product_batch_movements pbm
      ON pbm.sale_id = sr.id
    JOIN receipt_allocations a
  ON a.allocation_id = pbm.source_id
 AND a.source_type = pbm.source_type
 AND a.sale_id = pbm.sale_id
 AND a.batch_id = pbm.batch_id
    JOIN product_batches b
      ON b.id = pbm.batch_id
    JOIN stock_movements sm
      ON sm.id = pbm.stock_movement_id
    CROSS JOIN cutoff c
WHERE pbm.source_type IN (
    'sale_batch_allocation',
    'sale_offer_component_allocation'
)
AND pbm.movement_type = 'sale'
AND b.product_id = a.product_id
AND sm.movement_type = 'sale'
      AND pbm.created_at < c.cutoff_at
      AND a.created_at < c.cutoff_at
      AND sm.created_at < c.cutoff_at
      AND a.quantity > 0
      AND a.unit_cost_lbp >= 0
      AND pbm.quantity_change = -a.quantity
      AND pbm.previous_quantity >= 0
      AND pbm.resulting_quantity >= 0
      AND pbm.previous_quantity + pbm.quantity_change
          = pbm.resulting_quantity
      AND sm.product_id = b.product_id
      AND sm.reason = 'Sale #' || s.sale_number::text
      AND pbm.supplier_return_id IS NULL
      AND pbm.supplier_return_correction_id IS NULL
      AND pbm.adjustment_history_id IS NULL
      AND pbm.reconciliation_allocation_id IS NULL
),

eligible_receipts AS (
    SELECT sr.id
    FROM standard_receipts sr
    WHERE EXISTS (
        SELECT 1
        FROM matched_ledger ml
        WHERE ml.sale_id = sr.id
    )

    AND NOT EXISTS (
        SELECT 1
        FROM product_batch_movements pbm
        WHERE pbm.sale_id = sr.id
          AND NOT EXISTS (
              SELECT 1
              FROM matched_ledger ml
              WHERE ml.ledger_id = pbm.id
          )
    )

    AND NOT EXISTS (
        SELECT 1
        FROM receipt_allocations a
        WHERE a.sale_id = sr.id
          AND (
              SELECT COUNT(*)
              FROM matched_ledger ml
              WHERE ml.allocation_id = a.allocation_id
  AND ml.source_type = a.source_type
  AND ml.sale_id = a.sale_id
          ) <> 1
    )

    AND NOT EXISTS (
    SELECT 1
    FROM receipt_allocations a
    WHERE a.sale_id = sr.id
      AND (
          SELECT COUNT(*)
          FROM product_batch_movements pbm
          WHERE pbm.source_type = a.source_type
            AND pbm.source_id = a.allocation_id
      ) <> 1
)

AND NOT EXISTS (
    SELECT 1
    FROM matched_ledger ml
    JOIN stock_movements sm
      ON sm.id = ml.stock_movement_id
    WHERE ml.sale_id = sr.id
      AND (
          sm.quantity_change IS DISTINCT FROM (
              SELECT SUM(own.quantity_change)
              FROM matched_ledger own
              WHERE own.stock_movement_id = ml.stock_movement_id
                AND own.sale_id = sr.id
          )
          OR sm.quantity_before + sm.quantity_change
             IS DISTINCT FROM sm.quantity_after
      )
)

    AND NOT EXISTS (
        SELECT 1
        FROM matched_ledger ml
        JOIN product_batch_movements other
          ON other.stock_movement_id = ml.stock_movement_id
        WHERE ml.sale_id = sr.id
          AND NOT EXISTS (
              SELECT 1
              FROM matched_ledger own
              WHERE own.ledger_id = other.id
                AND own.sale_id = sr.id
          )
    )
)

SELECT ml.*
FROM matched_ledger ml
JOIN eligible_receipts er
  ON er.id = ml.sale_id
ORDER BY ml.sale_id, ml.created_at, ml.ledger_id
`

export async function previewModernLedgerCandidates(client: PoolClient, cutoffDate: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cutoffDate)) {
    throw new Error('Invalid cleanup cutoff date')
  }

  const guard = await client.query(`
    SELECT
      current_database() AS database_name,
      current_setting('transaction_read_only') AS read_only
  `)

  if (
    !isCleanupDatabaseAllowed(guard.rows[0]?.database_name) ||
    guard.rows[0]?.read_only !== 'on'
  ) {
    throw new Error(
      'Modern ledger preview requires the isolated test database and a read-only transaction'
    )
  }

  const result = await client.query(modernLedgerCandidateSql, [cutoffDate])

  return result.rows
}

/**
 * Generate consecutive modern ledger archive segments.
 *
 * Existing completed archive segments and retained live
 * movements act as boundaries between candidate groups.
 *
 * This query does not insert or delete permanent records.
 */
export const modernLedgerSegmentSql = `
WITH candidates AS MATERIALIZED (
    ${modernLedgerCandidateSql}
),

affected_batches AS (
    SELECT DISTINCT batch_id
    FROM candidates
),

complete_history AS (
    SELECT
        pbm.batch_id,
        pbm.id AS first_id,
        pbm.id AS last_id,
        pbm.created_at AS first_at,
        pbm.created_at AS last_at,
        pbm.previous_quantity,
        pbm.quantity_change,
        pbm.resulting_quantity,
        c.ledger_id IS NOT NULL AS is_candidate
    FROM product_batch_movements pbm
    JOIN affected_batches ab
      ON ab.batch_id = pbm.batch_id
    LEFT JOIN candidates c
      ON c.ledger_id = pbm.id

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
        FALSE
    FROM archived_batch_ledger_segments a
    JOIN data_cleanup_runs r
      ON r.id = a.cleanup_run_id
     AND r.status = 'completed'
    JOIN affected_batches ab
      ON ab.batch_id = a.original_batch_id
),

ordered_history AS (
    SELECT
        h.*,

        SUM(
            CASE WHEN is_candidate THEN 0 ELSE 1 END
        ) OVER (
            PARTITION BY batch_id
            ORDER BY first_at, first_id
            ROWS UNBOUNDED PRECEDING
        ) AS segment_group

    FROM complete_history h
),

segments AS (
    SELECT
        batch_id,
        segment_group,

        COUNT(*) AS original_record_count,

        (ARRAY_AGG(
            previous_quantity
            ORDER BY first_at, first_id
        ))[1] AS previous_quantity,

        SUM(quantity_change) AS quantity_change,

        (ARRAY_AGG(
            resulting_quantity
            ORDER BY first_at DESC, first_id DESC
        ))[1] AS resulting_quantity,

        (ARRAY_AGG(
            first_id
            ORDER BY first_at, first_id
        ))[1] AS first_movement_id,

        (ARRAY_AGG(
            last_id
            ORDER BY first_at DESC, first_id DESC
        ))[1] AS last_movement_id,

        MIN(first_at) AS first_movement_at,
        MAX(last_at) AS last_movement_at

    FROM ordered_history
    WHERE is_candidate
    GROUP BY batch_id, segment_group
)

SELECT
    s.*,
    b.product_id
FROM segments s
JOIN product_batches b
  ON b.id = s.batch_id
ORDER BY
    s.batch_id,
    s.first_movement_at,
    s.first_movement_id
`

/**
 * Materialize preliminary modern ledger candidates.
 *
 * Temporary tables only.
 * Does not authorize or perform permanent deletion.
 * Caller must manage the transaction.
 */
export async function materializeModernLedgerCandidates(
  client: PoolClient,
  cutoffDate: string,
  expectedDatabaseIdentity?: CleanupDatabaseIdentity
) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cutoffDate)) {
    throw new Error('Invalid modern ledger cutoff date.')
  }

  if (expectedDatabaseIdentity) {
    // Unified administrator workflow:
    // verify the exact database approved during preview.
    await requireVerifiedCleanupTransaction(client, expectedDatabaseIdentity)
  } else {
    // Preserve existing isolated test workflow.
    const guard = await client.query(`
      SELECT
        current_database() AS database_name,
        current_setting('transaction_read_only') AS read_only
    `)

    if (
      !isCleanupDatabaseAllowed(guard.rows[0]?.database_name) ||
      guard.rows[0]?.read_only !== 'off'
    ) {
      throw new Error(
        'Modern ledger materialization requires a writable isolated test transaction.'
      )
    }
  }

  await client.query(
    `
    CREATE TEMP TABLE cleanup_modern_ledger_candidates
    ON COMMIT DROP AS
    ${modernLedgerCandidateSql}
  `,
    [cutoffDate]
  )

  await client.query(`
    ALTER TABLE pg_temp.cleanup_modern_ledger_candidates
    ADD PRIMARY KEY (ledger_id)
  `)

  await client.query(`
    CREATE UNIQUE INDEX cleanup_modern_ledger_allocation_idx
ON pg_temp.cleanup_modern_ledger_candidates (
    source_type,
    allocation_id
)
      `)

  await client.query(
    `
    CREATE TEMP TABLE cleanup_modern_ledger_segments
    ON COMMIT DROP AS
    ${modernLedgerSegmentSql.replace(
      '${modernLedgerCandidateSql}',
      'SELECT * FROM pg_temp.cleanup_modern_ledger_candidates'
    )}
  `.replace(modernLedgerCandidateSql, 'SELECT * FROM pg_temp.cleanup_modern_ledger_candidates')
  )

  await client.query(`
    ALTER TABLE pg_temp.cleanup_modern_ledger_segments
    ADD PRIMARY KEY (batch_id, segment_group)
  `)

  const verification = await client.query(`
    WITH affected_batches AS (
      SELECT DISTINCT batch_id
      FROM pg_temp.cleanup_modern_ledger_candidates
    ),

    original_history AS (
      SELECT
        p.batch_id,
        p.id AS first_id,
        p.id AS last_id,
        p.created_at AS first_at,
        p.created_at AS last_at,
        p.previous_quantity,
        p.quantity_change,
        p.resulting_quantity,
        1::bigint AS represented_count,
        c.ledger_id IS NOT NULL AS is_candidate
      FROM product_batch_movements p
      JOIN affected_batches b
        ON b.batch_id = p.batch_id
      LEFT JOIN pg_temp.cleanup_modern_ledger_candidates c
        ON c.ledger_id = p.id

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
        a.original_record_count,
        FALSE
      FROM archived_batch_ledger_segments a
      JOIN data_cleanup_runs r
        ON r.id = a.cleanup_run_id
       AND r.status = 'completed'
      JOIN affected_batches b
        ON b.batch_id = a.original_batch_id
    ),

    simulated_history AS (
      SELECT *
      FROM original_history
      WHERE NOT is_candidate

      UNION ALL

      SELECT
        batch_id,
        first_movement_id,
        last_movement_id,
        first_movement_at,
        last_movement_at,
        previous_quantity,
        quantity_change,
        resulting_quantity,
        original_record_count,
        FALSE
      FROM pg_temp.cleanup_modern_ledger_segments
    ),

    combined_history AS (
      SELECT 'original' AS history_type, *
      FROM original_history

      UNION ALL

      SELECT 'simulated' AS history_type, *
      FROM simulated_history
    ),

    ordered_history AS (
      SELECT
        h.*,

        LAG(resulting_quantity) OVER (
          PARTITION BY history_type, batch_id
          ORDER BY first_at, first_id
        ) AS prior_result,

        LAG(last_at) OVER (
          PARTITION BY history_type, batch_id
          ORDER BY first_at, first_id
        ) AS prior_last_at,

        LAG(last_id) OVER (
          PARTITION BY history_type, batch_id
          ORDER BY first_at, first_id
        ) AS prior_last_id

      FROM combined_history h
    ),

    latest_history AS (
      SELECT DISTINCT ON (history_type, batch_id)
        history_type,
        batch_id,
        resulting_quantity
      FROM combined_history
      ORDER BY
        history_type,
        batch_id,
        first_at DESC,
        first_id DESC
    ),

    original_totals AS (
      SELECT
        batch_id,
        SUM(quantity_change) AS net_change,
        SUM(represented_count) AS represented_count
      FROM original_history
      GROUP BY batch_id
    ),

    simulated_totals AS (
      SELECT
        batch_id,
        SUM(quantity_change) AS net_change,
        SUM(represented_count) AS represented_count
      FROM simulated_history
      GROUP BY batch_id
    )

    SELECT
      (
        SELECT COUNT(*)
        FROM pg_temp.cleanup_modern_ledger_candidates
      ) AS candidate_records,

      (
        SELECT COUNT(DISTINCT sale_id)
        FROM pg_temp.cleanup_modern_ledger_candidates
      ) AS candidate_receipts,

      (
        SELECT COUNT(*)
        FROM pg_temp.cleanup_modern_ledger_segments
      ) AS archive_segments,

      (
        SELECT COALESCE(SUM(original_record_count), 0)
        FROM pg_temp.cleanup_modern_ledger_segments
      ) AS represented_records,

      (
        SELECT COUNT(*)
        FROM ordered_history
        WHERE prior_result IS NOT NULL
          AND prior_result <> previous_quantity
      ) AS continuity_errors,

      (
        SELECT COUNT(*)
        FROM ordered_history
        WHERE prior_last_at IS NOT NULL
          AND (prior_last_at, prior_last_id)
              >= (first_at, first_id)
      ) AS overlap_errors,

      (
        SELECT COUNT(*)
        FROM combined_history
        WHERE previous_quantity + quantity_change
              IS DISTINCT FROM resulting_quantity
           OR previous_quantity < 0
           OR resulting_quantity < 0
           OR (first_at, first_id) > (last_at, last_id)
      ) AS arithmetic_errors,

      (
        SELECT COUNT(*)
        FROM latest_history h
        LEFT JOIN product_batches b
          ON b.id = h.batch_id
        WHERE b.id IS NULL
           OR h.resulting_quantity
              IS DISTINCT FROM b.remaining_quantity
      ) AS latest_quantity_errors,

      (
        SELECT COUNT(*)
        FROM original_totals o
        FULL JOIN simulated_totals s
          ON s.batch_id = o.batch_id
        WHERE o.net_change
              IS DISTINCT FROM s.net_change
           OR o.represented_count
              IS DISTINCT FROM s.represented_count
      ) AS batch_total_errors,

      (
        SELECT COUNT(*)
        FROM pg_temp.cleanup_modern_ledger_segments s
        JOIN product_batches b
          ON b.id = s.batch_id
        WHERE s.product_id IS DISTINCT FROM b.product_id
      ) AS product_errors,

      (
        SELECT COALESCE(SUM(quantity_change), 0)
        FROM pg_temp.cleanup_modern_ledger_candidates
      ) AS candidate_quantity_change,

      (
        SELECT COALESCE(SUM(quantity_change), 0)
        FROM pg_temp.cleanup_modern_ledger_segments
      ) AS archived_quantity_change
  `)

  const result = verification.rows[0]

  if (!result) {
    throw new Error('Modern ledger verification returned no result.')
  }

  const errorKeys = [
    'continuity_errors',
    'overlap_errors',
    'arithmetic_errors',
    'latest_quantity_errors',
    'batch_total_errors',
    'product_errors'
  ]

  for (const key of errorKeys) {
    if (Number(result[key]) !== 0) {
      throw new Error('Modern ledger integrity failure: ' + key)
    }
  }

  if (String(result.candidate_records) !== String(result.represented_records)) {
    throw new Error('Modern ledger represented record count mismatch.')
  }

  console.table(result)

  return {
    ...result,
    passed: true
  }
}

/**
 * Insert verified modern ledger archive segments.
 *
 * Isolated test database only.
 * Caller must hold cleanup transaction locks.
 * This function does not delete live records or commit.
 */
export async function insertModernLedgerArchivesForTest(
  client: PoolClient,
  runId: string,
  authorization?: CleanupTestRunAuthorization
) {
  if (authorization) await requireAuthorizedTestCleanupRun(client, runId, authorization)
  if (!/^[1-9]\d*$/.test(runId)) {
    throw new Error('Invalid cleanup run ID.')
  }

  const guard = await client.query(`
    SELECT
      current_database() AS database_name,
      current_setting('transaction_read_only') AS read_only,
      to_regclass(
        'pg_temp.cleanup_modern_ledger_candidates'
      ) IS NOT NULL AS candidates_exist,
      to_regclass(
        'pg_temp.cleanup_modern_ledger_segments'
      ) IS NOT NULL AS segments_exist
  `)

  const state = guard.rows[0]

  if (
    (!authorization && !isCleanupDatabaseAllowed(state?.database_name)) ||
    state?.read_only !== 'off' ||
    state?.candidates_exist !== true ||
    state?.segments_exist !== true
  ) {
    throw new Error(
      'Modern ledger archive insertion requires a materialized isolated test transaction.'
    )
  }

  const run = await client.query(
    `
    SELECT id
    FROM data_cleanup_runs
    WHERE id = $1::bigint
      AND status = 'running'
AND (
  (integrity_results->>'test_only' = 'true' AND integrity_results->>'mandatory_rollback' = 'true' AND integrity_results->>'commit_authorized' = 'false')
  OR (integrity_results->>'mandatory_rollback' = 'false' AND integrity_results->>'commit_authorized' = 'true' AND ((current_database() = 'mini_market_archive_fresh_test' AND integrity_results->>'test_only' = 'true') OR (current_database() = 'mini_market_db' AND integrity_results->>'test_only' = 'false')))
)
    FOR UPDATE
  `,
    [runId]
  )

  if (run.rowCount !== 1) {
    throw new Error(
      'Modern ledger archive insertion requires an authorized rollback-only cleanup run.'
    )
  }

  const preflight = await client.query(
    `
    SELECT
      (
        SELECT COUNT(*)
        FROM pg_temp.cleanup_modern_ledger_candidates
      ) AS candidate_records,

      (
        SELECT COUNT(*)
        FROM pg_temp.cleanup_modern_ledger_segments
      ) AS expected_segments,

      (
        SELECT COALESCE(SUM(original_record_count), 0)
        FROM pg_temp.cleanup_modern_ledger_segments
      ) AS represented_records,

      (
        SELECT COUNT(*)
        FROM archived_batch_ledger_segments
        WHERE cleanup_run_id = $1::bigint
      ) AS existing_run_segments,

      (
        SELECT COUNT(*)
        FROM pg_temp.cleanup_modern_ledger_segments s
        JOIN archived_batch_ledger_segments a
          ON a.original_batch_id = s.batch_id
         AND (
           a.first_movement_at,
           a.first_movement_id
         ) <= (
           s.last_movement_at,
           s.last_movement_id
         )
         AND (
           a.last_movement_at,
           a.last_movement_id
         ) >= (
           s.first_movement_at,
           s.first_movement_id
         )
      ) AS existing_overlaps,

      (
        SELECT COUNT(*)
        FROM pg_temp.cleanup_modern_ledger_segments s
        CROSS JOIN data_cleanup_runs r
        WHERE r.id = $1::bigint
          AND (
            s.last_movement_at >= r.cutoff_at
            OR s.previous_quantity < 0
            OR s.resulting_quantity < 0
            OR s.original_record_count <= 0
            OR s.previous_quantity + s.quantity_change
               IS DISTINCT FROM s.resulting_quantity
          )
      ) AS invalid_segments
  `,
    [runId]
  )

  const before = preflight.rows[0]

  if (
    !before ||
    String(before.candidate_records) !== String(before.represented_records) ||
    Number(before.existing_run_segments) !== 0 ||
    Number(before.existing_overlaps) !== 0 ||
    Number(before.invalid_segments) !== 0
  ) {
    throw new Error('Modern ledger archive preflight failed: ' + JSON.stringify(before))
  }

  const inserted = await client.query(
    `
    INSERT INTO archived_batch_ledger_segments (
      cleanup_run_id,
      original_batch_id,
      product_id,
      previous_quantity,
      quantity_change,
      resulting_quantity,
      first_movement_id,
      last_movement_id,
      first_movement_at,
      last_movement_at,
      original_record_count
    )
    SELECT
      $1::bigint,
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
    FROM pg_temp.cleanup_modern_ledger_segments
    ORDER BY
      batch_id,
      first_movement_at,
      first_movement_id
  `,
    [runId]
  )

  if (String(inserted.rowCount) !== String(before.expected_segments)) {
    throw new Error('Modern ledger archive insertion count mismatch.')
  }

  const verification = await client.query(
    `
    WITH expected AS (
      SELECT
        batch_id AS original_batch_id,
        product_id,
        previous_quantity,
        quantity_change,
        resulting_quantity,
        first_movement_id,
        last_movement_id,
        first_movement_at,
        last_movement_at,
        original_record_count
      FROM pg_temp.cleanup_modern_ledger_segments
    ),

    actual AS (
      SELECT
        original_batch_id,
        product_id,
        previous_quantity,
        quantity_change,
        resulting_quantity,
        first_movement_id,
        last_movement_id,
        first_movement_at,
        last_movement_at,
        original_record_count
      FROM archived_batch_ledger_segments
      WHERE cleanup_run_id = $1::bigint
    ),

    differences AS (
      (
        SELECT * FROM expected
        EXCEPT ALL
        SELECT * FROM actual
      )

      UNION ALL

      (
        SELECT * FROM actual
        EXCEPT ALL
        SELECT * FROM expected
      )
    )

    SELECT
      (
        SELECT COUNT(*) FROM actual
      ) AS inserted_segments,

      (
        SELECT COALESCE(SUM(original_record_count), 0)
        FROM actual
      ) AS represented_records,

      (
        SELECT COUNT(*) FROM differences
      ) AS content_mismatches,

      (
        SELECT COUNT(*)
        FROM pg_temp.cleanup_modern_ledger_candidates c
        LEFT JOIN product_batch_movements p
          ON p.id = c.ledger_id
        WHERE p.id IS NULL
           OR p.batch_id IS DISTINCT FROM c.batch_id
           OR p.sale_id IS DISTINCT FROM c.sale_id
OR p.source_id IS DISTINCT FROM c.allocation_id
OR p.source_type IS DISTINCT FROM c.source_type
OR p.movement_type IS DISTINCT FROM 'sale'
           OR p.stock_movement_id
              IS DISTINCT FROM c.stock_movement_id
           OR p.previous_quantity
              IS DISTINCT FROM c.previous_quantity
           OR p.quantity_change
              IS DISTINCT FROM c.quantity_change
           OR p.resulting_quantity
              IS DISTINCT FROM c.resulting_quantity
           OR p.created_at IS DISTINCT FROM c.created_at
      ) AS live_candidate_changes,

      (
        SELECT COALESCE(SUM(quantity_change), 0)
        FROM actual
      ) AS archived_quantity_change,

      (
        SELECT COALESCE(SUM(quantity_change), 0)
        FROM actual
      ) IS NOT DISTINCT FROM (
        SELECT COALESCE(SUM(quantity_change), 0)
        FROM pg_temp.cleanup_modern_ledger_candidates
      ) AS quantity_matches
  `,
    [runId]
  )

  const result = verification.rows[0]

  if (
    !result ||
    String(result.inserted_segments) !== String(before.expected_segments) ||
    String(result.represented_records) !== String(before.candidate_records) ||
    Number(result.content_mismatches) !== 0 ||
    Number(result.live_candidate_changes) !== 0 ||
    result.quantity_matches !== true
  ) {
    throw new Error('Modern ledger archive verification failed: ' + JSON.stringify(result))
  }

  console.table(result)

  return {
    ...result,
    archiveInsertionPassed: true,
    deletionPerformed: false
  }
}

/**
 * Archive and delete reconciled modern ledger records.
 *
 * Restricted to the isolated test database.
 * Requires a caller-managed, locked, rollback-only transaction.
 * Must run before deleting associated sales or stock movements.
 */
export async function archiveAndDeleteModernLedgerForTest(
  client: PoolClient,
  runId: string,
  authorization?: CleanupTestRunAuthorization
) {
  if (authorization) await requireAuthorizedTestCleanupRun(client, runId, authorization)
  if (!/^[1-9][0-9]*$/.test(runId)) {
    throw new Error('Invalid cleanup run ID.')
  }

  const database = await client.query(`
    SELECT
      current_database() AS database_name,
      current_setting('transaction_read_only')
        AS transaction_read_only
  `)

  if (
    (!authorization && !isCleanupDatabaseAllowed(database.rows[0]?.database_name)) ||
    database.rows[0]?.transaction_read_only !== 'off'
  ) {
    throw new Error('Modern ledger deletion requires the writable test database.')
  }

  const run = await client.query(
    `
    SELECT id
    FROM data_cleanup_runs
    WHERE id = $1::bigint
      AND status = 'running'
      AND integrity_results
        ->> 'archive_insertion_passed' = 'true'
      AND (
  (integrity_results->>'test_only' = 'true' AND integrity_results->>'mandatory_rollback' = 'true' AND integrity_results->>'commit_authorized' = 'false')
  OR (integrity_results->>'mandatory_rollback' = 'false' AND integrity_results->>'commit_authorized' = 'true' AND ((current_database() = 'mini_market_archive_fresh_test' AND integrity_results->>'test_only' = 'true') OR (current_database() = 'mini_market_db' AND integrity_results->>'test_only' = 'false')))
)
    FOR UPDATE
  `,
    [runId]
  )

  if (run.rowCount !== 1) {
    throw new Error('Verified rollback-only cleanup run required.')
  }

  const preflight = await client.query(
    `
    SELECT
      (
        SELECT COUNT(*)
        FROM pg_temp.cleanup_modern_ledger_candidates
      ) AS expected_records,

      (
        SELECT COUNT(*)
        FROM pg_temp.cleanup_modern_ledger_segments
      ) AS expected_segments,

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
      ) AS incomplete_candidates,

      (
        SELECT COUNT(*)
        FROM pg_temp.cleanup_modern_ledger_candidates ml
        JOIN pg_temp.cleanup_candidate_batches b
          ON b.id = ml.batch_id
      ) AS affected_batches_selected,

      (
        SELECT COUNT(*)
        FROM product_batch_movements pbm
        WHERE NOT EXISTS (
          SELECT 1
          FROM pg_temp.cleanup_modern_ledger_candidates ml
          WHERE ml.ledger_id = pbm.id
        )
        AND (
          EXISTS (
            SELECT 1
            FROM pg_temp.cleanup_candidate_sales s
            WHERE s.id = pbm.sale_id
          )
          OR EXISTS (
            SELECT 1
            FROM pg_temp.cleanup_candidate_stock sm
            WHERE sm.id = pbm.stock_movement_id
          )
          OR EXISTS (
            SELECT 1
            FROM pg_temp.cleanup_candidate_fifo f
            WHERE pbm.source_type = 'sale_batch_allocation'
              AND f.id = pbm.source_id
          )
              OR EXISTS (
  SELECT 1
  FROM pg_temp.cleanup_candidate_offer_allocations fo
  WHERE pbm.source_type = 'sale_offer_component_allocation'
    AND fo.id = pbm.source_id
)
          OR EXISTS (
            SELECT 1
            FROM pg_temp.cleanup_candidate_batches b
            WHERE b.id = pbm.batch_id
          )
        )
      ) AS retained_dependency_conflicts,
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
        FROM archived_batch_ledger_segments
        WHERE cleanup_run_id = $1::bigint
      ) AS existing_run_segments
  `,
    [runId]
  )

  const expected = preflight.rows[0]

  if (
    Number(expected.incomplete_candidates) !== 0 ||
    Number(expected.affected_batches_selected) !== 0 ||
    Number(expected.retained_dependency_conflicts) !== 0 ||
    Number(expected.unrepresented_offer_allocations) !== 0 ||
    Number(expected.existing_run_segments) !== 0
  ) {
    throw new Error('Modern ledger deletion preflight failed.')
  }

  // Preserve every ledger row that must survive cleanup.
  await client.query(`
    CREATE TEMP TABLE cleanup_modern_retained_ledger
    ON COMMIT DROP AS
    SELECT pbm.*
    FROM product_batch_movements pbm
    WHERE NOT EXISTS (
      SELECT 1
      FROM pg_temp.cleanup_modern_ledger_candidates ml
      WHERE ml.ledger_id = pbm.id
    )
  `)

  // Preserve all existing ledger archives.
  await client.query(`
    CREATE TEMP TABLE cleanup_modern_existing_archives
    ON COMMIT DROP AS
    SELECT *
    FROM archived_batch_ledger_segments
  `)

  // Archive insertion must succeed before deletion.
  const archive = await insertModernLedgerArchivesForTest(client, runId, authorization)

  if (
    archive.archiveInsertionPassed !== true ||
    archive.deletionPerformed !== false ||
    archive.quantity_matches !== true ||
    Number(archive.inserted_segments) !== Number(expected.expected_segments) ||
    Number(archive.represented_records) !== Number(expected.expected_records) ||
    Number(archive.content_mismatches) !== 0 ||
    Number(archive.live_candidate_changes) !== 0
  ) {
    throw new Error('Verified modern ledger archives required before deletion.')
  }

  // Delete only the exact reconciled ledger IDs.
  const deletion = await client.query(`
    DELETE FROM product_batch_movements pbm
    USING pg_temp.cleanup_modern_ledger_candidates ml
    WHERE pbm.id = ml.ledger_id
      AND pbm.batch_id = ml.batch_id
      AND pbm.sale_id = ml.sale_id
      AND pbm.source_type = ml.source_type
AND ml.source_type IN (
  'sale_batch_allocation',
  'sale_offer_component_allocation'
)
      AND pbm.source_id = ml.allocation_id
      AND pbm.stock_movement_id = ml.stock_movement_id
      AND pbm.movement_type = 'sale'
      AND pbm.previous_quantity = ml.previous_quantity
      AND pbm.quantity_change = ml.quantity_change
      AND pbm.resulting_quantity = ml.resulting_quantity
      AND pbm.created_at = ml.created_at
  `)

  if (deletion.rowCount !== Number(expected.expected_records)) {
    throw new Error('Modern ledger deletion count mismatch.')
  }

  const verification = await client.query(
    `
    WITH retained_differences AS (
      (
        SELECT *
        FROM pg_temp.cleanup_modern_retained_ledger

        EXCEPT ALL

        SELECT *
        FROM product_batch_movements
      )

      UNION ALL

      (
        SELECT *
        FROM product_batch_movements

        EXCEPT ALL

        SELECT *
        FROM pg_temp.cleanup_modern_retained_ledger
      )
    ),

    existing_archive_differences AS (
      (
        SELECT *
        FROM pg_temp.cleanup_modern_existing_archives

        EXCEPT ALL

        SELECT *
        FROM archived_batch_ledger_segments
        WHERE cleanup_run_id <> $1::bigint
      )

      UNION ALL

      (
        SELECT *
        FROM archived_batch_ledger_segments
        WHERE cleanup_run_id <> $1::bigint

        EXCEPT ALL

        SELECT *
        FROM pg_temp.cleanup_modern_existing_archives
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
        FROM product_batch_movements pbm
        JOIN pg_temp.cleanup_modern_ledger_candidates ml
          ON ml.ledger_id = pbm.id
      ) AS remaining_candidate_records,

      (
        SELECT COUNT(*)
        FROM archived_batch_ledger_segments
        WHERE cleanup_run_id = $1::bigint
      ) AS inserted_segments,

      (
        SELECT COALESCE(SUM(original_record_count), 0)
        FROM archived_batch_ledger_segments
        WHERE cleanup_run_id = $1::bigint
      ) AS represented_records,

      (
        SELECT COALESCE(SUM(quantity_change), 0)
        FROM archived_batch_ledger_segments
        WHERE cleanup_run_id = $1::bigint
      ) = (
        SELECT COALESCE(SUM(quantity_change), 0)
        FROM pg_temp.cleanup_modern_ledger_candidates
      ) AS quantity_matches
  `,
    [runId]
  )

  const result = verification.rows[0]

  if (
    Number(result.retained_ledger_changes) !== 0 ||
    Number(result.existing_archive_changes) !== 0 ||
    Number(result.remaining_candidate_records) !== 0 ||
    Number(result.inserted_segments) !== Number(expected.expected_segments) ||
    Number(result.represented_records) !== Number(expected.expected_records) ||
    result.quantity_matches !== true
  ) {
    throw new Error('Post-deletion modern ledger verification failed.')
  }

  const update = await client.query(
    `
    UPDATE data_cleanup_runs
    SET
      archived_record_counts =
        archived_record_counts || $2::jsonb,

      deleted_record_counts =
        deleted_record_counts || $3::jsonb,

      integrity_results =
        integrity_results || $4::jsonb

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
        batch_ledger_segments: Number(result.inserted_segments)
      }),

      JSON.stringify({
        batch_ledger: deletion.rowCount
      }),

      JSON.stringify({
        modern_ledger_archive_insertion_passed: true,
        modern_ledger_deletion_passed: true,
        modern_ledger_integrity: result
      })
    ]
  )

  if (update.rowCount !== 1) {
    throw new Error('Modern ledger cleanup metadata update failed.')
  }

  console.log('===== MODERN LEDGER DELETION VERIFICATION =====')

  console.table(result)

  return {
    ...result,
    deletedRecords: deletion.rowCount,
    archiveInsertionPassed: true,
    deletionPerformed: true,
    passed: true
  }
}
