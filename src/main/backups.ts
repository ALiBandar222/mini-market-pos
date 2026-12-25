import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync } from 'node:fs'
import { mkdir, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import 'dotenv/config'
import { app } from 'electron'
import { loadProductionDatabaseConfig } from './databaseConfig'
import { Pool } from 'pg'
import {
  captureCleanupDatabaseIdentity,
  requireMatchingCleanupDatabaseIdentity
} from './dataCleanupDatabaseIdentity'
import type {
  CleanupDatabaseIdentity
} from './dataCleanupDatabaseIdentity'
const execFileAsync = promisify(execFile)

const POSTGRES_BIN = 'C:\\Program Files\\PostgreSQL\\18\\bin'
const PG_DUMP = join(POSTGRES_BIN, 'pg_dump.exe')
const PG_RESTORE = join(POSTGRES_BIN, 'pg_restore.exe')

const BACKUP_FOLDER = join(
  process.env.USERPROFILE || process.cwd(),
  'Documents',
  'MiniMarketPOS-Backups'
)

export interface BackupFile {
  name: string
  size: number
  createdAt: string
}

function getDatabaseConfig() {
  if (app.isPackaged) {
    const config = loadProductionDatabaseConfig()

    if (!config) {
      throw new Error('Production database configuration is missing.')
    }

    return {
      host: config.host,
      port: String(config.port),
      database: config.database,
      user: config.user,
      password: config.password
    }
  }

  return {
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT || '5432',
    database: process.env.DB_NAME || 'mini_market_db',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || ''
  }
}

async function verifyConfiguredBackupConnection(
  expected: CleanupDatabaseIdentity
): Promise<void> {
  const config = getDatabaseConfig()

  if (
    config.database !== expected.databaseName ||
    config.user !== expected.databaseUser ||
    Number(config.port) !== expected.serverPort
  ) {
    throw new Error(
      'Backup configuration does not match the cleanup database identity.'
    )
  }

  const verificationPool = new Pool({
    host: config.host,
    port: Number(config.port),
    database: config.database,
    user: config.user,
    password: config.password,
    max: 1,
    connectionTimeoutMillis: 10000,
    statement_timeout: 10000
  })

  try {
    const verificationClient =
      await verificationPool.connect()

    try {
      const actual =
        await captureCleanupDatabaseIdentity(
          verificationClient
        )

      requireMatchingCleanupDatabaseIdentity(
        expected,
        actual
      )
    } finally {
      verificationClient.release()
    }
  } finally {
    await verificationPool.end()
  }
}

interface ManualBackupMetadata {
  version: 1
  filename: string
  database: string
  host: string
  port: string
  startedAt: string
  completedAt: string
  sizeBytes: number
  sha256: string
  snapshotId?: string
  databaseIdentity?: CleanupDatabaseIdentity
}

async function calculateBackupSha256(
  filepath: string
): Promise<string> {
  const { createHash } = await import('node:crypto')
  const { createReadStream } = await import('node:fs')

  const hash = createHash('sha256')

  for await (const chunk of createReadStream(filepath)) {
    hash.update(chunk)
  }

  return hash.digest('hex')
}

type BackupType = 'Manual' | 'Daily' | 'Safety'

async function createBackup(
  type: BackupType,
  snapshotId?: string,
  databaseIdentity?: CleanupDatabaseIdentity
): Promise<BackupFile> {
  if (
    (snapshotId !== undefined &&
      databaseIdentity === undefined) ||
    (type === 'Safety' &&
      databaseIdentity !== undefined &&
      snapshotId === undefined) ||
    (type === 'Daily' &&
      databaseIdentity !== undefined)
  ) {
    throw new Error(
      'Invalid backup snapshot and database identity combination.'
    )
  }

  if (
    snapshotId !== undefined &&
    (
      type !== 'Safety' ||
      typeof snapshotId !== 'string' ||
      !/^[0-9a-fA-F]+-[0-9a-fA-F]+-[0-9]+$/.test(snapshotId)
    )
  ) {
    throw new Error(
      'Invalid cleanup backup snapshot.'
    )
  }

  if (!existsSync(PG_DUMP)) {
    throw new Error('PostgreSQL backup utility was not found.')
  }

  const config = getDatabaseConfig()

  if (!config.password) {
    throw new Error('Database password is not configured.')
  }

  if (type === 'Manual') {
    if (databaseIdentity !== undefined) {
      throw new Error(
        'Manual backup identity must be captured internally.'
      )
    }

    const identityPool = new Pool({
      host: config.host,
      port: Number(config.port),
      database: config.database,
      user: config.user,
      password: config.password,
      max: 1,
      connectionTimeoutMillis: 10000,
      statement_timeout: 10000
    })

    try {
      const identityClient = await identityPool.connect()

      try {
        databaseIdentity =
          await captureCleanupDatabaseIdentity(
            identityClient
          )
      } finally {
        identityClient.release()
      }
    } finally {
      await identityPool.end()
    }

    await verifyConfiguredBackupConnection(
      databaseIdentity
    )
  }

  await mkdir(BACKUP_FOLDER, { recursive: true })

  const timestamp = new Date().toISOString().replace(/:/g, '-').replace(/\..+/, '')

  const filename = `MiniMarket_${type}_${timestamp}.backup`
  const filepath = join(BACKUP_FOLDER, filename)
  const startedAt = new Date().toISOString()

  const { open } = await import('node:fs/promises')
  const reservation = await open(filepath, 'wx')
  await reservation.close()

  try {
    await execFileAsync(
      PG_DUMP,
      [
        '-h',
        config.host,
        '-p',
        config.port,
        '-U',
        config.user,
        '-d',
        config.database,
        '-F',
        'c',
        '-f',
        filepath,
        '--no-password',
        ...(snapshotId !== undefined
          ? [
              '--lock-wait-timeout=10000',
              '--snapshot=' + snapshotId
            ]
          : [])
      ],
      {
        env: {
          ...process.env,
          PGPASSWORD: config.password,
          ...(databaseIdentity !== undefined
            ? {
                PGHOSTADDR: databaseIdentity.serverAddress
              }
            : {})
        },
        windowsHide: true,
        timeout: 120000
      }
    )

    const fileStats = await stat(filepath)

    if (fileStats.size === 0) {
      throw new Error('Backup file is empty.')
    }

    // Verify the archive before reporting success.
    await verifyBackup(filename)

    if (type === 'Manual') {
      if (!databaseIdentity) {
        throw new Error(
          'Manual backup database identity is unavailable.'
        )
      }

      await verifyConfiguredBackupConnection(
        databaseIdentity
      )
    }

    if (type === 'Manual' || type === 'Safety') {
      const { writeFile } = await import('node:fs/promises')

      const metadata: ManualBackupMetadata = {
        version: 1,
        filename,
        database: config.database,
        host: config.host,
        port: String(config.port),
        startedAt,
        completedAt: new Date().toISOString(),
        sizeBytes: fileStats.size,
        sha256: await calculateBackupSha256(filepath),
        ...(snapshotId !== undefined
          ? { snapshotId }
          : {}),
        ...(databaseIdentity !== undefined
          ? { databaseIdentity }
          : {})
      }

      await writeFile(
        filepath + '.json',
        JSON.stringify(metadata, null, 2),
        {
          encoding: 'utf8',
          flag: 'wx'
        }
      )
    }

    return {
      name: filename,
      size: fileStats.size,
      createdAt: fileStats.mtime.toISOString()
    }
  } catch (error) {
    const { unlink } = await import('node:fs/promises')
    await unlink(filepath).catch(() => undefined)
    throw error
  }
}

export async function createManualBackup(): Promise<BackupFile> {
  return createBackup('Manual')
}

export async function createSafetyBackup(): Promise<BackupFile> {
  return createBackup('Safety')
}

export async function createDailyBackup(): Promise<BackupFile> {
  const backup = await createBackup('Daily')
  await retainDailyBackups()
  return backup
}

async function retainDailyBackups(): Promise<void> {
  await mkdir(BACKUP_FOLDER, { recursive: true })

  const files = await readdir(BACKUP_FOLDER)

  const dailyBackups = await Promise.all(
    files
      .filter((file) => /^MiniMarket_Daily_\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.backup$/.test(file))
      .map(async (name) => ({
        name,
        filepath: join(BACKUP_FOLDER, name),
        createdAt: (await stat(join(BACKUP_FOLDER, name))).mtime.getTime()
      }))
  )

  dailyBackups.sort((a, b) => b.createdAt - a.createdAt)

  const oldBackups = dailyBackups.slice(30)

  const { unlink } = await import('node:fs/promises')

  for (const backup of oldBackups) {
    await unlink(backup.filepath)
  }
}

export async function getBackupHistory(): Promise<BackupFile[]> {
  await mkdir(BACKUP_FOLDER, { recursive: true })

  const files = await readdir(BACKUP_FOLDER)

  const backups = await Promise.all(
    files
      .filter((file) =>
        /^MiniMarket_(?:(?:Manual|Safety|Daily)_)?\d{4}-\d{2}-\d{2}[_T]\d{2}-\d{2}-\d{2}\.backup$/.test(
          file
        )
      )
      .map(async (name) => {
        const filepath = join(BACKUP_FOLDER, name)
        const fileStats = await stat(filepath)

        return {
          name,
          size: fileStats.size,
          createdAt: fileStats.mtime.toISOString()
        }
      })
  )

  return backups.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
}

export async function verifyBackup(filename: string): Promise<boolean> {
  if (
    !/^MiniMarket_(?:(?:Manual|Safety|Daily)_)?\d{4}-\d{2}-\d{2}[_T]\d{2}-\d{2}-\d{2}\.backup$/.test(
      filename
    )
  ) {
    throw new Error('Invalid backup filename.')
  }

  if (!existsSync(PG_RESTORE)) {
    throw new Error('PostgreSQL restore utility was not found.')
  }

  const filepath = join(BACKUP_FOLDER, filename)

  if (!existsSync(filepath)) {
    throw new Error('Backup file not found.')
  }

  const fileStats = await stat(filepath)

  if (fileStats.size === 0) {
    throw new Error('Backup file is empty.')
  }

  try {
    await execFileAsync(PG_RESTORE, ['--list', filepath], {
      windowsHide: true,
      timeout: 30000
    })

    return true
  } catch {
    throw new Error('Backup verification failed. The archive may be corrupted.')
  }
}
export async function restoreTestBackup(filename: string): Promise<void> {
  await verifyBackup(filename)

  // Create a safety backup before replacing the test database.
  await createSafetyBackup()

  const config = getDatabaseConfig()

  if (!config.password) {
    throw new Error('Database password is not configured.')
  }

  const scriptPath = app.isPackaged
    ? join(process.resourcesPath, 'scripts', 'restore-database.ps1')
    : join(app.getAppPath(), 'resources', 'scripts', 'restore-database.ps1')

  if (!existsSync(scriptPath)) {
    throw new Error('Restoration script was not found.')
  }

  const filepath = join(BACKUP_FOLDER, filename)

  await execFileAsync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath,
      '-BackupFile',
      filepath
    ],
    {
      env: {
        ...process.env,
        PGPASSWORD: config.password,
        DB_HOST: config.host,
        DB_PORT: config.port,
        DB_USER: config.user,
        DB_NAME: config.database
      },
      windowsHide: true,
      timeout: 180000
    }
  )
}

