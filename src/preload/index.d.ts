import { ElectronAPI } from '@electron-toolkit/preload'

interface AdminCreationResult {
  success: boolean
  message: string
}

interface AdminLoginResult {
  success: boolean
  message: string
  user?: {
    id: string
    fullName: string
    username: string
    role: string
  }
}

interface Category {
  id: string
  name: string
  description: string | null
  is_active: boolean
  created_at: string
  updated_at: string
}

interface ActionResult {
  success: boolean
  message: string
}

interface Product {
  id: string
  internal_code: string
  barcode: string | null
  name: string
  category_id: string
  category_name: string
  purchase_price_lbp: string
  next_fifo_batch_id: string | null
  next_fifo_unit_cost_lbp: string | null
  next_fifo_remaining_quantity: string | null
  selling_price_lbp: string
  unit_type: 'piece' | 'kg'
  stock_quantity: string
  minimum_stock: string
  is_active: boolean
  show_in_quick_products: boolean
  created_at: string
  updated_at: string
}

interface ProductInput {
  name: string
  barcode?: string
  categoryId: string
  purchasePriceLbp: number
  sellingPriceLbp: number
  unitType: 'piece' | 'kg'
  stockQuantity: number
  showInQuickProducts?: boolean
  minimumStock: number
  initialPurchase?: import('../shared/productPurchase').InitialProductPurchase
}

interface InventoryItem {
  id: string
  internal_code: string
  name: string
  category_name: string
  barcode: string | null
  unit_type: 'piece' | 'kg'
  stock_quantity: string
  minimum_stock: string
  is_active: boolean
}

interface StockMovement {
  id: string
  product_id: string
  product_name: string
  movement_type: string
  quantity_change: string
  quantity_before: string
  quantity_after: string
  reason?: string | null
  user_id: string | null
  user_name: string | null
  created_at: string
}

interface Cashier {
  id: string
  full_name: string
  username: string
  is_active: boolean
  created_at: string
}

interface CheckoutProduct {
  id: string
  internal_code: string
  barcode: string | null
  name: string
  category_name: string
  selling_price_lbp: string
  unit_type: 'piece' | 'kg'
  stock_quantity: string
}

type SaleItemInput =
  | {
      itemType: 'product'
      productId: string
      quantity: number
    }
  | {
      itemType: 'offer'
      offerId: string
      quantity: number
    }
interface CompleteSaleInput {
  items: SaleItemInput[]
  paymentMethod: 'USD' | 'LBP' | 'MIXED'
  amountUsd: number
  amountLbp: number
  saleType?: 'cash' | 'credit'
  customerId?: string
  discountLbp?: number
  discountNote?: string
}

interface CustomerDebtPaymentInput {
  customerId: string
  saleId: string
  amountUsd: number
  amountLbp: number
  notes?: string
}

interface SaleResult {
  success: boolean
  message: string
  saleNumber?: string
  totalLbp?: number
  totalUsd?: number
  originalSubtotalLbp?: number
  discountLbp?: number
  discountNote?: string | null
  changeUsd?: number
  changeLbp?: number
  cashierName?: string
  date?: string
  receiptItems?: {
    name: string
    quantity: number
    unitType: 'piece' | 'kg'
    unitPriceLbp: number
    subtotalLbp: number
  }[]
}

interface DrawerBalance {
  drawerId: string
  name: string
  status: 'open' | 'closed'
  openingUsd: number
  openingLbp: number
  expectedUsd: number
  expectedLbp: number
  openedAt: string
}

interface DrawerResult {
  success: boolean
  message: string
  drawer?: DrawerBalance
}

interface ManualCashMovement {
  id: string
  movementType: 'cash_in' | 'cash_out'
  currency: 'USD' | 'LBP'
  amount: number
  reason: string | null
  createdAt: string
}

interface DetailedCashMovement {
  id: string
  movementType: string
  currency: 'USD' | 'LBP'
  direction: 'IN' | 'OUT'
  amount: number
  reason: string | null
  createdAt: string
  saleNumber: number | null
  userName: string
}

