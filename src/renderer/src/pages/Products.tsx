import { useEffect, useRef, useState } from 'react'
import {
  Search,
  Plus,
  Pencil,
  Power,
  Package,
  CheckCircle,
  RefreshCw,
  X,
  History
} from 'lucide-react'
import {
  calculatePurchase,
  calculateSellingPrice,
  validateMoney,
  validateQuantity,
  type InitialProductPurchase,
  type ExistingProductPurchase,
  type ProductWriteInput,
  type ManualProductStockAddition,
  type ProfitMethod,
  type PurchaseCalculation,
  type PurchaseCurrency
} from '../../../shared/productPurchase'
import '../assets/products.css'
import '../assets/product-pricing.css'
import OffersManager from '../components/OffersManager'
interface Category {
  id: string
  name: string
  is_active: boolean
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

interface ProductForm {
  name: string
  barcode: string
  categoryId: string
  purchasePriceLbp: string
  sellingPriceLbp: string
  unitType: 'piece' | 'kg'
  stockQuantity: string
  minimumStock: string
  showInQuickProducts: boolean
}

interface PurchaseForm {
  currency: PurchaseCurrency
  lineTotalOriginal: string
  tvaPercent: string
  supplierName: string
  invoiceNumber: string
  notes: string
}

type ProductDisplay = 'recent' | 'deactivated' | 'quick'

interface SupplierReturnCorrection {
  id: number
  previousQuantity: number
  newQuantity: number
  quantityChange: number
  reason: string
  createdAt: string
  changedBy: string | null
}

interface SupplierReturn {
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
  corrections: SupplierReturnCorrection[]
}

type BatchManageTab = 'supplier-return' | 'damage' | 'quantity' | 'details'

const emptyForm: ProductForm = {
  name: '',
  barcode: '',
  categoryId: '',
  purchasePriceLbp: '',
  sellingPriceLbp: '',
  unitType: 'piece',
  stockQuantity: '',
  minimumStock: '0',
  showInQuickProducts: false
}

const emptyPurchase: PurchaseForm = {
  currency: 'USD',
  lineTotalOriginal: '',
  tvaPercent: '0',
  supplierName: '',
  invoiceNumber: '',
  notes: ''
}

function formatNumberInput(value: string): string {
  const [integer, fraction] = value.split('.')
  const formatted = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return fraction === undefined ? formatted : `${formatted}.${fraction}`
}

// Keep the decimal digits entered by the administrator. Validation reports
// excessive precision instead of silently changing an entered amount.
function normalizeNumberInput(value: string, previous: string): string {
  const normalized = value.replace(/,/g, '').replace(/\s/g, '')
  return /^-?\d*(?:\.\d*)?$/.test(normalized) ? normalized : previous
}

function formatLbp(value: string | number): string {
  return `${Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 })} LBP`
}

function formatUsd(value: string | number, rate: number | null): string {
  if (value === '' || !Number.isFinite(Number(value))) return '—'
  if (!rate || !Number.isFinite(rate) || rate <= 0) return 'Exchange rate not set'
  return `$${(Number(value) / rate).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4
  })}`
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

function Products(): React.JSX.Element {
  const [products, setProducts] = useState<Product[]>([])
  const [totalProductCount, setTotalProductCount] = useState(0)
  const [exchangeRate, setExchangeRate] = useState<number | null>(null)
  const [search, setSearch] = useState('')
  const [productDisplay, setProductDisplay] = useState<ProductDisplay>('recent')
  const [activeTab, setActiveTab] = useState<'products' | 'offers'>('products')

  const [refreshVersion, setRefreshVersion] = useState(0)
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [pageError, setPageError] = useState('')
  const [toggleId, setToggleId] = useState<string | null>(null)
  const [productToDeactivate, setProductToDeactivate] = useState<Product | null>(null)
  const [productToActivate, setProductToActivate] = useState<Product | null>(null)

  const [modalOpen, setModalOpen] = useState(false)
  const [openingForm, setOpeningForm] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingNextFifoBatch, setEditingNextFifoBatch] = useState<{
    id: string
    remaining_quantity: number
    unit_cost_lbp: number | null
  } | null>(null)

  const [historyProductId, setHistoryProductId] = useState<string | null>(null)
  const [productHistory, setProductHistory] = useState<Awaited<
    ReturnType<typeof window.api.getProductHistory>
  > | null>(null)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [historySuccess, setHistorySuccess] = useState('')
  const [historyTab, setHistoryTab] = useState<'batches' | 'prices'>('batches')

  const [batchFromDate, setBatchFromDate] = useState(() => {
    const today = new Date()
    const localDate = new Date(today.getTime() - today.getTimezoneOffset() * 60000)
    return localDate.toISOString().slice(0, 10)
  })

  const [batchToDate, setBatchToDate] = useState(() => {
    const today = new Date()
    const localDate = new Date(today.getTime() - today.getTimezoneOffset() * 60000)
    return localDate.toISOString().slice(0, 10)
  })

  const [appliedBatchDateRange, setAppliedBatchDateRange] = useState(() => {
    const today = new Date()
    const localDate = new Date(today.getTime() - today.getTimezoneOffset() * 60000)
    const date = localDate.toISOString().slice(0, 10)

    return { from: date, to: date }
  })

  const [batchDateFilterError, setBatchDateFilterError] = useState('')
  const [batchSearch, setBatchSearch] = useState('')

  const [batchView, setBatchView] = useState<'active' | 'all'>('active')
  const [selectedAuditBatch, setSelectedAuditBatch] = useState<string | null>(null)

  const [batchAuditHistory, setBatchAuditHistory] = useState<Awaited<
    ReturnType<typeof window.api.getBatchAuditHistory>
  > | null>(null)

  const [batchAuditLoading, setBatchAuditLoading] = useState(false)
  const [batchAuditError, setBatchAuditError] = useState('')
  const [batchAuditFilter, setBatchAuditFilter] = useState<
    'all' | 'additions' | 'metadata' | 'cost' | 'quantity' | 'sales' | 'expiry'
  >('all')

  const [batchAuditDate, setBatchAuditDate] = useState('today')
  const [batchAuditRangeOpen, setBatchAuditRangeOpen] = useState(false)

  const [batchAuditFromDate, setBatchAuditFromDate] = useState('')
  const [batchAuditToDate, setBatchAuditToDate] = useState('')
  const [batchAuditRangeError, setBatchAuditRangeError] = useState('')

  const [selectedManageBatch, setSelectedManageBatch] = useState<string | null>(null)

  const [batchDetailsPanel, setBatchDetailsPanel] = useState<
    'add-stock' | 'correct-details' | 'expiry' | null
  >(null)

  // FIFO batch expiry correction
  const [batchExpiryDate, setBatchExpiryDate] = useState('')
  const [batchAlertDate, setBatchAlertDate] = useState('')
  const [batchExpiryReason, setBatchExpiryReason] = useState('')
  const [batchExpiryError, setBatchExpiryError] = useState('')

  const [batchCostInput, setBatchCostInput] = useState('')
  const [batchCorrectionReason, setBatchCorrectionReason] = useState('')

  const [batchManageTab, setBatchManageTab] = useState<BatchManageTab>('supplier-return')

  const [supplierReturnQuantity, setSupplierReturnQuantity] = useState('')

  const [supplierReturnAllRemaining, setSupplierReturnAllRemaining] = useState(false)

  const [supplierReturnReason, setSupplierReturnReason] = useState('')

  const [supplierReturns, setSupplierReturns] = useState<SupplierReturn[]>([])

  const [supplierReturnsLoading, setSupplierReturnsLoading] = useState(false)

  const [selectedSupplierReturn, setSelectedSupplierReturn] = useState<string | null>(null)

  const [correctedReturnQuantity, setCorrectedReturnQuantity] = useState('')

  const [supplierReturnError, setSupplierReturnError] = useState('')

  const [batchSupplierName, setBatchSupplierName] = useState('')
  const [batchInvoiceNumber, setBatchInvoiceNumber] = useState('')

  const [batchManageSaving, setBatchManageSaving] = useState(false)
  const [batchManageError, setBatchManageError] = useState('')

  const [addStockQuantity, setAddStockQuantity] = useState('')
  const [addStockReason, setAddStockReason] = useState('')
  const [addStockError, setAddStockError] = useState('')

  const [form, setForm] = useState<ProductForm>(emptyForm)
  const [categories, setCategories] = useState<Category[]>([])
  const [modalRate, setModalRate] = useState<number | null>(null)
  const [initialPurchaseEnabled, setInitialPurchaseEnabled] = useState(true)
  const [purchase, setPurchase] = useState<PurchaseForm>(emptyPurchase)
  const [showExistingPurchase, setShowExistingPurchase] = useState(false)

  // Shared expiry information for the selected stock addition.
  const [expiryDate, setExpiryDate] = useState('')
  const [alertDate, setAlertDate] = useState('')

  // Manual stock addition when editing an existing product.
  const [showManualStock, setShowManualStock] = useState(false)
  const [manualStockQuantity, setManualStockQuantity] = useState('')
  const [manualStockPurchasePrice, setManualStockPurchasePrice] = useState('')
  const [manualStockError, setManualStockError] = useState('')
  const [addingManualStock, setAddingManualStock] = useState(false)

  const [existingPurchase, setExistingPurchase] = useState<PurchaseForm>(emptyPurchase)
  const [existingPurchaseQuantity, setExistingPurchaseQuantity] = useState('')
  const [existingApprovedCost, setExistingApprovedCost] = useState('')
  const [existingPurchaseError, setExistingPurchaseError] = useState('')
  const [recordingPurchase, setRecordingPurchase] = useState(false)
  const [profitMethod, setProfitMethod] = useState<ProfitMethod>('percentage')
  const [profitValue, setProfitValue] = useState('0')
  const [profitCurrency, setProfitCurrency] = useState<PurchaseCurrency>('LBP')
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  const [purchasePriceManual, setPurchasePriceManual] = useState(false)
  const [sellingPriceManual, setSellingPriceManual] = useState(false)

  const mountedRef = useRef(true)
  const openingRef = useRef(false)
  const savingRef = useRef(false)
  const dialogRef = useRef<HTMLDivElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(
      () => {
        const load = async (): Promise<void> => {
          setLoading(true)
          setPageError('')
          try {
            const [result, rate] = await Promise.all([
              window.api.getAdminProducts(search, productDisplay),
              window.api.getExchangeRate()
            ])
            if (cancelled) return
            setProducts(result.products)
            setTotalProductCount(result.totalCount)
            setExchangeRate(rate)
          } catch (error) {
            if (!cancelled) {
              console.error('Product list error:', error)
              setPageError('Could not load products. Check the database connection.')
            }
          } finally {
            if (!cancelled) setLoading(false)
          }
        }
        void load()
      },
      search.trim() ? 250 : 0
    )

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [search, productDisplay, refreshVersion])