/**
 * Stronger backup verification for historical cleanup.
 * Does not restore or modify any database.
 */
export async function verifyBackupForCleanup(
  filename: string,
  expectedType: 'Manual' | 'Safety' = 'Manual'
) {
  if (
    expectedType !== 'Manual' &&
    expectedType !== 'Safety'
  ) {
    throw new Error('Invalid cleanup backup type.')
  }

  if (
    typeof filename !== 'string' ||
    !/^MiniMarket_(Manual|Safety)_\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.backup$/.test(
      filename
    ) ||
    !filename.startsWith(
      `MiniMarket_${expectedType}_`
    )
  ) {
    throw new Error(
      'Select a valid ' +
      expectedType.toLowerCase() +
      ' database backup.'
    )
  }

  const verified = await verifyBackup(filename)

  if (verified !== true) {
    throw new Error('Backup verification failed.')
  }

  const filepath = join(BACKUP_FOLDER, filename)

  const { createHash } = await import('node:crypto')
  const { createReadStream } = await import('node:fs')

  async function calculateHash(): Promise<string> {
    const hash = createHash('sha256')

    for await (const chunk of createReadStream(filepath)) {
      hash.update(chunk)
    }

    return hash.digest('hex')
  }

  const before = await stat(filepath)

  if (!before.isFile() || before.size <= 0) {
    throw new Error('Invalid backup file.')
  }

  const originalHash = await calculateHash()

  // Decode the complete archive without connecting
  // to or restoring a PostgreSQL database.
  await execFileAsync(
    PG_RESTORE,
    ['--file=NUL', filepath],
    {
      windowsHide: true,
      timeout: 300000
    }
  )

  const finalHash = await calculateHash()
  const after = await stat(filepath)

  if (
    originalHash !== finalHash ||
    before.size !== after.size ||
    before.mtimeMs !== after.mtimeMs
  ) {
    throw new Error(
      'Backup changed during verification.'
    )
  }

  return {
    filename,
    sha256: finalHash,
    sizeBytes: after.size,
    createdAt: after.mtime.toISOString(),
    verifiedAt: new Date().toISOString(),
    archiveCatalogVerified: true,
    fullDecodePassed: true
  }
}