interface SalesHistoryFilters {
  cashierId?: string
  startDate?: string
  endDate?: string
  search?: string
  paymentStatus?: 'paid' | 'partially_paid' | 'unpaid' | 'voided'
}

interface SaleHistoryItem {
  id: string
  saleNumber: string
  cashierId: string
  cashierName: string
  totalLbp: number
  originalSubtotalLbp: number
  discountLbp: number
  discountNote: string | null
  exchangeRate: number
  paymentMethod: 'USD' | 'LBP' | 'MIXED' | null
  amountUsd: number
  amountLbp: number
  changeLbp: number
  paymentStatus: string
  createdAt: string
}

interface SaleDetails {
  sale: SaleHistoryItem
  items: {
    id: string
    itemType: 'product' | 'offer'
    productId: string | null
    offerId: string | null
    name: string
    quantity: number
    unitType: 'piece' | 'kg'
    unitPriceLbp: number
    subtotalLbp: number
    components: {
      snapshotId: string
      productId: string
      productName: string
      unitType: 'piece' | 'kg'
      quantityPerOffer: number
      totalQuantity: number
      allocations: {
        batchId: string
        quantity: number
        unitCostLbp: number | null
      }[]
    }[]
  }[]
}

interface CashierSalesSummary {
  cashierId: string
  cashierName: string
  transactionCount: number
  refundedCount: number
  totalSalesLbp: number
  amountUsd: number
  amountLbp: number
  changeLbp: number
}

interface FinancialReport {
  sales: {
    transactionCount: number
    paidCount: number
    partiallyPaidCount: number
    unpaidCount: number
    refundedCount: number
    voidedCount: number
    totalSalesLbp: number
  }

  salesTrend: {
    date: string
    paidSalesLbp: number
    paidTransactions: number
    voidedTransactions: number
    grossProfitLbp: number | null
  }[]
  payments: {
    originalUsd: number
    originalLbp: number
    originalChangeLbp: number
  }

  cashMovements: {
    currency: 'USD' | 'LBP'
    movementType: string
    direction: 'IN' | 'OUT'
    total: number
  }[]

  cashOutBreakdown: {
    category:
      'customer_change' | 'correction_refunds' | 'void_reversals' | 'admin_withdrawals' | 'other'
    currency: 'USD' | 'LBP'
    total: number
  }[]

  cashiers: {
    cashierId: string
    cashierName: string
    transactionCount: number
    totalSalesLbp: number
  }[]

  currentDrawer: {
    drawerId: string
    openingUsd: number
    openingLbp: number
    expectedUsd: number
    expectedLbp: number
    exchangeRate: number | null
    totalOpeningLbp: number | null
    trueExpectedBalanceLbp: number | null
  } | null

  drawerHistory: {
    drawerId: string
    name: string
    status: 'open' | 'closed'
    openingUsd: number
    openingLbp: number
    expectedUsd: number
    expectedLbp: number
    actualUsd: number | null
    actualLbp: number | null
    exchangeRate: number | null
    expectedTotalLbp: number | null
    expectedTotalUsd: number | null
    actualTotalLbp: number | null
    actualTotalUsd: number | null
    differenceTotalLbp: number | null
    differenceTotalUsd: number | null
    openedAt: string
    closedAt: string | null
    openedByName: string
    closedByName: string | null
  }[]
}

interface Customer {
  id: string
  full_name: string
  phone: string | null
  notes: string | null
  is_active: boolean
  created_at: string
  total_purchases_lbp: number
  total_paid_lbp: number
  outstanding_debt_lbp: number
}

interface CustomerReceipt {
  id: string
  sale_number: string
  cashier_name: string
  total_lbp: number
  original_subtotal_lbp: number
  discount_lbp: number
  payment_status: string
  created_at: string
  total_paid_lbp: number
  remaining_debt_lbp: number
}

interface CustomerDebtPayment {
  id: string
  sale_id: string
  sale_number: string
  payment_type: 'initial' | 'repayment'
  amount_usd: number
  amount_lbp: number
  exchange_rate_lbp_per_usd: number
  total_lbp_equivalent: number
  notes: string | null
  cashier_name: string
  created_at: string
}

