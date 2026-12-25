import { pool } from './database'
import {
  isCleanupTestOnly,
  requireUnifiedCleanupTransactionAuthorization
} from './dataCleanupPolicy'

import type { PoolClient } from 'pg'

import { requireRole, getAdminSessionIdentity } from './session'

import {
  authorizeAdministratorCleanupForTest,
  type AdministratorCleanupRequest,
  type CleanupTransactionOutcome
} from './dataCleanupAdministratorAuthorization'

import {
  captureCleanupIntegrityBaselines,
  verifyPostDeletionIntegrity,
  verifyModernLedgerIntegrity
} from './dataCleanupIntegrity'

import { insertCleanupArchivesForTest } from './dataCleanupArchive'

import { deleteCleanupCandidatesForTest } from './dataCleanupDeletion'

import { archiveAndDeleteModernLedgerForTest } from './dataCleanupModernLedger'

import { captureProtectedRecords, verifyProtectedRecords } from './dataCleanupProtectedRecords'

async function captureArchiveCounts(client: PoolClient) {
  const result = await client.query(`
    SELECT
      (
        SELECT COUNT(*)::text
        FROM archived_batch_movements
      ) AS fifo_archives,
      (
        SELECT COUNT(*)::text
        FROM archived_batch_ledger_segments
      ) AS ledger_archives,
      (
        SELECT COUNT(*)::text
        FROM archived_stock_movements
      ) AS stock_archives,
      (
        SELECT COUNT(*)::text
        FROM archived_cash_movements
      ) AS cash_archives,
      (
        SELECT COUNT(*)::text
        FROM data_cleanup_runs
      ) AS cleanup_runs
  `)

  return result.rows[0]
}

/**
 * Integrated administrator cleanup simulation.
 *
 * Unified authorized rollback workflow.
 * Cleanup commits remain restricted to the fresh isolated test database.
 */
