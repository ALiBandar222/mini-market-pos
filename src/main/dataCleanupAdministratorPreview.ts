import { pool } from './database'

import { getAdminSessionIdentity } from './session'

import { validateCleanupCutoffDate } from './dataCleanupDate'
import { requireAdministratorCleanupTransaction } from './dataCleanupContext'

import { materializeCleanupCandidates } from './dataCleanupMaterialization'

import { calculateCleanupFingerprint } from './dataCleanupFingerprint'

import { calculateCleanupTotals } from './dataCleanupCounts'

import {
  registerCleanupPreview,
  clearCleanupPreviewsForSession
} from './dataCleanupPreviewAuthorization'

/**
 * Administrator-requested fingerprinted preview.
 *
 * Captures the exact connected PostgreSQL database identity.
 * Only temporary candidate tables are materialized.
 * The transaction is always rolled back.
 */
export async function previewAdministratorCleanup(windowId: number, cutoffDate: string) {
  const administrator = getAdminSessionIdentity(windowId)

  validateCleanupCutoffDate(cutoffDate)

  clearCleanupPreviewsForSession(administrator.sessionId)

  if (!pool) {
    throw new Error('Database connection is not initialized.')
  }

  const client = await pool.connect()

  let discardClient = false
  let transactionOpen = false

  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ WRITE')

    transactionOpen = true

    await client.query("SET LOCAL statement_timeout = '300s'")

    await client.query("SET LOCAL lock_timeout = '10s'")

    await client.query("SET LOCAL work_mem = '32MB'")

    await client.query("SET LOCAL TIME ZONE 'Asia/Beirut'")

    const databaseIdentity = await requireAdministratorCleanupTransaction(client)

    const databaseName = databaseIdentity.databaseName

    const candidates = await materializeCleanupCandidates(
      client,
      cutoffDate,
      true,
      databaseIdentity
    )

    const fingerprint = await calculateCleanupFingerprint(client, cutoffDate, true)

    if (
      fingerprint.databaseName !== databaseName ||
      fingerprint.cutoffDate !== cutoffDate ||
      fingerprint.includeModernLedger !== true
    ) {
      throw new Error('Cleanup fingerprint context mismatch.')
    }

    const modernResult = await client.query(`
      SELECT
        (
          SELECT COUNT(*)::integer
          FROM pg_temp.cleanup_modern_ledger_candidates
        ) AS modern_records,
        (
          SELECT COUNT(*)::integer
          FROM pg_temp.cleanup_modern_ledger_segments
        ) AS modern_segments
    `)

    const totals = calculateCleanupTotals(
      candidates,
      Number(modernResult.rows[0].modern_records),
      Number(modernResult.rows[0].modern_segments)
    )

    await client.query('ROLLBACK')

    transactionOpen = false

    const currentAdministrator = getAdminSessionIdentity(windowId)

    if (
      currentAdministrator.userId !== administrator.userId ||
      currentAdministrator.sessionId !== administrator.sessionId
    ) {
      throw new Error('Administrator session changed during preview.')
    }

    if (!totals.hasEligibleRecords) {
      return {
        databaseName,
        cutoffDate,
        totals,
        previewId: null,
        createdAt: null,
        expiresAt: null,
        deletionAvailable: false
      }
    }

    const authorization = registerCleanupPreview(
      administrator,
      databaseIdentity,
      cutoffDate,
      totals,
      fingerprint.sha256
    )

    return {
      databaseName,
      databaseIdentity,
      cutoffDate,
      totals,
      ...authorization,
      deletionAvailable: false
    }
  } catch (error) {
    if (transactionOpen) {
      try {
        await client.query('ROLLBACK')
      } catch (rollbackError) {
        discardClient = true

        console.error('Administrator cleanup preview rollback failed:', rollbackError)
      }
    }

    throw error
  } finally {
    client.release(discardClient)
  }
}
