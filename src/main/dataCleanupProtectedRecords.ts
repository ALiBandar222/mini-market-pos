import {
  requireUnifiedCleanupTransactionAuthorization,
  requireAuthorizedTestCleanupRun,
  type CleanupTestRunAuthorization
} from './dataCleanupPolicy'
import { CLEANUP_TEST_DATABASES, isCleanupDatabaseAllowed } from './dataCleanupContext'
import type { PoolClient } from 'pg'

const retainedTables = [
  ['sales', 'cleanup_candidate_sales'],
  ['sale_items', 'cleanup_candidate_sale_items'],
  ['payments', 'cleanup_candidate_payments'],
  ['sale_batch_allocations', 'cleanup_candidate_fifo'],
  ['cash_movements', 'cleanup_candidate_cash'],
  ['stock_movements', 'cleanup_candidate_stock'],
  ['product_batches', 'cleanup_candidate_batches'],
  ['stock_movement_batch_additions', 'cleanup_candidate_batch_additions'],
  ['customer_debt_payments', 'cleanup_candidate_debt_payments'],
  ['customer_debt_payment_audit', 'cleanup_candidate_debt_audits'],
  ['sale_audit_logs', 'cleanup_candidate_sale_audits'],
  ['sale_offer_snapshots', 'cleanup_candidate_offer_snapshots'],
  ['sale_offer_component_snapshots', 'cleanup_candidate_offer_components'],
  ['sale_offer_component_allocations', 'cleanup_candidate_offer_allocations'],
  ['sale_offer_correction_lines', 'cleanup_candidate_offer_correction_lines'],
  ['sale_offer_correction_allocations', 'cleanup_candidate_offer_correction_allocations']
] as const

const archiveTables = [
  'data_cleanup_runs',
  'archived_batch_movements',
  'archived_stock_movements',
  'archived_cash_movements'
]

async function getProtectedTables(client: PoolClient): Promise<string[]> {
  const excluded = [...retainedTables.map(([table]) => table), ...archiveTables]

  const result = await client.query(
    `
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND NOT (tablename = ANY($1::text[]))
    ORDER BY tablename
  `,
    [excluded]
  )

  return result.rows.map((row) => {
    const name = String(row.tablename)

    if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
      throw new Error('Unsupported table identifier: ' + name)
    }

    return name
  })
}

export async function captureProtectedRecords(
  client: PoolClient,
  includeModernLedger = false,
  authorization?: CleanupTestRunAuthorization
) {
  const protectedTables = await getProtectedTables(client)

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
      throw new Error('Modern protected records require isolated materialization.')
    }

    if (
      !protectedTables.includes('product_batch_movements') ||
      !protectedTables.includes('archived_batch_ledger_segments')
    ) {
      throw new Error('Modern ledger protection tables are missing.')
    }
  }

  const snapshots: Array<{
    table: string
    snapshot: string
  }> = []

  let index = 0

  for (const [table, candidateTable] of retainedTables) {
    const snapshot = 'cleanup_protected_' + index++

    await client.query(`
      CREATE TEMP TABLE ${snapshot}
      ON COMMIT DROP AS
      SELECT target.*
      FROM public.${table} target
      WHERE NOT EXISTS (
        SELECT 1
        FROM pg_temp.${candidateTable} candidate
        WHERE candidate.id = target.id
      )
    `)

    snapshots.push({
      table,
      snapshot
    })
  }

  for (const table of protectedTables) {
    const snapshot = 'cleanup_protected_' + index++

    if (includeModernLedger && table === 'product_batch_movements') {
      await client.query(`
        CREATE TEMP TABLE ${snapshot}
        ON COMMIT DROP AS
        SELECT target.*
        FROM public.product_batch_movements target
        WHERE NOT EXISTS (
          SELECT 1
          FROM pg_temp.cleanup_modern_ledger_candidates ml
          WHERE ml.ledger_id = target.id
        )
      `)
    } else {
      await client.query(`
        CREATE TEMP TABLE ${snapshot}
        ON COMMIT DROP AS
        SELECT *
        FROM public.${table}
      `)
    }

    snapshots.push({
      table,
      snapshot
    })
  }

  return snapshots
}

