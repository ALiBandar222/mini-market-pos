import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface DatabaseConfig {
  host: string
  port: number
  database: string
  user: string
  password: string
}

interface StoredDatabaseConfig {
  host: string
  port: number
  database: string
  user: string
  encryptedPassword: string
}

function getConfigPath(): string {
  return join(app.getPath('appData'), 'MiniMarketPOS', 'config', 'database.json')
}

export function saveProductionDatabaseConfig(config: DatabaseConfig): void {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Secure password encryption is unavailable.')
  }

  if (!config.host.trim() || !config.database.trim() || !config.user.trim() || !config.password) {
    throw new Error('Database configuration is incomplete.')
  }

  if (!Number.isInteger(config.port) || config.port <= 0 || config.port > 65535) {
    throw new Error('Invalid PostgreSQL port.')
  }

  const filepath = getConfigPath()

  mkdirSync(join(filepath, '..'), { recursive: true })

  const stored: StoredDatabaseConfig = {
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    encryptedPassword: safeStorage.encryptString(config.password).toString('base64')
  }

  writeFileSync(filepath, JSON.stringify(stored, null, 2), {
    encoding: 'utf8',
    mode: 0o600
  })
}

export function loadProductionDatabaseConfig(): DatabaseConfig | null {
  const filepath = getConfigPath()

  if (!existsSync(filepath)) {
    return null
  }

  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Secure password decryption is unavailable.')
  }

  const stored = JSON.parse(readFileSync(filepath, 'utf8')) as StoredDatabaseConfig

  if (!stored.host || !stored.database || !stored.user || !stored.encryptedPassword) {
    throw new Error('Production database configuration is invalid.')
  }

  return {
    host: stored.host,
    port: stored.port,
    database: stored.database,
    user: stored.user,
    password: safeStorage.decryptString(Buffer.from(stored.encryptedPassword, 'base64'))
  }
}
export function hasProductionDatabaseConfig(): boolean {
  return existsSync(getConfigPath())
}
