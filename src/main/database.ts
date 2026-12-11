import { Pool, type PoolConfig } from 'pg'
import 'dotenv/config'

export let pool: Pool

export function initializeDatabasePool(config?: PoolConfig): void {
  if (pool) {
    throw new Error('Database connection pool is already initialized.')
  }

  pool = new Pool({
    host: config?.host || process.env.DB_HOST || 'localhost',
    port: config?.port || Number(process.env.DB_PORT || 5432),
    database: config?.database || process.env.DB_NAME || 'mini_market_db',
    user: config?.user || process.env.DB_USER || 'postgres',
    password: config?.password ?? process.env.DB_PASSWORD,
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    ...config
  })
}

export async function testDatabaseConnection(): Promise<boolean> {
  if (!pool) {
    throw new Error('Database connection pool has not been initialized.')
  }

const result = await pool.query(
  'SELECT NOW() AS current_time, current_database() AS database_name'
)

console.log(
  'PostgreSQL connected successfully:',
  result.rows[0].current_time
)

console.log('ACTIVE DATABASE:', result.rows[0].database_name)
  console.log('PostgreSQL connected successfully:', result.rows[0].current_time)

  return true
}

export async function closeDatabasePool(): Promise<void> {
  if (pool) {
    const currentPool = pool
    pool = undefined as unknown as Pool
    await currentPool.end()
  }
}
export async function testDatabaseConfig(config: PoolConfig): Promise<void> {
  const testPool = new Pool({
    ...config,
    max: 1,
    connectionTimeoutMillis: 5000
  })

  try {
    await testPool.query('SELECT NOW()')
  } finally {
    await testPool.end()
  }
}