interface CustomerDebtPaymentAudit {
  id: string
  payment_id: string
  original_amount_usd: number
  original_amount_lbp: number
  original_exchange_rate: number
  original_total_lbp_equivalent: number
  original_notes: string | null
  corrected_amount_usd: number
  corrected_amount_lbp: number
  corrected_exchange_rate: number
  corrected_total_lbp_equivalent: number
  corrected_notes: string | null
  correction_reason: string
  corrected_by_name: string
  created_at: string
}

interface POSApi {
  // Historical data cleanup
  getHistoricalCleanupStatus: () => Promise<{
    databaseName: string
    available: boolean
    previewAvailable: boolean
    executionAvailable: boolean
    productionEnabled: boolean
    testMode: boolean
    rollbackOnly: boolean
    busy: boolean
    commitTestAvailable: boolean
  }>

  getHistoricalCleanupHistory: () => Promise<{
    databaseName: string
    totalReturned: number
    records: {
      id: string
      cutoff_date: string
      cutoff_at: string
      timezone_name: string
      executed_by: string
      administrator_name: string
      status: 'running' | 'completed' | 'failed'
      backup_filename: string
      backup_sha256: string
      backup_verified_at: string
      report_exports: unknown[]
      preview_summary: Record<string, unknown>
      deleted_record_counts: Record<string, unknown>
      archived_record_counts: Record<string, unknown>
      integrity_results: Record<string, unknown>
      database_size_before_bytes: string | null
      database_size_after_bytes: string | null
      started_at: string
      completed_at: string | null
      error_message: string | null
    }[]
  }>

  previewHistoricalCleanup: (cutoffDate: string) => Promise<{
    databaseName: string
    cutoffDate: string
    totals: {
      standardDeletedRecords: number
      standardArchivedRecords: number
      modernLedgerRecords: number
      modernLedgerSegments: number
      totalDeletedRecords: number
      totalArchivedRecords: number
      netRecordReduction: number
      hasEligibleRecords: boolean
    }
    previewId: string | null
    createdAt: string | null
    expiresAt: string | null
    deletionAvailable: boolean
    testMode: true
    rollbackOnly: true
    executionAvailable: boolean
  }>

  executeHistoricalCleanup: (request: {
    cutoffDate: string
    previewId: string
    manualBackupFilename: string
    reportExportsConfirmed: boolean
    deletionConfirmed: boolean
  }) => Promise<{
    success: boolean
    testMode: true
    rollbackCompleted: true
    commitCompleted: false
    databaseName: string
    cutoffDate: string
    deletedRecords: number
    archivedRecords: number
    permanentDeletions: 0
    manualBackupFilename: string
    safetyBackupFilename: string
    elapsedSeconds: number
    message: string
  }>

  executeHistoricalCleanupCommitTest: (request: {
    cutoffDate: string
    previewId: string
    manualBackupFilename: string
    reportExportsConfirmed: boolean
    deletionConfirmed: boolean
  }) => Promise<{
    success: boolean
    testMode: true
    rollbackCompleted: false
    commitCompleted: true
    databaseName: string
    cutoffDate: string
    runId: string
    deletedRecords: number
    archivedRecords: number
    manualBackupFilename: string
    safetyBackupFilename: string
    auditVerified: boolean
    elapsedSeconds: number
    message: string
  }>

  executeHistoricalCleanupProductionCommit: (request: {
    cutoffDate: string
    previewId: string
    manualBackupFilename: string
    reportExportsConfirmed: boolean
    deletionConfirmed: boolean
  }) => Promise<{
    success: boolean
    testMode: false
    rollbackCompleted: false
    commitCompleted: true
    databaseName: string
    cutoffDate: string
    runId: string
    deletedRecords: number
    archivedRecords: number
    permanentDeletions: number
    manualBackupFilename: string
    safetyBackupFilename: string
    auditVerified: boolean
    elapsedSeconds: number
    message: string
  }>

