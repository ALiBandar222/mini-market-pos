import {
  isCleanupTestOnly,
  requireUnifiedCleanupTransactionAuthorization
} from './dataCleanupPolicy'

import { requireRole, getAdminSessionIdentity } from './session'

import type { CleanupArchiveAuthorizationBase } from './dataCleanupAuthorization'

import type { PoolClient } from 'pg'

import type { CleanupMaterializationCounts } from './dataCleanupMaterialization'

type AdministratorArchiveAuthorization = CleanupArchiveAuthorizationBase &
  (
    | {
        readonly executionMode: 'administrator_cleanup_test'
        readonly transactionOutcome: 'rollback'
        readonly mandatoryRollback: true
        readonly commitAuthorized: false
      }
    | {
        readonly executionMode: 'administrator_cleanup_test'
        readonly transactionOutcome: 'commit'
        readonly mandatoryRollback: false
        readonly commitAuthorized: true
      }
  )

export async function insertCleanupArchivesForTest(
  client: PoolClient,
  cutoffDate: string,
  candidates: CleanupMaterializationCounts,
  administratorContext: {
    windowId: number
    authorization: AdministratorArchiveAuthorization
  }
) {
  const { windowId, authorization } = administratorContext

  const database = await client.query('SELECT current_database() AS database_name')

  const databaseName = database.rows[0]?.database_name

  if (database.rows.length !== 1 || typeof databaseName !== 'string' || !databaseName) {
    throw new Error('Unable to identify the archive database.')
  }

  await requireUnifiedCleanupTransactionAuthorization(
    client,
    authorization.databaseIdentity,
    authorization.transactionOutcome
  )

  const admin = requireRole(windowId, 'admin')
  const identity = getAdminSessionIdentity(windowId)

  if (
    authorization.executionMode !== 'administrator_cleanup_test' ||
    !(
      (authorization.transactionOutcome === 'rollback' &&
        authorization.mandatoryRollback === true &&
        authorization.commitAuthorized === false) ||
      (authorization.transactionOutcome === 'commit' &&
        authorization.mandatoryRollback === false &&
        authorization.commitAuthorized === true)
    ) ||
    authorization.databaseName !== databaseName ||
    authorization.databaseIdentity.databaseName !== databaseName ||
    authorization.cutoffDate !== cutoffDate ||
    authorization.candidates !== candidates ||
    authorization.administrator.userId !== identity.userId ||
    authorization.administrator.sessionId !== identity.sessionId ||
    authorization.reportExportsConfirmed !== true ||
    authorization.deletionConfirmed !== true ||
    authorization.manualBackup.database !== databaseName ||
    authorization.safetyBackup.database !== databaseName ||
    authorization.manualBackup.fullDecodePassed !== true ||
    authorization.safetyBackup.fullDecodePassed !== true ||
    authorization.manualBackup.historicalDatabaseIdentityVerified !== true ||
    authorization.safetyBackup.safetyBackupVerified !== true ||
    authorization.safetyBackup.snapshotBindingVerified !== true ||
    authorization.safetyBackup.databaseIdentityVerified !== true ||
    authorization.safetyBackup.cleanupLocksVerified !== true ||
    !/^[a-f0-9]{64}$/.test(authorization.fingerprint)
  ) {
    throw new Error('Invalid administrator archive authorization.')
  }

  const administratorId = admin.userId
  const administratorName = admin.fullName

  const backupFilename = authorization.safetyBackup.filename
  const backupSha256 = authorization.safetyBackup.sha256
  const backupVerifiedAt = authorization.safetyBackup.verifiedAt

  if (!/^[0-9]+$/.test(administratorId) || !administratorName?.trim()) {
    throw new Error('Cleanup archive administrator identity is missing or invalid.')
  }

  if (
    !backupFilename ||
    !/^[a-f0-9]{64}$/.test(backupSha256) ||
    !Number.isFinite(Date.parse(backupVerifiedAt))
  ) {
    throw new Error('Verified cleanup safety backup metadata is required.')
  }

  const integrityMetadata: Record<string, unknown> = {
    test_type:
      authorization.transactionOutcome === 'rollback'
        ? 'administrator_cleanup_rollback'
        : databaseName === 'mini_market_db'
          ? 'administrator_cleanup_commit'
          : 'administrator_cleanup_commit_test',

    execution_mode: isCleanupTestOnly(databaseName, authorization.transactionOutcome)
      ? authorization.executionMode
      : 'administrator_cleanup',
    transaction_outcome: authorization.transactionOutcome,
    test_only: isCleanupTestOnly(databaseName, authorization.transactionOutcome),
    mandatory_rollback: authorization.mandatoryRollback,
    commit_authorized: authorization.commitAuthorized,
    deletion_performed: false,
    actual_restore_performed: false,
    annual_exports_performed: false,
    report_exports_confirmed: true,
    deletion_confirmed: true,
    preview_id: authorization.previewId,
    preview_created_at: authorization.previewCreatedAt,
    preview_fingerprint: authorization.fingerprint,
    confirmed_totals: authorization.confirmedTotals,
    manual_backup_filename: authorization.manualBackup.filename,
    manual_backup_sha256: authorization.manualBackup.sha256,
    manual_backup_verified_at: authorization.manualBackup.verifiedAt,
    safety_backup_filename: authorization.safetyBackup.filename,
    safety_backup_sha256: authorization.safetyBackup.sha256,
    safety_backup_verified_at: authorization.safetyBackup.verifiedAt,
    safety_backup_snapshot_id: authorization.safetyBackup.snapshotId,
    safety_backup_snapshot_verified: true,
    safety_backup_database_identity_verified: true,
    safety_backup_full_decode_passed: true
  }

  const runResult = await client.query(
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
      integrity_results,
      database_size_before_bytes,
      cleanup_version
    )
    VALUES (
      $1::date,
      $1::date::timestamp AT TIME ZONE 'Asia/Beirut',
      'Asia/Beirut',
      $7::bigint,
      $8,
      'running',
      $2,
      $3,
      $4::timestamptz,
      '[]'::jsonb,
      $5::jsonb,
      $6::jsonb,
      pg_database_size(current_database()),
      1
    )
    RETURNING id::text AS id
  `,
    [
      cutoffDate,
      backupFilename,
      backupSha256,
      backupVerifiedAt,
      JSON.stringify(candidates),
      JSON.stringify(integrityMetadata),
      administratorId,
      administratorName
    ]
  )

  if (runResult.rows.length !== 1) {
    throw new Error('Failed to create cleanup run.')
  }

  const runId: string = runResult.rows[0].id

  // ==================================================
  // FIFO ARCHIVE INSERTION
  // ==================================================

  const fifoResult = await client.query(
    `
    INSERT INTO archived_batch_movements (
      cleanup_run_id,
      original_batch_id,
      product_id,
      purchase_item_id,
      batch_type,
      archive_year,
      source_kind,
      movement_type,
      batch_original_quantity,
      batch_remaining_quantity_at_cleanup,
      batch_unit_cost_lbp,
      batch_received_at,
      batch_created_at,
      batch_expiry_date,
      supplier_name,
      invoice_number,
      quantity_removed,
      quantity_restored,
      net_quantity_change,
      removed_cost_lbp,
      restored_cost_lbp,
      original_record_count,
      first_movement_at,
      last_movement_at,
      batch_alert_date,
      supplier_name_override,
      invoice_number_override,
      batch_created_by,
      history_representation
    )
    SELECT
      $1::bigint,
      b.id,
      b.product_id,
      b.purchase_item_id,
      b.batch_type,
s.archive_year,
s.source_kind,
'sale',
      b.original_quantity,
      b.remaining_quantity,
      b.unit_cost_lbp,
      b.received_at,
      b.created_at,
      b.expiry_date,
      b.resolved_supplier_name,
      b.resolved_invoice_number,
      s.quantity_removed,
      0,
      -s.quantity_removed,
      s.removed_cost_lbp,
      0,
      s.original_record_count,
      s.first_movement_at,
      s.last_movement_at,
      b.alert_date,
      b.supplier_name_override,
      b.invoice_number_override,
      b.created_by,
      s.history_representation
    FROM cleanup_fifo_summaries s
    JOIN cleanup_fifo_batch_metadata b
      ON b.id = s.batch_id
  `,
    [runId]
  )

  // ==================================================
  // STOCK ARCHIVE INSERTION
  // ==================================================

  const stockResult = await client.query(
    `
    INSERT INTO archived_stock_movements (
      cleanup_run_id,
      product_id,
      quantity_before,
      quantity_change,
      quantity_after,
      first_movement_id,
      last_movement_id,
      first_movement_at,
      last_movement_at,
      original_record_count
    )
    SELECT
      $1::bigint,
      product_id,
      quantity_before,
      net_change,
      quantity_after,
      first_movement_id,
      last_movement_id,
      first_movement_at,
      last_movement_at,
      original_record_count
    FROM cleanup_stock_summaries
  `,
    [runId]
  )

  // ==================================================
  // CASH ARCHIVE INSERTION
  // ==================================================

  const cashResult = await client.query(
    `
    INSERT INTO archived_cash_movements (
      cleanup_run_id,
      drawer_id,
      user_id,
      archive_year,
      movement_type,
      currency,
      direction,
      financial_category,
      total_amount,
      original_record_count,
      first_movement_at,
      last_movement_at
    )
    SELECT
      $1::bigint,
      drawer_id,
      user_id,
      archive_year,
      movement_type,
      currency,
      direction,
      financial_category,
      total_amount,
      original_record_count,
      first_movement_at,
      last_movement_at
    FROM cleanup_cash_summaries
  `,
    [runId]
  )

  const inserted = {
    fifo: fifoResult.rowCount,
    stock: stockResult.rowCount,
    cash: cashResult.rowCount
  }

  if (
    inserted.fifo !== candidates.fifo_summaries ||
    inserted.stock !== candidates.stock_summaries ||
    inserted.cash !== candidates.cash_summaries
  ) {
    throw new Error('Inserted archive counts differ from materialized summaries.')
  }

  // ==================================================
  // EXACT ARCHIVE CONTENT VALIDATION
  // ==================================================

  const verification = await client.query(
    `
    WITH expected_fifo AS (
      SELECT
        b.id AS original_batch_id,
        b.product_id,
        b.purchase_item_id,
        b.batch_type::text,
        s.archive_year,
s.source_kind::text AS source_kind,
        'sale'::text AS movement_type,
        b.original_quantity,
        b.remaining_quantity,
        b.unit_cost_lbp,
        b.received_at,
        b.created_at,
        b.expiry_date,
        b.resolved_supplier_name,
        b.resolved_invoice_number,
        s.quantity_removed,
        0::numeric AS quantity_restored,
        -s.quantity_removed AS net_quantity_change,
        s.removed_cost_lbp,
        0::numeric AS restored_cost_lbp,
        s.original_record_count,
        s.first_movement_at,
        s.last_movement_at,
        b.alert_date,
        b.supplier_name_override,
        b.invoice_number_override,
        b.created_by,
        s.history_representation::text
      FROM cleanup_fifo_summaries s
      JOIN cleanup_fifo_batch_metadata b
        ON b.id = s.batch_id
    ),
    actual_fifo AS (
      SELECT
        original_batch_id,
        product_id,
        purchase_item_id,
        batch_type::text,
        archive_year,
        source_kind::text,
        movement_type::text,
        batch_original_quantity,
        batch_remaining_quantity_at_cleanup,
        batch_unit_cost_lbp,
        batch_received_at,
        batch_created_at,
        batch_expiry_date,
        supplier_name,
        invoice_number,
        quantity_removed,
        quantity_restored,
        net_quantity_change,
        removed_cost_lbp,
        restored_cost_lbp,
        original_record_count,
        first_movement_at,
        last_movement_at,
        batch_alert_date,
        supplier_name_override,
        invoice_number_override,
        batch_created_by,
        history_representation::text
      FROM archived_batch_movements
      WHERE cleanup_run_id = $1::bigint
    ),
    fifo_differences AS (
      (
        SELECT * FROM expected_fifo
        EXCEPT ALL
        SELECT * FROM actual_fifo
      )
      UNION ALL
      (
        SELECT * FROM actual_fifo
        EXCEPT ALL
        SELECT * FROM expected_fifo
      )
    ),
    expected_stock AS (
      SELECT
        product_id,
        quantity_before,
        net_change,
        quantity_after,
        first_movement_id,
        last_movement_id,
        first_movement_at,
        last_movement_at,
        original_record_count
      FROM cleanup_stock_summaries
    ),
    actual_stock AS (
      SELECT
        product_id,
        quantity_before,
        quantity_change,
        quantity_after,
        first_movement_id,
        last_movement_id,
        first_movement_at,
        last_movement_at,
        original_record_count
      FROM archived_stock_movements
      WHERE cleanup_run_id = $1::bigint
    ),
    stock_differences AS (
      (
        SELECT * FROM expected_stock
        EXCEPT ALL
        SELECT * FROM actual_stock
      )
      UNION ALL
      (
        SELECT * FROM actual_stock
        EXCEPT ALL
        SELECT * FROM expected_stock
      )
    ),
    expected_cash AS (
      SELECT
        drawer_id,
        user_id,
        archive_year,
        movement_type::text,
        currency::text,
        direction::text,
        financial_category::text,
        total_amount,
        original_record_count,
        first_movement_at,
        last_movement_at
      FROM cleanup_cash_summaries
    ),
    actual_cash AS (
      SELECT
        drawer_id,
        user_id,
        archive_year,
        movement_type::text,
        currency::text,
        direction::text,
        financial_category::text,
        total_amount,
        original_record_count,
        first_movement_at,
        last_movement_at
      FROM archived_cash_movements
      WHERE cleanup_run_id = $1::bigint
    ),
    cash_differences AS (
      (
        SELECT * FROM expected_cash
        EXCEPT ALL
        SELECT * FROM actual_cash
      )
      UNION ALL
      (
        SELECT * FROM actual_cash
        EXCEPT ALL
        SELECT * FROM expected_cash
      )
    )
    SELECT
      (
        SELECT COUNT(*) FROM fifo_differences
      ) AS fifo_content_mismatches,

      (
        SELECT COUNT(*) FROM stock_differences
      ) AS stock_content_mismatches,

      (
        SELECT COUNT(*) FROM cash_differences
      ) AS cash_content_mismatches,

(
  SELECT COALESCE(SUM(original_record_count), 0)
  FROM actual_fifo
) AS represented_fifo_allocations,

(
  SELECT COALESCE(SUM(original_record_count), 0)
  FROM actual_fifo
  WHERE source_kind = 'standard_sale_allocation'
) AS represented_standard_fifo_allocations,

(
  SELECT COALESCE(SUM(original_record_count), 0)
  FROM actual_fifo
  WHERE source_kind = 'offer_sale_allocation'
) AS represented_offer_fifo_allocations,

      (
        SELECT COALESCE(SUM(original_record_count), 0)
        FROM actual_stock
      ) AS represented_stock_movements,

      (
        SELECT COALESCE(SUM(original_record_count), 0)
        FROM actual_cash
      ) AS represented_cash_movements,

      (
        SELECT COALESCE(SUM(quantity_removed), 0)
        FROM actual_fifo
      ) AS archived_fifo_quantity,

      (
        SELECT COALESCE(SUM(removed_cost_lbp), 0)
        FROM actual_fifo
      ) AS archived_fifo_cost_lbp,

      (
        (
          SELECT COUNT(*)
          FROM (
            SELECT * FROM cleanup_baseline_existing_fifo
            EXCEPT ALL
            SELECT *
            FROM archived_batch_movements
            WHERE cleanup_run_id <> $1::bigint
          ) missing
        ) +
        (
          SELECT COUNT(*)
          FROM (
            SELECT *
            FROM archived_batch_movements
            WHERE cleanup_run_id <> $1::bigint
            EXCEPT ALL
            SELECT * FROM cleanup_baseline_existing_fifo
          ) unexpected
        )
      ) AS existing_fifo_changes,

      (
        (
          SELECT COUNT(*)
          FROM (
            SELECT * FROM cleanup_baseline_existing_stock
            EXCEPT ALL
            SELECT *
            FROM archived_stock_movements
            WHERE cleanup_run_id <> $1::bigint
          ) missing
        ) +
        (
          SELECT COUNT(*)
          FROM (
            SELECT *
            FROM archived_stock_movements
            WHERE cleanup_run_id <> $1::bigint
            EXCEPT ALL
            SELECT * FROM cleanup_baseline_existing_stock
          ) unexpected
        )
      ) AS existing_stock_changes,

      (
        (
          SELECT COUNT(*)
          FROM (
            SELECT * FROM cleanup_baseline_existing_cash
            EXCEPT ALL
            SELECT *
            FROM archived_cash_movements
            WHERE cleanup_run_id <> $1::bigint
          ) missing
        ) +
        (
          SELECT COUNT(*)
          FROM (
            SELECT *
            FROM archived_cash_movements
            WHERE cleanup_run_id <> $1::bigint
            EXCEPT ALL
            SELECT * FROM cleanup_baseline_existing_cash
          ) unexpected
        )
      ) AS existing_cash_changes,

      (
        (
          SELECT COUNT(*)
          FROM (
            SELECT * FROM cleanup_baseline_existing_runs
            EXCEPT ALL
            SELECT *
            FROM data_cleanup_runs
            WHERE id <> $1::bigint
          ) missing
        ) +
        (
          SELECT COUNT(*)
          FROM (
            SELECT *
            FROM data_cleanup_runs
            WHERE id <> $1::bigint
            EXCEPT ALL
            SELECT * FROM cleanup_baseline_existing_runs
          ) unexpected
        )
      ) AS existing_run_changes,

      (
        SELECT COUNT(*)
        FROM archived_batch_movements
        WHERE cleanup_run_id = $1::bigint
          AND (
            first_movement_at > last_movement_at
            OR last_movement_at >= $2::date
            OR quantity_removed <= 0
            OR quantity_restored <> 0
            OR removed_cost_lbp IS NULL
            OR net_quantity_change <> -quantity_removed
            OR EXTRACT(
              YEAR FROM first_movement_at
              AT TIME ZONE 'Asia/Beirut'
            )::integer <> archive_year
            OR EXTRACT(
              YEAR FROM last_movement_at
              AT TIME ZONE 'Asia/Beirut'
            )::integer <> archive_year
          )
      ) AS invalid_fifo_archives,

      (
        SELECT COUNT(*)
        FROM archived_stock_movements
        WHERE cleanup_run_id = $1::bigint
          AND (
            last_movement_at >= $2::date
            OR quantity_before + quantity_change
              IS DISTINCT FROM quantity_after
          )
      ) AS invalid_stock_archives,

      (
        SELECT COUNT(*)
        FROM archived_cash_movements
        WHERE cleanup_run_id = $1::bigint
          AND (
            first_movement_at > last_movement_at
            OR last_movement_at >= $2::date
            OR EXTRACT(
              YEAR FROM first_movement_at
              AT TIME ZONE 'Asia/Beirut'
            )::integer <> archive_year
            OR EXTRACT(
              YEAR FROM last_movement_at
              AT TIME ZONE 'Asia/Beirut'
            )::integer <> archive_year
          )
      ) AS invalid_cash_archives
  `,
    [runId, cutoffDate]
  )

  const integrity = verification.rows[0]

  const zeroRequired = [
    'fifo_content_mismatches',
    'stock_content_mismatches',
    'cash_content_mismatches',
    'existing_fifo_changes',
    'existing_stock_changes',
    'existing_cash_changes',
    'existing_run_changes',
    'invalid_fifo_archives',
    'invalid_stock_archives',
    'invalid_cash_archives'
  ]

  for (const key of zeroRequired) {
    if (integrity[key] === null || integrity[key] === undefined || Number(integrity[key]) !== 0) {
      throw new Error('Archive verification failed: ' + key + ' = ' + integrity[key])
    }
  }

  if (
    Number(integrity.represented_fifo_allocations) !==
      candidates.fifo_allocations + candidates.offer_allocations ||
    Number(integrity.represented_standard_fifo_allocations) !== candidates.fifo_allocations ||
    Number(integrity.represented_offer_fifo_allocations) !== candidates.offer_allocations ||
    Number(integrity.represented_stock_movements) !== candidates.stock_movements ||
    Number(integrity.represented_cash_movements) !== candidates.cash_movements
  ) {
    throw new Error('Inserted archive representation counts are incorrect.')
  }

  const updateResult = await client.query(
    `
    UPDATE data_cleanup_runs
    SET
      archived_record_counts = $2::jsonb,
      integrity_results = integrity_results || $3::jsonb
    WHERE id = $1::bigint
      AND status = 'running'
  `,
    [
      runId,
      JSON.stringify(inserted),
      JSON.stringify({
        archive_insertion_passed: true,
        archive_integrity: integrity
      })
    ]
  )

  if (updateResult.rowCount !== 1) {
    throw new Error('Failed to update cleanup run.')
  }

  return {
    runId,
    inserted,
    integrity,
    runStatus: 'running',
    passed: true
  }
}
