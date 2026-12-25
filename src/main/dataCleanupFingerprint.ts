import { createHash } from 'node:crypto'
import type { PoolClient } from 'pg'

const FINGERPRINT_VERSION = 1
const FETCH_SIZE = 5000

const candidateSources = [
  ['cleanup_candidate_sales', 'sales'],
  ['cleanup_candidate_sale_items', 'sale_items'],
  ['cleanup_candidate_fifo', 'sale_batch_allocations'],
  ['cleanup_candidate_cash', 'cash_movements'],
  ['cleanup_candidate_stock', 'stock_movements'],
  ['cleanup_candidate_batches', 'product_batches'],
  ['cleanup_candidate_batch_additions', 'stock_movement_batch_additions'],
  ['cleanup_candidate_debt_payments', 'customer_debt_payments'],
  ['cleanup_candidate_payments', 'payments'],
  ['cleanup_candidate_sale_audits', 'sale_audit_logs'],
  ['cleanup_candidate_debt_audits', 'customer_debt_payment_audit'],
  ['cleanup_candidate_offer_snapshots', 'sale_offer_snapshots'],
  ['cleanup_candidate_offer_components', 'sale_offer_component_snapshots'],
  ['cleanup_candidate_offer_allocations', 'sale_offer_component_allocations'],
  ['cleanup_candidate_offer_correction_lines', 'sale_offer_correction_lines'],
  ['cleanup_candidate_offer_correction_allocations', 'sale_offer_correction_allocations']
] as const

const summaryTables = [
  'cleanup_fifo_summaries',
  'cleanup_cash_summaries',
  'cleanup_stock_summaries',
  'cleanup_batch_metadata'
] as const

/**
 * Keep PostgreSQL value serialization consistent
 * between cleanup preview and execution.
 */
async function configureFingerprintSession(
  client: PoolClient
): Promise<void> {
  await client.query("SET LOCAL TIME ZONE 'Asia/Beirut'")
  await client.query("SET LOCAL DateStyle = 'ISO, YMD'")
  await client.query("SET LOCAL IntervalStyle = 'postgres'")
  await client.query("SET LOCAL extra_float_digits = 3")
  await client.query("SET LOCAL bytea_output = 'hex'")
}

export async function calculateCleanupFingerprint(
  client: PoolClient,
  cutoffDate: string,
  includeModernLedger = true
) {
  const hash = createHash('sha256')

  const recordCounts: Record<string, number> = {}

  function append(value: string): void {
    const bytes = Buffer.from(value, 'utf8')

    hash.update(String(bytes.length))
    hash.update(':')
    hash.update(bytes)
    hash.update('\n')
  }

  append('mini-market-cleanup-fingerprint')
  append(String(FINGERPRINT_VERSION))
  append(cutoffDate)
  append(String(includeModernLedger))

  const database = await client.query(`
    SELECT current_database() AS database_name
  `)

  if (database.rows.length !== 1) {
    throw new Error(
      'Unable to identify cleanup fingerprint database.'
    )
  }

  const databaseName =
    database.rows[0].database_name

  append(databaseName)

  // Use a consistent representation of timestamps.
  await configureFingerprintSession(client)

  async function hashQuery(
    name: string,
    sql: string
  ): Promise<number> {
    append(name)

    let count = 0

    await client.query(`
      DECLARE cleanup_fingerprint_cursor
      NO SCROLL CURSOR FOR
      ${sql}
    `)

    while (true) {
      const result = await client.query(`
        FETCH FORWARD ${FETCH_SIZE}
        FROM cleanup_fingerprint_cursor
      `)

      for (const row of result.rows) {
        if (typeof row.payload !== 'string') {
          throw new Error(
            'Invalid fingerprint row: ' + name
          )
        }

        append(row.payload)
        count++
      }

      if (result.rows.length < FETCH_SIZE) {
        break
      }
    }

    await client.query(
      'CLOSE cleanup_fingerprint_cursor'
    )

    append(String(count))
    recordCounts[name] = count

    return count
  }

  for (const [temporary, original] of candidateSources) {
    const candidateCount = await hashQuery(
      temporary,
      `
        SELECT to_jsonb(t)::text AS payload
        FROM pg_temp.${temporary} t
        ORDER BY t.id
      `
    )

    const originalCount = await hashQuery(
      'source:' + original,
      `
        SELECT to_jsonb(s)::text AS payload
        FROM public.${original} s
        JOIN pg_temp.${temporary} t
          ON t.id = s.id
        ORDER BY s.id
      `
    )

    if (candidateCount !== originalCount) {
      throw new Error(
        'Cleanup fingerprint source count mismatch: ' +
        original
      )
    }
  }

  for (const table of summaryTables) {
    await hashQuery(
      table,
      `
        SELECT to_jsonb(t)::text AS payload
        FROM pg_temp.${table} t
        ORDER BY (to_jsonb(t)::text) COLLATE "C"
      `
    )
  }

  if (includeModernLedger) {
    const modernCount = await hashQuery(
      'cleanup_modern_ledger_candidates',
      `
        SELECT to_jsonb(t)::text AS payload
        FROM pg_temp.cleanup_modern_ledger_candidates t
        ORDER BY t.ledger_id
      `
    )

    const originalModernCount = await hashQuery(
      'source:product_batch_movements',
      `
        SELECT to_jsonb(s)::text AS payload
        FROM public.product_batch_movements s
        JOIN pg_temp.cleanup_modern_ledger_candidates t
          ON t.ledger_id = s.id
        ORDER BY s.id
      `
    )

    if (modernCount !== originalModernCount) {
      throw new Error(
        'Modern ledger fingerprint source count mismatch.'
      )
    }

    await hashQuery(
      'cleanup_modern_ledger_segments',
      `
        SELECT to_jsonb(t)::text AS payload
        FROM pg_temp.cleanup_modern_ledger_segments t
        ORDER BY t.batch_id, t.segment_group
      `
    )
  }

  return {
    version: FINGERPRINT_VERSION,
    databaseName,
    cutoffDate,
    includeModernLedger,
    sha256: hash.digest('hex'),
    recordCounts,
    fingerprintedDatasets:
      Object.keys(recordCounts).length
  }
}