const CLEANUP_BACKUP_MAX_AGE_MS = 60 * 60 * 1000

function isValidBackupDatabaseIdentity(
  value: unknown
): value is CleanupDatabaseIdentity {
  if (!value || typeof value !== 'object') {
    return false
  }

  const identity =
    value as Partial<CleanupDatabaseIdentity>

  return (
    typeof identity.databaseName === 'string' &&
    identity.databaseName.length > 0 &&
    typeof identity.databaseOid === 'string' &&
    /^[0-9]+$/.test(identity.databaseOid) &&
    BigInt(identity.databaseOid) > 0n &&
    typeof identity.systemIdentifier === 'string' &&
    /^[0-9]+$/.test(identity.systemIdentifier) &&
    BigInt(identity.systemIdentifier) > 0n &&
    typeof identity.databaseUser === 'string' &&
    identity.databaseUser.length > 0 &&
    typeof identity.sessionUser === 'string' &&
    identity.sessionUser.length > 0 &&
    typeof identity.serverAddress === 'string' &&
    identity.serverAddress.length > 0 &&
    typeof identity.serverPort === 'number' &&
    Number.isSafeInteger(identity.serverPort) &&
    identity.serverPort > 0 &&
    identity.serverPort <= 65535 &&
    typeof identity.serverStartedAt === 'string' &&
    /^[0-9]+(?:\.[0-9]+)?$/.test(
      identity.serverStartedAt
    ) &&
    typeof identity.serverVersion === 'string' &&
    /^[0-9]+$/.test(identity.serverVersion) &&
    identity.inRecovery === false
  )
}