  // Customer display
  setCustomerDisplayWelcome: () => Promise<{
    success: boolean
    message: string
    mode: 'physical'
  }>

  setCustomerDisplayTotal: (totalLbp: number) => Promise<{
    success: boolean
    message: string
    mode: 'physical'
  }>

  setCustomerDisplayThankYou: () => Promise<{
    success: boolean
    message: string
    mode: 'physical'
  }>

  getCheckoutExchangeRate: () => Promise<number | null>

  openCashDrawer: (openingUsd: number, openingLbp: number) => Promise<DrawerResult>

  getCurrentCashDrawer: () => Promise<DrawerResult>

  getManualCashMovementsByDate: (date: string) => Promise<ManualCashMovement[]>

  getDetailedCashMovementsByDate: (
    fromDate: string,
    toDate: string
  ) => Promise<DetailedCashMovement[]>

  getCashDrawerSessionsByDate: (date: string) => Promise<CashDrawerSessionHistory[]>

  updateCashDrawerSession: (
    drawerId: string,
    openingUsd: number,
    openingLbp: number,
    actualUsd: number | null,
    actualLbp: number | null
  ) => Promise<{
    success: boolean
    message: string
  }>

  recordCashMovement: (
    movementType: 'cash_in' | 'cash_out',
    currency: 'USD' | 'LBP',
    amount: number,
    reason: string
  ) => Promise<DrawerResult>

  closeCashDrawer: (
    actualUsd: number,
    actualLbp: number
  ) => Promise<{
    success: boolean
    message: string
    expectedUsd?: number
    expectedLbp?: number
    actualUsd?: number
    actualLbp?: number
    differenceUsd?: number
    differenceLbp?: number
    exchangeRate?: number
    expectedTotalLbp?: number
    expectedTotalUsd?: number
    actualTotalLbp?: number
    actualTotalUsd?: number
    differenceTotalLbp?: number
    differenceTotalUsd?: number
  }>

  getSalesHistory: (filters?: SalesHistoryFilters) => Promise<SaleHistoryItem[]>

  getSaleDetails: (saleId: string) => Promise<SaleDetails | null>

  getCashierSalesSummary: (startDate?: string, endDate?: string) => Promise<CashierSalesSummary[]>

  voidSale: (
    saleId: string,
    reason?: string
  ) => Promise<{
    success: boolean
    message: string
  }>

  correctSale: (
    saleId: string,
    data: {
      items: (
        | {
            itemType: 'product'
            productId: string
            quantity: number
            unitPriceLbp: number
          }
        | {
            itemType: 'offer'
            offerId: string
            quantity: number
            unitPriceLbp: number
            saleItemId: string
          }
      )[]
      reason: string
    }
  ) => Promise<{
    success: boolean
    message: string
  }>

  getExpenses: (filters?: {
    startDate?: string
    endDate?: string
    category?: string
    currency?: 'USD' | 'LBP'
  }) => Promise<
    {
      id: string
      description: string
      category: string
      amount: number
      currency: 'USD' | 'LBP'
      paymentSource: 'drawer' | 'external'
      expenseDate: string
      notes: string | null
      drawerId: string | null
      createdBy: string
      createdByName: string
      createdAt: string
    }[]
  >

  addExpense: (data: {
    description: string
    category: string
    amount: number
    currency: 'USD' | 'LBP'
    paymentSource: 'drawer' | 'external'
    expenseDate: string
    notes?: string
  }) => Promise<{
    success: boolean
    message: string
    expense?: {
      id: string
      description: string
      category: string
      amount: number
      currency: 'USD' | 'LBP'
      paymentSource: 'drawer' | 'external'
      expenseDate: string
      notes: string | null
      drawerId: string | null
      createdBy: string
      createdByName: string
      createdAt: string
    }
  }>

