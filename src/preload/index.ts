import { contextBridge } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

interface OfferWriteInput {
  name: string
  description?: string
  sellingPriceLbp: number
  profitMethod: 'percentage' | 'fixed'
  profitValue: number
  profitCurrency: 'LBP' | 'USD'
  components: {
    productId: string
    quantity: number
  }[]
}

const api = {
  // Historical data cleanup
  getHistoricalCleanupStatus: () => electronAPI.ipcRenderer.invoke('cleanup:get-status'),

  getHistoricalCleanupHistory: () => electronAPI.ipcRenderer.invoke('cleanup:get-history'),

  previewHistoricalCleanup: (cutoffDate: string) =>
    electronAPI.ipcRenderer.invoke('cleanup:preview', cutoffDate),

  executeHistoricalCleanup: (request: {
    cutoffDate: string
    previewId: string
    manualBackupFilename: string
    reportExportsConfirmed: boolean
    deletionConfirmed: boolean
  }) => electronAPI.ipcRenderer.invoke('cleanup:execute', request),

  executeHistoricalCleanupCommitTest: (request: {
    cutoffDate: string
    previewId: string
    manualBackupFilename: string
    reportExportsConfirmed: boolean
    deletionConfirmed: boolean
  }) => electronAPI.ipcRenderer.invoke('cleanup:execute-commit-test', request),

  executeHistoricalCleanupProductionCommit: (request: {
    cutoffDate: string
    previewId: string
    manualBackupFilename: string
    reportExportsConfirmed: boolean
    deletionConfirmed: boolean
  }) => electronAPI.ipcRenderer.invoke('cleanup:execute-production', request),

  // Production database setup
  checkDatabaseConfig: () => electronAPI.ipcRenderer.invoke('database:check-config'),

  printReceipt: (heightMicrons: number) =>
    electronAPI.ipcRenderer.invoke('receipt:print', heightMicrons),
  printReceiptDirect: (imageDataUrl: string) =>
    electronAPI.ipcRenderer.invoke('receipt:print-direct', imageDataUrl),
  testDatabaseConfig: (config: {
    host: string
    port: number
    database: string
    user: string
    password: string
  }) => electronAPI.ipcRenderer.invoke('database:test-config', config),

  saveDatabaseConfig: (config: {
    host: string
    port: number
    database: string
    user: string
    password: string
  }) => electronAPI.ipcRenderer.invoke('database:save-config', config),

  createReceiptDiagnosticPdf: (heightMicrons: number) =>
    electronAPI.ipcRenderer.invoke('receipt:diagnostic-pdf', heightMicrons),

  getExchangeRate: () => electronAPI.ipcRenderer.invoke('products:get-exchange-rate'),

  testDatabase: () => electronAPI.ipcRenderer.invoke('database:test'),

  hasAdmin: () => electronAPI.ipcRenderer.invoke('auth:has-admin'),

  createInitialAdmin: (fullName: string, username: string, password: string) =>
    electronAPI.ipcRenderer.invoke('auth:create-initial-admin', fullName, username, password),
  // Admin login
  loginAdmin: (username: string, password: string) =>
    electronAPI.ipcRenderer.invoke('auth:login-admin', username, password),

  getCategories: () => electronAPI.ipcRenderer.invoke('categories:get-all'),

  addCategory: (name: string, description: string) =>
    electronAPI.ipcRenderer.invoke('categories:add', name, description),

  updateCategory: (id: string, name: string, description: string) =>
    electronAPI.ipcRenderer.invoke('categories:update', id, name, description),

  toggleCategory: (id: string) => electronAPI.ipcRenderer.invoke('categories:toggle', id),
  getProducts: () => electronAPI.ipcRenderer.invoke('products:get-all'),

  // Virtual Offers (Admin only)
  getOffers: () => electronAPI.ipcRenderer.invoke('offers:get-all'),

  getCheckoutOffers: () => electronAPI.ipcRenderer.invoke('offers:get-checkout'),

  getOfferDetails: (offerId: string) =>
    electronAPI.ipcRenderer.invoke('offers:get-details', offerId),

  createOffer: (data: OfferWriteInput) => electronAPI.ipcRenderer.invoke('offers:create', data),

  updateOffer: (offerId: string, data: OfferWriteInput) =>
    electronAPI.ipcRenderer.invoke('offers:update', offerId, data),

  toggleOffer: (offerId: string) => electronAPI.ipcRenderer.invoke('offers:toggle', offerId),

  getAdminProducts: (search: string, display: 'recent' | 'deactivated' | 'quick') =>
    electronAPI.ipcRenderer.invoke('products:get-admin-list', search, display),

  getProductHistory: (productId: string) =>
    electronAPI.ipcRenderer.invoke('products:get-history', productId),

  // FIFO batch management (Admin only)
  getProductBatches: (productId: string) =>
    electronAPI.ipcRenderer.invoke('products:batches:get', productId),

  getBatchAuditHistory: (batchId: string, fromDate: string, toDate: string) =>
    electronAPI.ipcRenderer.invoke('products:batches:audit-history', batchId, fromDate, toDate),

  correctBatchCost: (productId: string, batchId: string, newUnitCostLbp: number, reason: string) =>
    electronAPI.ipcRenderer.invoke(
      'products:batches:correct-cost',
      productId,
      batchId,
      newUnitCostLbp,
      reason
    ),

  correctBatchDetails: (
    productId: string,
    batchId: string,
    newUnitCostLbp: number | null,
    supplierName: string,
    invoiceNumber: string,
    reason: string
  ) =>
    electronAPI.ipcRenderer.invoke(
      'products:batches:correct-details',
      productId,
      batchId,
      newUnitCostLbp,
      supplierName,
      invoiceNumber,
      reason
    ),

  correctBatchExpiryDates: (
    productId: string,
    batchId: string,
    expiryDate: string | null,
    alertDate: string | null,
    reason: string
  ) =>
    electronAPI.ipcRenderer.invoke(
      'products:batches:correct-expiry',
      productId,
      batchId,
      expiryDate,
      alertDate,
      reason
    ),

  addStockToExistingBatch: (productId: string, batchId: string, quantity: number, reason: string) =>
    electronAPI.ipcRenderer.invoke(
      'products:batches:add-stock',
      productId,
      batchId,
      quantity,
      reason
    ),

  // Supplier Return Management

  createSupplierReturn: (data: {
    productId: string
    batchId: string
    quantity?: number
    returnAllRemaining: boolean
    reason: string
  }) => electronAPI.ipcRenderer.invoke('products:supplier-returns:create', data),

  getSupplierReturns: (batchId: string) =>
    electronAPI.ipcRenderer.invoke('products:supplier-returns:get', batchId),

  correctSupplierReturn: (returnId: string, newQuantity: number, reason: string) =>
    electronAPI.ipcRenderer.invoke(
      'products:supplier-returns:correct',
      returnId,
      newQuantity,
      reason
    ),

  previewStockReconciliation: (
    productId: string,
    physicalStock: number,
    allocations: { batchId: string | null; quantity: number }[]
  ) =>
    electronAPI.ipcRenderer.invoke(
      'inventory:reconciliation:preview',
      productId,
      physicalStock,
      allocations
    ),

  getInventoryReconciliationHistory: (productId: string, selectedMonth?: string | null) =>
    electronAPI.ipcRenderer.invoke('inventory:reconciliation:history', productId, selectedMonth),
  applyStockReconciliation: (
    productId: string,
    physicalStock: number,
    expectedCurrentStock: number,
    allocations: any,
    reason: string
  ) =>
    electronAPI.ipcRenderer.invoke(
      'inventory:reconciliation:apply',
      productId,
      physicalStock,
      expectedCurrentStock,
      allocations,
      reason
    ),

  getDashboardData: () => electronAPI.ipcRenderer.invoke('dashboard:get-data'),

  addProduct: (data: import('../shared/productPurchase').ProductWriteInput) =>
    electronAPI.ipcRenderer.invoke('products:add', data),

  updateProduct: (id: string, data: import('../shared/productPurchase').ProductWriteInput) =>
    electronAPI.ipcRenderer.invoke('products:update', id, data),

  recordProductPurchase: (
    id: string,
    purchase: import('../shared/productPurchase').ExistingProductPurchase
  ) => electronAPI.ipcRenderer.invoke('products:record-purchase', id, purchase),

  addProductStockManually: (
    id: string,
    data: import('../shared/productPurchase').ManualProductStockAddition
  ) => electronAPI.ipcRenderer.invoke('products:add-manual-stock', id, data),

  toggleProduct: (id: string) => electronAPI.ipcRenderer.invoke('products:toggle', id),

  getStoreSettings: () => electronAPI.ipcRenderer.invoke('settings:get'),

  createManualBackup: () => electronAPI.ipcRenderer.invoke('backups:create'),

  getBackupHistory: () => electronAPI.ipcRenderer.invoke('backups:get-history'),

  verifyBackup: (filename: string) => electronAPI.ipcRenderer.invoke('backups:verify', filename),

  restoreTestBackup: (filename: string) =>
    electronAPI.ipcRenderer.invoke('backups:restore-test', filename),

  updateExchangeRate: (rate: number) =>
    electronAPI.ipcRenderer.invoke('settings:update-exchange-rate', rate),

  getInventory: () => electronAPI.ipcRenderer.invoke('inventory:get-all'),

  getInventoryDisplay: (search: string, display: 'recent' | 'low-stock' | 'out-of-stock') =>
    electronAPI.ipcRenderer.invoke('inventory:get-display', search, display),

  getInventoryExpiryAlerts: () => electronAPI.ipcRenderer.invoke('inventory:get-expiry-alerts'),

  addStock: (productId: string, quantity: number, reason: string) =>
    electronAPI.ipcRenderer.invoke('inventory:add-stock', productId, quantity, reason),

  removeStock: (productId: string, quantity: number, reason: string) =>
    electronAPI.ipcRenderer.invoke('inventory:remove-stock', productId, quantity, reason),

  adjustStock: (productId: string, quantity: number, reason: string) =>
    electronAPI.ipcRenderer.invoke('inventory:adjust-stock', productId, quantity, reason),

  getStockHistory: (productId?: string) =>
    electronAPI.ipcRenderer.invoke('inventory:get-history', productId),
  getStockHistoryForDate: (date: string) =>
    electronAPI.ipcRenderer.invoke('inventory:get-history-by-date', date),

  getCashiers: () => electronAPI.ipcRenderer.invoke('cashiers:get-all'),

  getActiveCashierOptions: () => electronAPI.ipcRenderer.invoke('auth:get-cashier-options'),

  addCashier: (fullName: string, username: string, pin: string) =>
    electronAPI.ipcRenderer.invoke('cashiers:add', fullName, username, pin),

  updateCashier: (id: string, fullName: string, username: string, pin?: string) =>
    electronAPI.ipcRenderer.invoke('cashiers:update', id, fullName, username, pin),

  toggleCashier: (id: string) => electronAPI.ipcRenderer.invoke('cashiers:toggle', id),

  logout: () => electronAPI.ipcRenderer.invoke('auth:logout'),

  getSession: () => electronAPI.ipcRenderer.invoke('auth:get-session'),

  loginCashier: (username: string, pin: string) =>
    electronAPI.ipcRenderer.invoke('auth:login-cashier', username, pin),

  searchCheckoutProducts: (search: string) =>
    electronAPI.ipcRenderer.invoke('checkout:search-products', search),

  getQuickCheckoutProducts: () => electronAPI.ipcRenderer.invoke('checkout:get-quick-products'),

  getCheckoutProductsByIds: (productIds: string[]) =>
    electronAPI.ipcRenderer.invoke('checkout:get-products-by-ids', productIds),

  // Open Receipts
  getOpenReceipts: () => electronAPI.ipcRenderer.invoke('open-receipts:get-all'),

  createOpenReceipt: (receiptName?: string) =>
    electronAPI.ipcRenderer.invoke('open-receipts:create', receiptName),

  updateOpenReceipt: (
    receiptId: string,
    items: { productId: string; quantity: number }[],
    receiptName?: string,
    discountLbp?: number,
    discountNote?: string
  ) =>
    electronAPI.ipcRenderer.invoke(
      'open-receipts:update',
      receiptId,
      items,
      receiptName,
      discountLbp,
      discountNote
    ),

  deleteOpenReceipt: (receiptId: string) =>
    electronAPI.ipcRenderer.invoke('open-receipts:delete', receiptId),

  completeSale: (data: {
    items: {
      productId: string
      quantity: number
    }[]
    paymentMethod: 'USD' | 'LBP' | 'MIXED'
    amountUsd: number
    amountLbp: number
    saleType?: 'cash' | 'credit'
    customerId?: string
    discountLbp?: number
    discountNote?: string
  }) => electronAPI.ipcRenderer.invoke('checkout:complete-sale', data),

  recordCustomerDebtPayment: (data: {
    customerId: string
    saleId: string
    amountUsd: number
    amountLbp: number
    notes?: string
  }) => electronAPI.ipcRenderer.invoke('customers:record-debt-payment', data),

  correctCustomerDebtPayment: (data: {
    paymentId: string
    amountUsd: number
    amountLbp: number
    notes?: string
    reason: string
  }) => electronAPI.ipcRenderer.invoke('customers:correct-debt-payment', data),

  // Customer management
  getCustomers: (search = '') => electronAPI.ipcRenderer.invoke('customers:get-all', search),

  createCustomer: (data: { fullName: string; phone?: string; notes?: string }) =>
    electronAPI.ipcRenderer.invoke('customers:create', data),

  getCustomerDetails: (customerId: string) =>
    electronAPI.ipcRenderer.invoke('customers:get-details', customerId),

  getCustomerReceipts: (customerId: string) =>
    electronAPI.ipcRenderer.invoke('customers:get-receipts', customerId),

  getCustomerPayments: (customerId: string) =>
    electronAPI.ipcRenderer.invoke('customers:get-payments', customerId),

  getCustomerDebtPaymentAudit: (paymentId: string) =>
    electronAPI.ipcRenderer.invoke('customers:get-payment-audit', paymentId),

  getCheckoutExchangeRate: () => electronAPI.ipcRenderer.invoke('checkout:get-exchange-rate'),

  // Customer display
  setCustomerDisplayWelcome: () => electronAPI.ipcRenderer.invoke('customer-display:welcome'),

  setCustomerDisplayTotal: (totalLbp: number) =>
    electronAPI.ipcRenderer.invoke('customer-display:total', totalLbp),

  setCustomerDisplayThankYou: () => electronAPI.ipcRenderer.invoke('customer-display:thank-you'),

  openCashDrawer: (openingUsd: number, openingLbp: number) =>
    electronAPI.ipcRenderer.invoke('cash-drawer:open', openingUsd, openingLbp),

  getCurrentCashDrawer: () => electronAPI.ipcRenderer.invoke('cash-drawer:get-current'),

  getManualCashMovementsByDate: (date: string) =>
    electronAPI.ipcRenderer.invoke('cash-drawer:get-manual-movements-by-date', date),

  getDetailedCashMovementsByDate: (fromDate: string, toDate: string) =>
    electronAPI.ipcRenderer.invoke('cash-drawer:get-detailed-movements-by-date', fromDate, toDate),

  getCashDrawerSessionsByDate: (date: string) =>
    electronAPI.ipcRenderer.invoke('cash-drawer:get-sessions-by-date', date),

  updateCashDrawerSession: (
    drawerId: string,
    openingUsd: number,
    openingLbp: number,
    actualUsd: number | null,
    actualLbp: number | null
  ) =>
    electronAPI.ipcRenderer.invoke(
      'cash-drawer:update-session',
      drawerId,
      openingUsd,
      openingLbp,
      actualUsd,
      actualLbp
    ),

  recordCashMovement: (
    movementType: 'cash_in' | 'cash_out',
    currency: 'USD' | 'LBP',
    amount: number,
    reason: string
  ) =>
    electronAPI.ipcRenderer.invoke(
      'cash-drawer:record-movement',
      movementType,
      currency,
      amount,
      reason
    ),

  closeCashDrawer: (actualUsd: number, actualLbp: number) =>
    electronAPI.ipcRenderer.invoke('cash-drawer:close', actualUsd, actualLbp),
  getSalesHistory: (filters?: {
    cashierId?: string
    startDate?: string
    endDate?: string
    search?: string
    paymentStatus?: 'paid' | 'partially_paid' | 'unpaid' | 'voided'
  }) => electronAPI.ipcRenderer.invoke('sales:get-history', filters),

  getSaleDetails: (saleId: string) => electronAPI.ipcRenderer.invoke('sales:get-details', saleId),

  getCashierSalesSummary: (startDate?: string, endDate?: string) =>
    electronAPI.ipcRenderer.invoke('sales:get-cashier-summary', startDate, endDate),

  voidSale: (saleId: string, reason?: string) =>
    electronAPI.ipcRenderer.invoke('sales:void', saleId, reason),

  correctSale: (
    saleId: string,
    data: {
      items: {
        productId: string
        quantity: number
        unitPriceLbp: number
      }[]
      reason: string
    }
  ) => electronAPI.ipcRenderer.invoke('sales:correct', saleId, data),

  getFinancialReport: (startDate?: string, endDate?: string) =>
    electronAPI.ipcRenderer.invoke('reports:get-financial', startDate, endDate),

  getProfitLossReport: (startDate?: string, endDate?: string) =>
    electronAPI.ipcRenderer.invoke('reports:get-profit-loss', startDate, endDate),

  getExpenses: (filters?: {
    startDate?: string
    endDate?: string
    category?: string
    currency?: 'USD' | 'LBP'
  }) => electronAPI.ipcRenderer.invoke('expenses:get-all', filters),

  addExpense: (data: {
    description: string
    category: string
    amount: number
    currency: 'USD' | 'LBP'
    paymentSource: 'drawer' | 'external'
    expenseDate: string
    notes?: string
  }) => electronAPI.ipcRenderer.invoke('expenses:add', data),

  updateExpense: (
    expenseId: string,
    data: {
      description: string
      category: string
      amount: number
      currency: 'USD' | 'LBP'
      paymentSource: 'drawer' | 'external'
      expenseDate: string
      notes?: string
      reason?: string
    }
  ) => electronAPI.ipcRenderer.invoke('expenses:update', expenseId, data),

  voidExpense: (expenseId: string, reason?: string) =>
    electronAPI.ipcRenderer.invoke('expenses:void', expenseId, reason),

  getExpenseAuditHistory: (expenseId: string) =>
    electronAPI.ipcRenderer.invoke('expenses:get-audit', expenseId)
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore
  window.electron = electronAPI
  // @ts-ignore
  window.api = api
}