function requireMatchingHistoricalBackupIdentity(
  backup: CleanupDatabaseIdentity,
  active: CleanupDatabaseIdentity
): void {
  if (
    !isValidBackupDatabaseIdentity(backup) ||
    !isValidBackupDatabaseIdentity(active)
  ) {
    throw new Error(
      'Invalid historical backup database identity.'
    )
  }

  // A legitimate server restart must not invalidate
  // an otherwise eligible recent manual backup.
  const persistentFields: ReadonlyArray<
    keyof CleanupDatabaseIdentity
  > = [
    'databaseName',
    'databaseOid',
    'systemIdentifier',
    'databaseUser',
    'sessionUser',
    'serverAddress',
    'serverPort',
    'inRecovery'
  ]

  for (const field of persistentFields) {
    if (backup[field] !== active[field]) {
      throw new Error(
        'Manual backup database identity mismatch: ' +
        field + '.'
      )
    }
  }
}

/**
 * Validate manual backup provenance and archive contents.
 * Does not modify or restore any database.
 */
export async function validateCleanupBackup(
  filename: string
) {
  if (
    typeof filename !== 'string' ||
    !/^MiniMarket_Manual_\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.backup$/.test(
      filename
    )
  ) {
    throw new Error(
      'Select a valid manual backup.'
    )
  }

  const filepath = join(BACKUP_FOLDER, filename)
  const metadataPath = filepath + '.json'

  const { readFile } = await import('node:fs/promises')

  let metadata: ManualBackupMetadata

  try {
    metadata = JSON.parse(
      await readFile(metadataPath, 'utf8')
    )
  } catch {
    throw new Error(
      'Backup provenance is unavailable. Create a new manual backup.'
    )
  }

  if (
    !metadata ||
    metadata.version !== 1 ||
    metadata.filename !== filename ||
    typeof metadata.database !== 'string' ||
    typeof metadata.host !== 'string' ||
    typeof metadata.port !== 'string' ||
    typeof metadata.startedAt !== 'string' ||
    typeof metadata.completedAt !== 'string' ||
    !Number.isSafeInteger(metadata.sizeBytes) ||
    metadata.sizeBytes <= 0 ||
    typeof metadata.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(metadata.sha256)
  ) {
    throw new Error(
      'Invalid backup provenance metadata.'
    )
  }

  const config = getDatabaseConfig()

  if (
    metadata.database !== config.database ||
    metadata.host !== config.host ||
    metadata.port !== String(config.port)
  ) {
    throw new Error(
      'Selected backup belongs to a different database configuration.'
    )
  }

  if (
    !isValidBackupDatabaseIdentity(
      metadata.databaseIdentity
    )
  ) {
    throw new Error(
      'Backup database identity is unavailable or invalid. Create a new manual backup.'
    )
  }

  const databaseIdentity = metadata.databaseIdentity

  if (
    databaseIdentity.databaseName !== metadata.database ||
    databaseIdentity.databaseUser !== config.user ||
    databaseIdentity.sessionUser !== config.user ||
    databaseIdentity.serverPort !== Number(metadata.port) ||
    metadata.snapshotId !== undefined
  ) {
    throw new Error(
      'Manual backup identity does not match its provenance metadata.'
    )
  }

  const startedAt = Date.parse(metadata.startedAt)
  const completedAt = Date.parse(metadata.completedAt)

  function requireFreshBackup(): void {
    const now = Date.now()

    if (
      !Number.isFinite(startedAt) ||
      !Number.isFinite(completedAt) ||
      startedAt > completedAt ||
      completedAt > now
    ) {
      throw new Error(
        'Invalid backup timestamps.'
      )
    }

    if (
      now - startedAt >
      CLEANUP_BACKUP_MAX_AGE_MS
    ) {
      throw new Error(
        'Backup is older than one hour. Create a new manual backup.'
      )
    }
  }

  requireFreshBackup()

  const verified = await verifyBackupForCleanup(
    filename
  )

  if (
    verified.sha256 !== metadata.sha256 ||
    verified.sizeBytes !== metadata.sizeBytes
  ) {
    throw new Error(
      'Backup contents do not match the original metadata.'
    )
  }

  requireFreshBackup()

  return {
    ...verified,
    database: metadata.database,
    host: metadata.host,
    port: metadata.port,
    backupStartedAt: metadata.startedAt,
    backupCompletedAt: metadata.completedAt,
    databaseIdentity,
    identityMetadataVerified: true,
    provenanceVerified: true,
    freshnessVerified: true
  }
}

