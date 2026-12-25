import type { PoolClient } from 'pg'

import { requireProductionCleanupEnabled } from './dataCleanupAuthorization'

import {
  isCleanupDatabaseAllowed,
  requireCleanupProductionDatabase,
  requireVerifiedCleanupTransaction
} from './dataCleanupContext'

import type { CleanupDatabaseIdentity } from './dataCleanupDatabaseIdentity'

export type CleanupExecutionPolicy = 'test' | 'production' | 'production_rollback'

/**
 * Shared authorization boundary for the cleanup engine.
 *
 * The engine uses one execution workflow.
 * The policy determines which database is permitted.
 *
 * Both modes require the exact approved database identity,
 * a writable transaction and a primary PostgreSQL server.
 */
export async function requireCleanupExecutionPolicy(
  client: PoolClient,
  expectedIdentity: CleanupDatabaseIdentity,
  policy: CleanupExecutionPolicy
): Promise<CleanupDatabaseIdentity> {
  switch (policy) {
    case 'test':
    case 'production_rollback':
      break

    case 'production':
      requireProductionCleanupEnabled()
      break

    default:
      throw new Error('Invalid cleanup execution policy.')
  }

  const actualIdentity = await requireVerifiedCleanupTransaction(client, expectedIdentity)

  if (policy === 'test') {
    if (!isCleanupDatabaseAllowed(actualIdentity.databaseName)) {
      throw new Error('Test cleanup is restricted to the isolated test database.')
    }
  }

  if (policy === 'production' || policy === 'production_rollback') {
    requireCleanupProductionDatabase(actualIdentity.databaseName)
  }

  return actualIdentity
}

/** Validate the transaction outcome against the verified execution policy. */
export async function requireCleanupTransactionAuthorization(
  client: PoolClient,
  expectedIdentity: CleanupDatabaseIdentity,
  policy: CleanupExecutionPolicy,
  outcome: 'rollback' | 'commit'
): Promise<CleanupDatabaseIdentity> {
  if (outcome !== 'rollback' && outcome !== 'commit') {
    throw new Error('Invalid cleanup transaction outcome.')
  }

  if (policy === 'production_rollback' && outcome !== 'rollback') {
    throw new Error('Production rollback policy cannot authorize a commit.')
  }

  const identity = await requireCleanupExecutionPolicy(client, expectedIdentity, policy)

  if (
    policy === 'test' &&
    outcome === 'commit' &&
    identity.databaseName !== 'mini_market_archive_fresh_test'
  ) {
    throw new Error('Commit testing is restricted to mini_market_archive_fresh_test.')
  }

  return identity
}

/** Revalidate the administrator-approved identity and the persisted run outcome. */
export async function requireAuthorizedTestCleanupRun(
  client: PoolClient,
  runId: string,
  authorization: {
    readonly databaseIdentity: CleanupDatabaseIdentity
    readonly transactionOutcome: 'rollback' | 'commit'
  }
): Promise<void> {
  if (!/^[1-9][0-9]*$/.test(runId)) {
    throw new Error('Invalid cleanup run ID.')
  }
  await requireUnifiedCleanupTransactionAuthorization(
    client,
    authorization.databaseIdentity,
    authorization.transactionOutcome
  )
  const result = await client.query(
    `
    SELECT id FROM public.data_cleanup_runs
    WHERE id = $1::bigint AND status = 'running'
      AND integrity_results->>'test_only' = $3::text
      AND integrity_results->>'transaction_outcome' = $2::text
      AND integrity_results->>'mandatory_rollback' =
        CASE WHEN $2::text = 'rollback' THEN 'true' ELSE 'false' END
      AND integrity_results->>'commit_authorized' =
        CASE WHEN $2::text = 'commit' THEN 'true' ELSE 'false' END
    FOR UPDATE
  `,
    [
      runId,
      authorization.transactionOutcome,
      String(
        isCleanupTestOnly(
          authorization.databaseIdentity.databaseName,
          authorization.transactionOutcome
        )
      )
    ]
  )
  if (result.rowCount !== 1) {
    throw new Error('Cleanup run does not match the approved transaction outcome.')
  }
}

export type CleanupTestRunAuthorization = Parameters<typeof requireAuthorizedTestCleanupRun>[2]

/** Select policy from the backend-verified database identity and requested outcome.
 * Existing test-only callers deliberately remain unchanged until integration.
 */
export async function requireUnifiedCleanupTransactionAuthorization(
  client: PoolClient,
  expectedIdentity: CleanupDatabaseIdentity,
  outcome: 'rollback' | 'commit'
): Promise<CleanupDatabaseIdentity> {
  const policy: CleanupExecutionPolicy = isCleanupDatabaseAllowed(expectedIdentity.databaseName)
    ? 'test'
    : outcome === 'rollback'
      ? 'production_rollback'
      : 'production'
  return requireCleanupTransactionAuthorization(client, expectedIdentity, policy, outcome)
}

export function isCleanupTestOnly(databaseName: string, outcome: 'rollback' | 'commit'): boolean {
  return databaseName !== 'mini_market_db' || outcome === 'rollback'
}
