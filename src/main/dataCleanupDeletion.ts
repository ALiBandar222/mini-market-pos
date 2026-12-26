import {
  requireAuthorizedTestCleanupRun,
  type CleanupTestRunAuthorization
} from './dataCleanupPolicy'
import type { PoolClient } from 'pg'
import { requireCleanupTransaction } from './dataCleanupContext'
import type { CleanupMaterializationCounts } from './dataCleanupMaterialization'

const deletionPlan = [
  {
    table: 'sale_offer_correction_allocations',
    candidates: 'cleanup_candidate_offer_correction_allocations',
    key: 'offer_correction_allocations'
  },
  {
    table: 'sale_offer_correction_lines',
    candidates: 'cleanup_candidate_offer_correction_lines',
    key: 'offer_correction_lines'
  },
  {
    table: 'sale_offer_component_allocations',
    candidates: 'cleanup_candidate_offer_allocations',
    key: 'offer_allocations'
  },
  {
    table: 'sale_offer_component_snapshots',
    candidates: 'cleanup_candidate_offer_components',
    key: 'offer_components'
  },
  {
    table: 'sale_offer_snapshots',
    candidates: 'cleanup_candidate_offer_snapshots',
    key: 'offer_snapshots'
  },
  {
    table: 'sale_batch_allocations',
    candidates: 'cleanup_candidate_fifo',
    key: 'fifo_allocations'
  },
  {
    table: 'cash_movements',
    candidates: 'cleanup_candidate_cash',
    key: 'cash_movements'
  },
  {
    table: 'customer_debt_payment_audit',
    candidates: 'cleanup_candidate_debt_audits',
    key: 'debt_audits'
  },
  {
    table: 'customer_debt_payments',
    candidates: 'cleanup_candidate_debt_payments',
    key: 'debt_payments'
  },
  {
    table: 'payments',
    candidates: 'cleanup_candidate_payments',
    key: 'payments'
  },
  {
    table: 'sale_audit_logs',
    candidates: 'cleanup_candidate_sale_audits',
    key: 'sale_audits'
  },
  {
    table: 'sale_items',
    candidates: 'cleanup_candidate_sale_items',
    key: 'sale_items'
  },
  {
    table: 'sales',
    candidates: 'cleanup_candidate_sales',
    key: 'sales'
  },
  {
    table: 'stock_movement_batch_additions',
    candidates: 'cleanup_candidate_batch_additions',
    key: 'batch_additions'
  },
  {
    table: 'stock_movements',
    candidates: 'cleanup_candidate_stock',
    key: 'stock_movements'
  },
  {
    table: 'product_batches',
    candidates: 'cleanup_candidate_batches',
    key: 'batches'
  }
] as const