/**
 * Validate a manual backup against the actual
 * database connection used by the cleanup engine.
 */
export async function validateCleanupBackupForDatabase(
  client: import('pg').PoolClient,
  filename: string
) {
  const backup = await validateCleanupBackup(filename)

  const result = await client.query(`
    SELECT
      current_database() AS database_name,
      current_user AS database_user,
      inet_server_addr()::text AS server_address,
      inet_server_port() AS server_port,
      current_setting('transaction_read_only')
        AS transaction_read_only
  `)

  const state = result.rows[0]
  const config = getDatabaseConfig()

  if (
    result.rows.length !== 1 ||
    !state ||
    state.database_name !== backup.database ||
    state.database_name !== config.database ||
    state.database_user !== config.user ||
    Number(state.server_port) !== Number(backup.port) ||
    state.transaction_read_only !== 'off'
  ) {
    throw new Error(
      'Backup does not match the active cleanup database connection.'
    )
  }

  const activeIdentity =
    await captureCleanupDatabaseIdentity(client)

  requireMatchingHistoricalBackupIdentity(
    backup.databaseIdentity,
    activeIdentity
  )

  return {
    ...backup,
    databaseUser: state.database_user,
    serverAddress: state.server_address,
    serverPort: Number(state.server_port),
    connectedDatabaseVerified: true,
    historicalDatabaseIdentityVerified: true
  }
}

