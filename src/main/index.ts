import { pool as cleanupPool } from './database'

import { isCleanupDatabaseAllowed } from './dataCleanupContext'
import { previewAdministratorCleanup } from './dataCleanupAdministratorPreview'

import {
  executeAdministratorCleanupRollbackTest,
  executeAdministratorCleanupCommitTest,
  executeAdministratorCleanupProductionCommit
} from './dataCleanupAdministratorExecution'
import {
  requireProductionCleanupEnabled,
  isProductionCleanupEnabled
} from './dataCleanupAuthorization'
import type { AdministratorCleanupRequest } from './dataCleanupAdministratorAuthorization'

import {
  getExpenses,
  addExpense,
  updateExpense,
  voidExpense,
  getExpenseAuditHistory
} from './expenses'

import { app, shell, BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { join } from 'path'
import { writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { existsSync, unlink } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { getDashboardData } from './dashboard'
import { getFinancialReport, getProfitLossReport } from './reports'
import {
  openCashDrawer,
  getCurrentCashDrawer,
  getManualCashMovementsByDate,
  getDetailedCashMovementsByDate,
  recordCashMovement,
  closeCashDrawer,
  getCashDrawerSessionsByDate,
  updateCashDrawerSession
} from './cashDrawer'
import {
  completeSale,
  getSalesHistory,
  getSaleDetails,
  getCashierSalesSummary,
  voidSale,
  correctSale,
  recordCustomerDebtPayment,
  correctCustomerDebtPayment
} from './sales'
import {
  getCustomers,
  createCustomer,
  getCustomerDetails,
  getCustomerReceipts,
  getCustomerPayments,
  getCustomerDebtPaymentAudit
} from './customers'
import {
  getOpenReceipts,
  createOpenReceipt,
  updateOpenReceipt,
  deleteOpenReceipt,
  type OpenReceiptItem
} from './openReceipts'
import { hasAdmin, createInitialAdmin, loginAdmin, loginCashier } from './auth'
import {
  createSession,
  getSession,
  clearSession,
  clearSessionsForUser,
  requireRole
} from './session'
import {
  getCashiers,
  getActiveCashierOptions,
  addCashier,
  updateCashier,
  toggleCashier
} from './cashiers'
import {
  getInventory,
  getInventoryExpiryAlerts,
  addStock,
  removeStock,
  adjustStock,
  getInventoryDisplay,
  getStockHistory,
  getStockHistoryForDate
} from './inventory'
import { getStoreSettings, updateExchangeRate } from './settings'
import { getCategories, addCategory, updateCategory, toggleCategory } from './categories'
import {
  getProducts,
  addProduct,
  updateProduct,
  toggleProduct,
  getExchangeRate,
  searchCheckoutProducts,
  getCheckoutProductsByIds,
  getAdminProducts,
  getQuickCheckoutProducts,
  getProductHistory
} from './products'

import { initializeDatabase } from './schema'
import {
  createManualBackup,
  createDailyBackup,
  getBackupHistory,
  verifyBackup,
  restoreTestBackup
} from './backups'
import { createInterface } from 'node:readline'
import 'dotenv/config'
import {
  initializeDatabasePool,
  testDatabaseConnection,
  testDatabaseConfig,
  closeDatabasePool
} from './database'
import {
  loadProductionDatabaseConfig,
  hasProductionDatabaseConfig,
  saveProductionDatabaseConfig
} from './databaseConfig'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { describeProductWriteError, recordExistingProductPurchase } from './productPurchasing'
import {
  getProductBatches,
  getBatchAuditHistory,
  getInventoryReconciliationHistory,
  correctBatchCost,
  correctBatchDetails,
  correctBatchExpiryDates,
  addStockToExistingBatch,
  addProductStockManually,
  previewStockReconciliation,
  applyStockReconciliation
} from './productBatchManagement'

import { createSupplierReturn, getSupplierReturns, correctSupplierReturn } from './supplierReturns'

import {
  getOffers,
  getOfferDetails,
  createOffer,
  updateOffer,
  toggleOffer,
  getActiveCheckoutOffers,
  type OfferWriteInput
} from './offers'
function createWindow(): void {
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width: 900,
    height: 670,
    show: false,
    autoHideMenuBar: true,
    icon,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })
  const windowId = mainWindow.webContents.id

  mainWindow.on('ready-to-show', () => {
    mainWindow.maximize()
    mainWindow.show()
  })

  mainWindow.on('closed', () => {
    clearSession(windowId)
  })
  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

let customerDisplayProcess: ReturnType<typeof spawn> | null = null

let customerDisplayPending: ((response: CustomerDisplayResponse) => void) | null = null

let customerDisplayQueue: Promise<void> = Promise.resolve()

type CustomerDisplayCommand =
  { command: 'welcome' } | { command: 'total'; totalLbp: number } | { command: 'thank-you' }

type CustomerDisplayResponse = {
  success: boolean
  command?: string
  message?: string
  error?: string
}

function startCustomerDisplayHelper(): Promise<void> {
  if (customerDisplayProcess && !customerDisplayProcess.killed) {
    return Promise.resolve()
  }

  return new Promise((resolve, reject) => {
    const helperDirectory = app.isPackaged
      ? join(process.resourcesPath, 'customer-display')
      : join(app.getAppPath(), 'resources', 'customer-display')

    const helperPath = join(helperDirectory, 'CustomerDisplayHelper.exe')

    if (!existsSync(helperPath)) {
      reject(new Error(`Customer display helper not found: ${helperPath}`))
      return
    }

    const child = spawn(helperPath, ['serve'], {
      windowsHide: true,
      shell: false,
      cwd: helperDirectory,
      stdio: ['pipe', 'pipe', 'pipe']
    })

    customerDisplayProcess = child

    const lines = createInterface({
      input: child.stdout
    })

    lines.on('line', (line) => {
      try {
        const response = JSON.parse(line) as CustomerDisplayResponse

        if (customerDisplayPending) {
          const resolveResponse = customerDisplayPending
          customerDisplayPending = null
          resolveResponse(response)
        }
      } catch {
        console.error('[Customer Display] Invalid helper response:', line)
      }
    })

    child.stderr.on('data', (data: Buffer) => {
      console.log('[Customer Display]', data.toString().trim())
    })

    child.once('spawn', () => {
      resolve()
    })

    child.once('error', (error) => {
      customerDisplayProcess = null
      reject(error)
    })

    child.once('close', (code) => {
      customerDisplayProcess = null
      lines.close()

      if (customerDisplayPending) {
        const resolveResponse = customerDisplayPending
        customerDisplayPending = null

        resolveResponse({
          success: false,
          error: `Customer display helper exited with code ${code}`
        })
      }

      console.warn('[Customer Display] Helper stopped:', code)
    })
  })
}

function runCustomerDisplayCommand(
  command: CustomerDisplayCommand
): Promise<CustomerDisplayResponse> {
  const execute = async (): Promise<CustomerDisplayResponse> => {
    try {
      await startCustomerDisplayHelper()

      const child = customerDisplayProcess

      if (!child || !child.stdin || !child.stdin.writable) {
        throw new Error('Customer display helper is not available.')
      }

      return await new Promise((resolve) => {
        customerDisplayPending = resolve

        const json = JSON.stringify(command) + '\n'

        const stdin = child.stdin

        if (!stdin || !stdin.writable) {
          customerDisplayPending = null

          resolve({
            success: false,
            error: 'Customer display input stream is unavailable.'
          })

          return
        }

        stdin.write(json, (error) => {
          if (error && customerDisplayPending) {
            customerDisplayPending = null

            resolve({
              success: false,
              error: error.message
            })
          }
        })
      })
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }

  const result = customerDisplayQueue.then(execute, execute)

  customerDisplayQueue = result.then(
    () => undefined,
    () => undefined
  )

  return result
}

async function stopCustomerDisplayHelper(): Promise<void> {
  const child = customerDisplayProcess

  if (!child || child.killed) {
    customerDisplayProcess = null
    return
  }

  console.log('[Customer Display] Stopping persistent helper...')

  if (!child.stdin || !child.stdin.writable) {
    child.kill()
    customerDisplayProcess = null
    return
  }

  const closePromise = new Promise<void>((resolve) => {
    child.once('close', () => resolve())
  })

  try {
    await customerDisplayQueue

    child.stdin.end(JSON.stringify({ command: 'shutdown' }) + '\n')

    await Promise.race([
      closePromise,
      new Promise<void>((resolve) => {
        setTimeout(() => {
          console.warn('[Customer Display] Shutdown timeout. Terminating helper.')

          child.kill()
          resolve()
        }, 3000)
      })
    ])

    console.log('[Customer Display] Helper stopped.')
  } catch (error) {
    console.error('[Customer Display] Shutdown failed:', error)
    child.kill()
  } finally {
    if (customerDisplayProcess === child) {
      customerDisplayProcess = null
    }
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(async () => {
  const isBackupMode = process.argv.includes('--backup-mode')
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.electron')

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // Check production database configuration
  ipcMain.handle('database:check-config', () => {
    if (!app.isPackaged) {
      return true
    }

    return hasProductionDatabaseConfig()
  })

  // Test entered database configuration
  ipcMain.handle(
    'database:test-config',
    async (
      _,
      config: {
        host: string
        port: number
        database: string
        user: string
        password: string
      }
    ) => {
      try {
        await testDatabaseConfig(config)

        return {
          success: true,
          message: 'PostgreSQL connection successful.'
        }
      } catch (error) {
        console.error('Database configuration test failed:', error)

        return {
          success: false,
          message: 'Could not connect. Check your database settings.'
        }
      }
    }
  )

  // Save production database configuration
  ipcMain.handle(
    'database:save-config',
    async (
      _,
      config: {
        host: string
        port: number
        database: string
        user: string
        password: string
      }
    ) => {
      try {
        if (!app.isPackaged) {
          return {
            success: false,
            message: 'Production setup is only available in the installed application.'
          }
        }

        if (hasProductionDatabaseConfig()) {
          return {
            success: false,
            message: 'Database configuration already exists.'
          }
        }

        await testDatabaseConfig(config)
        saveProductionDatabaseConfig(config)

        app.relaunch()
        app.exit(0)

        return {
          success: true,
          message: 'Configuration saved successfully.'
        }
      } catch (error) {
        console.error('Database configuration save failed:', error)

        return {
          success: false,
          message: error instanceof Error ? error.message : 'Could not save database configuration.'
        }
      }
    }
  )

  // Open first-time database setup when production config is missing.
  if (app.isPackaged && !hasProductionDatabaseConfig()) {
    if (isBackupMode) {
      console.error('Production database configuration is missing.')
      app.exit(1)
      return
    }

    console.log('Production database setup is required.')

    createWindow()
    return
  }

  // PostgreSQL connection test
  ipcMain.handle('database:test', async () => {
    try {
      await testDatabaseConnection()
      return { success: true, message: 'PostgreSQL connected successfully!' }
    } catch (error) {
      console.error('Database connection failed:', error)
      return { success: false, message: 'Could not connect to PostgreSQL.' }
    }
  })

  // Initialize PostgreSQL connection
  try {
    if (app.isPackaged) {
      const productionConfig = loadProductionDatabaseConfig()

      if (!productionConfig) {
        throw new Error('Production database configuration is missing.')
      }

      initializeDatabasePool(productionConfig)
    } else {
      initializeDatabasePool()
    }

    await testDatabaseConnection()
    console.log('Database connection verified successfully.')
  } catch (error) {
    console.error('Database startup failed:', error)
    app.quit()
    return
  }

  // Background daily backup mode
  if (isBackupMode) {
    try {
      console.log('Starting scheduled daily backup...')

      const backup = await createDailyBackup()

      console.log('Daily backup completed:', backup.name)

      await closeDatabasePool()
      app.exit(0)
      return
    } catch (error) {
      console.error('Scheduled daily backup failed:', error)

      await closeDatabasePool().catch(() => undefined)

      app.exit(1)
      return
    }
  }

  // Initialize database tables
  try {
    await initializeDatabase()
    console.log('Database tables initialized successfully.')
  } catch (error) {
    console.error('Database initialization failed:', error)

    app.quit()
    return
  }

  // Check whether an Admin account exists
  ipcMain.handle('auth:has-admin', async () => {
    return await hasAdmin()
  })

  // Create the initial Admin account
  ipcMain.handle(
    'auth:create-initial-admin',
    async (_, fullName: string, username: string, password: string) => {
      return await createInitialAdmin(fullName, username, password)
    }
  )
  //Admin login handler
  ipcMain.handle('auth:login-admin', async (event, username: string, password: string) => {
    const result = await loginAdmin(username, password)

    if (result.success && result.user) {
      createSession(event.sender.id, {
        userId: result.user.id,
        fullName: result.user.fullName,
        username: result.user.username,
        role: 'admin'
      })
    }

    return result
  })
  // Cashier login
  ipcMain.handle(
    'auth:login-cashier',
    async (event: IpcMainInvokeEvent, username: string, pin: string) => {
      const result = await loginCashier(username, pin)

      if (result.success && result.user) {
        createSession(event.sender.id, {
          userId: result.user.id,
          fullName: result.user.fullName,
          username: result.user.username,
          role: 'cashier'
        })
      }

      return result
    }
  )

  // Logout handler
  ipcMain.handle('auth:logout', async (event) => {
    clearSession(event.sender.id)

    // Return customer display to welcome message.
    // Keep the persistent helper running.
    try {
      const result = await runCustomerDisplayCommand({
        command: 'welcome'
      })

      if (!result.success) {
        console.warn('[Customer Display] Logout welcome failed:', result.error)
      }
    } catch (error) {
      console.warn('[Customer Display] Logout display error:', error)
    }

    return {
      success: true,
      message: 'Logged out successfully.'
    }
  })

  ipcMain.handle('auth:get-session', async (event) => {
    return getSession(event.sender.id) || null
  })

  // Get all categories
  ipcMain.handle('categories:get-all', async (event) => {
    requireRole(event.sender.id, 'admin')
    return await getCategories()
  })

  // Add category
  ipcMain.handle(
    'categories:add',
    async (event: IpcMainInvokeEvent, name: string, description: string) => {
      requireRole(event.sender.id, 'admin')
      try {
        await addCategory(name, description)
        return { success: true, message: 'Category added successfully.' }
      } catch (error) {
        console.error(error)
        return {
          success: false,
          message: 'Could not add category. Check whether the name already exists.'
        }
      }
    }
  )

  // Update category
  ipcMain.handle(
    'categories:update',
    async (event: IpcMainInvokeEvent, id: string, name: string, description: string) => {
      requireRole(event.sender.id, 'admin')
      try {
        await updateCategory(id, name, description)
        return { success: true, message: 'Category updated successfully.' }
      } catch (error) {
        console.error(error)
        return { success: false, message: 'Could not update category.' }
      }
    }
  )

  // Activate or deactivate category
  ipcMain.handle('categories:toggle', async (event: IpcMainInvokeEvent, id: string) => {
    requireRole(event.sender.id, 'admin')
    try {
      await toggleCategory(id)
      return { success: true, message: 'Category status updated.' }
    } catch (error) {
      console.error(error)
      return { success: false, message: 'Could not update category status.' }
    }
  })

  // Get all products
  ipcMain.handle('products:get-all', async (event: IpcMainInvokeEvent) => {
    requireRole(event.sender.id, 'admin')
    return await getProducts()
  })

  ipcMain.handle(
    'products:get-admin-list',
    async (event, search: string, display: 'recent' | 'deactivated' | 'quick') => {
      requireRole(event.sender.id, 'admin')

      return await getAdminProducts(search || '', display || 'recent')
    }
  )

  ipcMain.handle('products:get-history', async (event: IpcMainInvokeEvent, productId: string) => {
    requireRole(event.sender.id, 'admin')
    return await getProductHistory(productId)
  })

  // Add product
  ipcMain.handle('products:add', async (event: IpcMainInvokeEvent, data) => {
    const admin = requireRole(event.sender.id, 'admin')

    try {
      await addProduct(admin.userId, data)
      return { success: true, message: 'Product added successfully.' }
    } catch (error) {
      console.error(error)
      return {
        success: false,
        message: describeProductWriteError(error)
      }
    }
  })

  // Update product
  ipcMain.handle('products:update', async (event: IpcMainInvokeEvent, id, data) => {
    const admin = requireRole(event.sender.id, 'admin')

    try {
      await updateProduct(admin.userId, id, data)
      return { success: true, message: 'Product updated successfully.' }
    } catch (error) {
      console.error(error)
      return { success: false, message: describeProductWriteError(error) }
    }
  })

  // Record an additional supplier purchase for an existing product.
  ipcMain.handle('products:record-purchase', async (event: IpcMainInvokeEvent, id, purchase) => {
    const admin = requireRole(event.sender.id, 'admin')
    try {
      await recordExistingProductPurchase(admin.userId, id, purchase)
      return {
        success: true,
        message: 'New purchase recorded and FIFO batch created successfully.'
      }
    } catch (error) {
      console.error('Existing product purchase error:', error)
      return { success: false, message: describeProductWriteError(error) }
    }
  })

  // Add manually valued stock as a new FIFO batch.
  ipcMain.handle('products:add-manual-stock', async (event: IpcMainInvokeEvent, id, data) => {
    const admin = requireRole(event.sender.id, 'admin')

    try {
      await addProductStockManually(admin.userId, id, data)

      return {
        success: true,
        message: 'Manual stock added and new FIFO batch created successfully.'
      }
    } catch (error) {
      console.error('Manual product stock addition error:', error)

      return {
        success: false,
        message: error instanceof Error ? error.message : 'Could not add manual stock.'
      }
    }
  })

  // Activate or deactivate product
  ipcMain.handle('products:toggle', async (event: IpcMainInvokeEvent, id: string) => {
    requireRole(event.sender.id, 'admin')

    try {
      await toggleProduct(id)
      return { success: true, message: 'Product status updated.' }
    } catch (error) {
      console.error(error)
      return { success: false, message: 'Could not update product status.' }
    }
  })

  ipcMain.handle('products:get-exchange-rate', async (event: IpcMainInvokeEvent) => {
    requireRole(event.sender.id, 'admin')
    return await getExchangeRate()
  })

  // Get Dashboard statistics
  ipcMain.handle('dashboard:get-data', async (event: IpcMainInvokeEvent) => {
    requireRole(event.sender.id, 'admin')
    return await getDashboardData()
  })

  // Retrieve store settings
  ipcMain.handle('settings:get', async (event: IpcMainInvokeEvent) => {
    requireRole(event.sender.id, 'admin')
    return await getStoreSettings()
  })

  // Historical data cleanup - isolated rollback testing.
  // Production execution is not enabled.

  let cleanupOperationRunning = false

  async function getCleanupDatabaseName(): Promise<string> {
    if (!cleanupPool) {
      throw new Error('Database connection is not initialized.')
    }

    const result = await cleanupPool.query('SELECT current_database() AS database_name')

    const databaseName = result.rows[0]?.database_name

    if (result.rows.length !== 1 || typeof databaseName !== 'string') {
      throw new Error('Unable to identify cleanup database.')
    }

    return databaseName
  }
  ipcMain.handle('cleanup:get-status', async (event: IpcMainInvokeEvent) => {
    requireRole(event.sender.id, 'admin')

    const databaseName = await getCleanupDatabaseName()

    const testMode = !app.isPackaged && isCleanupDatabaseAllowed(databaseName)

    const productionDatabase = databaseName === 'mini_market_db'

    const rollbackAvailable = testMode || productionDatabase

    const productionEnabled = productionDatabase && isProductionCleanupEnabled()

    const commitTestAvailable = !app.isPackaged && databaseName === 'mini_market_archive_fresh_test'

    return {
      databaseName,
      available: rollbackAvailable,
      previewAvailable: rollbackAvailable,
      executionAvailable: rollbackAvailable,
      productionEnabled,
      testMode,
      rollbackOnly: !productionEnabled && !commitTestAvailable,
      commitTestAvailable,
      busy: cleanupOperationRunning
    }
  })
  // Retrieve historical cleanup execution records.
  // Read-only and administrator-only.
  ipcMain.handle('cleanup:get-history', async (event: IpcMainInvokeEvent) => {
    requireRole(event.sender.id, 'admin')

    if (!cleanupPool) {
      throw new Error('Database connection is not initialized.')
    }

    const result = await cleanupPool.query(`
      SELECT
        current_database() AS database_name,
        id::text AS id,
        cutoff_date::text AS cutoff_date,
        cutoff_at,
        timezone_name,
        executed_by::text AS executed_by,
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
        database_size_before_bytes::text
          AS database_size_before_bytes,
        database_size_after_bytes::text
          AS database_size_after_bytes,
        started_at,
        completed_at,
        error_message
      FROM data_cleanup_runs
      ORDER BY started_at DESC, id DESC
      LIMIT 3
    `)

    return {
      databaseName: result.rows[0]?.database_name ?? (await getCleanupDatabaseName()),
      totalReturned: result.rows.length,
      records: result.rows
    }
  })

  ipcMain.handle('cleanup:preview', async (event: IpcMainInvokeEvent, cutoffDate: string) => {
    requireRole(event.sender.id, 'admin')

    if (cleanupOperationRunning) {
      throw new Error('Another cleanup operation is already running.')
    }

    cleanupOperationRunning = true

    try {
      const databaseName = await getCleanupDatabaseName()

      const testMode = !app.isPackaged && isCleanupDatabaseAllowed(databaseName)

      const productionDatabase = databaseName === 'mini_market_db'

      if (!testMode && !productionDatabase) {
        throw new Error('Historical cleanup preview is not enabled for this database.')
      }

      if (typeof cutoffDate !== 'string') {
        throw new Error('Invalid cleanup cutoff date.')
      }

      const preview = await previewAdministratorCleanup(event.sender.id, cutoffDate)

      return {
        ...preview,
        testMode: true,
        rollbackOnly: true,
        executionAvailable: preview.previewId !== null && preview.totals.hasEligibleRecords
      }
    } finally {
      cleanupOperationRunning = false
    }
  })

  ipcMain.handle(
    'cleanup:execute',
    async (event: IpcMainInvokeEvent, request: AdministratorCleanupRequest) => {
      requireRole(event.sender.id, 'admin')

      if (cleanupOperationRunning) {
        throw new Error('Another cleanup operation is already running.')
      }

      cleanupOperationRunning = true

      try {
        const databaseName = await getCleanupDatabaseName()

        const productionDatabase = databaseName === 'mini_market_db'

        const allowedTestDatabase = !app.isPackaged && isCleanupDatabaseAllowed(databaseName)

        if (!productionDatabase && !allowedTestDatabase) {
          throw new Error('Historical cleanup execution is not enabled for this database.')
        }

        if (!request || typeof request !== 'object') {
          throw new Error('Invalid cleanup request.')
        }

        const result = await executeAdministratorCleanupRollbackTest(event.sender.id, {
          cutoffDate: request.cutoffDate,
          previewId: request.previewId,
          manualBackupFilename: request.manualBackupFilename,
          reportExportsConfirmed: request.reportExportsConfirmed === true,
          deletionConfirmed: request.deletionConfirmed === true
        })

        if (result.rollbackCompleted !== true || result.commitCompleted !== false) {
          throw new Error('Unexpected cleanup transaction outcome.')
        }

        return {
          success: true,
          testMode: true,
          rollbackCompleted: true,
          commitCompleted: false,
          databaseName: result.databaseName,
          cutoffDate: result.cutoffDate,
          deletedRecords: result.actualDeletedRecords,
          archivedRecords: result.actualArchivedRecords,
          permanentDeletions: 0,
          manualBackupFilename: result.manualBackupFilename,
          safetyBackupFilename: result.safetyBackupFilename,
          elapsedSeconds: result.elapsedSeconds,
          message:
            'Cleanup simulation completed successfully. ' +
            'Simulated deletions and archive changes were rolled back. ' +
            'Cleanup audit history and backup files were retained.'
        }
      } finally {
        cleanupOperationRunning = false
      }
    }
  )

  ipcMain.handle(
    'cleanup:execute-commit-test',
    async (event: IpcMainInvokeEvent, request: AdministratorCleanupRequest) => {
      requireRole(event.sender.id, 'admin')

      if (cleanupOperationRunning) {
        throw new Error('Another cleanup operation is already running.')
      }

      cleanupOperationRunning = true

      try {
        if (app.isPackaged) {
          throw new Error('Committed cleanup testing is disabled in packaged builds.')
        }

        const databaseName = await getCleanupDatabaseName()

        if (databaseName !== 'mini_market_archive_fresh_test') {
          throw new Error('Commit testing is restricted to mini_market_archive_fresh_test.')
        }

        if (!request || typeof request !== 'object') {
          throw new Error('Invalid cleanup request.')
        }

        const result = await executeAdministratorCleanupCommitTest(event.sender.id, {
          cutoffDate: request.cutoffDate,
          previewId: request.previewId,
          manualBackupFilename: request.manualBackupFilename,
          reportExportsConfirmed: request.reportExportsConfirmed === true,
          deletionConfirmed: request.deletionConfirmed === true
        })

        if (
          result.databaseName !== 'mini_market_archive_fresh_test' ||
          result.commitCompleted !== true ||
          result.rollbackCompleted !== false ||
          result.passed !== true
        ) {
          throw new Error('Committed cleanup verification failed.')
        }

        return {
          success: true,
          testMode: true,
          rollbackCompleted: false,
          commitCompleted: true,
          databaseName: result.databaseName,
          cutoffDate: result.cutoffDate,
          runId: result.runId,
          deletedRecords: result.actualDeletedRecords,
          archivedRecords: result.actualArchivedRecords,
          manualBackupFilename: result.manualBackupFilename,
          safetyBackupFilename: result.safetyBackupFilename,
          auditVerified: result.auditVerified,
          elapsedSeconds: result.elapsedSeconds,
          message: 'Committed cleanup test completed and verified successfully.'
        }
      } finally {
        cleanupOperationRunning = false
      }
    }
  )

  ipcMain.handle(
    'cleanup:execute-production',
    async (event: IpcMainInvokeEvent, request: AdministratorCleanupRequest) => {
      requireRole(event.sender.id, 'admin')

      requireProductionCleanupEnabled()

      if (cleanupOperationRunning) {
        throw new Error('Another cleanup operation is already running.')
      }

      cleanupOperationRunning = true

      try {
        const databaseName = await getCleanupDatabaseName()

        if (databaseName !== 'mini_market_db') {
          throw new Error('Production cleanup is restricted to mini_market_db.')
        }

        if (!request || typeof request !== 'object') {
          throw new Error('Invalid cleanup request.')
        }

        const result = await executeAdministratorCleanupProductionCommit(event.sender.id, {
          cutoffDate: request.cutoffDate,
          previewId: request.previewId,
          manualBackupFilename: request.manualBackupFilename,
          reportExportsConfirmed: request.reportExportsConfirmed === true,
          deletionConfirmed: request.deletionConfirmed === true
        })

        if (
          result.executionMode !== 'administrator_cleanup' ||
          result.databaseName !== 'mini_market_db' ||
          result.commitCompleted !== true ||
          result.rollbackCompleted !== false ||
          result.passed !== true ||
          result.auditVerified !== true
        ) {
          throw new Error(
            'Production cleanup outcome could not be verified. ' +
              'Permanent deletion may have occurred. ' +
              'Do not repeat the cleanup until the database and cleanup history are verified.'
          )
        }

        return {
          success: true,
          testMode: false,
          rollbackCompleted: false,
          commitCompleted: true,
          databaseName: result.databaseName,
          cutoffDate: result.cutoffDate,
          runId: result.runId,
          deletedRecords: result.actualDeletedRecords,
          archivedRecords: result.actualArchivedRecords,
          permanentDeletions: result.actualDeletedRecords,
          manualBackupFilename: result.manualBackupFilename,
          safetyBackupFilename: result.safetyBackupFilename,
          auditVerified: result.auditVerified,
          elapsedSeconds: result.elapsedSeconds,
          message: 'Production cleanup completed and verified successfully.'
        }
      } finally {
        cleanupOperationRunning = false
      }
    }
  )

  // Create manual database backup
  ipcMain.handle('backups:create', async (event: IpcMainInvokeEvent) => {
    requireRole(event.sender.id, 'admin')

    try {
      const backup = await createManualBackup()

      return {
        success: true,
        message: 'Database backup created successfully.',
        backup
      }
    } catch (error) {
      console.error('Manual backup error:', error)

      return {
        success: false,
        message: 'Could not create database backup.'
      }
    }
  })

  // Retrieve database backup history
  ipcMain.handle('backups:get-history', async (event: IpcMainInvokeEvent) => {
    requireRole(event.sender.id, 'admin')

    return await getBackupHistory()
  })

  // Verify database backup
  ipcMain.handle('backups:verify', async (event: IpcMainInvokeEvent, filename: string) => {
    requireRole(event.sender.id, 'admin')

    try {
      await verifyBackup(filename)

      return {
        success: true,
        message: 'Backup archive verified successfully.'
      }
    } catch (error) {
      console.error('Backup verification error:', error)

      return {
        success: false,
        message: error instanceof Error ? error.message : 'Backup verification failed.'
      }
    }
  })

  // Restore backup into isolated test database only
  ipcMain.handle('backups:restore-test', async (event: IpcMainInvokeEvent, filename: string) => {
    requireRole(event.sender.id, 'admin')

    try {
      await restoreTestBackup(filename)

      return {
        success: true,
        message: 'Test database restored and verified successfully.'
      }
    } catch (error) {
      console.error('Test restoration error:', error)

      return {
        success: false,
        message: error instanceof Error ? error.message : 'Test database restoration failed.'
      }
    }
  })

  // Update exchange rate
  ipcMain.handle(
    'settings:update-exchange-rate',
    async (event: IpcMainInvokeEvent, rate: number) => {
      requireRole(event.sender.id, 'admin')

      try {
        await updateExchangeRate(rate)

        return {
          success: true,
          message: 'Exchange rate updated successfully.'
        }
      } catch (error) {
        console.error(error)

        return {
          success: false,
          message: error instanceof Error ? error.message : 'Could not update exchange rate.'
        }
      }
    }
  )

  // Get current inventory
  ipcMain.handle('inventory:get-all', async (event: IpcMainInvokeEvent) => {
    requireRole(event.sender.id, 'admin')
    return await getInventory()
  })

  // Get FIFO inventory expiry alerts
  ipcMain.handle('inventory:get-expiry-alerts', async (event: IpcMainInvokeEvent) => {
    requireRole(event.sender.id, 'admin')
    return await getInventoryExpiryAlerts()
  })

  ipcMain.handle(
    'inventory:get-display',
    async (
      event: IpcMainInvokeEvent,
      search: string,
      display: 'recent' | 'low-stock' | 'out-of-stock'
    ) => {
      requireRole(event.sender.id, 'admin')

      return await getInventoryDisplay(search || '', display || 'recent')
    }
  )

  // Add stock
  ipcMain.handle(
    'inventory:add-stock',
    async (event: IpcMainInvokeEvent, productId: string, quantity: number, reason: string) => {
      const admin = requireRole(event.sender.id, 'admin')

      try {
        await addStock(admin.userId, productId, quantity, reason)
        return { success: true, message: 'Stock added successfully.' }
      } catch (error) {
        console.error(error)
        return { success: false, message: 'Could not add stock.' }
      }
    }
  )

  // Remove stock
  ipcMain.handle(
    'inventory:remove-stock',
    async (event: IpcMainInvokeEvent, productId: string, quantity: number, reason: string) => {
      const admin = requireRole(event.sender.id, 'admin')

      try {
        await removeStock(admin.userId, productId, quantity, reason)
        return { success: true, message: 'Stock removed successfully.' }
      } catch (error) {
        console.error(error)
        return { success: false, message: 'Could not remove stock.' }
      }
    }
  )

  // Adjust stock
  ipcMain.handle(
    'inventory:adjust-stock',
    async (event: IpcMainInvokeEvent, productId: string, quantity: number, reason: string) => {
      const admin = requireRole(event.sender.id, 'admin')

      try {
        await adjustStock(admin.userId, productId, quantity, reason)
        return { success: true, message: 'Stock adjusted successfully.' }
      } catch (error) {
        console.error(error)
        return { success: false, message: 'Could not adjust stock.' }
      }
    }
  )

  // Get stock history
  ipcMain.handle('inventory:get-history', async (event: IpcMainInvokeEvent, productId?: string) => {
    requireRole(event.sender.id, 'admin')
    return await getStockHistory(productId)
  })
  ipcMain.handle(
    'inventory:get-history-by-date',
    async (event: IpcMainInvokeEvent, date: string) => {
      requireRole(event.sender.id, 'admin')

      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw new Error('Invalid stock history date.')
      }

      return await getStockHistoryForDate(date)
    }
  )

  // Get all cashiers
  ipcMain.handle('cashiers:get-all', async (event: IpcMainInvokeEvent) => {
    requireRole(event.sender.id, 'admin')
    return await getCashiers()
  })

  // Get active cashier names for login
  ipcMain.handle('auth:get-cashier-options', async () => {
    return await getActiveCashierOptions()
  })

  // Add cashier
  ipcMain.handle(
    'cashiers:add',
    async (event: IpcMainInvokeEvent, fullName: string, username: string, pin: string) => {
      requireRole(event.sender.id, 'admin')

      try {
        await addCashier(fullName, username, pin)
        return { success: true, message: 'Cashier created successfully.' }
      } catch (error) {
        console.error(error)
        return { success: false, message: 'Could not create cashier.' }
      }
    }
  )

  // Update cashier
  ipcMain.handle(
    'cashiers:update',
    async (
      event: IpcMainInvokeEvent,
      id: string,
      fullName: string,
      username: string,
      pin?: string
    ) => {
      requireRole(event.sender.id, 'admin')

      try {
        await updateCashier(id, fullName, username, pin)
        return { success: true, message: 'Cashier updated successfully.' }
      } catch (error) {
        console.error(error)
        return { success: false, message: 'Could not update cashier.' }
      }
    }
  )

  // Activate or deactivate cashier
  ipcMain.handle('cashiers:toggle', async (event: IpcMainInvokeEvent, id: string) => {
    requireRole(event.sender.id, 'admin')

    try {
      const isActive = await toggleCashier(id)

      // Immediately revoke all sessions if the cashier was deactivated.
      if (!isActive) {
        clearSessionsForUser(id)
      }

      return {
        success: true,
        message: isActive ? 'Cashier activated successfully.' : 'Cashier deactivated successfully.'
      }
    } catch (error) {
      console.error(error)
      return { success: false, message: 'Could not update cashier status.' }
    }
  })

  // Cashier product search
  ipcMain.handle('checkout:search-products', async (event: IpcMainInvokeEvent, search: string) => {
    requireRole(event.sender.id, 'cashier')
    return await searchCheckoutProducts(search)
  })

  // Get products selected for Cashier Quick Products
  ipcMain.handle('checkout:get-quick-products', async (event: IpcMainInvokeEvent) => {
    requireRole(event.sender.id, 'cashier')
    return await getQuickCheckoutProducts()
  })

  ipcMain.handle(
    'checkout:get-products-by-ids',
    async (event: IpcMainInvokeEvent, productIds: string[]) => {
      requireRole(event.sender.id, 'cashier')

      if (!Array.isArray(productIds) || productIds.length > 100) {
        throw new Error('Invalid receipt product list.')
      }

      return await getCheckoutProductsByIds(productIds)
    }
  )

  //This allows Cashiers to read the exchange rate without accessing Admin Settings.
  ipcMain.handle('checkout:get-exchange-rate', async (event: IpcMainInvokeEvent) => {
    requireRole(event.sender.id, 'cashier')
    return await getExchangeRate()
  })

  // =====================================
  // CUSTOMER DISPLAY - C# HELPER
  // =====================================

  ipcMain.handle('customer-display:welcome', async (event) => {
    requireRole(event.sender.id, 'cashier')

    const result = await runCustomerDisplayCommand({ command: 'welcome' })

    if (!result.success) {
      console.error('[Customer Display] Welcome failed:', result.error)
    } else {
      console.log('[Customer Display] Command processed successfully.')
    }

    return {
      success: result.success,
      message: result.success ? 'Welcome message processed.' : result.error,
      mode: 'physical' as const
    }
  })

  ipcMain.handle('customer-display:total', async (event, totalLbp: number) => {
    requireRole(event.sender.id, 'cashier')

    if (!Number.isFinite(totalLbp) || totalLbp < 0) {
      return {
        success: false,
        message: 'Invalid customer display total.',
        mode: 'physical' as const
      }
    }

    const result = await runCustomerDisplayCommand({
      command: 'total',
      totalLbp
    })

    if (!result.success) {
      console.error('[Customer Display] Total failed:', result.error)
    } else {
      console.log('[Customer Display] Command processed successfully.')
    }

    return {
      success: result.success,
      message: result.success ? 'Current total processed.' : result.error,
      mode: 'simulation' as const
    }
  })

  ipcMain.handle('customer-display:thank-you', async (event) => {
    requireRole(event.sender.id, 'cashier')

    const result = await runCustomerDisplayCommand({ command: 'thank-you' })

    if (!result.success) {
      console.error('[Customer Display] Thank-you failed:', result.error)
    } else {
      console.log('[Customer Display] Command processed successfully.')
    }

    return {
      success: result.success,
      message: result.success ? 'Thank-you message processed.' : result.error,
      mode: 'physical' as const
    }
  })

  // =====================================
  // CASHIER OPEN RECEIPTS
  // =====================================

  // Retrieve the current cashier's open receipts
  ipcMain.handle('open-receipts:get-all', async (event: IpcMainInvokeEvent) => {
    const cashier = requireRole(event.sender.id, 'cashier')
    return await getOpenReceipts(cashier.userId)
  })

  // Create a new open receipt
  ipcMain.handle(
    'open-receipts:create',
    async (event: IpcMainInvokeEvent, receiptName?: string) => {
      const cashier = requireRole(event.sender.id, 'cashier')
      return await createOpenReceipt(cashier.userId, receiptName)
    }
  )

  // Save receipt items and optional name
  ipcMain.handle(
    'open-receipts:update',
    async (
      event: IpcMainInvokeEvent,
      receiptId: string,
      items: OpenReceiptItem[],
      receiptName?: string,
      discountLbp?: number,
      discountNote?: string
    ) => {
      const cashier = requireRole(event.sender.id, 'cashier')

      await updateOpenReceipt(
        cashier.userId,
        receiptId,
        items,
        receiptName,
        discountLbp,
        discountNote
      )
      return { success: true, message: 'Receipt saved successfully.' }
    }
  )

  // Delete an unfinished receipt
  ipcMain.handle('open-receipts:delete', async (event: IpcMainInvokeEvent, receiptId: string) => {
    const cashier = requireRole(event.sender.id, 'cashier')

    await deleteOpenReceipt(cashier.userId, receiptId)

    return { success: true, message: 'Open receipt deleted successfully.' }
  })

  ipcMain.handle('checkout:complete-sale', async (event: IpcMainInvokeEvent, data) => {
    try {
      const cashier = requireRole(event.sender.id, 'cashier')

      // Complete and commit the sale first.
      const saleResult = await completeSale(cashier.userId, data)

      // Never open the physical drawer for a failed sale.
      if (!saleResult.success) {
        return saleResult
      }

      // All three supported payment methods are cash payments.
      const isCashPayment =
        ['USD', 'LBP', 'MIXED'].includes(data.paymentMethod) &&
        (Number(data.amountUsd) > 0 || Number(data.amountLbp) > 0)

      if (isCashPayment) {
        const helperDirectory = app.isPackaged
          ? join(process.resourcesPath, 'printer-helper')
          : join(app.getAppPath(), 'resources', 'printer-helper')

        const helperPath = join(helperDirectory, 'PrinterHelper.exe')

        if (!existsSync(helperPath)) {
          console.error('Cash drawer helper not found:', helperPath)

          return {
            ...saleResult,
            message: `${saleResult.message} WARNING: Physical cash drawer helper was not found.`
          }
        }

        // Open the physical Buerotika drawer through the XP-80.
        const drawerResult = await new Promise<{
          success: boolean
          output: string
          error: string
        }>((resolve) => {
          const child = spawn(helperPath, ['drawer-test', '0', '25', '25'], {
            windowsHide: true,
            shell: false,
            cwd: helperDirectory
          })

          let output = ''
          let error = ''

          child.stdout.on('data', (data: Buffer) => {
            output += data.toString()
            console.log('[Cash Drawer]', data.toString())
          })

          child.stderr.on('data', (data: Buffer) => {
            error += data.toString()
            console.error('[Cash Drawer]', data.toString())
          })

          child.on('error', (err) => {
            resolve({
              success: false,
              output,
              error: err.message
            })
          })

          child.on('close', (code) => {
            resolve({
              success: code === 0,
              output,
              error
            })
          })
        })

        if (!drawerResult.success) {
          console.error('Physical cash drawer opening failed:', drawerResult)

          return {
            ...saleResult,
            message: `${saleResult.message} WARNING: Physical cash drawer did not open.`
          }
        }

        console.log('Physical cash drawer opened successfully.')
      }

      return saleResult
    } catch (error) {
      console.error('Checkout authorization error:', error)

      return {
        success: false,
        message: 'Unauthorized or unable to complete sale.'
      }
    }
  })

  // Diagnostic: Generate a PDF using the exact dynamic receipt dimensions.
  // This does NOT send a job to the physical printer.
  ipcMain.handle(
    'receipt:diagnostic-pdf',
    async (event: IpcMainInvokeEvent, heightMicrons: number) => {
      try {
        const session = getSession(event.sender.id)

        if (!session || !['admin', 'cashier'].includes(session.role)) {
          throw new Error('Unauthorized diagnostic request.')
        }

        if (!Number.isInteger(heightMicrons) || heightMicrons < 40000 || heightMicrons > 3276000) {
          throw new Error('Invalid diagnostic page height.')
        }

        console.log('Starting Electron receipt PDF diagnostic:', {
          widthMicrons: 80000,
          heightMicrons,
          heightMm: heightMicrons / 1000
        })

        console.log('TEST 1: Generating PDF with default page size')

        console.log('TEST 2: Custom receipt dimensions only')

        // printToPDF expects custom dimensions in INCHES.
        const pdfWidthInches = 80000 / 25400
        const pdfHeightInches = heightMicrons / 25400

        console.log('Corrected PDF dimensions:', {
          widthInches: pdfWidthInches,
          heightInches: pdfHeightInches,
          widthMm: pdfWidthInches * 25.4,
          heightMm: pdfHeightInches * 25.4
        })

        console.log('TEST 2: Custom receipt dimensions:', {
          widthInches: pdfWidthInches,
          heightInches: pdfHeightInches,
          widthMm: pdfWidthInches * 25.4,
          heightMm: pdfHeightInches * 25.4
        })

        const pdfBuffer = await event.sender.printToPDF({
          printBackground: true,
          landscape: false,

          pageSize: {
            width: pdfWidthInches,
            height: pdfHeightInches
          },

          margins: {
            top: 0,
            bottom: 0,
            left: 0,
            right: 0
          },

          preferCSSPageSize: false
        })

        console.log('TEST 2 SUCCESS:', {
          pdfSize: pdfBuffer.length
        })

        const filename = `AL-Mojtaba-Receipt-Diagnostic-${Date.now()}.pdf`

        const outputPath = join(app.getPath('desktop'), filename)

        await writeFile(outputPath, pdfBuffer)

        console.log('Receipt diagnostic PDF created:', {
          outputPath,
          fileSize: pdfBuffer.length,
          requestedHeightMicrons: heightMicrons
        })

        return {
          success: true,
          message: 'Diagnostic PDF created on your Desktop.',
          path: outputPath
        }
      } catch (error) {
        console.error('Receipt PDF diagnostic failed:', error)

        return {
          success: false,
          message: error instanceof Error ? error.message : 'Could not generate diagnostic PDF.'
        }
      }
    }
  )

  // Direct USB printing through the Xprinter manufacturer's SDK.
  ipcMain.handle(
    'receipt:print-direct',
    async (event: IpcMainInvokeEvent, imageDataUrl: string) => {
      let imagePath = ''

      try {
        const session = getSession(event.sender.id)

        if (!session || !['admin', 'cashier'].includes(session.role)) {
          throw new Error('Unauthorized printing request.')
        }

        if (
          typeof imageDataUrl !== 'string' ||
          !imageDataUrl.startsWith('data:image/png;base64,')
        ) {
          throw new Error('Invalid receipt PNG image.')
        }

        const base64 = imageDataUrl.slice('data:image/png;base64,'.length)

        if (!base64 || base64.length > 20_000_000) {
          throw new Error('Receipt image is empty or too large.')
        }

        const imageBuffer = Buffer.from(base64, 'base64')

        const signature = imageBuffer.subarray(0, 8).toString('hex')

        if (signature !== '89504e470d0a1a0a') {
          throw new Error('Invalid PNG file data.')
        }

        imagePath = join(app.getPath('temp'), `al-mojtaba-receipt-${randomUUID()}.png`)

        await writeFile(imagePath, imageBuffer)

        const helperDirectory = app.isPackaged
          ? join(process.resourcesPath, 'printer-helper')
          : join(app.getAppPath(), 'resources', 'printer-helper')

        const helperPath = join(helperDirectory, 'PrinterHelper.exe')

        if (!existsSync(helperPath)) {
          throw new Error(`Printer helper not found: ${helperPath}`)
        }

        if (!existsSync(join(helperDirectory, 'printer.sdk.dll'))) {
          throw new Error('Xprinter SDK DLL was not found.')
        }

        console.log('Starting direct Xprinter printing:', {
          helperPath,
          imagePath,
          imageSize: imageBuffer.length
        })

        const result = await new Promise<{
          success: boolean
          message: string
          output: string
        }>((resolve) => {
          const child = spawn(helperPath, [imagePath], {
            windowsHide: true,
            shell: false,
            cwd: helperDirectory
          })

          let output = ''
          let errorOutput = ''
          let settled = false

          const finish = (result: { success: boolean; message: string; output: string }) => {
            if (settled) return
            settled = true
            resolve(result)
          }

          child.stdout.on('data', (data: Buffer) => {
            output += data.toString()
            console.log('[Xprinter]', data.toString())
          })

          child.stderr.on('data', (data: Buffer) => {
            errorOutput += data.toString()
            console.error('[Xprinter]', data.toString())
          })

          child.on('error', (error) => {
            finish({
              success: false,
              message: error.message,
              output
            })
          })

          child.on('close', (code) => {
            finish({
              success: code === 0,
              message:
                code === 0
                  ? 'Receipt printed and cut successfully.'
                  : `Xprinter printing failed. Exit code: ${code}. ${errorOutput}`,
              output
            })
          })
        })

        return result
      } catch (error) {
        console.error('Direct Xprinter printing error:', error)

        return {
          success: false,
          message: error instanceof Error ? error.message : 'Direct USB printing failed.',
          output: ''
        }
      } finally {
        if (imagePath && existsSync(imagePath)) {
          await new Promise<void>((resolve) => {
            unlink(imagePath, () => resolve())
          })
        }
      }
    }
  )
  // Print receipt using the Xprinter XP-80
  ipcMain.handle('receipt:print', async (event: IpcMainInvokeEvent, heightMicrons: number) => {
    try {
      const session = getSession(event.sender.id)

      if (!session || !['admin', 'cashier'].includes(session.role)) {
        throw new Error('Unauthorized printing request.')
      }

      // Validate custom receipt paper height
      if (!Number.isInteger(heightMicrons) || heightMicrons < 40000 || heightMicrons > 3276000) {
        throw new Error('Invalid receipt page height.')
      }

      console.log('Starting AL-Mojtaba receipt printing:', {
        printer: 'Xprinter XP-80',
        paperWidth: 80000,
        paperHeight: heightMicrons,
        orientation: 'Portrait',
        scale: 100
      })

      return await new Promise<{
        success: boolean
        message: string
      }>((resolve) => {
        event.sender.print(
          {
            silent: false,
            printBackground: true,

            deviceName: 'Xprinter XP-80',

            copies: 1,
            collate: false,

            landscape: false,
            scaleFactor: 100,

            pageSize: {
              width: 80000,
              height: heightMicrons
            },

            margins: {
              marginType: 'none'
            }
          },
          (success, failureReason) => {
            console.log('Xprinter printing result:', {
              success,
              failureReason: failureReason || 'None',
              paperHeight: heightMicrons
            })

            resolve({
              success,
              message: success
                ? 'Receipt printed successfully.'
                : failureReason || 'Receipt printing failed.'
            })
          }
        )
      })
    } catch (error) {
      console.error('Receipt printing error:', error)

      return {
        success: false,
        message: error instanceof Error ? error.message : 'Could not print receipt.'
      }
    }
  })
  //Open shared drawer

  ipcMain.handle(
    'cash-drawer:open',
    async (event: IpcMainInvokeEvent, openingUsd: number, openingLbp: number) => {
      try {
        const admin = requireRole(event.sender.id, 'admin')

        return await openCashDrawer(admin.userId, openingUsd, openingLbp)
      } catch (error) {
        console.error('Open drawer IPC error:', error)

        return {
          success: false,
          message: error instanceof Error ? error.message : 'Could not open cash drawer.'
        }
      }
    }
  )

  //Get current drawer
  ipcMain.handle('cash-drawer:get-current', async (event: IpcMainInvokeEvent) => {
    try {
      requireRole(event.sender.id, 'admin')
      return await getCurrentCashDrawer()
    } catch (error) {
      console.error('Get drawer IPC error:', error)

      return {
        success: false,
        message: 'Unauthorized or unable to retrieve drawer.'
      }
    }
  })
  // Get manual cash movements for a selected date
  ipcMain.handle(
    'cash-drawer:get-manual-movements-by-date',
    async (event: IpcMainInvokeEvent, date: string) => {
      requireRole(event.sender.id, 'admin')
      return await getManualCashMovementsByDate(date)
    }
  )
  ipcMain.handle(
    'cash-drawer:get-detailed-movements-by-date',
    async (event: IpcMainInvokeEvent, fromDate: string, toDate: string) => {
      requireRole(event.sender.id, 'admin')
      return await getDetailedCashMovementsByDate(fromDate, toDate)
    }
  )

  ipcMain.handle(
    'cash-drawer:get-sessions-by-date',
    async (event: IpcMainInvokeEvent, date: string) => {
      requireRole(event.sender.id, 'admin')
      return await getCashDrawerSessionsByDate(date)
    }
  )

  ipcMain.handle(
    'cash-drawer:update-session',
    async (
      event: IpcMainInvokeEvent,
      drawerId: string,
      openingUsd: number,
      openingLbp: number,
      actualUsd: number | null,
      actualLbp: number | null
    ) => {
      const admin = requireRole(event.sender.id, 'admin')

      return await updateCashDrawerSession(
        admin.userId,
        drawerId,
        openingUsd,
        openingLbp,
        actualUsd,
        actualLbp
      )
    }
  )

  //Add cash or withdraw cash
  ipcMain.handle(
    'cash-drawer:record-movement',
    async (
      event: IpcMainInvokeEvent,
      movementType: 'cash_in' | 'cash_out',
      currency: 'USD' | 'LBP',
      amount: number,
      reason: string
    ) => {
      try {
        const admin = requireRole(event.sender.id, 'admin')

        return await recordCashMovement(admin.userId, movementType, currency, amount, reason)
      } catch (error) {
        console.error('Drawer movement IPC error:', error)

        return {
          success: false,
          message: error instanceof Error ? error.message : 'Could not record cash movement.'
        }
      }
    }
  )

  //Close shared drawer
  ipcMain.handle(
    'cash-drawer:close',
    async (event: IpcMainInvokeEvent, actualUsd: number, actualLbp: number) => {
      try {
        const admin = requireRole(event.sender.id, 'admin')

        return await closeCashDrawer(admin.userId, actualUsd, actualLbp)
      } catch (error) {
        console.error('Close drawer IPC error:', error)

        return {
          success: false,
          message: error instanceof Error ? error.message : 'Could not close cash drawer.'
        }
      }
    }
  )

  // =====================================
  // CUSTOMER MANAGEMENT
  // =====================================

  // Get and search customers (Admin and Cashier).
  ipcMain.handle('customers:get-all', async (event: IpcMainInvokeEvent, search = '') => {
    const session = getSession(event.sender.id)

    if (!session) {
      throw new Error('Session expired. Please log in again.')
    }

    requireRole(event.sender.id, session.role)

    return await getCustomers(search)
  })

  // Register a new customer.
  ipcMain.handle(
    'customers:create',
    async (
      event: IpcMainInvokeEvent,
      data: { fullName: string; phone?: string; notes?: string }
    ) => {
      const session = getSession(event.sender.id)

      if (!session) {
        throw new Error('Session expired. Please log in again.')
      }

      requireRole(event.sender.id, session.role)

      return await createCustomer(data.fullName, data.phone, data.notes)
    }
  )

  // Get individual customer account.
  ipcMain.handle('customers:get-details', async (event: IpcMainInvokeEvent, customerId: string) => {
    const session = getSession(event.sender.id)

    if (!session) {
      throw new Error('Session expired. Please log in again.')
    }

    requireRole(event.sender.id, session.role)

    return await getCustomerDetails(customerId)
  })

  // Get customer's original receipts.
  ipcMain.handle(
    'customers:get-receipts',
    async (event: IpcMainInvokeEvent, customerId: string) => {
      const session = getSession(event.sender.id)

      if (!session) {
        throw new Error('Session expired. Please log in again.')
      }

      requireRole(event.sender.id, session.role)

      return await getCustomerReceipts(customerId)
    }
  )

  // Get customer's complete payment history.
  ipcMain.handle(
    'customers:get-payments',
    async (event: IpcMainInvokeEvent, customerId: string) => {
      const session = getSession(event.sender.id)

      if (!session) {
        throw new Error('Session expired. Please log in again.')
      }

      requireRole(event.sender.id, session.role)

      return await getCustomerPayments(customerId)
    }
  )
  // Retrieve Admin-only customer repayment correction history.
  ipcMain.handle(
    'customers:get-payment-audit',
    async (event: IpcMainInvokeEvent, paymentId: string) => {
      requireRole(event.sender.id, 'admin')

      return await getCustomerDebtPaymentAudit(paymentId)
    }
  )

  // Record a customer debt repayment
  ipcMain.handle('customers:record-debt-payment', async (event: IpcMainInvokeEvent, data) => {
    try {
      // Retrieve the authenticated session.
      const session = getSession(event.sender.id)

      if (!session) {
        throw new Error('Session expired. Please log in again.')
      }

      // Refresh and verify the user's existing role.
      const user = requireRole(event.sender.id, session.role)

      const result = await recordCustomerDebtPayment(user.userId, data)

      // Do not open the physical drawer for failed repayments.
      if (!result.success) {
        return result
      }

      // Open the physical drawer only when actual money was received.
      const hasCashReceived = Number(data.amountUsd) > 0 || Number(data.amountLbp) > 0

      if (hasCashReceived) {
        const helperDirectory = app.isPackaged
          ? join(process.resourcesPath, 'printer-helper')
          : join(app.getAppPath(), 'resources', 'printer-helper')

        const helperPath = join(helperDirectory, 'PrinterHelper.exe')

        if (!existsSync(helperPath)) {
          console.error('Cash drawer helper not found:', helperPath)

          return {
            ...result,
            message: `${result.message} WARNING: Physical cash drawer helper was not found.`
          }
        }

        const drawerResult = await new Promise<{
          success: boolean
          output: string
          error: string
        }>((resolve) => {
          const child = spawn(helperPath, ['drawer-test', '0', '25', '25'], {
            windowsHide: true,
            shell: false,
            cwd: helperDirectory
          })

          let output = ''
          let error = ''

          child.stdout.on('data', (chunk: Buffer) => {
            output += chunk.toString()
            console.log('[Cash Drawer]', chunk.toString())
          })

          child.stderr.on('data', (chunk: Buffer) => {
            error += chunk.toString()
            console.error('[Cash Drawer]', chunk.toString())
          })

          child.on('error', (err) => {
            resolve({
              success: false,
              output,
              error: err.message
            })
          })

          child.on('close', (code) => {
            resolve({
              success: code === 0,
              output,
              error
            })
          })
        })

        if (!drawerResult.success) {
          console.error('Physical cash drawer opening failed:', drawerResult)

          return {
            ...result,
            message: `${result.message} WARNING: Physical cash drawer did not open.`
          }
        }

        console.log('Physical cash drawer opened successfully.')
      }

      return result
    } catch (error) {
      console.error('Customer debt payment IPC error:', error)

      return {
        success: false,
        message: error instanceof Error ? error.message : 'Could not record customer repayment.'
      }
    }
  })

  // Admin-only customer repayment correction.
  ipcMain.handle('customers:correct-debt-payment', async (event: IpcMainInvokeEvent, data) => {
    try {
      const admin = requireRole(event.sender.id, 'admin')

      return await correctCustomerDebtPayment(admin.userId, data)
    } catch (error) {
      console.error('Customer repayment correction IPC error:', error)

      return {
        success: false,
        message: error instanceof Error ? error.message : 'Could not correct customer repayment.'
      }
    }
  })

  // Get sales history
  ipcMain.handle('sales:get-history', async (event: IpcMainInvokeEvent, filters) => {
    try {
      requireRole(event.sender.id, 'admin')
      return await getSalesHistory(filters)
    } catch (error) {
      console.error('Sales history error:', error)
      throw error
    }
  })

  // Get complete sale details
  ipcMain.handle('sales:get-details', async (event: IpcMainInvokeEvent, saleId: string) => {
    try {
      requireRole(event.sender.id, 'admin')
      return await getSaleDetails(saleId)
    } catch (error) {
      console.error('Sale details error:', error)
      throw error
    }
  })

  // Get cashier sales performance
  ipcMain.handle(
    'sales:get-cashier-summary',
    async (event: IpcMainInvokeEvent, startDate?: string, endDate?: string) => {
      try {
        requireRole(event.sender.id, 'admin')

        return await getCashierSalesSummary(startDate, endDate)
      } catch (error) {
        console.error('Cashier sales summary error:', error)
        throw error
      }
    }
  )

  // Admin Expenses
  ipcMain.handle('expenses:get-all', async (event: IpcMainInvokeEvent, filters) => {
    requireRole(event.sender.id, 'admin')
    return await getExpenses(filters)
  })

  ipcMain.handle('expenses:add', async (event: IpcMainInvokeEvent, data) => {
    try {
      const admin = requireRole(event.sender.id, 'admin')

      return await addExpense(admin.userId, data)
    } catch (error) {
      console.error('Add expense IPC error:', error)

      return {
        success: false,
        message: error instanceof Error ? error.message : 'Could not record expense.'
      }
    }
  })

  // Update expense
  ipcMain.handle('expenses:update', async (event: IpcMainInvokeEvent, expenseId: string, data) => {
    try {
      const admin = requireRole(event.sender.id, 'admin')

      return await updateExpense(admin.userId, expenseId, data)
    } catch (error) {
      console.error('Update expense IPC error:', error)

      return {
        success: false,
        message: error instanceof Error ? error.message : 'Could not update expense.'
      }
    }
  })

  // Cancel expense
  ipcMain.handle(
    'expenses:void',
    async (event: IpcMainInvokeEvent, expenseId: string, reason: string) => {
      try {
        const admin = requireRole(event.sender.id, 'admin')

        return await voidExpense(admin.userId, expenseId, reason)
      } catch (error) {
        console.error('Cancel expense IPC error:', error)

        return {
          success: false,
          message: error instanceof Error ? error.message : 'Could not cancel expense.'
        }
      }
    }
  )

  // Retrieve expense audit history
  ipcMain.handle('expenses:get-audit', async (event: IpcMainInvokeEvent, expenseId: string) => {
    requireRole(event.sender.id, 'admin')
    return await getExpenseAuditHistory(expenseId)
  })

  // Admin Financial Reports
  ipcMain.handle(
    'reports:get-financial',
    async (event: IpcMainInvokeEvent, startDate?: string, endDate?: string) => {
      try {
        requireRole(event.sender.id, 'admin')

        return await getFinancialReport(startDate, endDate)
      } catch (error) {
        console.error('Financial reports IPC error:', error)

        throw error
      }
    }
  )

  // Admin Profit & Loss Report
  ipcMain.handle(
    'reports:get-profit-loss',
    async (event: IpcMainInvokeEvent, startDate?: string, endDate?: string) => {
      try {
        requireRole(event.sender.id, 'admin')

        return await getProfitLossReport(startDate, endDate)
      } catch (error) {
        console.error('Profit & Loss IPC error:', error)
        throw error
      }
    }
  )

  // Admin void receipt
  ipcMain.handle(
    'sales:void',
    async (event: IpcMainInvokeEvent, saleId: string, reason?: string) => {
      try {
        const admin = requireRole(event.sender.id, 'admin')

        return await voidSale(admin.userId, saleId, reason)
      } catch (error) {
        console.error('Void receipt IPC error:', error)

        return {
          success: false,
          message: error instanceof Error ? error.message : 'Could not void receipt.'
        }
      }
    }
  )

  // Admin correct receipt
  ipcMain.handle('sales:correct', async (event: IpcMainInvokeEvent, saleId: string, data) => {
    try {
      const admin = requireRole(event.sender.id, 'admin')

      return await correctSale(admin.userId, saleId, data)
    } catch (error) {
      console.error('Receipt correction IPC error:', error)

      return {
        success: false,
        message: error instanceof Error ? error.message : 'Could not correct receipt.'
      }
    }
  })

  // =====================================
  // ADMIN FIFO BATCH MANAGEMENT
  // =====================================

  // Retrieve product FIFO batches
  ipcMain.handle('products:batches:get', async (event: IpcMainInvokeEvent, productId: string) => {
    const admin = requireRole(event.sender.id, 'admin')
    return await getProductBatches(admin.userId, productId)
  })

  // Retrieve complete audit history for a selected FIFO batch
  ipcMain.handle(
    'products:batches:audit-history',
    async (event: IpcMainInvokeEvent, batchId: string, fromDate: string, toDate: string) => {
      const admin = requireRole(event.sender.id, 'admin')

      try {
        return await getBatchAuditHistory(admin.userId, batchId, fromDate, toDate)
      } catch (error) {
        console.error('FIFO batch audit history error:', error)
        throw error
      }
    }
  )

  // Correct selected batch purchase cost
  ipcMain.handle(
    'products:batches:correct-cost',
    async (
      event: IpcMainInvokeEvent,
      productId: string,
      batchId: string,
      newUnitCostLbp: number,
      reason: string
    ) => {
      const admin = requireRole(event.sender.id, 'admin')

      try {
        await correctBatchCost(admin.userId, productId, batchId, newUnitCostLbp, reason)

        return {
          success: true,
          message: 'Batch purchase cost corrected successfully.'
        }
      } catch (error) {
        return {
          success: false,
          message: error instanceof Error ? error.message : 'Could not correct batch cost.'
        }
      }
    }
  )
  // Correct purchase cost and supplier details only.
  // Remaining quantity cannot be edited through Manage Batch.
  ipcMain.handle(
    'products:batches:correct-details',
    async (
      event: IpcMainInvokeEvent,
      productId: string,
      batchId: string,
      newUnitCostLbp: number | null,
      supplierName: string,
      invoiceNumber: string,
      reason: string
    ) => {
      const admin = requireRole(event.sender.id, 'admin')

      try {
        await correctBatchDetails(
          admin.userId,
          productId,
          batchId,
          newUnitCostLbp,
          supplierName,
          invoiceNumber,
          reason
        )

        return {
          success: true,
          message: 'Batch details corrected successfully.'
        }
      } catch (error) {
        return {
          success: false,
          message: error instanceof Error ? error.message : 'Could not correct batch details.'
        }
      }
    }
  )

  // Correct expiry and alert dates for one FIFO batch.
  ipcMain.handle(
    'products:batches:correct-expiry',
    async (
      event: IpcMainInvokeEvent,
      productId: string,
      batchId: string,
      expiryDate: string | null,
      alertDate: string | null,
      reason: string
    ) => {
      const admin = requireRole(event.sender.id, 'admin')

      try {
        await correctBatchExpiryDates(
          admin.userId,
          productId,
          batchId,
          expiryDate,
          alertDate,
          reason
        )

        return {
          success: true,
          message: 'Batch expiry information updated successfully.'
        }
      } catch (error) {
        return {
          success: false,
          message:
            error instanceof Error ? error.message : 'Could not update batch expiry information.'
        }
      }
    }
  )

  // Add stock to an existing FIFO batch
  ipcMain.handle(
    'products:batches:add-stock',
    async (
      event: IpcMainInvokeEvent,
      productId: string,
      batchId: string,
      quantity: number,
      reason: string
    ) => {
      const admin = requireRole(event.sender.id, 'admin')

      try {
        await addStockToExistingBatch(admin.userId, productId, batchId, quantity, reason)

        return {
          success: true,
          message: 'Stock added to the existing FIFO batch successfully.'
        }
      } catch (error) {
        return {
          success: false,
          message: error instanceof Error ? error.message : 'Could not add stock to batch.'
        }
      }
    }
  )

  // ==========================================
  // VIRTUAL PRODUCT OFFERS
  // ==========================================

  ipcMain.handle('offers:get-all', async (event: IpcMainInvokeEvent) => {
    requireRole(event.sender.id, 'admin')
    return await getOffers()
  })

  // Retrieve active offers for Cashier Checkout.
  ipcMain.handle('offers:get-checkout', async (event: IpcMainInvokeEvent) => {
    requireRole(event.sender.id, 'cashier')
    return await getActiveCheckoutOffers()
  })

  ipcMain.handle('offers:get-details', async (event: IpcMainInvokeEvent, offerId: string) => {
    requireRole(event.sender.id, 'admin')
    return await getOfferDetails(offerId)
  })

  ipcMain.handle('offers:create', async (event: IpcMainInvokeEvent, data: OfferWriteInput) => {
    const admin = requireRole(event.sender.id, 'admin')
    return await createOffer(admin.userId, data)
  })

  ipcMain.handle(
    'offers:update',
    async (event: IpcMainInvokeEvent, offerId: string, data: OfferWriteInput) => {
      const admin = requireRole(event.sender.id, 'admin')
      await updateOffer(admin.userId, offerId, data)
      return { success: true }
    }
  )

  ipcMain.handle('offers:toggle', async (event: IpcMainInvokeEvent, offerId: string) => {
    const admin = requireRole(event.sender.id, 'admin')
    await toggleOffer(admin.userId, offerId)
    return { success: true }
  })

  // ==========================================
  // Supplier Return Management
  // ==========================================

  ipcMain.handle('products:supplier-returns:create', async (event: IpcMainInvokeEvent, data) => {
    const admin = requireRole(event.sender.id, 'admin')

    try {
      const result = await createSupplierReturn(admin.userId, data)

      return {
        success: true,
        message: 'Supplier return recorded successfully.',
        ...result
      }
    } catch (error) {
      return {
        success: false,
        message: error instanceof Error ? error.message : 'Could not record supplier return.'
      }
    }
  })

  ipcMain.handle(
    'products:supplier-returns:get',
    async (event: IpcMainInvokeEvent, batchId: string) => {
      const admin = requireRole(event.sender.id, 'admin')

      try {
        const returns = await getSupplierReturns(admin.userId, batchId)

        return {
          success: true,
          returns
        }
      } catch (error) {
        return {
          success: false,
          message: error instanceof Error ? error.message : 'Could not load supplier returns.'
        }
      }
    }
  )

  ipcMain.handle(
    'products:supplier-returns:correct',
    async (event: IpcMainInvokeEvent, returnId: string, newQuantity: number, reason: string) => {
      const admin = requireRole(event.sender.id, 'admin')

      try {
        const result = await correctSupplierReturn(admin.userId, returnId, newQuantity, reason)

        return {
          success: true,
          message: 'Supplier return corrected successfully.',
          ...result
        }
      } catch (error) {
        return {
          success: false,
          message: error instanceof Error ? error.message : 'Could not correct supplier return.'
        }
      }
    }
  )

  // Preview physical stock reconciliation (read-only)
  ipcMain.handle(
    'inventory:reconciliation:preview',
    async (event: IpcMainInvokeEvent, productId: string, physicalStock: number, allocations) => {
      const admin = requireRole(event.sender.id, 'admin')

      return await previewStockReconciliation(admin.userId, productId, physicalStock, allocations)
    }
  )

  // Apply confirmed physical stock reconciliation
  ipcMain.handle(
    'inventory:reconciliation:apply',
    async (
      event: IpcMainInvokeEvent,
      productId: string,
      physicalStock: number,
      expectedCurrentStock: number,
      allocations,
      reason: string
    ) => {
      const admin = requireRole(event.sender.id, 'admin')

      try {
        const result = await applyStockReconciliation(
          admin.userId,
          productId,
          physicalStock,
          expectedCurrentStock,
          allocations,
          reason
        )

        return {
          success: true,
          message: 'Physical stock reconciliation completed.',
          createdBatchIds: result.createdBatchIds
        }
      } catch (error) {
        return {
          success: false,
          message: error instanceof Error ? error.message : 'Could not reconcile physical stock.'
        }
      }
    }
  )
  ipcMain.handle(
    'inventory:reconciliation:history',
    async (event: IpcMainInvokeEvent, productId: string, selectedMonth?: string | null) => {
      const admin = requireRole(event.sender.id, 'admin')

      try {
        return await getInventoryReconciliationHistory(admin.userId, productId, selectedMonth)
      } catch (error) {
        console.error('Inventory reconciliation history error:', error)
        throw error
      }
    }
  )

  createWindow()

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

let isClosingDatabase = false

app.on('before-quit', (event) => {
  if (isClosingDatabase) return

  event.preventDefault()
  isClosingDatabase = true

  void (async () => {
    try {
      await stopCustomerDisplayHelper()
    } catch (error) {
      console.error('Customer display shutdown error:', error)
    }

    try {
      await closeDatabasePool()
      console.log('[Database] Connection pool closed successfully.')
    } catch (error) {
      console.error('Database shutdown error:', error)
    }

    app.quit()
  })()
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