  useEffect(() => {
    if (!modalOpen) return
    const frame = window.requestAnimationFrame(() => nameRef.current?.focus())
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !savingRef.current) {
        event.preventDefault()
        setModalOpen(false)
        return
      }
      if (event.key !== 'Tab') return
      const elements = Array.from(
        dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex="0"]'
        ) ?? []
      ).filter((element) => element.getClientRects().length > 0 && !element.matches(':disabled'))
      const first = elements[0]
      const last = elements[elements.length - 1]
      if (!first || !last) {
        event.preventDefault()
        dialogRef.current?.focus()
      } else if (
        event.shiftKey &&
        (document.activeElement === first || document.activeElement === dialogRef.current)
      ) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      window.cancelAnimationFrame(frame)
      document.removeEventListener('keydown', handleKeyDown)
      returnFocusRef.current?.focus()
    }
  }, [modalOpen])

  const updateField = <K extends keyof ProductForm>(field: K, value: ProductForm[K]): void => {
    setForm((previous) => ({ ...previous, [field]: value }))
  }

  const updatePurchase = <K extends keyof PurchaseForm>(field: K, value: PurchaseForm[K]): void => {
    setPurchase((previous) => ({ ...previous, [field]: value }))
  }

  const openForm = async (product?: Product): Promise<void> => {
    if (openingRef.current || savingRef.current) return
    openingRef.current = true
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    setOpeningForm(true)
    setPageError('')
    setMessage('')
    try {
      const [latestCategories, rate, productHistoryResult] = await Promise.all([
        window.api.getCategories(),
        window.api.getExchangeRate(),
        product ? window.api.getProductHistory(product.id) : Promise.resolve(null)
      ])

      if (!mountedRef.current) return
      setCategories(latestCategories)
      setModalRate(rate)
      setEditingId(product?.id ?? null)
      setEditingNextFifoBatch(productHistoryResult?.nextFifoBatch ?? null)
      setForm(
        product
          ? {
              name: product.name,
              barcode: product.barcode || '',
              categoryId: product.category_id,
              purchasePriceLbp: product.purchase_price_lbp,
              sellingPriceLbp: product.selling_price_lbp,
              unitType: product.unit_type,
              stockQuantity: product.stock_quantity,
              minimumStock: product.minimum_stock,
              showInQuickProducts: product.show_in_quick_products
            }
          : { ...emptyForm }
      )
      setPurchase({ ...emptyPurchase })
      setShowExistingPurchase(false)

      setExpiryDate('')
      setAlertDate('')

      setShowManualStock(false)
      setManualStockQuantity('')
      setManualStockPurchasePrice('')

      setManualStockError('')
      setAddingManualStock(false)

      setExistingPurchase({ ...emptyPurchase })
      setExistingPurchaseQuantity('')
      setExistingApprovedCost('')
      setExistingPurchaseError('')
      setRecordingPurchase(false)
      setInitialPurchaseEnabled(!product)
      setProfitMethod('percentage')
      setProfitValue('0')
      setProfitCurrency('LBP')
      setPurchasePriceManual(false)
      setSellingPriceManual(false)
      setFormError('')
      setModalOpen(true)
    } catch (error) {
      if (mountedRef.current) setPageError(errorMessage(error, 'Could not open the product form.'))
    } finally {
      openingRef.current = false
      if (mountedRef.current) setOpeningForm(false)
    }
  }

  const hasInitialPurchase = !editingId && initialPurchaseEnabled
  const unitLabel = form.unitType === 'kg' ? 'kg' : 'piece'
  let purchaseCalculation: PurchaseCalculation | null = null
  let purchaseCalculationError = ''
  if (
    hasInitialPurchase &&
    purchase.lineTotalOriginal !== '' &&
    form.stockQuantity !== '' &&
    purchase.tvaPercent !== ''
  ) {
    try {
      purchaseCalculation = calculatePurchase(
        {
          currency: purchase.currency,
          lineTotalOriginal: Number(purchase.lineTotalOriginal),
          tvaPercent: Number(purchase.tvaPercent)
        },
        Number(form.stockQuantity),
        form.unitType,
        modalRate ?? 0
      )
    } catch (error) {
      purchaseCalculationError = errorMessage(error, 'Check the purchase values.')
    }
  }

  let suggestedSellingPrice: number | null = null
  let sellingCalculationError = ''
  if (form.purchasePriceLbp !== '' && profitValue !== '') {
    try {
      suggestedSellingPrice = calculateSellingPrice(
        Number(form.purchasePriceLbp),
        profitMethod,
        Number(profitValue),
        profitCurrency,
        modalRate
      )
    } catch (error) {
      sellingCalculationError = errorMessage(error, 'Check the profit values.')
    }
  }

  // Automatically update the approved purchase price.
  useEffect(() => {
    if (!hasInitialPurchase || !purchaseCalculation || purchasePriceManual) return

    setForm((previous) => ({
      ...previous,
      purchasePriceLbp: String(purchaseCalculation.calculatedUnitCostLbp)
    }))
  }, [hasInitialPurchase, purchaseCalculation?.calculatedUnitCostLbp, purchasePriceManual])

  // Automatically update selling price only when creating a new product.
  // Never overwrite the saved selling price when editing an existing product.
  useEffect(() => {
    if (editingId || suggestedSellingPrice === null || sellingPriceManual) {
      return
    }

    setForm((previous) => ({
      ...previous,
      sellingPriceLbp: String(suggestedSellingPrice)
    }))
  }, [editingId, suggestedSellingPrice, sellingPriceManual])

  let existingPurchaseCalculation: PurchaseCalculation | null = null
  let existingPurchaseCalculationError = ''
  if (
    editingId &&
    existingPurchase.lineTotalOriginal !== '' &&
    existingPurchaseQuantity !== '' &&
    existingPurchase.tvaPercent !== ''
  ) {
    try {
      existingPurchaseCalculation = calculatePurchase(
        {
          currency: existingPurchase.currency,
          lineTotalOriginal: Number(existingPurchase.lineTotalOriginal),
          tvaPercent: Number(existingPurchase.tvaPercent)
        },
        Number(existingPurchaseQuantity),
        form.unitType,
        modalRate ?? 0
      )
    } catch (error) {
      existingPurchaseCalculationError = errorMessage(error, 'Check the new purchase values.')
    }
  }

  useEffect(() => {
    if (!showExistingPurchase || !existingPurchaseCalculation) return
    setExistingApprovedCost(String(existingPurchaseCalculation.calculatedUnitCostLbp))
  }, [showExistingPurchase, existingPurchaseCalculation?.calculatedUnitCostLbp])

  let existingPurchaseSuggestedSellingPrice: number | null = null
  let existingPurchaseProfitError = ''

  if (existingApprovedCost !== '' && profitValue !== '') {
    try {
      existingPurchaseSuggestedSellingPrice = calculateSellingPrice(
        Number(existingApprovedCost),
        profitMethod,
        Number(profitValue),
        profitCurrency,
        modalRate
      )
    } catch (error) {
      existingPurchaseProfitError = errorMessage(error, 'Check the purchase profit calculation.')
    }
  }
  let manualStockSuggestedSellingPrice: number | null = null
  let manualStockProfitError = ''

  if (manualStockPurchasePrice !== '' && profitValue !== '') {
    try {
      manualStockSuggestedSellingPrice = calculateSellingPrice(
        Number(manualStockPurchasePrice),
        profitMethod,
        Number(profitValue),
        profitCurrency,
        modalRate
      )
    } catch (error) {
      manualStockProfitError = errorMessage(error, 'Check the manual stock profit calculation.')
    }
  }

  const handleRecordExistingPurchase = async (): Promise<void> => {
    if (!editingId || recordingPurchase || savingRef.current) return
    setExistingPurchaseError('')
    try {
      if (
        !existingPurchaseQuantity ||
        !existingPurchase.lineTotalOriginal ||
        existingPurchase.tvaPercent === ''
      ) {
        throw new Error('Enter the supplier total, purchased quantity and TVA percentage.')
      }
      if (!modalRate || modalRate <= 0) throw new Error('Set a valid Settings exchange rate.')
      const quantity = Number(existingPurchaseQuantity)
      validateQuantity(quantity, form.unitType)
      const approvedCost = Number(existingApprovedCost)
      validateMoney(approvedCost, 'Approved purchase cost', false)
      const payload: ExistingProductPurchase = {
        currency: existingPurchase.currency,
        lineTotalOriginal: Number(existingPurchase.lineTotalOriginal),
        tvaPercent: Number(existingPurchase.tvaPercent),
        expectedExchangeRate: modalRate,
        quantity,
        approvedUnitCostLbp: approvedCost,
        supplierName: existingPurchase.supplierName.trim() || undefined,
        invoiceNumber: existingPurchase.invoiceNumber.trim() || undefined,
        notes: existingPurchase.notes.trim() || undefined,
        expiryDate: expiryDate || null,
        alertDate: alertDate || null
      }
      calculatePurchase(payload, quantity, form.unitType, modalRate)
      setRecordingPurchase(true)
      savingRef.current = true
      const result = await window.api.recordProductPurchase(editingId, payload)
      if (!mountedRef.current) return
      if (!result.success) {
        setExistingPurchaseError(result.message)
        return
      }
      setModalOpen(false)
      setMessage(result.message)
      setRefreshVersion((value) => value + 1)
    } catch (error) {
      if (mountedRef.current)
        setExistingPurchaseError(errorMessage(error, 'Could not record the purchase.'))
    } finally {
      savingRef.current = false
      if (mountedRef.current) setRecordingPurchase(false)
    }
  }

  const handleAddManualStock = async (): Promise<void> => {
    if (!editingId || addingManualStock || savingRef.current) return

    setManualStockError('')

    try {
      if (!manualStockQuantity || manualStockPurchasePrice === '') {
        throw new Error('Enter quantity and purchase price.')
      }

      if (Boolean(expiryDate) !== Boolean(alertDate)) {
        throw new Error('Enter both expiry date and alert date.')
      }

      if (expiryDate && alertDate > expiryDate) {
        throw new Error('Alert date cannot be later than expiry date.')
      }

      const quantity = Number(manualStockQuantity)
      const purchasePrice = Number(manualStockPurchasePrice)

      validateQuantity(quantity, form.unitType)
      validateMoney(purchasePrice, 'Purchase cost', false)

      const payload: ManualProductStockAddition = {
        quantity,
        purchasePriceLbp: purchasePrice,
        expiryDate: expiryDate || null,
        alertDate: alertDate || null
      }

      setAddingManualStock(true)
      savingRef.current = true

      const result = await window.api.addProductStockManually(editingId, payload)

      if (!mountedRef.current) return

      if (!result.success) {
        setManualStockError(result.message)
        return
      }

      setModalOpen(false)
      setMessage(result.message)
      setRefreshVersion((value) => value + 1)
    } catch (error) {
      if (mountedRef.current) {
        setManualStockError(errorMessage(error, 'Could not add manual stock.'))
      }
    } finally {
      savingRef.current = false

      if (mountedRef.current) {
        setAddingManualStock(false)
      }
    }
  }

  const handleSave = async (): Promise<void> => {
    if (savingRef.current) return
    setFormError('')
    let data: ProductWriteInput & { showInQuickProducts: boolean }
    try {
      if (
        !form.name.trim() ||
        !form.categoryId ||
        form.purchasePriceLbp === '' ||
        form.sellingPriceLbp === '' ||
        form.minimumStock === ''
      ) {
        throw new Error('Complete the product name, category, final prices and minimum stock.')
      }

      if (!editingId && form.stockQuantity === '') {
        throw new Error('Enter the initial stock quantity.')
      }

      const purchasePriceLbp = Number(form.purchasePriceLbp)
      const sellingPriceLbp = Number(form.sellingPriceLbp)
      const minimumStock = Number(form.minimumStock)
      const stockQuantity = Number(form.stockQuantity)

      validateMoney(purchasePriceLbp, 'Purchase price', Boolean(editingId))
      validateMoney(sellingPriceLbp, 'Selling price', true)
      validateQuantity(minimumStock, form.unitType, true)

      if (!editingId) {
        validateQuantity(stockQuantity, form.unitType)
      }

      data = {
        name: form.name.trim(),
        barcode: form.barcode.trim() || undefined,
        categoryId: form.categoryId,
        purchasePriceLbp,
        sellingPriceLbp,
        unitType: form.unitType,
        stockQuantity,
        minimumStock,
        showInQuickProducts: form.showInQuickProducts
      }

      if (!editingId && hasInitialPurchase) {
        if (purchase.lineTotalOriginal === '' || purchase.tvaPercent === '') {
          throw new Error('Enter the supplier line total and TVA percentage.')
        }

        if (!modalRate || !Number.isFinite(modalRate) || modalRate <= 0) {
          throw new Error('Set a valid exchange rate in Settings, then reopen this form.')
        }

        const initialPurchase: InitialProductPurchase = {
          currency: purchase.currency,
          lineTotalOriginal: Number(purchase.lineTotalOriginal),
          tvaPercent: Number(purchase.tvaPercent),
          expectedExchangeRate: modalRate,
          supplierName: purchase.supplierName.trim() || undefined,
          invoiceNumber: purchase.invoiceNumber.trim() || undefined,
          notes: purchase.notes.trim() || undefined,
          expiryDate: expiryDate || null,
          alertDate: alertDate || null
        }

        calculatePurchase(initialPurchase, stockQuantity, form.unitType, modalRate)

        data.initialPurchase = initialPurchase
      } else if (!editingId) {
        data.openingStock = {
          unitCostLbp: purchasePriceLbp,
          expiryDate: expiryDate || null,
          alertDate: alertDate || null
        }
      }
    } catch (error) {
      setFormError(errorMessage(error, 'Check the product information.'))
      return
    }

    savingRef.current = true
    setSaving(true)
    try {
      const result = editingId
        ? await window.api.updateProduct(editingId, data)
        : await window.api.addProduct(data)
      if (!mountedRef.current) return
      if (!result.success) {
        setFormError(result.message)
        return
      }
      setModalOpen(false)
      setMessage(result.message)
      setRefreshVersion((value) => value + 1)
    } catch (error) {
      if (mountedRef.current) setFormError(errorMessage(error, 'Could not save the product.'))
    } finally {
      savingRef.current = false
      if (mountedRef.current) setSaving(false)
    }
  }

  const openProductHistory = async (productId: string): Promise<void> => {
    setHistoryProductId(productId)
    setProductHistory(null)
    setHistoryError('')
    setHistoryLoading(true)
    setHistoryTab('batches')
    setBatchView('active')
    setBatchSearch('')

    try {
      const result = await window.api.getProductHistory(productId)
      setProductHistory(result)
    } catch (error) {
      setHistoryError(errorMessage(error, 'Could not load product history.'))
    } finally {
      setHistoryLoading(false)
    }
  }

  const closeProductHistory = (): void => {
    setHistoryProductId(null)
    setProductHistory(null)
    setHistoryError('')
  }

  const openBatchAuditHistory = async (batchId: string): Promise<void> => {
    setSelectedAuditBatch(batchId)
    setBatchAuditFilter('all')
    setBatchAuditDate('today')
    setBatchAuditRangeOpen(false)
    setBatchAuditRangeError('')

    const today = new Date()
    const todayKey = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, '0'),
      String(today.getDate()).padStart(2, '0')
    ].join('-')

    const lastWeek = new Date(today)
    lastWeek.setDate(lastWeek.getDate() - 6)

    const lastWeekKey = [
      lastWeek.getFullYear(),
      String(lastWeek.getMonth() + 1).padStart(2, '0'),
      String(lastWeek.getDate()).padStart(2, '0')
    ].join('-')

    setBatchAuditFromDate(lastWeekKey)
    setBatchAuditToDate(todayKey)

    setBatchAuditHistory(null)
    setBatchAuditError('')
    setBatchAuditLoading(true)

    try {
      const result = await window.api.getBatchAuditHistory(batchId, todayKey, todayKey)

      setBatchAuditHistory(result)
    } catch (error) {
      setBatchAuditError(errorMessage(error, 'Could not load batch activity history.'))
    } finally {
      setBatchAuditLoading(false)
    }
  }

  const applyBatchAuditDateRange = async (): Promise<void> => {
    if (!selectedAuditBatch) return

    if (!batchAuditFromDate || !batchAuditToDate) {
      setBatchAuditRangeError('Select both dates.')
      return
    }

    if (batchAuditFromDate > batchAuditToDate) {
      setBatchAuditRangeError('The From date cannot be after the To date.')
      return
    }

    setBatchAuditRangeError('')
    setBatchAuditLoading(true)
    setBatchAuditError('')

    try {
      const result = await window.api.getBatchAuditHistory(
        selectedAuditBatch,
        batchAuditFromDate,
        batchAuditToDate
      )

      setBatchAuditHistory(result)
      setBatchAuditDate('range')
      setBatchAuditRangeOpen(false)
    } catch (error) {
      setBatchAuditError(errorMessage(error, 'Could not load batch activity history.'))
    } finally {
      setBatchAuditLoading(false)
    }
  }

  const loadTodayBatchAuditHistory = async (): Promise<void> => {
    if (!selectedAuditBatch) return

    const today = new Date()
    const todayKey = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, '0'),
      String(today.getDate()).padStart(2, '0')
    ].join('-')

    setBatchAuditDate('today')
    setBatchAuditRangeOpen(false)
    setBatchAuditRangeError('')
    setBatchAuditLoading(true)
    setBatchAuditError('')

    try {
      const result = await window.api.getBatchAuditHistory(selectedAuditBatch, todayKey, todayKey)

      setBatchAuditHistory(result)
    } catch (error) {
      setBatchAuditError(errorMessage(error, 'Could not load today’s batch activity.'))
    } finally {
      setBatchAuditLoading(false)
    }
  }

  const closeBatchAuditHistory = (): void => {
    setSelectedAuditBatch(null)
    setBatchAuditHistory(null)
    setBatchAuditError('')
  }

  const formatBatchCostInput = (value: string): string => {
    const [integerPart, decimalPart] = value.split('.')

    const formattedInteger = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',')

    return decimalPart !== undefined ? `${formattedInteger}.${decimalPart}` : formattedInteger
  }

  const loadSupplierReturns = async (batchId: string): Promise<void> => {
    setSupplierReturnsLoading(true)
    setSupplierReturnError('')

    try {
      const result = await window.api.getSupplierReturns(batchId)

      if (!result.success) {
        throw new Error(result.message || 'Could not load supplier returns.')
      }

      setSupplierReturns(result.returns ?? [])
    } catch (error) {
      setSupplierReturnError(errorMessage(error, 'Could not load supplier returns.'))
    } finally {
      setSupplierReturnsLoading(false)
    }
  }

  const handleCreateSupplierReturn = async (): Promise<void> => {
    if (!historyProductId || !selectedManageBatch) return

    const reason = supplierReturnReason.trim()
    const quantity = Number(supplierReturnQuantity)

    if (!reason) {
      setSupplierReturnError('Enter a reason for the return.')
      return
    }

    if (
      !supplierReturnAllRemaining &&
      (!supplierReturnQuantity.trim() || !Number.isFinite(quantity) || quantity <= 0)
    ) {
      setSupplierReturnError('Enter a valid return quantity.')
      return
    }

    if (
      !supplierReturnAllRemaining &&
      productHistory?.product.unit_type === 'piece' &&
      !Number.isInteger(quantity)
    ) {
      setSupplierReturnError('Piece quantities must be whole numbers.')
      return
    }

    setBatchManageSaving(true)
    setSupplierReturnError('')

    try {
      const result = await window.api.createSupplierReturn({
        productId: historyProductId,
        batchId: selectedManageBatch,
        quantity: supplierReturnAllRemaining ? undefined : quantity,
        returnAllRemaining: supplierReturnAllRemaining,
        reason
      })

      if (!result.success) {
        throw new Error(result.message)
      }

      const refreshedHistory = await window.api.getProductHistory(historyProductId)

      setProductHistory(refreshedHistory)
      setRefreshVersion((value) => value + 1)

      setSupplierReturnQuantity('')
      setSupplierReturnReason('')
      setSupplierReturnAllRemaining(false)

      await loadSupplierReturns(selectedManageBatch)

      setHistorySuccess(`Supplier return recorded: ${result.returnedQuantity} units.`)
    } catch (error) {
      setSupplierReturnError(errorMessage(error, 'Could not record supplier return.'))
    } finally {
      setBatchManageSaving(false)
    }
  }

  const handleCorrectSupplierReturn = async (): Promise<void> => {
    if (!selectedSupplierReturn || !selectedManageBatch || !historyProductId) {
      return
    }

    const quantity = Number(correctedReturnQuantity)
    const reason = supplierReturnReason.trim()

    if (!correctedReturnQuantity.trim() || !Number.isFinite(quantity) || quantity < 0) {
      setSupplierReturnError('Enter a valid corrected return quantity.')
      return
    }

    if (productHistory?.product.unit_type === 'piece' && !Number.isInteger(quantity)) {
      setSupplierReturnError('Piece quantities must be whole numbers.')
      return
    }

    if (!reason) {
      setSupplierReturnError('Explain why the return is being corrected.')
      return
    }

    setBatchManageSaving(true)
    setSupplierReturnError('')

    try {
      const result = await window.api.correctSupplierReturn(
        selectedSupplierReturn,
        quantity,
        reason
      )

      if (!result.success) {
        throw new Error(result.message)
      }

      const refreshedHistory = await window.api.getProductHistory(historyProductId)

      setProductHistory(refreshedHistory)
      setRefreshVersion((value) => value + 1)

      setSelectedSupplierReturn(null)
      setCorrectedReturnQuantity('')
      setSupplierReturnReason('')

      await loadSupplierReturns(selectedManageBatch)

      setHistorySuccess(result.message)
    } catch (error) {
      setSupplierReturnError(errorMessage(error, 'Could not correct supplier return.'))
    } finally {
      setBatchManageSaving(false)
    }
  }

  const openManageBatch = (batchId: string): void => {
    const batch = productHistory?.batches.find((item) => item.id === batchId)

    if (!batch) {
      setHistoryError('Selected FIFO batch was not found.')
      return
    }

    setSelectedManageBatch(batchId)
    setBatchCostInput(batch.unit_cost_lbp?.toString() ?? '')

    setBatchExpiryDate(batch.expiry_date ?? '')
    setBatchAlertDate(batch.alert_date ?? '')
    setBatchExpiryReason('')
    setBatchExpiryError('')
    setBatchDetailsPanel(null)

    setBatchSupplierName(batch.supplier_name ?? '')
    setBatchInvoiceNumber(batch.invoice_number ?? '')
    setBatchCorrectionReason('')
    setBatchManageError('')

    setBatchManageTab('supplier-return')
    setSupplierReturnQuantity('')
    setSupplierReturnAllRemaining(false)
    setSupplierReturnReason('')
    setSupplierReturns([])
    setSelectedSupplierReturn(null)
    setCorrectedReturnQuantity('')
    setSupplierReturnError('')

    void loadSupplierReturns(batchId)
  }

  const closeManageBatch = (): void => {
    if (batchManageSaving) return

    setSelectedManageBatch(null)
    setBatchManageError('')
    setBatchCorrectionReason('')
    setBatchSupplierName('')
    setBatchInvoiceNumber('')
    setSupplierReturns([])
    setSelectedSupplierReturn(null)
    setCorrectedReturnQuantity('')
    setSupplierReturnReason('')
    setSupplierReturnError('')
    setSupplierReturnAllRemaining(false)
  }

  const handleSaveBatchCorrection = async (): Promise<void> => {
    if (!historyProductId || !selectedManageBatch) return

    const batch = productHistory?.batches.find((item) => item.id === selectedManageBatch)

    if (!batch) {
      setBatchManageError('Selected batch was not found.')
      return
    }

    const reason = batchCorrectionReason.trim()

    if (!reason) {
      setBatchManageError('A reason is required.')
      return
    }

    if (reason.length > 1000) {
      setBatchManageError('Reason cannot exceed 1000 characters.')
      return
    }

    let newCost: number | null = null

    if (batchCostInput.trim()) {
      newCost = Number(batchCostInput)

      if (!Number.isFinite(newCost) || newCost < 0 || Math.round(newCost * 100) !== newCost * 100) {
        setBatchManageError('Enter a valid purchase cost with up to two decimal places.')
        return
      }
    } else if (batch.unit_cost_lbp !== null) {
      setBatchManageError('Purchase cost is required for this batch.')
      return
    }

    const supplierName = batchSupplierName.trim()
    const invoiceNumber = batchInvoiceNumber.trim()

    if (supplierName.length > 150) {
      setBatchManageError('Supplier name cannot exceed 150 characters.')
      return
    }

    if (invoiceNumber.length > 150) {
      setBatchManageError('Invoice number cannot exceed 150 characters.')
      return
    }

    if (
      newCost === batch.unit_cost_lbp &&
      supplierName === (batch.supplier_name ?? '') &&
      invoiceNumber === (batch.invoice_number ?? '')
    ) {
      setBatchManageError('No changes were made.')
      return
    }

    setBatchManageSaving(true)
    setBatchManageError('')

    try {
      const result = await window.api.correctBatchDetails(
        historyProductId,
        selectedManageBatch,
        newCost,
        supplierName,
        invoiceNumber,
        reason
      )

      if (!result.success) {
        setBatchManageError(result.message)
        return
      }

      const refreshedHistory = await window.api.getProductHistory(historyProductId)

      setProductHistory(refreshedHistory)
      setRefreshVersion((value) => value + 1)
      setSelectedManageBatch(null)
      setBatchCorrectionReason('')
      setHistorySuccess(result.message)
    } catch (error) {
      setBatchManageError(errorMessage(error, 'Could not update the selected FIFO batch.'))
    } finally {
      setBatchManageSaving(false)
    }
  }

  const handleSaveBatchExpiry = async (): Promise<void> => {
    if (!historyProductId || !selectedManageBatch) return

    const reason = batchExpiryReason.trim()
    const expiry = batchExpiryDate || null
    const alert = batchAlertDate || null

    if (!reason) {
      setBatchExpiryError('A correction reason is required.')
      return
    }

    if (reason.length > 1000) {
      setBatchExpiryError('Reason cannot exceed 1000 characters.')
      return
    }

    if (Boolean(expiry) !== Boolean(alert)) {
      setBatchExpiryError('Enter both expiry date and alert date.')
      return
    }

    if (expiry && alert && alert > expiry) {
      setBatchExpiryError('Alert date cannot be later than expiry date.')
      return
    }

    if (
      expiry === selectedManageBatchDetails?.expiry_date &&
      alert === selectedManageBatchDetails?.alert_date
    ) {
      setBatchExpiryError('No changes were made.')
      return
    }

    setBatchManageSaving(true)
    setBatchExpiryError('')

    try {
      const result = await window.api.correctBatchExpiryDates(
        historyProductId,
        selectedManageBatch,
        expiry,
        alert,
        reason
      )

      if (!result.success) {
        setBatchExpiryError(result.message)
        return
      }

      const refreshedHistory = await window.api.getProductHistory(historyProductId)

      setProductHistory(refreshedHistory)
      setRefreshVersion((value) => value + 1)
      setSelectedManageBatch(null)
      setBatchExpiryReason('')
      setHistorySuccess(result.message)
    } catch (error) {
      setBatchExpiryError(errorMessage(error, 'Could not update batch expiry information.'))
    } finally {
      setBatchManageSaving(false)
    }
  }

  const handleAddStockToBatch = async (): Promise<void> => {
    if (!historyProductId || !selectedManageBatch) return

    const quantity = Number(addStockQuantity)
    const reason = addStockReason.trim()

    if (!addStockQuantity.trim() || !Number.isFinite(quantity) || quantity <= 0) {
      setAddStockError('Enter a valid quantity greater than zero.')
      return
    }

    if (productHistory?.product.unit_type === 'piece' && !Number.isInteger(quantity)) {
      setAddStockError('Piece quantities must be whole numbers.')
      return
    }

    if (Math.abs(quantity * 1000 - Math.round(quantity * 1000)) > 0.000001) {
      setAddStockError('Quantity cannot have more than three decimal places.')
      return
    }

    if (!reason) {
      setAddStockError('A reason for the stock addition is required.')
      return
    }

    if (reason.length > 1000) {
      setAddStockError('Reason cannot exceed 1000 characters.')
      return
    }

    setBatchManageSaving(true)
    setAddStockError('')

    try {
      const result = await window.api.addStockToExistingBatch(
        historyProductId,
        selectedManageBatch,
        quantity,
        reason
      )

      if (!result.success) {
        setAddStockError(result.message)
        return
      }

      const refreshedHistory = await window.api.getProductHistory(historyProductId)

      setProductHistory(refreshedHistory)
      setRefreshVersion((value) => value + 1)

      setAddStockQuantity('')
      setAddStockReason('')
      setHistorySuccess(result.message)
    } catch (error) {
      setAddStockError(errorMessage(error, 'Could not add stock to the selected FIFO batch.'))
    } finally {
      setBatchManageSaving(false)
    }
  }

  const handleToggle = async (productId: string): Promise<void> => {
    if (toggleId) return
    setToggleId(productId)
    setPageError('')
    setMessage('')
    try {
      const result = await window.api.toggleProduct(productId)
      if (!mountedRef.current) return
      if (!result.success) {
        setPageError(result.message)
        return
      }
      setMessage(result.message)
      setRefreshVersion((value) => value + 1)
    } catch (error) {
      if (mountedRef.current) setPageError(errorMessage(error, 'Could not update product status.'))
    } finally {
      if (mountedRef.current) setToggleId(null)
    }
  }

  const confirmProductDeactivation = async (): Promise<void> => {
    if (!productToDeactivate || toggleId) return

    const product = productToDeactivate

    await handleToggle(product.id)

    setProductToDeactivate(null)
  }

  const confirmProductActivation = async (): Promise<void> => {
    if (!productToActivate || toggleId) return

    const product = productToActivate

    await handleToggle(product.id)

    setProductToActivate(null)
  }

  const categoriesForForm = categories.filter(
    (category) => category.is_active || category.id === form.categoryId
  )

  const selectedManageBatchDetails =
    productHistory?.batches.find((batch) => batch.id === selectedManageBatch) ?? null
  const filteredProductBatches = (productHistory?.batches ?? [])
    .filter((batch) => {
      const searchTerm = batchSearch.trim().toLowerCase()

      const matchesSearch =
        searchTerm === '' ||
        String(batch.id).toLowerCase().includes(searchTerm) ||
        (batch.supplier_name || '').toLowerCase().includes(searchTerm) ||
        (batch.invoice_number || '').toLowerCase().includes(searchTerm)

      // Active view always shows every batch with remaining stock,
      // regardless of its purchase date.
      if (batchView === 'active') {
        return batch.remaining_quantity > 0 && matchesSearch
      }

      // All view respects the selected date range.
      const batchDate = new Date(batch.received_at)

      const localBatchDate = new Date(batchDate.getTime() - batchDate.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 10)

      const matchesDate =
        localBatchDate >= appliedBatchDateRange.from && localBatchDate <= appliedBatchDateRange.to

      return matchesDate && matchesSearch
    })
    .sort((a, b) => {
      // Recent batches first for display only.
      return (
        new Date(b.received_at).getTime() - new Date(a.received_at).getTime() ||
        Number(b.id) - Number(a.id)
      )
    })

  const applyBatchDateFilter = (): void => {
    if (!batchFromDate || !batchToDate) {
      setBatchDateFilterError('Please select both dates.')
      return
    }

    if (batchFromDate > batchToDate) {
      setBatchDateFilterError('The From date cannot be after the To date.')
      return
    }

    setBatchDateFilterError('')

    setAppliedBatchDateRange({
      from: batchFromDate,
      to: batchToDate
    })
  }

  const filteredBatchAuditHistory = (batchAuditHistory ?? []).filter((event) => {
    // Activity filter
    switch (batchAuditFilter) {
      case 'all':
        return true

      case 'additions':
        return ['stock_addition', 'opening_stock', 'supplier_purchase'].includes(event.event_type)

      case 'metadata':
        return event.event_type === 'supplier_invoice_correction'

      case 'expiry':
        return event.event_type === 'expiry_correction'

      case 'cost':
        return event.event_type === 'cost_correction'

      case 'quantity':
        return [
          'quantity_correction',
          'archived_summary',
          'physical_reconciliation',
          'stock_addition',
          'opening_stock',
          'sale_correction',
          'stock_removal',
          'supplier_return',
          'supplier_return_correction',
          'sale_correction'
        ].includes(event.event_type)

      case 'sales':
        return ['sale', 'sale_correction', 'voided_sale', 'archived_summary'].includes(event.event_type)

      default:
        return true
    }
  })

  const purchaseOverridden =
    purchaseCalculation !== null &&
    form.purchasePriceLbp !== '' &&
    Number(form.purchasePriceLbp) !== purchaseCalculation.calculatedUnitCostLbp

  return (
    <div className="products-page">
      <div className="products-tabs">
        <button
          type="button"
          className={`products-tab ${activeTab === 'products' ? 'active' : ''}`}
          onClick={() => setActiveTab('products')}
        >
          <Package size={18} />
          Products
        </button>

        <button
          type="button"
          className={`products-tab ${activeTab === 'offers' ? 'active' : ''}`}
          onClick={() => setActiveTab('offers')}
        >
          <Package size={18} />
          Offers
        </button>
      </div>

      {activeTab === 'offers' ? (
        <OffersManager />
      ) : (
        <>
          <div className="products-heading">
            <div>
              <h1>Products</h1>
              <p>Manage products, prices, barcodes and stock.</p>
            </div>
            <button
              className="add-product-btn"
              type="button"
              onClick={() => void openForm()}
              disabled={openingForm}
            >
              <Plus size={18} /> {openingForm ? 'Opening...' : 'Add Product'}
            </button>
          </div>

          <div className="product-summary">
            <div className="product-summary-icon">
              <Package size={25} />
            </div>
            <div>
              <span>Matching Products</span>
              <strong>{totalProductCount.toLocaleString('en-US')}</strong>
            </div>
          </div>

          {message && (
            <p className="product-pricing-notice" role="status">
              {message}
            </p>
          )}
          {pageError && (
            <p className="product-pricing-error" role="alert">
              {pageError}
            </p>
          )}

          <div className="products-card">
            <div className="products-toolbar">
              <h3>Product List</h3>
              <select
                className="product-pricing-filter"
                aria-label="Product display"
                value={productDisplay}
                onChange={(event) => setProductDisplay(event.target.value as ProductDisplay)}
              >
                <option value="recent">Recent active products</option>
                <option value="deactivated">Deactivated products</option>
                <option value="quick">Cashier Quick Products</option>
              </select>
              <div className="product-search">
                <Search size={18} />
                <input
                  type="search"
                  aria-label="Search products"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Name, barcode or category..."
                />
              </div>
              <button
                className="product-refresh-btn"
                type="button"
                title="Refresh products"
                aria-label="Refresh products"
                onClick={() => setRefreshVersion((value) => value + 1)}
                disabled={loading}
              >
                <RefreshCw size={18} />
              </button>
            </div>
            {productDisplay === 'recent' && (
              <p className="product-pricing-list-hint">
                Showing the 20 most recent matching active products.
              </p>
            )}
            <div className="product-table-wrapper">
              <table className="product-table">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Code / Barcode</th>
                    <th>Category</th>
                    <th>Purchase Price</th>
                    <th>Selling Price</th>
                    <th>Stock</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="product-pricing-empty">
                        Loading products...
                      </td>
                    </tr>
                  ) : products.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="product-pricing-empty">
                        No products found.
                      </td>
                    </tr>
                  ) : (
                    products.map((product) => (
                      <tr key={product.id}>
                        <td className="product-name-cell">
                          {product.name}
                          {product.show_in_quick_products && <small>Cashier Quick Product</small>}
                        </td>
                        <td>
                          <strong>{product.internal_code}</strong>
                          <small>{product.barcode || 'No barcode'}</small>
                        </td>
                        <td>{product.category_name}</td>
                        <td>
                          {product.next_fifo_batch_id === null ? (
                            'No available batch'
                          ) : product.next_fifo_unit_cost_lbp === null ? (
                            'Unknown'
                          ) : (
                            <>
                              {formatLbp(Number(product.next_fifo_unit_cost_lbp))}
                              <small>
                                {formatUsd(Number(product.next_fifo_unit_cost_lbp), exchangeRate)}
                              </small>
                              <small>Batch #{product.next_fifo_batch_id}</small>
                            </>
                          )}
                        </td>
                        <td>
                          {formatLbp(product.selling_price_lbp)}
                          <small>{formatUsd(product.selling_price_lbp, exchangeRate)}</small>
                        </td>
                        <td>
                          {Number(product.stock_quantity).toLocaleString('en-US', {
                            maximumFractionDigits: 3
                          })}{' '}
                          {product.unit_type === 'kg' ? 'kg' : 'pcs'}
                          <small>
                            Minimum:{' '}
                            {Number(product.minimum_stock).toLocaleString('en-US', {
                              maximumFractionDigits: 3
                            })}
                          </small>
                        </td>
                        <td>
                          <span
                            className={`product-status ${product.is_active ? 'active' : 'inactive'}`}
                          >
                            {product.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td>
                          <div className="product-actions">
                            <button
                              className="edit-product-btn"
                              type="button"
                              title="Edit product"
                              aria-label={`Edit ${product.name}`}
                              onClick={() => void openForm(product)}
                              disabled={openingForm || toggleId !== null}
                            >
                              <Pencil size={16} />
                            </button>

                            <button
                              className="edit-product-btn"
                              type="button"
                              title="Price & Stock History"
                              aria-label={`View price and stock history for ${product.name}`}
                              onClick={() => void openProductHistory(product.id)}
                              disabled={historyLoading || openingForm || toggleId !== null}
                            >
                              <History size={16} />
                            </button>

                            <button
                              className="toggle-product-btn"
                              type="button"
                              title={product.is_active ? 'Deactivate' : 'Activate'}
                              aria-label={`${product.is_active ? 'Deactivate' : 'Activate'} ${product.name}`}
                              onClick={() => {
                                if (product.is_active) {
                                  setProductToDeactivate(product)
                                } else {
                                  setProductToActivate(product)
                                }
                              }}
                              disabled={toggleId !== null}
                            >
                              <Power size={16} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {modalOpen && (
            <div className="product-modal-overlay product-pricing-overlay">
              <div
                className="product-modal product-pricing-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="product-pricing-title"
                ref={dialogRef}
                tabIndex={-1}
              >
                <div className="product-modal-header">
                  <div>
                    <h2 id="product-pricing-title">{editingId ? 'Edit Product' : 'Add Product'}</h2>
                    <p>
                      {editingId
                        ? 'Update product details and final prices.'
                        : 'Enter product details and calculate prices from your supplier receipt.'}
                    </p>
                  </div>
                  <button
                    className="product-close-btn"
                    type="button"
                    title="Close"
                    aria-label="Close product form"
                    onClick={() => setModalOpen(false)}
                    disabled={saving || recordingPurchase}
                  >
                    <X size={20} />
                  </button>
                </div>

                <form
                  noValidate
                  onSubmit={(event) => {
                    event.preventDefault()
                    void handleSave()
                  }}
                >
                  <fieldset
                    className="product-pricing-fieldset"
                    disabled={saving || recordingPurchase}
                  >
                    <div className="product-pricing-grid">
                      <div className="product-form-field product-pricing-full">
                        <label htmlFor="product-name">Product Name *</label>
                        <input
                          id="product-name"
                          ref={nameRef}
                          value={form.name}
                          maxLength={150}
                          onChange={(event) => updateField('name', event.target.value)}
                          placeholder="e.g. Coca-Cola"
                          autoComplete="off"
                        />
                      </div>
                      <div className="product-form-field">
                        <label htmlFor="product-barcode">Barcode (optional)</label>
                        <input
                          id="product-barcode"
                          value={form.barcode}
                          maxLength={100}
                          onChange={(event) => updateField('barcode', event.target.value)}
                          placeholder="Scan or enter barcode"
                          autoComplete="off"
                        />
                      </div>
                      <div className="product-form-field">
                        <label htmlFor="product-category">Category *</label>
                        <select
                          id="product-category"
                          value={form.categoryId}
                          onChange={(event) => updateField('categoryId', event.target.value)}
                        >
                          <option value="">Select category</option>
                          {categoriesForForm.map((category) => (
                            <option
                              key={category.id}
                              value={category.id}
                              disabled={!category.is_active}
                            >
                              {category.name}
                              {category.is_active ? '' : ' (inactive)'}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="product-form-field">
                        <label htmlFor="product-unit">Unit Type *</label>
                        <select
                          id="product-unit"
                          value={form.unitType}
                          onChange={(event) =>
                            updateField('unitType', event.target.value as 'piece' | 'kg')
                          }
                        >
                          <option value="piece">Piece</option>
                          <option value="kg">Kilogram (kg)</option>
                        </select>
                      </div>
                      <div className="product-form-field">
                        <label htmlFor="product-minimum">Minimum Stock Alert *</label>
                        <input
                          id="product-minimum"
                          type="text"
                          inputMode="decimal"
                          value={formatNumberInput(form.minimumStock)}
                          onChange={(event) =>
                            updateField(
                              'minimumStock',
                              normalizeNumberInput(event.target.value, form.minimumStock)
                            )
                          }
                        />
                        <small>
                          {form.unitType === 'kg'
                            ? 'Kilograms, up to 3 decimal places.'
                            : 'Whole pieces.'}
                        </small>
                      </div>
                    </div>

                    <div
                      className={`product-pricing-rate ${!modalRate || modalRate <= 0 ? 'is-missing' : ''}`}
                    >
                      {modalRate && modalRate > 0 ? (
                        <>
                          Settings exchange rate:{' '}
                          <strong>
                            1 USD ={' '}
                            {modalRate.toLocaleString('en-US', { maximumFractionDigits: 4 })} LBP
                          </strong>
                        </>
                      ) : (
                        'No exchange rate is set. Set it in Settings and reopen this form to record a purchase.'
                      )}
                    </div>

                    {!editingId && (
                      <section
                        className="product-pricing-section"
                        aria-labelledby="initial-purchase-heading"
                      >
                        <div className="product-pricing-section-heading">
                          <div>
                            <h3 id="initial-purchase-heading">Initial purchase</h3>
                            <p>Use the amount for this product on your supplier receipt.</p>
                          </div>
                          <label className="product-pricing-checkbox">
                            <input
                              type="checkbox"
                              checked={initialPurchaseEnabled}
                              onChange={(event) => setInitialPurchaseEnabled(event.target.checked)}
                            />
                            Add purchased stock
                          </label>
                        </div>

                        <div className="product-pricing-grid">
                          <div className="product-form-field">
                            <label htmlFor="initial-stock-quantity">
                              Initial stock quantity ({unitLabel}) *
                            </label>

                            <input
                              id="initial-stock-quantity"
                              type="text"
                              inputMode="decimal"
                              value={formatNumberInput(form.stockQuantity)}
                              onChange={(event) =>
                                updateField(
                                  'stockQuantity',
                                  normalizeNumberInput(event.target.value, form.stockQuantity)
                                )
                              }
                              placeholder="e.g. 20"
                            />

                            <small>This quantity initializes the product's FIFO stock.</small>
                          </div>
                        </div>

                        {hasInitialPurchase ? (
                          <>
                            <div className="product-pricing-grid">
                              <div className="product-form-field">
                                <label htmlFor="purchase-line-total">
                                  Supplier line total before TVA *
                                </label>
                                <input
                                  id="purchase-line-total"
                                  type="text"
                                  inputMode="decimal"
                                  value={formatNumberInput(purchase.lineTotalOriginal)}
                                  onChange={(event) =>
                                    updatePurchase(
                                      'lineTotalOriginal',
                                      normalizeNumberInput(
                                        event.target.value,
                                        purchase.lineTotalOriginal
                                      )
                                    )
                                  }
                                  placeholder={
                                    purchase.currency === 'USD' ? 'e.g. 12.00' : 'e.g. 1,080,000'
                                  }
                                />
                                <small>Total for this product only, excluding TVA.</small>
                              </div>
                              <div className="product-form-field">
                                <label htmlFor="purchase-currency">Supplier currency</label>
                                <select
                                  id="purchase-currency"
                                  value={purchase.currency}
                                  onChange={(event) =>
                                    updatePurchase(
                                      'currency',
                                      event.target.value as PurchaseCurrency
                                    )
                                  }
                                >
                                  <option value="USD">USD ($)</option>
                                  <option value="LBP">LBP</option>
                                </select>
                              </div>

                              <div className="product-form-field">
                                <label htmlFor="purchase-tva">TVA (%) *</label>
                                <input
                                  id="purchase-tva"
                                  type="text"
                                  inputMode="decimal"
                                  value={purchase.tvaPercent}
                                  onChange={(event) =>
                                    updatePurchase(
                                      'tvaPercent',
                                      normalizeNumberInput(event.target.value, purchase.tvaPercent)
                                    )
                                  }
                                  placeholder="0"
                                />
                                <small>Added after dividing the supplier total by quantity.</small>
                              </div>
                            </div>
                            {purchaseCalculationError && (
                              <p className="product-pricing-inline-error">
                                {purchaseCalculationError}
                              </p>
                            )}
                            <div className="product-pricing-suggestion" aria-live="polite">
                              <div>
                                <span>Calculated purchase cost / {unitLabel}</span>
                                <strong>
                                  {purchaseCalculation
                                    ? formatLbp(purchaseCalculation.calculatedUnitCostLbp)
                                    : 'Enter the purchase values above'}
                                </strong>
                                {purchaseCalculation && (
                                  <small>
                                    {formatUsd(
                                      purchaseCalculation.calculatedUnitCostLbp,
                                      modalRate
                                    )}{' '}
                                    · TVA included
                                  </small>
                                )}
                              </div>
                            </div>
                            <details className="product-pricing-details">
                              <summary>Supplier and invoice details (optional)</summary>
                              <div className="product-pricing-grid">
                                <div className="product-form-field">
                                  <label htmlFor="purchase-supplier">Supplier name</label>
                                  <input
                                    id="purchase-supplier"
                                    value={purchase.supplierName}
                                    maxLength={150}
                                    onChange={(event) =>
                                      updatePurchase('supplierName', event.target.value)
                                    }
                                  />
                                </div>
                                <div className="product-form-field">
                                  <label htmlFor="purchase-invoice">Invoice number</label>
                                  <input
                                    id="purchase-invoice"
                                    value={purchase.invoiceNumber}
                                    maxLength={100}
                                    onChange={(event) =>
                                      updatePurchase('invoiceNumber', event.target.value)
                                    }
                                  />
                                </div>
                                <div className="product-form-field product-pricing-full">
                                  <label htmlFor="purchase-notes">Purchase notes</label>
                                  <textarea
                                    id="purchase-notes"
                                    rows={2}
                                    value={purchase.notes}
                                    maxLength={4000}
                                    onChange={(event) =>
                                      updatePurchase('notes', event.target.value)
                                    }
                                  />
                                </div>
                              </div>
                            </details>
                          </>
                        ) : (
                          <p className="product-pricing-help">
                            Enter the initial stock quantity above and the final purchase and
                            selling prices below. An opening FIFO batch will be created using your
                            approved purchase price.
                          </p>
                        )}
                      </section>
                    )}

                    {/* Shared FIFO batch expiry information */}
                    <section
                      className="product-pricing-section"
                      aria-labelledby="batch-expiry-heading"
                    >
                      <div className="product-pricing-section-heading">
                        <div>
                          <h3 id="batch-expiry-heading">Stock Expiry Information</h3>
                          <p>
                            These dates will be saved with the new FIFO batch, regardless of the
                            stock addition method.
                          </p>
                        </div>
                      </div>

                      <div className="product-pricing-grid">
                        <div className="product-form-field">
                          <label htmlFor="batch-expiry-date">Expiry date</label>
                          <input
                            id="batch-expiry-date"
                            type="date"
                            value={expiryDate}
                            onChange={(event) => setExpiryDate(event.target.value)}
                            max={undefined}
                          />
                        </div>

                        <div className="product-form-field">
                          <label htmlFor="batch-alert-date">Alert date</label>
                          <input
                            id="batch-alert-date"
                            type="date"
                            value={alertDate}
                            onChange={(event) => setAlertDate(event.target.value)}
                          />
                        </div>
                      </div>

                      <small>Leave both dates empty if the batch has no known expiry date.</small>
                    </section>

                    {editingId && (
                      <>
                        <p className="product-pricing-stock">
                          Stock when opened:{' '}
                          <strong>
                            {Number(form.stockQuantity).toLocaleString('en-US', {
                              maximumFractionDigits: 3
                            })}{' '}
                            {form.unitType === 'kg' ? 'kg' : 'pieces'}
                          </strong>
                          . Product editing changes details and prices; stock changes are recorded
                          separately.
                        </p>
                        <section
                          className="product-pricing-section"
                          aria-labelledby="existing-purchase-heading"
                        >
                          <div className="product-pricing-section-heading">
                            <div>
                              <h3 id="existing-purchase-heading">Record a new supplier purchase</h3>
                              <p>
                                Add stock at a new cost without changing the cost of previous FIFO
                                batches.
                              </p>
                            </div>
                            <div className="product-stock-method-switch">
                              {' '}
                              <button
                                type="button"
                                className={`product-stock-method-btn ${
                                  showExistingPurchase ? 'active' : ''
                                }`}
                                onClick={() => {
                                  setShowExistingPurchase(true)
                                  setShowManualStock(false)
                                  setExistingPurchaseError('')
                                  setManualStockError('')
                                }}
                                disabled={recordingPurchase || addingManualStock}
                              >
                                Supplier Purchase
                              </button>
                              <button
                                type="button"
                                className={`product-stock-method-btn ${
                                  showManualStock ? 'active' : ''
                                }`}
                                onClick={() => {
                                  setShowManualStock(true)
                                  setShowExistingPurchase(false)
                                  setManualStockError('')
                                  setExistingPurchaseError('')
                                }}
                                disabled={recordingPurchase || addingManualStock}
                              >
                                Manual Stock Addition
                              </button>
                            </div>
                          </div>

                          {showManualStock && (
                            <div className="product-pricing-grid">
                              <div className="product-form-field">
                                <label htmlFor="manual-stock-quantity">
                                  Quantity to add ({unitLabel}) *
                                </label>
                                <input
                                  id="manual-stock-quantity"
                                  type="text"
                                  inputMode="decimal"
                                  value={formatNumberInput(manualStockQuantity)}
                                  onChange={(event) =>
                                    setManualStockQuantity(
                                      normalizeNumberInput(event.target.value, manualStockQuantity)
                                    )
                                  }
                                  placeholder="e.g. 10"
                                />
                              </div>

                              <div className="product-form-field">
                                <label htmlFor="manual-stock-cost">
                                  Purchase cost (LBP / {unitLabel}) *
                                </label>
                                <input
                                  id="manual-stock-cost"
                                  type="text"
                                  inputMode="decimal"
                                  value={formatNumberInput(manualStockPurchasePrice)}
                                  onChange={(event) =>
                                    setManualStockPurchasePrice(
                                      normalizeNumberInput(
                                        event.target.value,
                                        manualStockPurchasePrice
                                      )
                                    )
                                  }
                                  placeholder="e.g. 150000"
                                />
                              </div>

                              {manualStockError && (
                                <p className="product-pricing-error" role="alert">
                                  {manualStockError}
                                </p>
                              )}

                              <div className="product-pricing-full">
                                <h4>Profit Calculator</h4>

                                <div className="product-pricing-grid">
                                  <div className="product-form-field">
                                    <label htmlFor="manual-stock-profit-method">
                                      Profit method
                                    </label>
                                    <select
                                      id="manual-stock-profit-method"
                                      value={profitMethod}
                                      onChange={(event) =>
                                        setProfitMethod(event.target.value as ProfitMethod)
                                      }
                                    >
                                      <option value="percentage">
                                        Percentage added to purchase cost
                                      </option>
                                      <option value="fixed">Fixed amount added per unit</option>
                                    </select>
                                  </div>

                                  <div className="product-form-field">
                                    <label htmlFor="manual-stock-profit-value">
                                      {profitMethod === 'percentage'
                                        ? 'Markup (%)'
                                        : `Profit amount per ${unitLabel}`}
                                    </label>
                                    <input
                                      id="manual-stock-profit-value"
                                      type="text"
                                      inputMode="decimal"
                                      value={formatNumberInput(profitValue)}
                                      onChange={(event) =>
                                        setProfitValue(
                                          normalizeNumberInput(event.target.value, profitValue)
                                        )
                                      }
                                      placeholder="0"
                                    />
                                  </div>

                                  {profitMethod === 'fixed' && (
                                    <div className="product-form-field">
                                      <label htmlFor="manual-stock-profit-currency">
                                        Profit currency
                                      </label>
                                      <select
                                        id="manual-stock-profit-currency"
                                        value={profitCurrency}
                                        onChange={(event) =>
                                          setProfitCurrency(event.target.value as PurchaseCurrency)
                                        }
                                      >
                                        <option value="LBP">LBP</option>
                                        <option value="USD">USD ($)</option>
                                      </select>
                                    </div>
                                  )}
                                </div>

                                {manualStockProfitError && (
                                  <p className="product-pricing-inline-error">
                                    {manualStockProfitError}
                                  </p>
                                )}

                                <div className="product-pricing-suggestion">
                                  <div>
                                    <span>Suggested selling price / {unitLabel}</span>
                                    <strong>
                                      {manualStockSuggestedSellingPrice === null
                                        ? 'Enter purchase cost and profit value'
                                        : formatLbp(manualStockSuggestedSellingPrice)}
                                    </strong>

                                    {manualStockSuggestedSellingPrice !== null && (
                                      <small>
                                        {formatUsd(manualStockSuggestedSellingPrice, modalRate)}
                                      </small>
                                    )}
                                  </div>
                                </div>

                                <p className="product-pricing-help">
                                  This is only a reference. The actual selling price remains
                                  controlled by Final Unit Prices for the entire product.
                                </p>

                                <div className="product-pricing-full product-modal-actions">
                                  <button
                                    type="button"
                                    className="product-save-btn"
                                    onClick={() => void handleAddManualStock()}
                                    disabled={addingManualStock || recordingPurchase}
                                  >
                                    {addingManualStock
                                      ? 'Adding Stock...'
                                      : 'Save Manual Stock & Create FIFO Batch'}
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}

                          {showExistingPurchase && (
                            <div className="product-pricing-grid">
                              <div className="product-form-field">
                                <label htmlFor="existing-purchase-total">
                                  Supplier line total before TVA *
                                </label>
                                <input
                                  id="existing-purchase-total"
                                  type="text"
                                  inputMode="decimal"
                                  value={formatNumberInput(existingPurchase.lineTotalOriginal)}
                                  onChange={(event) =>
                                    setExistingPurchase((previous) => ({
                                      ...previous,
                                      lineTotalOriginal: normalizeNumberInput(
                                        event.target.value,
                                        previous.lineTotalOriginal
                                      )
                                    }))
                                  }
                                  placeholder={
                                    existingPurchase.currency === 'USD'
                                      ? 'e.g. 12.00'
                                      : 'e.g. 1,080,000'
                                  }
                                />
                              </div>
                              <div className="product-form-field">
                                <label htmlFor="existing-purchase-currency">
                                  Supplier currency
                                </label>
                                <select
                                  id="existing-purchase-currency"
                                  value={existingPurchase.currency}
                                  onChange={(event) =>
                                    setExistingPurchase((previous) => ({
                                      ...previous,
                                      currency: event.target.value as PurchaseCurrency
                                    }))
                                  }
                                >
                                  <option value="USD">USD ($)</option>
                                  <option value="LBP">LBP</option>
                                </select>
                              </div>
                              <div className="product-form-field">
                                <label htmlFor="existing-purchase-quantity">
                                  Purchased quantity ({unitLabel}) *
                                </label>
                                <input
                                  id="existing-purchase-quantity"
                                  type="text"
                                  inputMode="decimal"
                                  value={formatNumberInput(existingPurchaseQuantity)}
                                  onChange={(event) =>
                                    setExistingPurchaseQuantity(
                                      normalizeNumberInput(
                                        event.target.value,
                                        existingPurchaseQuantity
                                      )
                                    )
                                  }
                                  placeholder="e.g. 10"
                                />
                              </div>
                              <div className="product-form-field">
                                <label htmlFor="existing-purchase-tva">TVA (%) *</label>
                                <input
                                  id="existing-purchase-tva"
                                  type="text"
                                  inputMode="decimal"
                                  value={existingPurchase.tvaPercent}
                                  onChange={(event) =>
                                    setExistingPurchase((previous) => ({
                                      ...previous,
                                      tvaPercent: normalizeNumberInput(
                                        event.target.value,
                                        previous.tvaPercent
                                      )
                                    }))
                                  }
                                />
                              </div>
                              <div className="product-pricing-suggestion product-pricing-full">
                                <span>Calculated purchase cost / {unitLabel}</span>
                                <strong>
                                  {existingPurchaseCalculation
                                    ? formatLbp(existingPurchaseCalculation.calculatedUnitCostLbp)
                                    : 'Enter purchase values above'}
                                </strong>
                                {existingPurchaseCalculation && (
                                  <small>
                                    {formatUsd(
                                      existingPurchaseCalculation.calculatedUnitCostLbp,
                                      modalRate
                                    )}{' '}
                                    · TVA included
                                  </small>
                                )}
                              </div>
                              <div className="product-form-field">
                                <label htmlFor="existing-approved-cost">
                                  Approved purchase cost (LBP / {unitLabel}) *
                                </label>
                                <input
                                  id="existing-approved-cost"
                                  type="text"
                                  inputMode="decimal"
                                  value={formatNumberInput(existingApprovedCost)}
                                  onChange={(event) =>
                                    setExistingApprovedCost(
                                      normalizeNumberInput(event.target.value, existingApprovedCost)
                                    )
                                  }
                                />
                              </div>

                              <div className="product-pricing-profit product-pricing-full">
                                <h4>Profit Calculator</h4>

                                <p className="product-pricing-help">
                                  Calculate a selling-price reference using the approved purchase
                                  cost of this new batch.
                                </p>

                                <div className="product-pricing-grid">
                                  <div className="product-form-field">
                                    <label htmlFor="existing-profit-method">Profit method</label>
                                    <select
                                      id="existing-profit-method"
                                      value={profitMethod}
                                      onChange={(event) =>
                                        setProfitMethod(event.target.value as ProfitMethod)
                                      }
                                    >
                                      <option value="percentage">
                                        Percentage added to purchase cost
                                      </option>
                                      <option value="fixed">Fixed amount added per unit</option>
                                    </select>
                                  </div>

                                  <div className="product-form-field">
                                    <label htmlFor="existing-profit-value">
                                      {profitMethod === 'percentage'
                                        ? 'Markup (%)'
                                        : `Profit amount per ${unitLabel}`}
                                    </label>
                                    <input
                                      id="existing-profit-value"
                                      type="text"
                                      inputMode="decimal"
                                      value={formatNumberInput(profitValue)}
                                      onChange={(event) =>
                                        setProfitValue(
                                          normalizeNumberInput(event.target.value, profitValue)
                                        )
                                      }
                                      placeholder="0"
                                    />
                                  </div>

                                  {profitMethod === 'fixed' && (
                                    <div className="product-form-field">
                                      <label htmlFor="existing-profit-currency">
                                        Profit currency
                                      </label>
                                      <select
                                        id="existing-profit-currency"
                                        value={profitCurrency}
                                        onChange={(event) =>
                                          setProfitCurrency(event.target.value as PurchaseCurrency)
                                        }
                                      >
                                        <option value="LBP">LBP</option>
                                        <option value="USD">USD ($)</option>
                                      </select>
                                    </div>
                                  )}
                                </div>

                                {existingPurchaseProfitError && (
                                  <p className="product-pricing-inline-error">
                                    {existingPurchaseProfitError}
                                  </p>
                                )}

                                <div className="product-pricing-suggestion">
                                  <div>
                                    <span>Suggested selling price / {unitLabel}</span>
                                    <strong>
                                      {existingPurchaseSuggestedSellingPrice === null
                                        ? 'Enter and approve purchase cost and profit value'
                                        : formatLbp(existingPurchaseSuggestedSellingPrice)}
                                    </strong>

                                    {existingPurchaseSuggestedSellingPrice !== null && (
                                      <small>
                                        {formatUsd(
                                          existingPurchaseSuggestedSellingPrice,
                                          modalRate
                                        )}
                                      </small>
                                    )}
                                  </div>
                                </div>

                                <p className="product-pricing-help">
                                  This is only a reference. The Admin chooses the actual selling
                                  price manually in the product pricing field.
                                </p>
                              </div>

                              <details className="product-pricing-details product-pricing-full">
                                <summary>Supplier and invoice details (optional)</summary>

                                <div className="product-pricing-grid">
                                  <div className="product-form-field">
                                    <label htmlFor="existing-purchase-supplier">
                                      Supplier name
                                    </label>
                                    <input
                                      id="existing-purchase-supplier"
                                      maxLength={150}
                                      value={existingPurchase.supplierName}
                                      onChange={(event) =>
                                        setExistingPurchase((previous) => ({
                                          ...previous,
                                          supplierName: event.target.value
                                        }))
                                      }
                                    />
                                  </div>

                                  <div className="product-form-field">
                                    <label htmlFor="existing-purchase-invoice">
                                      Invoice number
                                    </label>
                                    <input
                                      id="existing-purchase-invoice"
                                      maxLength={100}
                                      value={existingPurchase.invoiceNumber}
                                      onChange={(event) =>
                                        setExistingPurchase((previous) => ({
                                          ...previous,
                                          invoiceNumber: event.target.value
                                        }))
                                      }
                                    />
                                  </div>

                                  <div className="product-form-field product-pricing-full">
                                    <label htmlFor="existing-purchase-notes">Purchase notes</label>
                                    <textarea
                                      id="existing-purchase-notes"
                                      rows={2}
                                      maxLength={4000}
                                      value={existingPurchase.notes}
                                      onChange={(event) =>
                                        setExistingPurchase((previous) => ({
                                          ...previous,
                                          notes: event.target.value
                                        }))
                                      }
                                    />
                                  </div>
                                </div>
                              </details>

                              {existingPurchaseCalculationError && (
                                <p className="product-pricing-inline-error">
                                  {existingPurchaseCalculationError}
                                </p>
                              )}
                              {existingPurchaseError && (
                                <p className="product-pricing-error" role="alert">
                                  {existingPurchaseError}
                                </p>
                              )}
                              <div className="product-pricing-full product-modal-actions">
                                <button
                                  type="button"
                                  className="product-save-btn"
                                  onClick={() => void handleRecordExistingPurchase()}
                                  disabled={
                                    recordingPurchase || saving || !existingPurchaseCalculation
                                  }
                                >
                                  {recordingPurchase
                                    ? 'Recording purchase...'
                                    : 'Save New Purchase & Add Stock'}
                                </button>
                              </div>
                            </div>
                          )}
                        </section>
                      </>
                    )}

                    <section
                      className="product-pricing-section"
                      aria-labelledby="approved-prices-heading"
                    >
                      <div className="product-pricing-section-heading">
                        <div>
                          <h3 id="approved-prices-heading">Final unit prices</h3>
                          <p>
                            These editable LBP amounts will be saved. You can round or change either
                            price.
                          </p>
                        </div>
                      </div>
                      <div className="product-pricing-grid">
                        <div className="product-form-field">
                          {editingId ? (
                            <>
                              <label>Next FIFO Purchase Cost (LBP / {unitLabel})</label>
                              <div className="product-readonly-price">
                                {editingNextFifoBatch ? (
                                  <>
                                    <strong>
                                      {editingNextFifoBatch.unit_cost_lbp === null
                                        ? 'Unknown'
                                        : formatLbp(editingNextFifoBatch.unit_cost_lbp)}
                                    </strong>

                                    <small>
                                      Batch #{editingNextFifoBatch.id} ·{' '}
                                      {editingNextFifoBatch.remaining_quantity.toLocaleString(
                                        'en-US'
                                      )}{' '}
                                      {form.unitType === 'kg' ? 'kg' : 'pieces'} remaining
                                    </small>

                                    {editingNextFifoBatch.unit_cost_lbp !== null && (
                                      <small>
                                        USD equivalent:{' '}
                                        {formatUsd(editingNextFifoBatch.unit_cost_lbp, modalRate)}
                                      </small>
                                    )}
                                  </>
                                ) : (
                                  <strong>No available FIFO batch</strong>
                                )}
                              </div>
                            </>
                          ) : (
                            <>
                              <label htmlFor="product-purchase-price">
                                Purchase price (LBP / {unitLabel}) *
                              </label>
                              <input
                                id="product-purchase-price"
                                type="text"
                                inputMode="decimal"
                                value={formatNumberInput(form.purchasePriceLbp)}
                                onChange={(event) => {
                                  setPurchasePriceManual(true)
                                  setSellingPriceManual(false)

                                  updateField(
                                    'purchasePriceLbp',
                                    normalizeNumberInput(event.target.value, form.purchasePriceLbp)
                                  )
                                }}
                                placeholder="0"
                              />
                              <small>
                                USD equivalent: {formatUsd(form.purchasePriceLbp, modalRate)}
                              </small>
                            </>
                          )}
                        </div>
                        <div className="product-form-field">
                          <label htmlFor="product-selling-price">
                            Selling price (LBP / {unitLabel}) *
                          </label>
                          <input
                            id="product-selling-price"
                            type="text"
                            inputMode="decimal"
                            value={formatNumberInput(form.sellingPriceLbp)}
                            onChange={(event) => {
                              setSellingPriceManual(true)

                              updateField(
                                'sellingPriceLbp',
                                normalizeNumberInput(event.target.value, form.sellingPriceLbp)
                              )
                            }}
                            placeholder="0"
                          />
                          <small>
                            USD equivalent: {formatUsd(form.sellingPriceLbp, modalRate)}
                          </small>
                        </div>
                      </div>
                      {purchaseOverridden && (
                        <p className="product-pricing-help">
                          Your final purchase cost differs from the calculation. Both the supplier
                          calculation and your approved cost will be recorded.
                        </p>
                      )}

                      {!editingId && (
                        <div className="product-pricing-profit">
                          <h4>Selling price calculator</h4>
                          <div className="product-pricing-grid">
                            <div className="product-form-field">
                              <label htmlFor="profit-method">Profit method</label>
                              <select
                                id="profit-method"
                                value={profitMethod}
                                onChange={(event) =>
                                  setProfitMethod(event.target.value as ProfitMethod)
                                }
                              >
                                <option value="percentage">
                                  Percentage added to purchase cost
                                </option>
                                <option value="fixed">Fixed amount added per unit</option>
                              </select>
                            </div>
                            <div className="product-form-field">
                              <label htmlFor="profit-value">
                                {profitMethod === 'percentage'
                                  ? 'Markup (%)'
                                  : `Profit amount per ${unitLabel}`}
                              </label>
                              <input
                                id="profit-value"
                                type="text"
                                inputMode="decimal"
                                value={formatNumberInput(profitValue)}
                                onChange={(event) =>
                                  setProfitValue(
                                    normalizeNumberInput(event.target.value, profitValue)
                                  )
                                }
                                placeholder="0"
                              />
                            </div>
                            {profitMethod === 'fixed' && (
                              <div className="product-form-field">
                                <label htmlFor="profit-currency">Profit currency</label>
                                <select
                                  id="profit-currency"
                                  value={profitCurrency}
                                  onChange={(event) =>
                                    setProfitCurrency(event.target.value as PurchaseCurrency)
                                  }
                                >
                                  <option value="LBP">LBP</option>
                                  <option value="USD">USD ($)</option>
                                </select>
                              </div>
                            )}
                          </div>
                          {sellingCalculationError && (
                            <p className="product-pricing-inline-error">
                              {sellingCalculationError}
                            </p>
                          )}
                          <div className="product-pricing-suggestion" aria-live="polite">
                            <div>
                              <span>Suggested selling price / {unitLabel}</span>
                              <strong>
                                {suggestedSellingPrice === null
                                  ? 'Enter a purchase price and profit value'
                                  : formatLbp(suggestedSellingPrice)}
                              </strong>
                              {suggestedSellingPrice !== null && (
                                <small>
                                  {formatUsd(suggestedSellingPrice, modalRate)} · Based on your
                                  final purchase price
                                </small>
                              )}
                            </div>
                          </div>
                          <p className="product-pricing-help">
                            Your prices update automatically. You can manually override either price
                            at any time.
                          </p>
                        </div>
                      )}
                    </section>

                    <label className="product-pricing-checkbox product-pricing-quick">
                      <input
                        type="checkbox"
                        checked={form.showInQuickProducts}
                        onChange={(event) =>
                          updateField('showInQuickProducts', event.target.checked)
                        }
                      />
                      <span>Show in Cashier Quick Products</span>
                    </label>
                    {formError && (
                      <p className="product-pricing-error" role="alert">
                        {formError}
                      </p>
                    )}
                    <div className="product-modal-actions">
                      <button
                        className="product-cancel-btn"
                        type="button"
                        onClick={() => setModalOpen(false)}
                      >
                        Cancel
                      </button>
                      <button className="product-save-btn" type="submit">
                        {saving
                          ? 'Saving...'
                          : editingId
                            ? 'Save Changes'
                            : hasInitialPurchase
                              ? 'Add Product & Purchase'
                              : 'Add Product'}
                      </button>
                    </div>
                  </fieldset>
                </form>
              </div>
            </div>
          )}

          {/* Product Price & Stock History */}
          {historyProductId && (
            <div className="product-modal-overlay product-pricing-overlay">
              <div
                className="product-modal product-pricing-modal product-history-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="product-history-title"
              >
                <div className="product-modal-header">
                  <div>
                    <h2 id="product-history-title">Price & Stock History</h2>
                    <p>{productHistory?.product.name || 'Loading product history...'}</p>
                  </div>

                  <button
                    type="button"
                    className="product-close-btn"
                    onClick={closeProductHistory}
                    aria-label="Close history"
                  >
                    <X size={20} />
                  </button>
                </div>

                {historyLoading && <p className="product-pricing-help">Loading history...</p>}

                {historyError && (
                  <p className="product-pricing-error" role="alert">
                    {historyError}
                  </p>
                )}

                {historySuccess && (
                  <div className="product-batch-success" role="status">
                    <CheckCircle size={18} />
                    <span>{historySuccess}</span>
                  </div>
                )}

                {productHistory && (
                  <>
                    <div className="product-pricing-grid">
                      <div className="product-form-field">
                        <label>Next FIFO Purchase Cost</label>

                        {productHistory.nextFifoBatch ? (
                          <>
                            <strong>
                              {productHistory.nextFifoBatch.unit_cost_lbp === null
                                ? 'Unknown'
                                : formatLbp(productHistory.nextFifoBatch.unit_cost_lbp)}
                            </strong>

                            <small>
                              Batch #{productHistory.nextFifoBatch.id} ·{' '}
                              {productHistory.nextFifoBatch.remaining_quantity.toLocaleString(
                                'en-US'
                              )}{' '}
                              {productHistory.product.unit_type === 'kg' ? 'kg' : 'pieces'}{' '}
                              remaining
                            </small>
                          </>
                        ) : (
                          <strong>No available FIFO batch</strong>
                        )}
                      </div>
                      <div className="product-form-field">
                        <label>Current selling price</label>
                        <strong>{formatLbp(productHistory.product.selling_price_lbp)}</strong>
                      </div>

                      <div className="product-form-field">
                        <label>Initial Purchase Date</label>
                        {productHistory.nextFifoBatch ? (
                          <>
                            <strong>
                              {new Date(
                                productHistory.nextFifoBatch.received_at
                              ).toLocaleDateString('en-GB')}
                            </strong>
                            <small>Batch #{productHistory.nextFifoBatch.id}</small>
                          </>
                        ) : (
                          <strong>No available FIFO batch</strong>
                        )}
                      </div>

                      <div className="product-form-field">
                        <label>Current stock</label>
                        <strong>
                          {productHistory.product.stock_quantity.toLocaleString('en-US')}{' '}
                          {productHistory.product.unit_type === 'kg' ? 'kg' : 'pieces'}
                        </strong>
                      </div>
                    </div>

                    <div className="product-modal-actions">
                      <button
                        type="button"
                        className={
                          historyTab === 'batches' ? 'product-save-btn' : 'product-cancel-btn'
                        }
                        onClick={() => setHistoryTab('batches')}
                      >
                        Purchase & FIFO
                      </button>

                      <button
                        type="button"
                        className={
                          historyTab === 'prices' ? 'product-save-btn' : 'product-cancel-btn'
                        }
                        onClick={() => setHistoryTab('prices')}
                      >
                        Selling Price History{' '}
                      </button>
                    </div>

                    {historyTab === 'batches' && (
                      <>
                        <div className="batch-history-heading">
                          <div>
                            <h3>Purchase & FIFO batches</h3>
                            <div className="product-pricing-help">
                              Each batch keeps its original approved purchase cost.
                            </div>

                            <div className="product-modal-actions">
                              <button
                                type="button"
                                className={
                                  batchView === 'active' ? 'product-save-btn' : 'product-cancel-btn'
                                }
                                onClick={() => setBatchView('active')}
                              >
                                Active Batches
                              </button>

                              <button
                                type="button"
                                className={
                                  batchView === 'all' ? 'product-save-btn' : 'product-cancel-btn'
                                }
                                onClick={() => setBatchView('all')}
                              >
                                All Batches
                              </button>
                            </div>
                          </div>
                          <div className="batch-search-filter">
                            <label htmlFor="batch-search">Search FIFO Batch</label>

                            <input
                              id="batch-search"
                              type="text"
                              value={batchSearch}
                              onChange={(event) => setBatchSearch(event.target.value)}
                              placeholder="Batch ID, supplier or invoice..."
                            />
                          </div>

                          {batchView === 'all' && (
                            <div className="batch-date-filter">
                              <div>
                                <label htmlFor="batch-from-date">From</label>
                                <input
                                  id="batch-from-date"
                                  type="date"
                                  value={batchFromDate}
                                  max={batchToDate}
                                  onChange={(event) => setBatchFromDate(event.target.value)}
                                />
                              </div>

                              <div>
                                <label htmlFor="batch-to-date">To</label>
                                <input
                                  id="batch-to-date"
                                  type="date"
                                  value={batchToDate}
                                  min={batchFromDate}
                                  onChange={(event) => setBatchToDate(event.target.value)}
                                />
                              </div>

                              <button
                                type="button"
                                className="product-save-btn"
                                onClick={applyBatchDateFilter}
                              >
                                Apply
                              </button>
                            </div>
                          )}
                        </div>
                        {batchDateFilterError && (
                          <p className="product-pricing-error" role="alert">
                            {batchDateFilterError}
                          </p>
                        )}

                        <p className="batch-date-filter-count">
                          {batchView === 'active'
                            ? `Showing ${filteredProductBatches.length} active batches`
                            : `Showing ${filteredProductBatches.length} of ${productHistory.batches.length} batches`}
                        </p>

                        <div className="product-history-table-wrap">
                          <table className="product-history-table">
                            <thead>
                              <tr>
                                <th>Date</th>
                                <th>Batch ID</th>
                                <th>Type</th>
                                <th>Supplier</th>
                                <th>Invoice</th>
                                <th>Expiry date</th>
                                <th>Alert date</th>
                                <th>Unit cost</th>
                                <th>Original</th>
                                <th>Sold</th>
                                <th>Manual removal</th>
                                <th>Remaining</th>
                                <th>Remaining value</th>
                                <th>Actions</th>
                              </tr>
                            </thead>

                            <tbody>
                              {filteredProductBatches.map((batch) => (
                                <tr key={batch.id}>
                                  <td>{new Date(batch.received_at).toLocaleString()}</td>{' '}
                                  <td>
                                    <strong>#{batch.id}</strong>
                                  </td>
                                  <td>
                                    {batch.batch_type === 'opening'
                                      ? 'Opening Stock'
                                      : batch.batch_type === 'purchase'
                                        ? 'Supplier Purchase'
                                        : 'Adjustment'}
                                  </td>{' '}
                                  <td>{batch.supplier_name || '—'}</td>
                                  <td>{batch.invoice_number || '—'}</td>
                                  <td>{batch.expiry_date || '—'}</td>
                                  <td>{batch.alert_date || '—'}</td>
                                  <td>
                                    {batch.unit_cost_lbp === null
                                      ? 'Unknown'
                                      : formatLbp(batch.unit_cost_lbp)}
                                  </td>
                                  <td>{batch.original_quantity}</td>
                                  <td>{batch.sold_quantity}</td>
                                  <td>{batch.manually_removed_quantity}</td>
                                  <td>
                                    <strong>{batch.remaining_quantity}</strong>
                                  </td>
                                  <td>
                                    {batch.unit_cost_lbp === null
                                      ? 'Unknown'
                                      : formatLbp(batch.remaining_quantity * batch.unit_cost_lbp)}
                                  </td>
                                  <td>
                                    <div className="product-batch-actions">
                                      <button
                                        type="button"
                                        className="product-batch-manage-btn"
                                        onClick={() => openManageBatch(batch.id)}
                                        title="Manage selected batch"
                                      >
                                        <Pencil size={15} />
                                        Manage
                                      </button>

                                      <button
                                        type="button"
                                        className="product-batch-activity-btn"
                                        onClick={() => void openBatchAuditHistory(batch.id)}
                                        title="View batch activity"
                                      >
                                        <History size={15} />
                                        Activity
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              ))}

                              {filteredProductBatches.length === 0 && (
                                <tr>
                                  <td colSpan={12}>
                                    {batchView === 'active'
                                      ? 'No active FIFO batches. All batches are depleted.'
                                      : 'No FIFO batches found for the selected date range.'}{' '}
                                  </td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>

                        {(() => {
                          const missingCost = productHistory.batches.some(
                            (batch) => batch.remaining_quantity > 0 && batch.unit_cost_lbp === null
                          )

                          const remainingValue = productHistory.batches.reduce(
                            (total, batch) =>
                              total + batch.remaining_quantity * (batch.unit_cost_lbp ?? 0),
                            0
                          )

                          return (
                            <div className="product-pricing-suggestion">
                              <div>
                                <span>Total remaining FIFO inventory value</span>
                                <strong>
                                  {missingCost
                                    ? 'Incomplete — some batch costs are unknown'
                                    : formatLbp(remainingValue)}
                                </strong>
                              </div>
                            </div>
                          )
                        })()}
                      </>
                    )}

                    {historyTab === 'prices' && (
                      <>
                        <h3>Selling Price History</h3>

                        <div className="product-history-table-wrap selling-price-history-wrap">
                          <table className="product-history-table">
                            <thead>
                              <tr>
                                <th>Date & Time</th>
                                <th>Change Type</th>
                                <th>Previous Selling Price</th>
                                <th>New Selling Price</th>
                                <th>Admin</th>
                              </tr>
                            </thead>

                            <tbody>
                              {productHistory.priceChanges.map((change) => (
                                <tr key={change.id}>
                                  <td>{new Date(change.created_at).toLocaleString()}</td>

                                  <td>
                                    <span className={`product-history-badge ${change.change_type}`}>
                                      {change.change_type === 'initial'
                                        ? 'Initial Price'
                                        : change.change_type === 'product_edit'
                                          ? 'Price Update'
                                          : change.change_type === 'supplier_purchase'
                                            ? 'Supplier Purchase'
                                            : change.change_type}
                                    </span>
                                  </td>

                                  <td>
                                    {change.previous_selling_price_lbp === null
                                      ? '—'
                                      : formatLbp(change.previous_selling_price_lbp)}
                                  </td>

                                  <td>{formatLbp(change.new_selling_price_lbp)}</td>

                                  <td>{change.admin_name || 'Unknown'}</td>
                                </tr>
                              ))}

                              {productHistory.priceChanges.length === 0 && (
                                <tr>
                                  <td colSpan={5}>No selling price changes recorded.</td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                      </>
                    )}
                  </>
                )}

                <div className="product-modal-actions">
                  <button
                    type="button"
                    className="product-cancel-btn"
                    onClick={closeProductHistory}
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          )}

          {selectedAuditBatch && (
            <div className="product-modal-overlay product-pricing-overlay">
              <div
                className="product-modal product-pricing-modal product-history-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="batch-audit-title"
              >
                <div className="product-modal-header">
                  <div>
                    <h2 id="batch-audit-title">Batch Activity History</h2>
                    <p>FIFO Batch #{selectedAuditBatch}</p>
                  </div>

                  <button
                    type="button"
                    className="product-close-btn"
                    onClick={closeBatchAuditHistory}
                    aria-label="Close batch history"
                  >
                    <X size={20} />
                  </button>
                </div>

                {batchAuditLoading && (
                  <p className="product-pricing-help">Loading batch activity...</p>
                )}

                {batchAuditError && (
                  <p className="product-pricing-error" role="alert">
                    {batchAuditError}
                  </p>
                )}

                {batchAuditHistory && (
                  <>
                    <h3>Batch Activity Records</h3>

                    <div className="batch-audit-date-filter">
                      <button
                        type="button"
                        className={batchAuditDate === 'today' ? 'active' : ''}
                        onClick={() => void loadTodayBatchAuditHistory()}
                      >
                        Today
                      </button>

                      <button
                        type="button"
                        className={batchAuditDate === 'range' ? 'active' : ''}
                        onClick={() => {
                          setBatchAuditRangeOpen((previous) => !previous)
                          setBatchAuditRangeError('')
                        }}
                      >
                        Date Range
                      </button>
                    </div>

                    {batchAuditRangeOpen && (
                      <div className="batch-audit-custom-range">
                        <div>
                          <label>From date</label>
                          <input
                            type="date"
                            value={batchAuditFromDate}
                            max={batchAuditToDate || undefined}
                            onChange={(event) => setBatchAuditFromDate(event.target.value)}
                          />
                        </div>

                        <div>
                          <label>To date</label>
                          <input
                            type="date"
                            value={batchAuditToDate}
                            min={batchAuditFromDate || undefined}
                            onChange={(event) => setBatchAuditToDate(event.target.value)}
                          />
                        </div>

                        <button
                          type="button"
                          onClick={() => void applyBatchAuditDateRange()}
                          disabled={batchAuditLoading}
                        >
                          Apply
                        </button>

                        {batchAuditRangeError && (
                          <p className="product-pricing-error" role="alert">
                            {batchAuditRangeError}
                          </p>
                        )}
                      </div>
                    )}

                    <div className="batch-audit-filters">
                      <button
                        type="button"
                        className={batchAuditFilter === 'all' ? 'active' : ''}
                        onClick={() => setBatchAuditFilter('all')}
                      >
                        All Activity
                      </button>

                      <button
                        type="button"
                        className={batchAuditFilter === 'additions' ? 'active' : ''}
                        onClick={() => setBatchAuditFilter('additions')}
                      >
                        Admin Additions
                      </button>

                      <button
                        type="button"
                        className={batchAuditFilter === 'metadata' ? 'active' : ''}
                        onClick={() => setBatchAuditFilter('metadata')}
                      >
                        Supplier & Invoice Changes
                      </button>

                      <button
                        type="button"
                        className={batchAuditFilter === 'cost' ? 'active' : ''}
                        onClick={() => setBatchAuditFilter('cost')}
                      >
                        Purchase Cost Changes
                      </button>

                      <button
                        type="button"
                        className={batchAuditFilter === 'quantity' ? 'active' : ''}
                        onClick={() => setBatchAuditFilter('quantity')}
                      >
                        Quantity Changes
                      </button>

                      <button
                        type="button"
                        className={batchAuditFilter === 'sales' ? 'active' : ''}
                        onClick={() => setBatchAuditFilter('sales')}
                      >
                        Sales & Voids
                      </button>

                      <button
                        type="button"
                        className={batchAuditFilter === 'expiry' ? 'active' : ''}
                        onClick={() => setBatchAuditFilter('expiry')}
                      >
                        Expiry Changes
                      </button>
                    </div>

                    {filteredBatchAuditHistory.length === 0 ? (
                      <p className="product-pricing-help">No records found for this filter.</p>
                    ) : (
                      <div className="batch-audit-table-wrap">
                        <table className="batch-audit-table">
                          <thead>
                            <tr>
                              <th>Date & Time</th>
                              <th>Batch</th>

                              {batchAuditFilter === 'all' && (
                                <>
                                  <th>Activity</th>
                                  <th>Previous Cost</th>
                                  <th>New Cost</th>
                                  <th>Previous Qty</th>
                                  <th>New Qty</th>
                                  <th>Admin / Cashier </th>
                                  <th>Reason / Reference</th>
                                </>
                              )}

                              {batchAuditFilter === 'additions' && (
                                <>
                                  <th>Previous Quantity</th>
                                  <th>Quantity Added</th>
                                  <th>New Quantity</th>
                                  <th>Admin</th>
                                  <th>Reason</th>
                                </>
                              )}

                              {batchAuditFilter === 'metadata' && (
                                <>
                                  <th>Previous Supplier</th>
                                  <th>New Supplier</th>
                                  <th>Previous Invoice</th>
                                  <th>New Invoice</th>
                                  <th>Admin</th>
                                  <th>Reason</th>
                                </>
                              )}

                              {batchAuditFilter === 'cost' && (
                                <>
                                  <th>Previous Cost</th>
                                  <th>Cost Difference</th>
                                  <th>New Cost</th>
                                  <th>Admin</th>
                                  <th>Reason</th>
                                </>
                              )}

                              {batchAuditFilter === 'quantity' && (
                                <>
                                  <th>Activity</th>
                                  <th>Previous Quantity</th>
                                  <th>Quantity Change</th>
                                  <th>Resulting Quantity</th>
                                  <th>Admin</th>
                                  <th>Reason</th>
                                </>
                              )}

                              {batchAuditFilter === 'sales' && (
                                <>
                                  <th>Receipt</th>
                                  <th>Activity</th>
                                  <th>Quantity</th>
                                  <th>Admin / Cashier</th>
                                </>
                              )}

                              {batchAuditFilter === 'expiry' && (
                                <>
                                  <th>Previous Expiry</th>
                                  <th>New Expiry</th>
                                  <th>Previous Alert</th>
                                  <th>New Alert</th>
                                  <th>Admin</th>
                                  <th>Reason</th>
                                </>
                              )}
                            </tr>
                          </thead>

                          <tbody>
                            {filteredBatchAuditHistory.map((event) => {
                              const labels: Record<string, string> = {
                                supplier_return: 'Supplier Return',
                                supplier_return_correction: 'Supplier Return Correction',
                                supplier_purchase: 'Supplier Purchase',
                                opening_stock: 'Opening Stock',
                                sale_correction: 'Sale Correction',
                                stock_addition: 'Stock Addition',
                                stock_removal: 'Stock Removal',
                                sale: 'Sale',
                                archived_summary: String(event.id).startsWith('ledger-archive-')
                                  ? 'Archived Ledger Summary'
                                  : 'Archived FIFO Summary',
                                expiry_correction: 'Expiry Correction',
                                voided_sale: 'Voided Sale',
                                cost_correction: 'Purchase Cost Correction',
                                quantity_correction: 'Quantity Correction',
                                combined_correction: 'Combined Correction',
                                physical_reconciliation: 'Physical Reconciliation',
                                supplier_invoice_correction: 'Supplier / Invoice Correction'
                              }

                              const costDifference =
                                event.previous_cost_lbp !== null && event.new_cost_lbp !== null
                                  ? event.new_cost_lbp - event.previous_cost_lbp
                                  : null

                              const hasRecordedQuantities =
                                event.previous_quantity !== null && event.new_quantity !== null

                              // Inventory impact, not merely the supplier-return
                              // quantity difference.

                              const inventoryQuantityChange = (() => {
                                // Prefer the exact signed quantity recorded in the FIFO ledger.
                                if (event.quantity_change !== null) {
                                  return event.quantity_change
                                }

                                // Preserve the legacy calculation for historical events.
                                if (hasRecordedQuantities) {
                                  if (event.event_type === 'supplier_return_correction') {
                                    return event.previous_quantity! - event.new_quantity!
                                  }

                                  return event.new_quantity! - event.previous_quantity!
                                }

                                const quantity = event.quantity ?? 0

                                switch (event.event_type) {
                                  case 'stock_addition':
                                  case 'voided_sale':
                                    return quantity

                                  case 'stock_removal':
                                  case 'sale':
                                  case 'supplier_return':
                                    return -quantity

                                  default:
                                    return null
                                }
                              })()

                              const quantityPrevious = hasRecordedQuantities
                                ? event.previous_quantity!.toLocaleString('en-US')
                                : 'Not recorded'

                              const quantityResult = hasRecordedQuantities
                                ? event.new_quantity!.toLocaleString('en-US')
                                : 'Not recorded'

                              const signedQuantityChange =
                                inventoryQuantityChange === null
                                  ? '—'
                                  : `${inventoryQuantityChange > 0 ? '+' : ''}${inventoryQuantityChange.toLocaleString('en-US')}`

                              return (
                                <tr key={`${event.event_type}-${event.id}`}>
                                  <td>{new Date(event.created_at).toLocaleString()}</td>

                                  <td>
                                    <strong>#{selectedAuditBatch}</strong>
                                    {event.related_batch_id && (
                                      <small>Related batch: #{event.related_batch_id}</small>
                                    )}
                                  </td>

                                  {batchAuditFilter === 'all' && (
                                    <>
                                      <td>{labels[event.event_type] || event.event_type}</td>

                                      <td>
                                        {event.previous_cost_lbp === null
                                          ? '—'
                                          : formatLbp(event.previous_cost_lbp)}
                                      </td>

                                      <td>
                                        {event.new_cost_lbp === null
                                          ? event.event_type === 'supplier_purchase'
                                            ? event.unit_cost_lbp === null
                                              ? 'Unknown'
                                              : formatLbp(event.unit_cost_lbp)
                                            : '—'
                                          : formatLbp(event.new_cost_lbp)}
                                      </td>

                                      <td>{quantityPrevious}</td>
                                      <td>{quantityResult}</td>

                                      <td>{event.admin_name || event.cashier_name || '—'}</td>

                                      <td>
                                        {event.reason || '—'}

                                        {event.supplier_name && (
                                          <small>Supplier: {event.supplier_name}</small>
                                        )}

                                        {event.invoice_number && (
                                          <small>Invoice: {event.invoice_number}</small>
                                        )}

                                        {event.receipt_number && (
                                          <small>Receipt: #{event.receipt_number}</small>
                                        )}

                                        {event.previous_supplier_name && (
                                          <small>
                                            Previous supplier: {event.previous_supplier_name}
                                          </small>
                                        )}

                                        {event.new_supplier_name && (
                                          <small>New supplier: {event.new_supplier_name}</small>
                                        )}

                                        {event.previous_invoice_number && (
                                          <small>
                                            Previous invoice: {event.previous_invoice_number}
                                          </small>
                                        )}

                                        {event.new_invoice_number && (
                                          <small>New invoice: {event.new_invoice_number}</small>
                                        )}
                                      </td>
                                    </>
                                  )}

                                  {batchAuditFilter === 'additions' && (
                                    <>
                                      <td>
                                        {event.previous_quantity?.toLocaleString('en-US') ?? '—'}
                                      </td>

                                      <td>
                                        <strong>
                                          +{event.quantity?.toLocaleString('en-US') ?? '—'}
                                        </strong>
                                      </td>

                                      <td>{event.new_quantity?.toLocaleString('en-US') ?? '—'}</td>

                                      <td>{event.admin_name || '—'}</td>

                                      <td>{event.reason || '—'}</td>
                                    </>
                                  )}

                                  {batchAuditFilter === 'metadata' && (
                                    <>
                                      <td>{event.previous_supplier_name ?? '—'}</td>
                                      <td>{event.new_supplier_name ?? '—'}</td>
                                      <td>{event.previous_invoice_number ?? '—'}</td>
                                      <td>{event.new_invoice_number ?? '—'}</td>
                                      <td>{event.admin_name || '—'}</td>
                                      <td>{event.reason || '—'}</td>
                                    </>
                                  )}

                                  {batchAuditFilter === 'cost' && (
                                    <>
                                      <td>
                                        {event.previous_cost_lbp === null
                                          ? 'Unknown'
                                          : formatLbp(event.previous_cost_lbp)}
                                      </td>

                                      <td>
                                        {costDifference === null
                                          ? '—'
                                          : `${costDifference > 0 ? '+' : ''}${formatLbp(costDifference)}`}
                                      </td>

                                      <td>
                                        {event.new_cost_lbp === null
                                          ? 'Unknown'
                                          : formatLbp(event.new_cost_lbp)}
                                      </td>

                                      <td>{event.admin_name || '—'}</td>
                                      <td>{event.reason || '—'}</td>
                                    </>
                                  )}

                                  {batchAuditFilter === 'quantity' && (
                                    <>
                                      <td>{labels[event.event_type] || event.event_type}</td>

                                      <td>{quantityPrevious}</td>

                                      <td>
                                        <strong>{signedQuantityChange}</strong>
                                      </td>

                                      <td>{quantityResult}</td>

                                      <td>{event.admin_name || '—'}</td>

                                      <td>{event.reason || '—'}</td>
                                    </>
                                  )}

                                  {batchAuditFilter === 'sales' && (
                                    <>
                                      <td>
                                        {event.receipt_number ? `#${event.receipt_number}` : '—'}
                                      </td>
                                      <td>
                                        {labels[event.event_type] || event.event_type}
                                        {event.event_type === 'archived_summary' && (
                                          <small>{event.reason || 'Historical sales summary'}</small>
                                        )}
                                      </td>
                                      <td>{event.quantity?.toLocaleString('en-US') ?? '—'}</td>
                                      <td>
                                        {event.event_type === 'sale'
                                          ? event.cashier_name || '—'
                                          : event.admin_name || '—'}
                                      </td>{' '}
                                    </>
                                  )}

                                  {batchAuditFilter === 'expiry' && (
                                    <>
                                      <td>{event.previous_expiry_date ?? '—'}</td>
                                      <td>{event.new_expiry_date ?? '—'}</td>
                                      <td>{event.previous_alert_date ?? '—'}</td>
                                      <td>{event.new_alert_date ?? '—'}</td>
                                      <td>{event.admin_name || '—'}</td>
                                      <td>{event.reason || '—'}</td>
                                    </>
                                  )}
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}

                <div className="product-modal-actions">
                  <button
                    type="button"
                    className="product-cancel-btn"
                    onClick={closeBatchAuditHistory}
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          )}

          {selectedManageBatch && selectedManageBatchDetails && (
            <div className="product-modal-overlay product-pricing-overlay">
              <div
                className="product-modal product-pricing-modal product-batch-manage-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="manage-batch-title"
              >
                <div className="product-modal-header">
                  <div>
                    <h2 id="manage-batch-title">Manage FIFO Batch</h2>
                    <p>
                      Batch #{selectedManageBatch} · {productHistory?.product.name}
                    </p>
                  </div>

                  <button
                    type="button"
                    className="product-close-btn"
                    onClick={closeManageBatch}
                    disabled={batchManageSaving}
                    aria-label="Close"
                  >
                    <X size={20} />
                  </button>
                </div>

                <div className="product-pricing-grid">
                  <div className="product-form-field">
                    <label>Purchase cost</label>
                    <strong>
                      {selectedManageBatchDetails.unit_cost_lbp === null
                        ? 'Unknown'
                        : formatLbp(selectedManageBatchDetails.unit_cost_lbp)}
                    </strong>
                  </div>

                  <div className="product-form-field">
                    <label>Original quantity</label>
                    <strong>{selectedManageBatchDetails.original_quantity}</strong>
                  </div>

                  <div className="product-form-field">
                    <label>Remaining quantity</label>
                    <strong>{selectedManageBatchDetails.remaining_quantity}</strong>
                  </div>
                </div>

                <div className="batch-manage-tabs">
                  <button
                    type="button"
                    className={batchManageTab === 'supplier-return' ? 'active' : ''}
                    onClick={() => setBatchManageTab('supplier-return')}
                  >
                    Supplier Returns
                  </button>

                  <button
                    type="button"
                    className={batchManageTab === 'details' ? 'active' : ''}
                    onClick={() => setBatchManageTab('details')}
                  >
                    Batch Details
                  </button>
                </div>

                {batchManageTab === 'supplier-return' && (
                  <div className="supplier-return-panel">
                    <div className="batch-manage-section">
                      <h3>Return Stock to Supplier</h3>

                      <p className="product-pricing-help">
                        Record a partial return or return all remaining stock from this FIFO batch.
                      </p>

                      <div className="batch-manage-section">
                        <h3>Original Batch Information</h3>

                        <div className="batch-manage-fields">
                          <div className="batch-manage-field">
                            <label>Supplier</label>
                            <input
                              type="text"
                              value={
                                productHistory?.batches.find(
                                  (item) => item.id === selectedManageBatch
                                )?.supplier_name ?? ''
                              }
                              readOnly
                            />
                            <small>
                              {productHistory?.batches.find(
                                (item) => item.id === selectedManageBatch
                              )?.supplier_name
                                ? 'Supplier inherited from the original batch.'
                                : 'No supplier recorded for this batch.'}
                            </small>
                          </div>

                          <div className="batch-manage-field">
                            <label>Original Purchase Invoice</label>
                            <input
                              type="text"
                              value={
                                productHistory?.batches.find(
                                  (item) => item.id === selectedManageBatch
                                )?.invoice_number ?? ''
                              }
                              readOnly
                            />
                            <small>Original invoice information from this batch.</small>
                          </div>
                        </div>
                      </div>

                      <div className="batch-return-all-card">
                        <label className="batch-return-all-option">
                          <input
                            type="checkbox"
                            checked={supplierReturnAllRemaining}
                            onChange={(event) => {
                              setSupplierReturnAllRemaining(event.target.checked)
                              setSupplierReturnError('')
                            }}
                          />
                          <span>Return all remaining stock in this batch</span>
                        </label>
                      </div>

                      {!supplierReturnAllRemaining && (
                        <div className="batch-manage-field batch-return-quantity-field">
                          <label>Return Quantity</label>
                          <input
                            type="number"
                            min="0.001"
                            step={productHistory?.product.unit_type === 'kg' ? '0.001' : '1'}
                            value={supplierReturnQuantity}
                            onChange={(event) => setSupplierReturnQuantity(event.target.value)}
                            placeholder="Enter quantity to return"
                          />
                        </div>
                      )}

                      <div className="batch-manage-field batch-return-reason-field">
                        <label>Reason for Return</label>
                        <textarea
                          value={supplierReturnReason}
                          onChange={(event) => setSupplierReturnReason(event.target.value)}
                          placeholder="Explain why the products are being returned..."
                          rows={3}
                        />
                      </div>

                      <button
                        type="button"
                        className="product-save-btn"
                        disabled={batchManageSaving || !supplierReturnReason.trim()}
                        onClick={() => void handleCreateSupplierReturn()}
                      >
                        {batchManageSaving ? 'Processing...' : 'Record Supplier Return'}
                      </button>

                      <div className="batch-manage-section">
                        <h3>Previous Supplier Returns</h3>

                        {supplierReturnsLoading && <p>Loading supplier returns...</p>}

                        {!supplierReturnsLoading && supplierReturns.length === 0 && (
                          <p className="product-pricing-help">
                            No supplier returns recorded for this batch.
                          </p>
                        )}

                        {supplierReturns.map((item) => (
                          <div key={item.id} className="supplier-return-history-item">
                            <div>
                              <strong>Return #{item.id}</strong>
                              <p>Supplier: {item.supplier_name || 'Not specified'}</p>
                              <p>
                                Returned: {item.current_quantity}
                                {' / '}
                                Originally: {item.original_quantity}
                              </p>
                              <small>{new Date(item.created_at).toLocaleString()}</small>
                            </div>

                            <button
                              type="button"
                              className="supplier-return-correct-btn"
                              onClick={() => {
                                setSelectedSupplierReturn(item.id)
                                setCorrectedReturnQuantity(item.current_quantity.toString())
                                setSupplierReturnReason('')
                                setSupplierReturnError('')
                              }}
                            >
                              Correct Return
                            </button>
                          </div>
                        ))}
                      </div>

                      {selectedSupplierReturn && (
                        <div className="batch-manage-section">
                          <h3>Correct Supplier Return #{selectedSupplierReturn}</h3>

                          <div className="batch-manage-field">
                            <label>Correct Returned Quantity</label>
                            <input
                              type="number"
                              min="0"
                              step={productHistory?.product.unit_type === 'kg' ? '0.001' : '1'}
                              value={correctedReturnQuantity}
                              onChange={(event) => setCorrectedReturnQuantity(event.target.value)}
                            />
                          </div>

                          <div className="batch-manage-field">
                            <label>Correction Reason</label>
                            <textarea
                              value={supplierReturnReason}
                              onChange={(event) => setSupplierReturnReason(event.target.value)}
                              placeholder="Explain why the original return quantity was incorrect..."
                              rows={3}
                            />
                          </div>

                          <button
                            type="button"
                            className="product-save-btn"
                            disabled={batchManageSaving || !supplierReturnReason.trim()}
                            onClick={() => void handleCorrectSupplierReturn()}
                          >
                            {batchManageSaving ? 'Saving...' : 'Save Return Correction'}
                          </button>

                          <button
                            type="button"
                            className="supplier-return-cancel-btn"
                            disabled={batchManageSaving}
                            onClick={() => {
                              setSelectedSupplierReturn(null)
                              setCorrectedReturnQuantity('')
                              setSupplierReturnReason('')
                              setSupplierReturnError('')
                            }}
                          >
                            Cancel Correction
                          </button>
                        </div>
                      )}

                      {supplierReturnError && (
                        <p className="product-pricing-error" role="alert">
                          {supplierReturnError}
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {batchManageTab === 'details' && (
                  <>
                    <div className="batch-manage-section">
                      <h3>Batch Details</h3>
                      <p className="product-pricing-help">
                        Correct purchase cost, remaining quantity, supplier and invoice information.
                      </p>
                    </div>

                    <div className="batch-manage-section batch-add-stock-section">
                      {' '}
                      <button
                        type="button"
                        className="batch-accordion-trigger"
                        aria-expanded={batchDetailsPanel === 'expiry'}
                        onClick={() =>
                          setBatchDetailsPanel((current) =>
                            current === 'expiry' ? null : 'expiry'
                          )
                        }
                        disabled={batchManageSaving}
                      >
                        <span>Expiry Information</span>
                        <span>{batchDetailsPanel === 'expiry' ? '−' : '+'}</span>
                      </button>
                      {batchDetailsPanel === 'expiry' && (
                        <>
                          <p className="product-pricing-help">
                            Correct the expiry and alert dates for this FIFO batch. These changes do
                            not affect stock quantities or purchase costs.
                          </p>

                          <div className="batch-manage-fields">
                            <div className="batch-manage-field">
                              <label htmlFor="batch-expiry-date">Expiry date</label>
                              <input
                                id="batch-expiry-date"
                                type="date"
                                value={batchExpiryDate}
                                onChange={(event) => {
                                  setBatchExpiryDate(event.target.value)
                                  setBatchExpiryError('')
                                }}
                              />
                            </div>

                            <div className="batch-manage-field">
                              <label htmlFor="batch-alert-date">Alert date</label>
                              <input
                                id="batch-alert-date"
                                type="date"
                                value={batchAlertDate}
                                onChange={(event) => {
                                  setBatchAlertDate(event.target.value)
                                  setBatchExpiryError('')
                                }}
                              />
                            </div>
                          </div>

                          <div className="batch-manage-field batch-manage-reason">
                            <label htmlFor="batch-expiry-reason">Reason for correction *</label>
                            <textarea
                              id="batch-expiry-reason"
                              rows={3}
                              maxLength={1000}
                              value={batchExpiryReason}
                              onChange={(event) => {
                                setBatchExpiryReason(event.target.value)
                                setBatchExpiryError('')
                              }}
                              placeholder="Explain why the expiry information is being corrected..."
                            />
                            <small>Required for audit history. Maximum 1000 characters.</small>
                          </div>

                          {batchExpiryError && (
                            <p className="product-pricing-error" role="alert">
                              {batchExpiryError}
                            </p>
                          )}

                          <div className="product-modal-actions">
                            <button
                              type="button"
                              className="product-save-btn"
                              onClick={() => void handleSaveBatchExpiry()}
                              disabled={batchManageSaving || !batchExpiryReason.trim()}
                            >
                              {batchManageSaving ? 'Saving...' : 'Save Expiry Correction'}
                            </button>
                          </div>
                        </>
                      )}
                    </div>

                    <div className="batch-manage-section batch-add-stock-section">
                      <button
                        type="button"
                        className="batch-accordion-trigger"
                        aria-expanded={batchDetailsPanel === 'add-stock'}
                        onClick={() =>
                          setBatchDetailsPanel((current) =>
                            current === 'add-stock' ? null : 'add-stock'
                          )
                        }
                        disabled={batchManageSaving}
                      >
                        <span>Add Stock to This Batch</span>
                        <span>{batchDetailsPanel === 'add-stock' ? '−' : '+'}</span>
                      </button>

                      {batchDetailsPanel === 'add-stock' && (
                        <>
                          <p className="product-pricing-help">
                            Add additional stock without creating another FIFO batch or changing the
                            original purchase information.
                          </p>

                          <div className="batch-manage-fields">
                            <div className="batch-manage-field">
                              <label htmlFor="batch-add-stock-quantity">Quantity to add</label>

                              <input
                                id="batch-add-stock-quantity"
                                type="number"
                                min="0"
                                step={productHistory?.product.unit_type === 'kg' ? '0.001' : '1'}
                                value={addStockQuantity}
                                onChange={(event) => {
                                  setAddStockQuantity(event.target.value)
                                  setAddStockError('')
                                }}
                                placeholder="Enter quantity"
                              />
                            </div>

                            <div className="batch-manage-field">
                              <label>Remaining quantity after addition</label>

                              <input
                                type="text"
                                readOnly
                                value={
                                  addStockQuantity.trim() &&
                                  Number.isFinite(Number(addStockQuantity)) &&
                                  Number(addStockQuantity) > 0
                                    ? (
                                        Number(selectedManageBatchDetails.remaining_quantity) +
                                        Number(addStockQuantity)
                                      ).toLocaleString('en-US')
                                    : selectedManageBatchDetails.remaining_quantity.toLocaleString(
                                        'en-US'
                                      )
                                }
                              />
                            </div>
                          </div>

                          <div className="batch-manage-field batch-manage-reason">
                            <label htmlFor="batch-add-stock-reason">
                              Reason for addition <span>*</span>
                            </label>

                            <textarea
                              id="batch-add-stock-reason"
                              value={addStockReason}
                              maxLength={1000}
                              onChange={(event) => {
                                setAddStockReason(event.target.value)
                                setAddStockError('')
                              }}
                              placeholder="Explain why additional stock is being added..."
                              rows={2}
                            />
                          </div>

                          {addStockError && (
                            <p className="product-pricing-error" role="alert">
                              {addStockError}
                            </p>
                          )}

                          <div className="product-modal-actions">
                            <button
                              type="button"
                              className="product-save-btn"
                              onClick={() => void handleAddStockToBatch()}
                              disabled={
                                batchManageSaving ||
                                !addStockQuantity.trim() ||
                                Number(addStockQuantity) <= 0 ||
                                !addStockReason.trim()
                              }
                            >
                              {batchManageSaving ? 'Adding Stock...' : 'Add Stock'}
                            </button>
                          </div>
                        </>
                      )}
                    </div>

                    <div className="batch-manage-section batch-correct-details-section">
                      <button
                        type="button"
                        className="batch-accordion-trigger"
                        aria-expanded={batchDetailsPanel === 'correct-details'}
                        onClick={() =>
                          setBatchDetailsPanel((current) =>
                            current === 'correct-details' ? null : 'correct-details'
                          )
                        }
                        disabled={batchManageSaving}
                      >
                        <span>Correct Batch Details</span>
                        <span>{batchDetailsPanel === 'correct-details' ? '−' : '+'}</span>
                      </button>

                      {batchDetailsPanel === 'correct-details' && (
                        <>
                          <p className="product-pricing-help">
                            Update the purchase cost and correct the remaining quantity of this
                            existing batch. Quantity increases and decreases update the same batch
                            and are recorded in Activity History.
                          </p>

                          <div className="batch-manage-fields">
                            <div className="batch-manage-field">
                              <label htmlFor="batch-purchase-cost">Purchase cost (LBP)</label>
                              <input
                                id="batch-purchase-cost"
                                type="text"
                                inputMode="decimal"
                                value={formatBatchCostInput(batchCostInput)}
                                onChange={(event) => {
                                  const rawValue = event.target.value.replace(/,/g, '')

                                  if (/^\d*\.?\d{0,2}$/.test(rawValue)) {
                                    setBatchCostInput(rawValue)
                                  }
                                }}
                                placeholder="Enter purchase cost"
                              />
                              <small>Approved purchase cost per unit</small>
                            </div>

                            <div className="batch-manage-field">
                              <label htmlFor="batch-remaining-quantity">
                                Current Remaining Quantity
                              </label>
                              <input
                                id="batch-remaining-quantity"
                                type="number"
                                value={selectedManageBatchDetails.remaining_quantity}
                                readOnly
                                aria-readonly="true"
                              />
                              <small>
                                This quantity is updated through Supplier Returns or Physical Stock
                                Reconciliation.
                              </small>
                            </div>
                          </div>

                          <div className="batch-manage-fields">
                            <div className="batch-manage-field">
                              <label htmlFor="batch-supplier-name">Supplier Name</label>
                              <input
                                id="batch-supplier-name"
                                type="text"
                                maxLength={150}
                                value={batchSupplierName}
                                onChange={(event) => setBatchSupplierName(event.target.value)}
                                placeholder="Enter supplier name"
                              />
                            </div>

                            <div className="batch-manage-field">
                              <label htmlFor="batch-invoice-number">Invoice Number</label>
                              <input
                                id="batch-invoice-number"
                                type="text"
                                maxLength={150}
                                value={batchInvoiceNumber}
                                onChange={(event) => setBatchInvoiceNumber(event.target.value)}
                                placeholder="Enter invoice number"
                              />
                            </div>
                          </div>

                          <div className="batch-manage-field batch-manage-reason">
                            <label htmlFor="batch-correction-reason">
                              Reason for correction <span>*</span>
                            </label>
                            <textarea
                              id="batch-correction-reason"
                              value={batchCorrectionReason}
                              maxLength={1000}
                              onChange={(event) => setBatchCorrectionReason(event.target.value)}
                              placeholder="Explain why these batch details are being corrected..."
                              rows={3}
                            />
                            <small>Required for audit history · Maximum 1000 characters</small>
                          </div>

                          {batchManageError && (
                            <p className="product-pricing-error" role="alert">
                              {batchManageError}
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  </>
                )}

                <div className="product-modal-actions">
                  <button
                    type="button"
                    className={
                      batchManageTab === 'supplier-return'
                        ? 'supplier-return-cancel-btn'
                        : 'product-cancel-btn'
                    }
                    onClick={closeManageBatch}
                    disabled={batchManageSaving}
                  >
                    Cancel
                  </button>

                  {batchManageTab === 'details' && batchDetailsPanel === 'correct-details' && (
                    <button
                      type="button"
                      className="product-save-btn"
                      onClick={() => void handleSaveBatchCorrection()}
                      disabled={batchManageSaving || !batchCorrectionReason.trim()}
                    >
                      {batchManageSaving ? 'Saving...' : 'Save Correction'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {productToDeactivate && (
            <div className="product-modal-overlay product-pricing-overlay">
              <div
                className="product-modal product-pricing-modal product-deactivate-modal"
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="deactivate-product-title"
                aria-describedby="deactivate-product-description"
              >
                <div className="product-modal-header">
                  <div>
                    <h2 id="deactivate-product-title">Confirm Product Deactivation</h2>
                    <p>Please confirm before changing this product's status.</p>
                  </div>

                  <button
                    type="button"
                    className="product-close-btn"
                    onClick={() => setProductToDeactivate(null)}
                    disabled={toggleId !== null}
                    aria-label="Close confirmation"
                  >
                    <X size={20} />
                  </button>
                </div>

                <p id="deactivate-product-description">
                  Are you sure you want to deactivate <strong>{productToDeactivate.name}</strong>?
                </p>

                <p className="product-pricing-help">
                  The product will no longer be available for normal cashier sales. Its purchase
                  history, FIFO batches and previous sales will be preserved.
                </p>

                <div className="product-modal-actions">
                  <button
                    type="button"
                    className="product-cancel-btn"
                    onClick={() => setProductToDeactivate(null)}
                    disabled={toggleId !== null}
                  >
                    Cancel
                  </button>

                  <button
                    type="button"
                    className="product-deactivate-confirm-btn"
                    onClick={() => void confirmProductDeactivation()}
                    disabled={toggleId !== null}
                  >
                    {toggleId !== null ? 'Deactivating...' : 'Deactivate Product'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {productToActivate && (
            <div className="product-modal-overlay product-pricing-overlay">
              <div
                className="product-modal product-pricing-modal product-activate-modal"
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="activate-product-title"
              >
                <div className="product-modal-header">
                  <div>
                    <h2 id="activate-product-title">Confirm Product Reactivation</h2>
                    <p>Please confirm before restoring this product.</p>
                  </div>

                  <button
                    type="button"
                    className="product-close-btn"
                    onClick={() => setProductToActivate(null)}
                    disabled={toggleId !== null}
                    aria-label="Close confirmation"
                  >
                    <X size={20} />
                  </button>
                </div>

                <p>
                  Are you sure you want to reactivate <strong>{productToActivate.name}</strong>?
                </p>

                <p className="product-pricing-help">
                  The product will become available again for normal cashier sales. Its purchase
                  history, FIFO batches and previous sales will be preserved.
                </p>

                <div className="product-modal-actions">
                  <button
                    type="button"
                    className="product-cancel-btn"
                    onClick={() => setProductToActivate(null)}
                    disabled={toggleId !== null}
                  >
                    Cancel
                  </button>

                  <button
                    type="button"
                    className="product-activate-confirm-btn"
                    onClick={() => void confirmProductActivation()}
                    disabled={toggleId !== null}
                  >
                    {toggleId !== null ? 'Reactivating...' : 'Reactivate Product'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default Products