  getFinancialReport: (startDate?: string, endDate?: string) => Promise<FinancialReport>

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
  ) => Promise<{
    success: boolean
    message: string
  }>

  voidExpense: (
    expenseId: string,
    reason?: string
  ) => Promise<{
    success: boolean
    message: string
  }>

  getExpenseAuditHistory: (expenseId: string) => Promise<
    {
      id: string
      expenseId: string
      adminId: string
      actionType: 'created' | 'updated' | 'voided'
      reason: string | null
      oldData: unknown
      newData: unknown
      createdAt: string
    }[]
  >
  getProfitLossReport: (
    startDate?: string,
    endDate?: string
  ) => Promise<{
    period: {
      startDate: string | null
      endDate: string | null
    }
    revenueLbp: number
    costOfGoodsSoldLbp: number
    grossProfitLbp: number | null
    grossMarginPercent: number | null
    totalSaleItems: number
    missingCostItems: number
    costCoveragePercent: number
    operatingExpensesLbp: number
    operatingExpensesUsd: number
    operatingExpensesUsdLbp: number
    totalOperatingExpensesLbp: number
    missingUsdRates: number

    netProfitLbpBeforeUsdExpenses: number | null
    netProfitLbp: number | null
    expenseCount: number
    monthly: {
      month: string
      revenueLbp: number
      costOfGoodsSoldLbp: number
      grossProfitLbp: number | null
      operatingExpensesLbp: number
      netProfitLbp: number | null
      missingCostItems: number
      missingUsdRates: number
      operatingExpensesUsd: number
      operatingExpensesUsdLbp: number
      totalOperatingExpensesLbp: number
    }[]

    products: {
      productId: string
      productName: string
      quantitySold: number
      revenueLbp: number
      costOfGoodsSoldLbp: number
      grossProfitLbp: number | null
      profitMarginPercent: number | null
      missingCostItems: number
    }[]
  }>

  printReceipt: (heightMicrons: number) => Promise<{
    success: boolean
    message: string
  }>
  createReceiptDiagnosticPdf: (heightMicrons: number) => Promise<{
    success: boolean
    message: string
    path?: string
  }>
  printReceiptDirect: (imageDataUrl: string) => Promise<{
    success: boolean
    message: string
    output: string
  }>

  getAdminProducts: (
    search: string,
    display: 'recent' | 'deactivated' | 'quick'
  ) => Promise<{
    products: Product[]
    totalCount: number
  }>

  getProductHistory: (productId: string) => Promise<{
    product: {
      id: string
      name: string
      purchase_price_lbp: number
      selling_price_lbp: number
      stock_quantity: number
      unit_type: 'piece' | 'kg'
    }
    batches: {
      id: string
      batch_type: string
      original_quantity: number
      remaining_quantity: number
      sold_quantity: number
      manually_removed_quantity: number
      unit_cost_lbp: number | null
      received_at: string
      supplier_name: string | null
      invoice_number: string | null
      expiry_date: string | null
      alert_date: string | null
    }[]

    nextFifoBatch: {
      id: string
      remaining_quantity: number
      unit_cost_lbp: number | null
      received_at: string
      expiry_date: string | null
      alert_date: string | null
    } | null

    priceChanges: {
      id: string
      change_type: string
      previous_purchase_price_lbp: number | null
      new_purchase_price_lbp: number
      previous_selling_price_lbp: number | null
      new_selling_price_lbp: number
      admin_name: string | null
      created_at: string
    }[]
  }>

  // FIFO batch management (Admin only)
  getProductBatches: (productId: string) => Promise<
    {
      id: string
      product_id: string
      product_name: string
      unit_type: 'piece' | 'kg'
      batch_type: 'opening' | 'purchase' | 'adjustment'
      original_quantity: number
      remaining_quantity: number
      sold_quantity: number
      unit_cost_lbp: number | null
      received_at: string
      supplier_name: string | null
      invoice_number: string | null
    }[]
  >

  getBatchAuditHistory: (
    batchId: string,
    fromDate: string,
    toDate: string
  ) => Promise<
    {
      id: string
      event_type: string
      created_at: string
      quantity: number | null
      quantity_change: number | null
      previous_quantity: number | null
      new_quantity: number | null
      unit_cost_lbp: number | null
      previous_cost_lbp: number | null
      new_cost_lbp: number | null
      supplier_name: string | null
      invoice_number: string | null
      previous_supplier_name: string | null
      new_supplier_name: string | null
      previous_invoice_number: string | null
      new_invoice_number: string | null
      receipt_number: string | null
      cashier_name: string | null
      admin_name: string | null
      previous_expiry_date: string | null
      new_expiry_date: string | null
      previous_alert_date: string | null
      new_alert_date: string | null
      reason: string | null
      related_batch_id: string | null
    }[]
  >

  correctBatchCost: (
    productId: string,
    batchId: string,
    newUnitCostLbp: number,
    reason: string
  ) => Promise<ActionResult>

  correctBatchDetails: (
    productId: string,
    batchId: string,
    newUnitCostLbp: number | null,
    supplierName: string,
    invoiceNumber: string,
    reason: string
  ) => Promise<{
    success: boolean
    message: string
    adjustmentBatchId?: string | null
  }>

  correctBatchExpiryDates: (
    productId: string,
    batchId: string,
    expiryDate: string | null,
    alertDate: string | null,
    reason: string
  ) => Promise<ActionResult>

  addStockToExistingBatch: (
    productId: string,
    batchId: string,
    quantity: number,
    reason: string
  ) => Promise<{
    success: boolean
    message: string
  }>

  // Supplier Return Management

  createSupplierReturn: (data: {
    productId: string
    batchId: string
    quantity?: number
    returnAllRemaining: boolean
    reason: string
  }) => Promise<{
    success: boolean
    message: string
    returnId?: string
    stockMovementId?: string
    returnedQuantity?: number
    remainingQuantity?: number
  }>

  getSupplierReturns: (batchId: string) => Promise<{
    success: boolean
    message?: string
    returns?: {
      id: string
      product_id: string
      batch_id: string
      supplier_name: string | null
      invoice_number: string | null
      original_quantity: number
      current_quantity: number
      unit_cost_lbp: number | null
      reason: string
      created_at: string
      created_by_name: string | null
      corrections: {
        id: number
        previousQuantity: number
        newQuantity: number
        quantityChange: number
        reason: string
        createdAt: string
        changedBy: string | null
      }[]
    }[]
  }>

  correctSupplierReturn: (
    returnId: string,
    newQuantity: number,
    reason: string
  ) => Promise<{
    success: boolean
    message: string
    returnId?: string
    previousQuantity?: number
    newQuantity?: number
    inventoryChange?: number
    remainingQuantity?: number
  }>

  previewStockReconciliation: (
    productId: string,
    physicalStock: number,
    allocations: {
      batchId: string | null
      quantity: number
    }[]
  ) => Promise<{
    productId: string
    productName: string
    unitType: 'piece' | 'kg'
    currentStock: number
    physicalStock: number
    difference: number
    allocations: {
      batchId: string
      batchType: string
      unitCostLbp: number | null
      currentRemaining: number
      quantityChange: number
      resultingRemaining: number
    }[]
  }>

  getInventoryReconciliationHistory: (
    productId: string,
    selectedMonth?: string | null
  ) => Promise<
    {
      id: string
      product_id: string
      product_name: string
      previous_stock: number
      physical_stock: number
      quantity_change: number
      reason: string
      created_by_name: string | null
      created_at: string
      allocations: {
        id: string
        batch_id: string
        stock_movement_id: string
        batch_type: string
        previous_remaining_quantity: number
        quantity_change: number
        resulting_remaining_quantity: number
        unit_cost_lbp: number | null
      }[]
    }[]
  >

  applyStockReconciliation: (
    productId: string,
    physicalStock: number,
    expectedCurrentStock: number,
    allocations: {
      batchId: string | null
      quantity: number
    }[],
    reason: string
  ) => Promise<{
    success: boolean
    message: string
    createdBatchIds?: string[]
  }>

  checkDatabaseConfig: () => Promise<boolean>

  testDatabaseConfig: (config: {
    host: string
    port: number
    database: string
    user: string
    password: string
  }) => Promise<{
    success: boolean
    message: string
  }>

  saveDatabaseConfig: (config: {
    host: string
    port: number
    database: string
    user: string
    password: string
  }) => Promise<{
    success: boolean
    message: string
  }>

  testDatabase: () => Promise<{
    success: boolean
    message: string
  }>

  hasAdmin: () => Promise<boolean>

  createInitialAdmin: (
    fullName: string,
    username: string,
    password: string
  ) => Promise<AdminCreationResult>

  getProducts: () => Promise<Product[]>

  // Virtual Offers (Admin only)
  getOffers: () => Promise<
    {
      id: string
      name: string
      description: string | null
      selling_price_lbp: number
      profit_method: 'percentage' | 'fixed'
      profit_value: number
      profit_currency: 'LBP' | 'USD'
      is_active: boolean
      component_count: number
      created_at: string
      updated_at: string
    }[]
  >

  // Active offers available to Cashier Checkout
  getCheckoutOffers: () => Promise<
    {
      id: string
      name: string
      selling_price_lbp: number
    }[]
  >

  getOfferDetails: (offerId: string) => Promise<{
    id: string
    name: string
    description: string | null
    selling_price_lbp: number
    profit_method: 'percentage' | 'fixed'
    profit_value: number
    profit_currency: 'LBP' | 'USD'
    is_active: boolean
    component_count: number
    created_at: string
    updated_at: string
    components: {
      product_id: string
      product_name: string
      unit_type: 'piece' | 'kg'
      quantity_per_offer: number
      stock_quantity: number
      next_fifo_batch_id: string | null
      next_fifo_unit_cost_lbp: number | null
      next_fifo_remaining_quantity: number | null
    }[]
  } | null>

  createOffer: (data: {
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
  }) => Promise<string>

  updateOffer: (
    offerId: string,
    data: {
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
  ) => Promise<void>

  toggleOffer: (offerId: string) => Promise<void>

  getDashboardData: () => Promise<{
    todaySalesUsd: number
    todaySalesLbp: number
    todayTransactions: number
    totalProducts: number
    lowStockProducts: numberr
    inventory: {
      totalProducts: number
      lowStock: number
      outOfStock: number
    }
    recentSales: {
      saleNumber: string
      cashierName: string
      totalLbp: number
      createdAt: string
      paymentStatus: string
    }[]
  }>

  addProduct: (data: ProductInput) => Promise<ActionResult>

  updateProduct: (id: string, data: ProductInput) => Promise<ActionResult>

  recordProductPurchase: (
    id: string,
    purchase: import('../shared/productPurchase').ExistingProductPurchase
  ) => Promise<ActionResult>

  addProductStockManually: (
    id: string,
    data: import('../shared/productPurchase').ManualProductStockAddition
  ) => Promise<ActionResult>

  toggleProduct: (id: string) => Promise<ActionResult>

  loginAdmin: (username: string, password: string) => Promise<AdminLoginResult>

  getCategories: () => Promise<Category[]>

  addCategory: (name: string, description: string) => Promise<ActionResult>

  updateCategory: (id: string, name: string, description: string) => Promise<ActionResult>

  toggleCategory: (id: string) => Promise<ActionResult>

  getExchangeRate: () => Promise<number | null>

  getStoreSettings: () => Promise<{
    exchange_rate_lbp_per_usd: string | null
    updated_at: string
  } | null>

  updateExchangeRate: (rate: number) => Promise<ActionResult>

  createManualBackup: () => Promise<{
    success: boolean
    message: string
    backup?: {
      name: string
      size: number
      createdAt: string
    }
  }>

  getBackupHistory: () => Promise<
    {
      name: string
      size: number
      createdAt: string
    }[]
  >

  verifyBackup: (filename: string) => Promise<{
    success: boolean
    message: string
  }>

  restoreTestBackup: (filename: string) => Promise<{
    success: boolean
    message: string
  }>

  getInventory: () => Promise<InventoryItem[]>

  getInventoryDisplay: (
    search: string,
    display: 'recent' | 'low-stock' | 'out-of-stock'
  ) => Promise<InventoryItem[]>

  getInventoryExpiryAlerts: () => Promise<
    {
      product_id: string
      product_name: string
      batch_id: string
      unit_type: 'piece' | 'kg'
      remaining_quantity: number
      expiry_date: string
      alert_date: string
      status: 'expiring_soon' | 'expired'
    }[]
  >

  addStock: (productId: string, quantity: number, reason: string) => Promise<ActionResult>

  removeStock: (productId: string, quantity: number, reason: string) => Promise<ActionResult>

  adjustStock: (productId: string, quantity: number, reason: string) => Promise<ActionResult>

  getStockHistory: (productId?: string) => Promise<StockMovement[]>
  getStockHistoryForDate: (date: string) => Promise<StockMovement[]>

  getCashiers: () => Promise<Cashier[]>

  getActiveCashierOptions: () => Promise<{ id: string; full_name: string }[]>

  addCashier: (fullName: string, username: string, pin: string) => Promise<ActionResult>

  updateCashier: (
    id: string,
    fullName: string,
    username: string,
    pin?: string
  ) => Promise<ActionResult>

  toggleCashier: (id: string) => Promise<ActionResult>

  logout: () => Promise<ActionResult>

  getSession: () => Promise<{
    userId: string
    fullName: string
    username: string
    role: 'admin' | 'cashier'
  } | null>

  loginCashier: (username: string, pin: string) => Promise<AdminLoginResult>

  searchCheckoutProducts: (search: string) => Promise<CheckoutProduct[]>

  getQuickCheckoutProducts: () => Promise<CheckoutProduct[]>

  getCheckoutProductsByIds: (productIds: string[]) => Promise<CheckoutProduct[]>

  // Open Receipts
  // Open Receipts
  getOpenReceipts: () => Promise<
    {
      id: string
      receiptName: string | null
      items: (
        | { productId: string; offerId?: never; quantity: number }
        | { offerId: string; productId?: never; quantity: number }
      )[]
      discountLbp: number
      discountNote: string | null
      createdAt: string
      updatedAt: string
    }[]
  >

  createOpenReceipt: (receiptName?: string) => Promise<{
    id: string
    receiptName: string | null
    items: (
      | { productId: string; offerId?: never; quantity: number }
      | { offerId: string; productId?: never; quantity: number }
    )[]
    discountLbp: number
    discountNote: string | null
    createdAt: string
    updatedAt: string
  }>

  updateOpenReceipt: (
    receiptId: string,
    items: (
      | { productId: string; offerId?: never; quantity: number }
      | { offerId: string; productId?: never; quantity: number }
    )[],
    receiptName?: string,
    discountLbp?: number,
    discountNote?: string
  ) => Promise<ActionResult>

  deleteOpenReceipt: (receiptId: string) => Promise<ActionResult>
  completeSale: (data: CompleteSaleInput) => Promise<SaleResult>

  recordCustomerDebtPayment: (data: CustomerDebtPaymentInput) => Promise<{
    success: boolean
    message: string
    remainingDebtLbp?: number
  }>

  correctCustomerDebtPayment: (data: {
    paymentId: string
    amountUsd: number
    amountLbp: number
    notes?: string
    reason: string
  }) => Promise<{
    success: boolean
    message: string
    remainingDebtLbp?: number
  }>

  // Customer management
  getCustomers: (search?: string) => Promise<Customer[]>

  createCustomer: (data: { fullName: string; phone?: string; notes?: string }) => Promise<{
    id: string
    message: string
  }>

  getCustomerDetails: (customerId: string) => Promise<Customer | null>

  getCustomerReceipts: (customerId: string) => Promise<CustomerReceipt[]>

  getCustomerPayments: (customerId: string) => Promise<CustomerDebtPayment[]>

  getCustomerDebtPaymentAudit: (paymentId: string) => Promise<CustomerDebtPaymentAudit[]>
}
declare global {
  interface Window {
    electron: ElectronAPI
    api: POSApi
  }
}