/**
 * Create and fully verify an additional cleanup
 * recovery backup.
 *
 * The caller must hold the cleanup transaction locks.
 */
export async function createVerifiedCleanupSafetyBackup(
  client: import('pg').PoolClient
) {
  async function requireCleanupLocks(): Promise<void> {
    const result = await client.query(`
      SELECT
        current_database() AS database_name,
        current_user AS database_user,
        inet_server_port() AS server_port,
        current_setting('transaction_read_only')
          AS transaction_read_only,
        (
          SELECT COUNT(*)::integer
          FROM pg_tables
          WHERE schemaname = 'public'
        ) AS total_tables,
        (
          SELECT COUNT(DISTINCT c.oid)::integer
          FROM pg_locks l
          JOIN pg_class c
            ON c.oid = l.relation
          JOIN pg_namespace n
            ON n.oid = c.relnamespace
          WHERE l.pid = pg_backend_pid()
            AND l.granted
            AND l.mode = 'ShareRowExclusiveLock'
            AND n.nspname = 'public'
            AND c.relkind IN ('r', 'p')
        ) AS locked_tables
    `)

    const state = result.rows[0]
    const config = getDatabaseConfig()

    if (
      result.rows.length !== 1 ||
      !state ||
      state.database_name !== config.database ||
      state.database_user !== config.user ||
      Number(state.server_port) !== Number(config.port) ||
      state.transaction_read_only !== 'off' ||
      !Number.isSafeInteger(state.total_tables) ||
      state.total_tables <= 0 ||
      state.locked_tables !== state.total_tables
    ) {
      throw new Error(
        'Cleanup safety backup requires all application tables to be locked on the active database.'
      )
    }
  }

  await requireCleanupLocks()

  const databaseIdentity =
    await captureCleanupDatabaseIdentity(client)

  await verifyConfiguredBackupConnection(
    databaseIdentity
  )

  const snapshotResult = await client.query(`
    SELECT pg_export_snapshot() AS snapshot_id
  `)

  const snapshotId =
    snapshotResult.rows[0]?.snapshot_id

  if (
    snapshotResult.rows.length !== 1 ||
    typeof snapshotId !== 'string' ||
    !/^[0-9a-fA-F]+-[0-9a-fA-F]+-[0-9]+$/.test(snapshotId)
  ) {
    throw new Error(
      'Unable to export the cleanup transaction snapshot.'
    )
  }

  const backup = await createBackup(
    'Safety',
    snapshotId,
    databaseIdentity
  )

  const verified = await verifyBackupForCleanup(
    backup.name,
    'Safety'
  )

  const { readFile } = await import('node:fs/promises')

  const metadata: ManualBackupMetadata = JSON.parse(
    await readFile(
      join(BACKUP_FOLDER, backup.name + '.json'),
      'utf8'
    )
  )

  const config = getDatabaseConfig()

  if (
    !metadata ||
    metadata.version !== 1 ||
    metadata.filename !== backup.name ||
    metadata.database !== config.database ||
    metadata.host !== config.host ||
    metadata.port !== String(config.port) ||
    metadata.sha256 !== verified.sha256 ||
    metadata.sizeBytes !== verified.sizeBytes ||
    metadata.snapshotId !== snapshotId ||
    !metadata.databaseIdentity ||
    backup.size !== verified.sizeBytes
  ) {
    throw new Error(
      'Cleanup safety backup provenance verification failed.'
    )
  }

  requireMatchingCleanupDatabaseIdentity(
    databaseIdentity,
    metadata.databaseIdentity
  )

  const finalIdentity =
    await captureCleanupDatabaseIdentity(client)

  requireMatchingCleanupDatabaseIdentity(
    databaseIdentity,
    finalIdentity
  )

  await verifyConfiguredBackupConnection(
    databaseIdentity
  )

  await requireCleanupLocks()

  return {
    ...verified,
    database: metadata.database,
    host: metadata.host,
    port: metadata.port,
    backupStartedAt: metadata.startedAt,
    backupCompletedAt: metadata.completedAt,
    safetyBackupVerified: true,
    cleanupLocksVerified: true,
    snapshotId,
    snapshotBindingVerified: true,
    databaseIdentity,
    databaseIdentityVerified: true
  }
}