export async function verifyProtectedRecords(
  client: PoolClient,
  snapshots: Array<{
    table: string
    snapshot: string
  }>,
  modernRunId?: string,
  authorization?: CleanupTestRunAuthorization
) {
  if (modernRunId !== undefined) {
    if (authorization) await requireAuthorizedTestCleanupRun(client, modernRunId, authorization)
    if (!/^[1-9][0-9]*$/.test(modernRunId)) {
      throw new Error('Invalid modern protected-record run ID.')
    }

    const guard = await client.query(
      `
      SELECT r.id
      FROM public.data_cleanup_runs r
      WHERE current_database() = ANY($1::text[])
        AND r.id = $2::bigint
        AND r.status = 'running'
AND (
  (r.integrity_results->>'test_only' = 'true' AND r.integrity_results->>'mandatory_rollback' = 'true' AND r.integrity_results->>'commit_authorized' = 'false')
  OR (r.integrity_results->>'mandatory_rollback' = 'false' AND r.integrity_results->>'commit_authorized' = 'true' AND ((current_database() = 'mini_market_archive_fresh_test' AND r.integrity_results->>'test_only' = 'true') OR (current_database() = 'mini_market_db' AND r.integrity_results->>'test_only' = 'false')))
)
        AND r.integrity_results
          ->> 'archive_insertion_passed' = 'true'
        AND r.integrity_results
          ->> 'modern_ledger_archive_insertion_passed'
            = 'true'
        AND r.integrity_results
          ->> 'modern_ledger_deletion_passed'
            = 'true'
    `,
      [
        authorization ? [authorization.databaseIdentity.databaseName] : CLEANUP_TEST_DATABASES,
        modernRunId
      ]
    )

    if (guard.rowCount !== 1) {
      throw new Error('Verified modern cleanup run required.')
    }
  }
  const checks: Array<{
    table: string
    mismatches: number
    passed: boolean
  }> = []

  for (const entry of snapshots) {
    if (
      !/^[a-z_][a-z0-9_]*$/.test(entry.table) ||
      !/^cleanup_protected_[0-9]+$/.test(entry.snapshot)
    ) {
      throw new Error('Invalid protected record identifier.')
    }

    const excludeCurrentRunArchives =
      modernRunId !== undefined && entry.table === 'archived_batch_ledger_segments'

    const actualRowsFilter = excludeCurrentRunArchives ? 'WHERE a.cleanup_run_id <> $1::bigint' : ''

    // JSONB row comparison also supports tables
    // containing JSON columns without equality operators.
    const result = await client.query(
      `
      SELECT COUNT(*) AS mismatches
      FROM (
        (
          SELECT to_jsonb(b) AS record
          FROM pg_temp.${entry.snapshot} b
          EXCEPT ALL
          SELECT to_jsonb(a)
          FROM public.${entry.table} a
          ${actualRowsFilter}
        )
        UNION ALL
        (
          SELECT to_jsonb(a) AS record
          FROM public.${entry.table} a
          ${actualRowsFilter}
          EXCEPT ALL
          SELECT to_jsonb(b)
          FROM pg_temp.${entry.snapshot} b
        )
      ) differences
    `,
      excludeCurrentRunArchives ? [modernRunId] : []
    )

    const mismatches = Number(result.rows[0].mismatches)

    checks.push({
      table: entry.table,
      mismatches,
      passed: mismatches === 0
    })
  }

  console.table(checks)

  if (checks.some((check) => !check.passed)) {
    throw new Error('Protected database records changed during cleanup.')
  }

  return {
    tablesChecked: checks.length,
    checks,
    passed: true
  }
}
