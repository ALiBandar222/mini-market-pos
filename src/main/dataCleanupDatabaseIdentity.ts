import type { PoolClient } from 'pg'

export interface CleanupDatabaseIdentity {
  readonly databaseName: string
  readonly databaseOid: string
  readonly systemIdentifier: string
  readonly databaseUser: string
  readonly sessionUser: string
  readonly serverAddress: string
  readonly serverPort: number
  readonly serverStartedAt: string
  readonly serverVersion: string
  readonly inRecovery: false
}

export async function captureCleanupDatabaseIdentity(
  client: PoolClient
): Promise<CleanupDatabaseIdentity> {
  const result = await client.query(`
    SELECT
      current_database() AS database_name,
      current_user AS database_user,
      session_user AS session_user,
      host(inet_server_addr()) AS server_address,
      inet_server_port() AS server_port,
      EXTRACT(
        EPOCH FROM pg_postmaster_start_time()
      )::text AS server_started_at,
      current_setting('server_version_num')
        AS server_version_num,
      pg_is_in_recovery() AS in_recovery,
      (
        SELECT oid::text
        FROM pg_database
        WHERE datname = current_database()
      ) AS database_oid,
      (
        SELECT system_identifier::text
        FROM pg_control_system()
      ) AS system_identifier
  `)

  const state = result.rows[0]

  if (
    result.rows.length !== 1 ||
    !state ||
    typeof state.database_name !== 'string' ||
    state.database_name.length === 0 ||
    typeof state.database_user !== 'string' ||
    state.database_user.length === 0 ||
    typeof state.session_user !== 'string' ||
    state.session_user.length === 0 ||
    typeof state.server_address !== 'string' ||
    state.server_address.length === 0 ||
    !Number.isSafeInteger(state.server_port) ||
    state.server_port <= 0 ||
    state.server_port > 65535 ||
    typeof state.database_oid !== 'string' ||
    !/^[0-9]+$/.test(state.database_oid) ||
    BigInt(state.database_oid) <= 0n ||
    typeof state.system_identifier !== 'string' ||
    !/^[0-9]+$/.test(state.system_identifier) ||
    BigInt(state.system_identifier) <= 0n ||
    typeof state.server_started_at !== 'string' ||
    !/^[0-9]+(?:\.[0-9]+)?$/.test(
      state.server_started_at
    ) ||
    typeof state.server_version_num !== 'string' ||
    !/^[0-9]+$/.test(state.server_version_num) ||
    state.in_recovery !== false
  ) {
    throw new Error(
      'Unable to verify the active PostgreSQL database identity.'
    )
  }

  return {
    databaseName: state.database_name,
    databaseOid: state.database_oid,
    systemIdentifier: state.system_identifier,
    databaseUser: state.database_user,
    sessionUser: state.session_user,
    serverAddress: state.server_address,
    serverPort: state.server_port,
    serverStartedAt: state.server_started_at,
    serverVersion: state.server_version_num,
    inRecovery: false
  }
}

/**
 * Compare identities belonging to active connections.
 *
 * A different server instance, database, endpoint,
 * role or server startup must invalidate the comparison.
 */
export function requireMatchingCleanupDatabaseIdentity(
  expected: CleanupDatabaseIdentity,
  actual: CleanupDatabaseIdentity
): void {
  const fields: ReadonlyArray<
    keyof CleanupDatabaseIdentity
  > = [
    'databaseName',
    'databaseOid',
    'systemIdentifier',
    'databaseUser',
    'sessionUser',
    'serverAddress',
    'serverPort',
    'serverStartedAt',
    'serverVersion',
    'inRecovery'
  ]

  for (const field of fields) {
    if (expected[field] !== actual[field]) {
      throw new Error(
        'PostgreSQL database identity mismatch: ' +
        field + '.'
      )
    }
  }

  if (
    expected.inRecovery !== false ||
    actual.inRecovery !== false
  ) {
    throw new Error(
      'Historical cleanup requires a non-recovery PostgreSQL server.'
    )
  }
}