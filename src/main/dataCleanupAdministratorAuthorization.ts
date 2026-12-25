import type { PoolClient } from 'pg'

import { getAdminSessionIdentity } from './session'

import { requireUnifiedCleanupTransactionAuthorization } from './dataCleanupPolicy'

import {
  captureCleanupDatabaseIdentity,
  requireMatchingCleanupDatabaseIdentity
} from './dataCleanupDatabaseIdentity'

import { validateCleanupCutoffDate } from './dataCleanupDate'
import { validateCleanupBackupForDatabase, createVerifiedCleanupSafetyBackup } from './backups'

import {
  requireCleanupPreview,
  requireMatchingCleanupFingerprint,
  consumeMatchingCleanupPreview
} from './dataCleanupPreviewAuthorization'

import { materializeCleanupCandidates } from './dataCleanupMaterialization'

import { calculateCleanupFingerprint } from './dataCleanupFingerprint'

import { calculateCleanupTotals } from './dataCleanupCounts'

export type CleanupTransactionOutcome = 'rollback' | 'commit'

export interface AdministratorCleanupRequest {
  cutoffDate: string
  previewId: string
  manualBackupFilename: string
  reportExportsConfirmed: boolean
  deletionConfirmed: boolean
}

/**
 * Prepare administrator-requested cleanup.
 *
 * Database identity must match the approved preview.
 *
 * Caller must provide a dedicated client.
 * Caller must roll back on every failure.
 * Successful authorization leaves the transaction open.
 * This function never deletes records or commits.
 */
export async function authorizeAdministratorCleanupForTest(
  client: PoolClient,
  windowId: number,
  request: AdministratorCleanupRequest,
  transactionOutcome: CleanupTransactionOutcome = 'rollback'
) {
  const administrator = getAdminSessionIdentity(windowId)

  if (!request || typeof request !== 'object') {
    throw new Error('Invalid cleanup request.')
  }

  if (request.reportExportsConfirmed !== true || request.deletionConfirmed !== true) {
    throw new Error('Report exports and deletion must be explicitly confirmed.')
  }

  if (
    typeof request.previewId !== 'string' ||
    !request.previewId ||
    typeof request.manualBackupFilename !== 'string' ||
    !request.manualBackupFilename
  ) {
    throw new Error('A valid preview and manual backup are required.')
  }

  const cutoffDate = validateCleanupCutoffDate(request.cutoffDate)

  const previewId = request.previewId
  const manualBackupFilename = request.manualBackupFilename

  await client.query('BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE')

  await client.query("SET LOCAL lock_timeout = '10s'")

  await client.query("SET LOCAL statement_timeout = '300s'")

  await client.query("SET LOCAL work_mem = '32MB'")

  await client.query("SET LOCAL TIME ZONE 'Asia/Beirut'")

  // Capture the actual connected database identity.
  const databaseIdentity = await captureCleanupDatabaseIdentity(client)

  const databaseName = databaseIdentity.databaseName

  await requireUnifiedCleanupTransactionAuthorization(client, databaseIdentity, transactionOutcome)

  // The preview must belong to this exact database,
  // PostgreSQL server and connection environment.
  requireCleanupPreview(previewId, administrator, databaseIdentity, cutoffDate)

  await client.query(`
    DO $$
    DECLARE
      table_list text;
    BEGIN
      SELECT string_agg(
        format('%I.%I', schemaname, tablename),
        ', ' ORDER BY tablename
      )
      INTO table_list
      FROM pg_tables
      WHERE schemaname = 'public';

      IF table_list IS NULL THEN
        RAISE EXCEPTION 'No application tables';
      END IF;

      EXECUTE
        'LOCK TABLE ' || table_list ||
        ' IN SHARE ROW EXCLUSIVE MODE';
    END
    $$;
  `)

  // Recheck database identity after acquiring locks.
  const lockedDatabaseIdentity = await captureCleanupDatabaseIdentity(client)

  requireMatchingCleanupDatabaseIdentity(databaseIdentity, lockedDatabaseIdentity)
  await requireUnifiedCleanupTransactionAuthorization(client, databaseIdentity, transactionOutcome)

  const manualBackup = await validateCleanupBackupForDatabase(client, manualBackupFilename)

  const candidates = await materializeCleanupCandidates(client, cutoffDate, true, databaseIdentity)

  const fingerprint = await calculateCleanupFingerprint(client, cutoffDate, true)

  if (
    fingerprint.databaseName !== databaseName ||
    fingerprint.cutoffDate !== cutoffDate ||
    fingerprint.includeModernLedger !== true
  ) {
    throw new Error('Cleanup fingerprint context mismatch.')
  }

  const authorization = requireMatchingCleanupFingerprint(
    previewId,
    administrator,
    databaseIdentity,
    cutoffDate,
    fingerprint.sha256
  )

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

  if (!totals.hasEligibleRecords) {
    throw new Error('No eligible historical records remain.')
  }

  for (const key of Object.keys(totals) as Array<keyof typeof totals>) {
    if (totals[key] !== authorization.totals[key]) {
      throw new Error('Cleanup preview totals have changed.')
    }
  }

  const safetyBackup = await createVerifiedCleanupSafetyBackup(client)

  const currentAdministrator = getAdminSessionIdentity(windowId)

  if (
    currentAdministrator.userId !== administrator.userId ||
    currentAdministrator.sessionId !== administrator.sessionId
  ) {
    throw new Error('Administrator session changed during authorization.')
  }

  // Consume the preview only after all authorization
  // and backup verification steps have succeeded.
  consumeMatchingCleanupPreview(
    previewId,
    administrator,
    databaseIdentity,
    cutoffDate,
    fingerprint.sha256
  )

  const transactionAuthorization =
    transactionOutcome === 'rollback'
      ? {
          transactionOutcome: 'rollback' as const,
          mandatoryRollback: true as const,
          commitAuthorized: false as const
        }
      : {
          transactionOutcome: 'commit' as const,
          mandatoryRollback: false as const,
          commitAuthorized: true as const
        }

  return {
    executionMode: 'administrator_cleanup_test' as const,
    administrator,
    databaseName,
    databaseIdentity,
    cutoffDate,
    previewId,
    previewCreatedAt: new Date(authorization.createdAt).toISOString(),
    candidates,
    confirmedTotals: totals,
    fingerprint: fingerprint.sha256,
    manualBackup,
    safetyBackup,
    reportExportsConfirmed: true as const,
    deletionConfirmed: true as const,
    ...transactionAuthorization
  }
}
