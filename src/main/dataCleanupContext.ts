import type { PoolClient } from 'pg'

import { requireProductionCleanupEnabled } from './dataCleanupAuthorization'

import {
  captureCleanupDatabaseIdentity,
  requireMatchingCleanupDatabaseIdentity,
  type CleanupDatabaseIdentity
} from './dataCleanupDatabaseIdentity'

export const CLEANUP_TEST_DATABASES = [
  'mini_market_archive_test',
  'mini_market_archive_fresh_test'
] as const

// Keep the original name available for existing references.
export const CLEANUP_TEST_DATABASE = 'mini_market_archive_test'

export function isCleanupDatabaseAllowed(databaseName: unknown): boolean {
  return (
    typeof databaseName === 'string' &&
    CLEANUP_TEST_DATABASES.some((allowedDatabase) => allowedDatabase === databaseName)
  )
}

export async function requireCleanupTransaction(client: PoolClient): Promise<void> {
  const result = await client.query(`
    SELECT
      current_database() AS database_name,
      current_setting('transaction_read_only')
        AS transaction_read_only
  `)

  const state = result.rows[0]

  if (result.rows.length !== 1 || !isCleanupDatabaseAllowed(state?.database_name)) {
    throw new Error('Cleanup execution is restricted to the isolated test database.')
  }

  if (state.transaction_read_only !== 'off') {
    throw new Error('Cleanup requires a writable transaction.')
  }
}

/**
 * Verify that a cleanup transaction is operating
 * against the exact database approved during preview.
 *
 * Shared by the unified cleanup workflow.
 */
export async function requireVerifiedCleanupTransaction(
  client: PoolClient,
  expectedIdentity: CleanupDatabaseIdentity
): Promise<CleanupDatabaseIdentity> {
  if (!expectedIdentity) {
    throw new Error('Verified database identity is required.')
  }

  const state = await client.query(`
    SELECT
      current_database() AS database_name,
      current_setting('transaction_read_only')
        AS transaction_read_only,
      pg_is_in_recovery() AS in_recovery
  `)

  const transaction = state.rows[0]

  if (
    state.rows.length !== 1 ||
    !transaction ||
    transaction.transaction_read_only !== 'off' ||
    transaction.in_recovery !== false
  ) {
    throw new Error('Cleanup requires a writable primary database.')
  }

  const actualIdentity = await captureCleanupDatabaseIdentity(client)

  requireMatchingCleanupDatabaseIdentity(expectedIdentity, actualIdentity)

  return actualIdentity
}

/**
 * Explicit execution modes.
 * Administrator execution remains disabled.
 */
export type CleanupExecutionMode =
  | 'rollback_test'
  | 'repeated_rollback_test'
  | 'committed_test'
  | 'modern_rollback_test'
  | 'administrator_cleanup'

export function requireCleanupExecutionMode(mode: unknown): asserts mode is CleanupExecutionMode {
  switch (mode) {
    case 'rollback_test':
    case 'repeated_rollback_test':
    case 'committed_test':
    case 'modern_rollback_test':
      return

    case 'administrator_cleanup':
      requireProductionCleanupEnabled()
      return

    default:
      throw new Error('Invalid cleanup execution mode.')
  }
}
/**
 * General administrator cleanup transaction guard.
 *
 * Uses the currently connected PostgreSQL database.
 * Does not restrict the database name.
 * Requires a writable primary server.
 */
export async function requireAdministratorCleanupTransaction(
  client: PoolClient
): Promise<CleanupDatabaseIdentity> {
  const state = await client.query(`
    SELECT
      current_database() AS database_name,
      current_setting('transaction_read_only')
        AS transaction_read_only,
      pg_is_in_recovery() AS in_recovery
  `)

  const transaction = state.rows[0]

  if (
    state.rows.length !== 1 ||
    !transaction ||
    typeof transaction.database_name !== 'string' ||
    !transaction.database_name ||
    transaction.transaction_read_only !== 'off' ||
    transaction.in_recovery !== false
  ) {
    throw new Error('Administrator cleanup requires a writable primary database.')
  }

  return captureCleanupDatabaseIdentity(client)
}
/**
 * Configured production database identity.
 */
export const CLEANUP_PRODUCTION_DATABASE = 'mini_market_db'

export function isCleanupProductionDatabase(databaseName: unknown): boolean {
  return databaseName === CLEANUP_PRODUCTION_DATABASE
}

export function requireCleanupProductionDatabase(databaseName: unknown): void {
  if (!isCleanupProductionDatabase(databaseName)) {
    throw new Error('Historical cleanup requires the configured production database.')
  }
}
