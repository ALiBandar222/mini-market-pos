import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync } from 'node:fs'
import { mkdir, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import 'dotenv/config'
import { app } from 'electron'
import { loadProductionDatabaseConfig } from './databaseConfig'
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

type BackupType = 'Manual' | 'Daily' | 'Safety'

async function createBackup(type: BackupType): Promise<BackupFile> {
  if (!existsSync(PG_DUMP)) {
    throw new Error('PostgreSQL backup utility was not found.')
  }

  const config = getDatabaseConfig()

  if (!config.password) {
    throw new Error('Database password is not configured.')
  }

  await mkdir(BACKUP_FOLDER, { recursive: true })

  const timestamp = new Date().toISOString().replace(/:/g, '-').replace(/\..+/, '')

  const filename = `MiniMarket_${type}_${timestamp}.backup`
  const filepath = join(BACKUP_FOLDER, filename)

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
        '--no-password'
      ],
      {
        env: {
          ...process.env,
          PGPASSWORD: config.password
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