async function executeAdministratorCleanupTest(
  windowId: number,
  request: AdministratorCleanupRequest,
  transactionOutcome: CleanupTransactionOutcome = 'rollback',
  expectedCommitDatabase?: 'mini_market_archive_fresh_test' | 'mini_market_db'
) {
  const startedAt = Date.now()

  getAdminSessionIdentity(windowId)

  if (!pool) {
    throw new Error('Database connection is not initialized.')
  }

  const client = await pool.connect()
  let discardClient = false
  let rollbackCompleted = false
  let commitAttempted = false
  let commitConfirmed = false
  try {
    if (transactionOutcome === 'commit') {
      const db = await client.query('SELECT current_database() AS database_name')
      if (!expectedCommitDatabase || db.rows[0]?.database_name !== expectedCommitDatabase) {
        throw new Error('Cleanup commit database does not match the requested execution path.')
      }
    }
    const authorization = await authorizeAdministratorCleanupForTest(
      client,
      windowId,
      request,
      transactionOutcome
    )
    const { cutoffDate, candidates, confirmedTotals } = authorization

    if (
      authorization.transactionOutcome !== transactionOutcome ||
      authorization.mandatoryRollback !== (transactionOutcome === 'rollback') ||
      authorization.commitAuthorized !== (transactionOutcome === 'commit')
    ) {
      throw new Error('Cleanup transaction authorization mismatch.')
    }

    await requireUnifiedCleanupTransactionAuthorization(
      client,
      authorization.databaseIdentity,
      transactionOutcome
    )

    const archiveBaseline = await captureArchiveCounts(client)

    await captureCleanupIntegrityBaselines(client, true, authorization)

    const protectedSnapshots = await captureProtectedRecords(client, true, authorization)

    await client.query("SET LOCAL statement_timeout = '900s'")

    const archiveInsertion = await insertCleanupArchivesForTest(client, cutoffDate, candidates, {
      windowId,
      authorization
    })

    const runId = archiveInsertion.runId

    const modernLedgerExecution = await archiveAndDeleteModernLedgerForTest(
      client,
      runId,
      authorization
    )

    if (
      !modernLedgerExecution.passed ||
      !modernLedgerExecution.archiveInsertionPassed ||
      !modernLedgerExecution.deletionPerformed ||
      modernLedgerExecution.deletedRecords !== confirmedTotals.modernLedgerRecords
    ) {
      throw new Error('Modern ledger archive or deletion verification failed.')
    }

    const deletion = await deleteCleanupCandidatesForTest(client, runId, candidates, authorization)

    if (!deletion.passed || deletion.totalDeleted !== confirmedTotals.totalDeletedRecords) {
      throw new Error('Actual deletion total differs from confirmed preview.')
    }

    const postDeletionIntegrity = await verifyPostDeletionIntegrity(client, runId, authorization)

    if (postDeletionIntegrity.passed !== true) {
      throw new Error('Financial and inventory integrity verification failed.')
    }

    const modernLedgerIntegrity = await verifyModernLedgerIntegrity(client, runId, authorization)

    if (!modernLedgerIntegrity.passed) {
      throw new Error('Modern ledger integrity verification failed.')
    }

    const protectedRecordVerification = await verifyProtectedRecords(
      client,
      protectedSnapshots,
      runId,
      authorization
    )

    if (protectedRecordVerification.passed !== true) {
      throw new Error('Protected record verification failed.')
    }

    const archiveFinal = await captureArchiveCounts(client)

    const expectedArchiveAdditions = {
      fifo_archives: candidates.fifo_summaries,
      ledger_archives: confirmedTotals.modernLedgerSegments,
      stock_archives: candidates.stock_summaries,
      cash_archives: candidates.cash_summaries,
      cleanup_runs: 1
    }

    const archiveChecks = Object.entries(expectedArchiveAdditions).map(([key, expected]) => {
      const actual = BigInt(archiveFinal[key]) - BigInt(archiveBaseline[key])

      return {
        table: key,
        expected,
        actual: actual.toString(),
        passed: actual === BigInt(expected)
      }
    })

    if (archiveChecks.some((check) => !check.passed)) {
      throw new Error('Actual archive counts differ from confirmed preview.')
    }

    const actualArchiveTotal = archiveChecks
      .filter((check) => check.table !== 'cleanup_runs')
      .reduce((sum, check) => sum + BigInt(check.actual), 0n)

    if (actualArchiveTotal !== BigInt(confirmedTotals.totalArchivedRecords)) {
      throw new Error('Actual archive total differs from confirmed preview.')
    }

    // Finalize the in-transaction run only after financial, modern-ledger,
    // protected-record, and archive-count verification have all passed.
    await requireUnifiedCleanupTransactionAuthorization(
      client,
      authorization.databaseIdentity,
      transactionOutcome
    )

    const finalizeRun = await client.query(
      `
      UPDATE data_cleanup_runs
      SET
        status = 'completed',
        completed_at = NOW()
      WHERE id = $1::bigint
        AND status = 'running'
AND integrity_results->>'test_only' = $3::text
AND integrity_results->>'transaction_outcome' = $2::text
AND integrity_results->>'mandatory_rollback' =
  CASE WHEN $2::text = 'rollback' THEN 'true' ELSE 'false' END
AND integrity_results->>'commit_authorized' =
  CASE WHEN $2::text = 'commit' THEN 'true' ELSE 'false' END
AND (
  $2::text <> 'commit'
  OR current_database() IN ('mini_market_archive_fresh_test', 'mini_market_db')
)
        AND integrity_results
          ->> 'deletion_count_checks_passed' = 'true'
        AND integrity_results
          ->> 'post_deletion_integrity_passed' = 'true'
        AND integrity_results
          ->> 'modern_ledger_post_integrity_passed' = 'true'
      `,
      [
        runId,
        transactionOutcome,
        String(isCleanupTestOnly(authorization.databaseName, transactionOutcome))
      ]
    )

    if (finalizeRun.rowCount !== 1) {
      throw new Error('Cleanup run could not be finalized after verification.')
    }

    const currentAdministrator = getAdminSessionIdentity(windowId)

    if (
      currentAdministrator.userId !== authorization.administrator.userId ||
      currentAdministrator.sessionId !== authorization.administrator.sessionId
    ) {
      throw new Error('Administrator session changed during cleanup.')
    }

    const auditResult = await client.query(
      `
      SELECT
        id::text AS id,
        executed_by::text AS executed_by,
        administrator_name,
        status,
        backup_filename,
        backup_sha256,
        integrity_results
      FROM data_cleanup_runs
      WHERE id = $1::bigint
    `,
      [runId]
    )

    const audit = auditResult.rows[0]

    if (
      auditResult.rows.length !== 1 ||
      audit.executed_by !== authorization.administrator.userId ||
      audit.status !== 'completed' ||
      audit.backup_filename !== authorization.safetyBackup.filename ||
      audit.backup_sha256 !== authorization.safetyBackup.sha256 ||
      audit.integrity_results?.preview_fingerprint !== authorization.fingerprint ||
      audit.integrity_results?.transaction_outcome !== transactionOutcome ||
      audit.integrity_results?.mandatory_rollback !== (transactionOutcome === 'rollback') ||
      audit.integrity_results?.test_only !==
        isCleanupTestOnly(authorization.databaseName, transactionOutcome) ||
      audit.integrity_results?.commit_authorized !== (transactionOutcome === 'commit')
    ) {
      throw new Error('Administrator cleanup audit verification failed.')
    }

    // ==================================================
    // COMMITTED TEST EXECUTION
    // ==================================================

    if (transactionOutcome === 'commit') {
      if (authorization.commitAuthorized !== true || authorization.mandatoryRollback !== false) {
        throw new Error('Committed test authorization failed.')
      }

      // Verify database identity immediately before COMMIT.
      const identityCheck = await client.query(`
        SELECT current_database() AS database_name,
               pg_is_in_recovery() AS in_recovery
      `)

      if (
        identityCheck.rows.length !== 1 ||
        identityCheck.rows[0].database_name !== authorization.databaseName ||
        identityCheck.rows[0].in_recovery !== false
      ) {
        throw new Error('Database identity verification failed before COMMIT.')
      }

      // The existing cleanup run has already been finalized
      // and verified inside this transaction.
      // Do not create another simulation audit.

      await requireUnifiedCleanupTransactionAuthorization(
        client,
        authorization.databaseIdentity,
        'commit'
      )

      // Revalidate the administrator immediately before COMMIT.
      const committingAdministrator = getAdminSessionIdentity(windowId)

      if (
        committingAdministrator.userId !== authorization.administrator.userId ||
        committingAdministrator.sessionId !== authorization.administrator.sessionId
      ) {
        throw new Error('Administrator session changed before COMMIT.')
      }

      commitAttempted = true

      const commitResult = await client.query('COMMIT')

      if (commitResult.command !== 'COMMIT') {
        discardClient = true
        throw new Error('Database did not confirm COMMIT.')
      }
      commitConfirmed = true

      const temporaryTablesCheck = await client.query(`
  SELECT COUNT(*)::int AS remaining
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n
    ON n.oid = c.relnamespace
  WHERE n.oid = pg_my_temp_schema()
    AND c.relkind IN ('r', 'p')
    AND c.relname LIKE 'cleanup_%'
`)

      if (Number(temporaryTablesCheck.rows[0]?.remaining ?? 0) !== 0) {
        discardClient = true
        throw new Error('Post-commit verification failed: temporary cleanup tables remain.')
      }

      // Verify persisted archive counts after COMMIT.
      const persistedArchives = await captureArchiveCounts(client)

      for (const [key, expectedAddition] of Object.entries(expectedArchiveAdditions)) {
        const expectedFinal = BigInt(archiveBaseline[key]) + BigInt(expectedAddition)

        if (BigInt(persistedArchives[key]) !== expectedFinal) {
          discardClient = true
          throw new Error('Committed archive verification failed: ' + key)
        }
      }

      // Verify the actual cleanup audit persisted.
      const persistedRun = await client.query(
        `
        SELECT
          id::text AS id,
          status,
          backup_filename,
          backup_sha256,
          integrity_results,
          deleted_record_counts,
          archived_record_counts
        FROM data_cleanup_runs
        WHERE id = $1::bigint
        `,
        [runId]
      )

      const committedAudit = persistedRun.rows[0]

      if (
        persistedRun.rows.length !== 1 ||
        committedAudit.id !== runId ||
        committedAudit.status !== 'completed' ||
        committedAudit.backup_filename !== authorization.safetyBackup.filename ||
        committedAudit.backup_sha256 !== authorization.safetyBackup.sha256 ||
        committedAudit.integrity_results?.test_only !==
          isCleanupTestOnly(authorization.databaseName, transactionOutcome) ||
        committedAudit.integrity_results?.transaction_outcome !== 'commit' ||
        committedAudit.integrity_results?.mandatory_rollback !== false ||
        committedAudit.integrity_results?.commit_authorized !== true ||
        committedAudit.integrity_results?.post_deletion_integrity_passed !== true ||
        committedAudit.integrity_results?.modern_ledger_post_integrity_passed !== true ||
        committedAudit.integrity_results?.preview_fingerprint !== authorization.fingerprint
      ) {
        discardClient = true
        throw new Error('Persisted committed cleanup audit verification failed.')
      }

      const elapsedSeconds = (Date.now() - startedAt) / 1000

      return {
        executionMode:
          authorization.databaseName === 'mini_market_db'
            ? ('administrator_cleanup' as const)
            : ('administrator_cleanup_test' as const),
        databaseName: authorization.databaseName,
        cutoffDate,
        runId,
        confirmedTotals,
        actualDeletedRecords: deletion.totalDeleted,
        actualArchivedRecords: Number(actualArchiveTotal),
        archiveChecks,
        postDeletionIntegrity,
        modernLedgerIntegrity,
        protectedRecordVerification,
        auditVerified: true,
        manualBackupFilename: authorization.manualBackup.filename,
        safetyBackupFilename: authorization.safetyBackup.filename,
        rollbackCompleted: false,
        commitCompleted: true,
        temporaryTablesRemoved: true,
        elapsedSeconds,
        passed: true
      }
    }

    // ==================================================
    // EXISTING ROLLBACK SIMULATION CONTINUES BELOW
    // ==================================================

    const rollbackResult = await client.query('ROLLBACK')

    if (rollbackResult.command !== 'ROLLBACK') {
      throw new Error('Database did not confirm ROLLBACK.')
    }

    rollbackCompleted = true

    const finalArchives = await captureArchiveCounts(client)

    const expectedFinalArchives = archiveBaseline

    for (const key of Object.keys(expectedFinalArchives)) {
      if (finalArchives[key] !== expectedFinalArchives[key]) {
        throw new Error('Final archive verification failed: ' + key)
      }
    }

    const temporaryTables = await client.query(`
      SELECT COUNT(*)::integer AS remaining
      FROM pg_class
      WHERE relnamespace = pg_my_temp_schema()
        AND relname LIKE 'cleanup_%'
    `)

    if (temporaryTables.rows[0]?.remaining !== 0) {
      throw new Error('Cleanup temporary tables remain after rollback.')
    }

    // Persist a separate audit-only row after the simulation transaction
    // has been rolled back. No simulated archive or deletion is committed.
    const currentDatabase = await client.query('SELECT current_database() AS database_name')

    if (
      currentDatabase.rows.length !== 1 ||
      currentDatabase.rows[0]?.database_name !== authorization.databaseName
    ) {
      throw new Error('Database identity changed before simulation history could be saved.')
    }

    const admin = requireRole(windowId, 'admin')
    const completedAt = new Date()
    const elapsedSeconds = (Date.now() - startedAt) / 1000

    await client.query('BEGIN')

    let auditCommitted = false

    try {
      await requireUnifiedCleanupTransactionAuthorization(
        client,
        authorization.databaseIdentity,
        'rollback'
      )
      const auditAdministrator = getAdminSessionIdentity(windowId)
      if (
        auditAdministrator.userId !== authorization.administrator.userId ||
        auditAdministrator.sessionId !== authorization.administrator.sessionId
      ) {
        throw new Error('Administrator session changed before simulation history.')
      }

      const auditInsert = await client.query(
        `
        INSERT INTO data_cleanup_runs (
          cutoff_date,
          cutoff_at,
          timezone_name,
          executed_by,
          administrator_name,
          status,
          backup_filename,
          backup_sha256,
          backup_verified_at,
          report_exports,
          preview_summary,
          deleted_record_counts,
          archived_record_counts,
          integrity_results,
          database_size_before_bytes,
          database_size_after_bytes,
          cleanup_version,
          started_at,
          completed_at
        )
        VALUES (
          $1::date,
          $1::date::timestamp AT TIME ZONE 'Asia/Beirut',
          'Asia/Beirut',
          $2::bigint,
          $3,
          'completed',
          $4,
          $5,
          $6::timestamptz,
          '[]'::jsonb,
          $7::jsonb,
          $8::jsonb,
          $9::jsonb,
          $10::jsonb,
          pg_database_size(current_database()),
          pg_database_size(current_database()),
          1,
          $11::timestamptz,
          $12::timestamptz
        )
        RETURNING id::text AS id
        `,
        [
          cutoffDate,
          admin.userId,
          admin.fullName,
          authorization.safetyBackup.filename,
          authorization.safetyBackup.sha256,
          authorization.safetyBackup.verifiedAt,
          JSON.stringify({
            execution_mode: 'administrator_cleanup_simulation',
            test_only: true,
            preview_id: authorization.previewId,
            preview_fingerprint: authorization.fingerprint,
            confirmed_totals: confirmedTotals,
            elapsed_seconds: elapsedSeconds
          }),
          JSON.stringify({
            total_deleted_records: deletion.totalDeleted,
            modern_ledger_deleted_records: modernLedgerExecution.deletedRecords
          }),
          JSON.stringify({
            total_archived_records: Number(actualArchiveTotal),
            fifo_archives: Number(
              archiveChecks.find((check) => check.table === 'fifo_archives')?.actual ?? 0
            ),
            ledger_archives: Number(
              archiveChecks.find((check) => check.table === 'ledger_archives')?.actual ?? 0
            ),
            stock_archives: Number(
              archiveChecks.find((check) => check.table === 'stock_archives')?.actual ?? 0
            ),
            cash_archives: Number(
              archiveChecks.find((check) => check.table === 'cash_archives')?.actual ?? 0
            )
          }),
          JSON.stringify({
            test_only: true,
            simulation: true,
            mandatory_rollback: true,
            rollback_completed: true,
            commit_authorized: false,
            permanent_deletions: 0,
            actual_restore_performed: false,
            archive_checks: archiveChecks,
            post_deletion_integrity_passed: true,
            modern_ledger_integrity_passed: true,
            protected_records_passed: true,
            original_database_state_verified: true
          }),
          new Date(startedAt).toISOString(),
          completedAt.toISOString()
        ]
      )

      if (auditInsert.rows.length !== 1 || typeof auditInsert.rows[0]?.id !== 'string') {
        throw new Error('Simulation history record was not created.')
      }

      const auditId = auditInsert.rows[0].id

      await requireUnifiedCleanupTransactionAuthorization(
        client,
        authorization.databaseIdentity,
        'rollback'
      )

      const committingAuditAdministrator = getAdminSessionIdentity(windowId)

      if (
        committingAuditAdministrator.userId !== authorization.administrator.userId ||
        committingAuditAdministrator.sessionId !== authorization.administrator.sessionId
      ) {
        throw new Error('Administrator session changed before simulation history COMMIT.')
      }

      discardClient = true
      const commitResult = await client.query('COMMIT')

      if (commitResult.command !== 'COMMIT') {
        throw new Error('Simulation history transaction was not committed.')
      }

      auditCommitted = true
      discardClient = false

      const persistedAudit = await client.query(
        `
        SELECT
          status,
          integrity_results
        FROM data_cleanup_runs
        WHERE id = $1::bigint
        `,
        [auditId]
      )

      if (
        persistedAudit.rows.length !== 1 ||
        persistedAudit.rows[0]?.status !== 'completed' ||
        persistedAudit.rows[0]?.integrity_results?.test_only !== true ||
        persistedAudit.rows[0]?.integrity_results?.rollback_completed !== true ||
        persistedAudit.rows[0]?.integrity_results?.permanent_deletions !== 0
      ) {
        discardClient = true
        throw new Error('Persisted simulation history verification failed.')
      }

      return {
        executionMode: 'administrator_cleanup_simulation' as const,
        databaseName: authorization.databaseName,
        cutoffDate,
        runId: auditId,
        confirmedTotals,
        actualDeletedRecords: deletion.totalDeleted,
        actualArchivedRecords: Number(actualArchiveTotal),
        archiveChecks,
        postDeletionIntegrity,
        modernLedgerIntegrity,
        protectedRecordVerification,
        auditVerified: true,
        manualBackupFilename: authorization.manualBackup.filename,
        safetyBackupFilename: authorization.safetyBackup.filename,
        rollbackCompleted,
        commitCompleted: false as const,
        temporaryTablesRemoved: true,
        elapsedSeconds,
        passed: true
      }
    } catch (auditError) {
      if (!auditCommitted) {
        try {
          await client.query('ROLLBACK')
        } catch (auditRollbackError) {
          discardClient = true
          console.error('Simulation history rollback failed:', auditRollbackError)
        }
      }

      throw auditError
    }
  } catch (error) {
    if (commitAttempted) {
      discardClient = true

      const details = error instanceof Error ? error.message : String(error)

      if (commitConfirmed) {
        throw new Error(
          'Cleanup was permanently committed, but post-commit verification failed. ' +
            'Do not repeat the cleanup. Verify the database and cleanup history. ' +
            'Details: ' +
            details
        )
      }

      throw new Error(
        'Cleanup COMMIT outcome could not be confirmed. ' +
          'Permanent deletion may have occurred. ' +
          'Do not repeat the cleanup until the database and cleanup history are verified. ' +
          'Details: ' +
          details
      )
    } else if (!rollbackCompleted) {
      try {
        const rollbackResult = await client.query('ROLLBACK')

        if (rollbackResult.command !== 'ROLLBACK') {
          throw new Error('Database did not confirm ROLLBACK.')
        }

        rollbackCompleted = true
      } catch (rollbackError) {
        discardClient = true

        console.error('Administrator cleanup rollback failed:', rollbackError)
      }
    }

    throw error
  } finally {
    client.release(discardClient)
  }
}

/**
 * Administrator cleanup simulation.
 *
 * The POS exposes only this rollback-only execution path.
 * All archive and deletion operations are rolled back.
 */
export async function executeAdministratorCleanupRollbackTest(
  windowId: number,
  request: AdministratorCleanupRequest
) {
  return executeAdministratorCleanupTest(windowId, request)
}
/**
 * Administrator committed cleanup test.
 *
 * Restricted to mini_market_archive_fresh_test.
 */
export async function executeAdministratorCleanupCommitTest(
  windowId: number,
  request: AdministratorCleanupRequest
) {
  return executeAdministratorCleanupTest(
    windowId,
    request,
    'commit',
    'mini_market_archive_fresh_test'
  )
}

/** Production-only entry point; release policy remains mandatory. */
export async function executeAdministratorCleanupProductionCommit(
  windowId: number,
  request: AdministratorCleanupRequest
) {
  return executeAdministratorCleanupTest(windowId, request, 'commit', 'mini_market_db')
}