export async function deleteCleanupCandidatesForTest(
  client: PoolClient,
  runId: string,
  candidates: CleanupMaterializationCounts,
  authorization?: CleanupTestRunAuthorization
) {
  if (authorization) await requireAuthorizedTestCleanupRun(client, runId, authorization)
  else await requireCleanupTransaction(client)

  const run = await client.query(
    `
    SELECT
      id,
      status,
      integrity_results,
      deleted_record_counts,
      archived_record_counts
    FROM data_cleanup_runs
    WHERE id = $1::bigint
      AND status = 'running'
      AND integrity_results
          ->> 'archive_insertion_passed' = 'true'
      AND (
        integrity_results
          ->> 'deletion_count_checks_passed'
      ) IS DISTINCT FROM 'true'
      AND (
  (integrity_results->>'test_only' = 'true' AND integrity_results->>'mandatory_rollback' = 'true' AND integrity_results->>'commit_authorized' = 'false')
  OR (integrity_results->>'mandatory_rollback' = 'false' AND integrity_results->>'commit_authorized' = 'true' AND ((current_database() = 'mini_market_archive_fresh_test' AND integrity_results->>'test_only' = 'true') OR (current_database() = 'mini_market_db' AND integrity_results->>'test_only' = 'false')))
)
  `,
    [runId]
  )

  if (run.rows.length !== 1) {
    throw new Error('Verified authorized cleanup run is required.')
  }

  const runState = run.rows[0]

  const modernTableCheck = await client.query(`
    SELECT
      to_regclass(
        'pg_temp.cleanup_modern_ledger_candidates'
      ) IS NOT NULL AS candidates_exist,

      to_regclass(
        'pg_temp.cleanup_modern_ledger_segments'
      ) IS NOT NULL AS segments_exist
  `)

  const modernTables = modernTableCheck.rows[0]

  const includeModernLedger =
    modernTables.candidates_exist === true || modernTables.segments_exist === true

  let modernLedgerDeletedCount = 0

  const existingDeletedCounts = runState.deleted_record_counts ?? {}

  if (includeModernLedger) {
    if (
      modernTables.candidates_exist !== true ||
      modernTables.segments_exist !== true ||
      runState.integrity_results?.modern_ledger_archive_insertion_passed !== true ||
      runState.integrity_results?.modern_ledger_deletion_passed !== true
    ) {
      throw new Error('Verified modern ledger deletion required before standard deletion.')
    }

    const modernVerification = await client.query(
      `
      SELECT
        (
          SELECT COUNT(*)
          FROM pg_temp.cleanup_modern_ledger_candidates
        ) AS expected_deleted,

        (
          SELECT COUNT(*)
          FROM pg_temp.cleanup_modern_ledger_segments
        ) AS expected_segments,

        (
          SELECT COUNT(*)
          FROM public.archived_batch_ledger_segments
          WHERE cleanup_run_id = $1::bigint
        ) AS inserted_segments,

        (
          SELECT COALESCE(
            SUM(original_record_count), 0
          )
          FROM public.archived_batch_ledger_segments
          WHERE cleanup_run_id = $1::bigint
        ) AS represented_records,

        (
          SELECT COUNT(*)
          FROM public.product_batch_movements pbm
          JOIN pg_temp.cleanup_modern_ledger_candidates ml
            ON ml.ledger_id = pbm.id
        ) AS remaining_candidates
    `,
      [runId]
    )

    const modern = modernVerification.rows[0]

    modernLedgerDeletedCount = existingDeletedCounts.batch_ledger

    const archivedSegments = runState.archived_record_counts?.batch_ledger_segments

    if (
      !Number.isSafeInteger(modernLedgerDeletedCount) ||
      modernLedgerDeletedCount < 0 ||
      !Number.isSafeInteger(archivedSegments) ||
      archivedSegments < 0 ||
      modernLedgerDeletedCount !== Number(modern.expected_deleted) ||
      modernLedgerDeletedCount !== Number(modern.represented_records) ||
      archivedSegments !== Number(modern.expected_segments) ||
      archivedSegments !== Number(modern.inserted_segments) ||
      Number(modern.remaining_candidates) !== 0 ||
      Object.keys(existingDeletedCounts).some((key) => key !== 'batch_ledger')
    ) {
      throw new Error('Modern ledger deletion accounting mismatch.')
    }

    console.log('PASS: Verified prior modern ledger deletions:', modernLedgerDeletedCount)
  } else {
    if (
      Object.keys(existingDeletedCounts).length !== 0 ||
      runState.integrity_results?.modern_ledger_deletion_passed === true ||
      runState.integrity_results?.modern_ledger_archive_insertion_passed === true
    ) {
      throw new Error('Unexpected prior deletion metadata in legacy mode.')
    }
  }

  const tempTableCheck = await client.query(
    `
    SELECT
      COUNT(*) AS required_tables
    FROM pg_class
    WHERE relnamespace = pg_my_temp_schema()
      AND relname = ANY($1::text[])
  `,
    [deletionPlan.map((step) => step.candidates)]
  )

  if (Number(tempTableCheck.rows[0].required_tables) !== deletionPlan.length) {
    throw new Error('Required transaction candidate tables are missing.')
  }

  const invalidBatches = await client.query(`
    SELECT COUNT(*) AS invalid_count
    FROM pg_temp.cleanup_candidate_batches c
    LEFT JOIN public.product_batches b
      ON b.id = c.id
    WHERE b.id IS NULL
       OR b.remaining_quantity
          IS DISTINCT FROM 0::numeric
  `)

  if (Number(invalidBatches.rows[0].invalid_count) !== 0) {
    throw new Error('Cleanup attempted to delete an active or missing batch.')
  }

  const invalidSales = await client.query(
    `
    SELECT COUNT(*) AS invalid_count
    FROM pg_temp.cleanup_candidate_sales c
    LEFT JOIN public.sales s
      ON s.id = c.id
    CROSS JOIN public.data_cleanup_runs r
    WHERE r.id = $1::bigint
      AND (
        s.id IS NULL
        OR s.payment_status IS DISTINCT FROM 'paid'
        OR s.created_at >= r.cutoff_at
      )
  `,
    [runId]
  )

  if (Number(invalidSales.rows[0].invalid_count) !== 0) {
    throw new Error('Cleanup attempted to delete an ineligible receipt.')
  }

  // Offer corrections remain protected.
  if (candidates.offer_correction_allocations !== 0 || candidates.offer_correction_lines !== 0) {
    throw new Error('Offer correction history is not eligible for deletion.')
  }

  const hasOfferHistory =
    candidates.offer_allocations !== 0 ||
    candidates.offer_components !== 0 ||
    candidates.offer_snapshots !== 0

  if (hasOfferHistory) {
    if (
      !includeModernLedger ||
      runState.integrity_results?.modern_ledger_archive_insertion_passed !== true ||
      runState.integrity_results?.modern_ledger_deletion_passed !== true ||
      candidates.offer_allocations === 0 ||
      candidates.offer_components === 0 ||
      candidates.offer_snapshots === 0
    ) {
      throw new Error('Verified offer ledger archival is required before deletion.')
    }

    const offerVerification = await client.query(
      `
    SELECT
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
      ) AS unrepresented_allocations,
      (
        SELECT COUNT(*)
        FROM public.product_batch_movements pbm
        JOIN pg_temp.cleanup_candidate_offer_allocations fo
          ON fo.id = pbm.source_id
        WHERE pbm.source_type = 'sale_offer_component_allocation'
      ) AS remaining_ledger_references,
      (
        SELECT COALESCE(SUM(original_record_count), 0)
        FROM public.archived_batch_movements
        WHERE cleanup_run_id = $1::bigint
          AND source_kind = 'offer_sale_allocation'
          AND movement_type = 'sale'
          AND history_representation = 'modern_ledger'
      ) AS archived_offer_allocations
    `,
      [runId]
    )

    const offer = offerVerification.rows[0]

    if (
      !offer ||
      Number(offer.unrepresented_allocations) !== 0 ||
      Number(offer.remaining_ledger_references) !== 0 ||
      Number(offer.archived_offer_allocations) !== candidates.offer_allocations
    ) {
      throw new Error('Offer allocation archive verification failed.')
    }
  }

  // Verify every materialized count before any deletion.

  for (const step of deletionPlan) {
    const result = await client.query(`
      SELECT COUNT(*) AS candidate_count
      FROM pg_temp.${step.candidates}
    `)

    const actual = Number(result.rows[0].candidate_count)

    const expected = candidates[step.key]

    if (!Number.isSafeInteger(expected) || expected < 0 || actual !== expected) {
      throw new Error(
        'Invalid deletion candidate count for ' +
          step.table +
          ': expected ' +
          expected +
          ', found ' +
          actual
      )
    }
  }

  const checks: Array<{
    table: string
    expected: number
    deleted: number
    elapsedSeconds: number
    passed: boolean
  }> = []

  const deletedRecordCounts: Record<string, number> = includeModernLedger
    ? { batch_ledger: modernLedgerDeletedCount }
    : {}

  if (includeModernLedger) {
    checks.push({
      table: 'product_batch_movements',
      expected: modernLedgerDeletedCount,
      deleted: modernLedgerDeletedCount,
      elapsedSeconds: 0,
      passed: true
    })
  }

  // All identifiers come from the fixed deletion plan.
  // No user-supplied SQL identifiers are accepted.

  for (const step of deletionPlan) {
    const startedAt = Date.now()

    const expected = candidates[step.key]

    const result = await client.query(`
      DELETE FROM public.${step.table} AS target
      USING pg_temp.${step.candidates} AS candidate
      WHERE target.id = candidate.id
    `)

    const deleted = result.rowCount ?? 0

    const passed = deleted === expected

    checks.push({
      table: step.table,
      expected,
      deleted,
      elapsedSeconds: (Date.now() - startedAt) / 1000,
      passed
    })

    if (!passed) {
      throw new Error(
        'Deletion count mismatch for ' +
          step.table +
          ': expected ' +
          expected +
          ', deleted ' +
          deleted
      )
    }

    deletedRecordCounts[step.key] = deleted

    console.log('PASS: Deleted ' + deleted + ' records from ' + step.table)
  }

  // Confirm no candidate IDs remain in their original tables.

  for (const step of deletionPlan) {
    const remaining = await client.query(`
      SELECT COUNT(*) AS remaining_count
      FROM public.${step.table} target
      JOIN pg_temp.${step.candidates} candidate
        ON candidate.id = target.id
    `)

    if (Number(remaining.rows[0].remaining_count) !== 0) {
      throw new Error('Candidate records remain in ' + step.table)
    }
  }

  const totalDeleted = Object.values(deletedRecordCounts).reduce((total, count) => total + count, 0)

  const update = await client.query(
    `
    UPDATE public.data_cleanup_runs
    SET
      deleted_record_counts = $2::jsonb,
      integrity_results =
        integrity_results || $3::jsonb
    WHERE id = $1::bigint
      AND status = 'running'
  `,
    [
      runId,
      JSON.stringify(deletedRecordCounts),
      JSON.stringify({
        deletion_performed: true,
        deletion_count_checks_passed: true,
        total_deleted: totalDeleted
      })
    ]
  )

  if (update.rowCount !== 1) {
    throw new Error('Failed to record cleanup deletion results.')
  }

  return {
    runId,
    deletedRecordCounts,
    totalDeleted,
    checks,
    passed: true
  }
}
