import { useCallback, useEffect, useState } from 'react'
import {
  Search,
  RefreshCw,
  Receipt as ReceiptIcon,
  Eye,
  Printer,
  CalendarDays,
  Pencil,
  Plus,
  AlertCircle,
  Trash2
} from 'lucide-react'
import Receipt, { type ReceiptItem } from '../components/Receipt'
import '../assets/sales-history.css'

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

interface CashierOption {
  id: string
  full_name: string
  username: string
  is_active: boolean
  created_at: string
}
interface Product {
  id: string
  internal_code: string
  barcode: string | null
  name: string
  category_id: string
  category_name: string
  purchase_price_lbp: string
  selling_price_lbp: string
  unit_type: 'piece' | 'kg'
  stock_quantity: string
  minimum_stock: string
  is_active: boolean
  created_at: string
  updated_at: string
}

interface EditableReceiptItem {
  lineId: string
  saleItemId: string | null
  itemType: 'product' | 'offer'
  productId: string | null
  offerId: string | null
  name: string
  quantity: number
  unitType: 'piece' | 'kg'
  unitPriceLbp: number
  subtotalLbp: number
  stockQuantity: number
}

function getTodayLocalDate(): string {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')

  return `${year}-${month}-${day}`
}

function SalesHistory(): React.JSX.Element {
  const [sales, setSales] = useState<SaleHistoryItem[]>([])
  const [cashiers, setCashiers] = useState<CashierOption[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [cashierId, setCashierId] = useState('')

  const [paymentStatus, setPaymentStatus] = useState<
    '' | 'paid' | 'partially_paid' | 'unpaid' | 'voided'
  >('')

  const [startDate, setStartDate] = useState(getTodayLocalDate())
  const [endDate, setEndDate] = useState(getTodayLocalDate())
  const [voidSaleId, setVoidSaleId] = useState('')
  const [voidReason, setVoidReason] = useState('')
  const [voidModalError, setVoidModalError] = useState('')
  const [message, setMessage] = useState('')
  const [voidLoading, setVoidLoading] = useState(false)
  const [editingSale, setEditingSale] = useState(false)

  const [editItems, setEditItems] = useState<EditableReceiptItem[]>([])

  const [availableProducts, setAvailableProducts] = useState<Product[]>([])

  const [productSearch, setProductSearch] = useState('')

  const [correctionReason, setCorrectionReason] = useState('')

  const [correctionLoading, setCorrectionLoading] = useState(false)
  const [selectedSale, setSelectedSale] = useState<SaleDetails | null>(null)
  const [receiptData, setReceiptData] = useState<{
    saleNumber: string
    cashierName: string
    date: string
    items: ReceiptItem[]
    totalLbp: number
    originalSubtotalLbp: number
    discountLbp: number
    discountNote: string | null
    exchangeRate: number
  } | null>(null)

  const formatLBP = (value: number): string =>
    `${value.toLocaleString('en-US', {
      maximumFractionDigits: 2
    })} LBP`

  const loadSales = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError('')

    try {
      const result = await window.api.getSalesHistory({
        cashierId: cashierId || undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        search: search.trim() || undefined,
        paymentStatus: paymentStatus || undefined
      })

      setSales(result)
    } catch (err) {
      console.error(err)
      setError('Could not load sales history.')
    } finally {
      setLoading(false)
    }
  }, [cashierId, startDate, endDate, search, paymentStatus])
  useEffect(() => {
    void loadSales()
  }, [loadSales])

  useEffect(() => {
    const loadCashiers = async (): Promise<void> => {
      try {
        const result = await window.api.getCashiers()
        setCashiers(result)
      } catch (error) {
        console.error('Could not load cashiers:', error)
      }
    }

    void loadCashiers()
  }, [])

  const viewSale = async (saleId: string): Promise<void> => {
    setError('')

    try {
      const result = await window.api.getSaleDetails(saleId)

      if (!result) {
        setError('Receipt not found.')
        return
      }

      setSelectedSale(result)
    } catch (err) {
      console.error(err)
      setError('Could not retrieve receipt details.')
    }
  }

  const printSale = (sale: SaleDetails): void => {
    setReceiptData({
      saleNumber: sale.sale.saleNumber,
      cashierName: sale.sale.cashierName,
      date: sale.sale.createdAt,
      items: sale.items.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        unitType: item.unitType,
        unitPriceLbp: item.unitPriceLbp,
        subtotalLbp: item.subtotalLbp
      })),
      totalLbp: sale.sale.totalLbp,
      originalSubtotalLbp: sale.sale.originalSubtotalLbp,
      discountLbp: sale.sale.discountLbp,
      discountNote: sale.sale.discountNote,
      exchangeRate: sale.sale.exchangeRate
    })
  }

  const totalSales = sales.reduce(
    (sum, sale) => (sale.paymentStatus === 'paid' ? sum + sale.totalLbp : sum),
    0
  )

  // =====================================
  // VOID RECEIPT
  // =====================================

  const handleVoidSale = async (): Promise<void> => {
    if (!voidSaleId) return

    const confirmed = window.confirm(
      'Are you sure you want to void this receipt? This operation will reverse inventory and cash movements.'
    )

    if (!confirmed) return

    setVoidLoading(true)
    setError('')
    setMessage('')

    try {
      const result = await window.api.voidSale(voidSaleId, voidReason)

      if (!result.success) {
        setVoidModalError(result.message)
        return
      }

      setMessage(result.message)
      setVoidModalError('')
      setVoidSaleId('')
      setVoidReason('')
      setSelectedSale(null)

      await loadSales()
    } catch (error) {
      console.error(error)
      setVoidModalError('Could not void the receipt. Please try again.')
    } finally {
      setVoidLoading(false)
    }
  }

  // =====================================
  // START RECEIPT EDITING
  // =====================================

  const startEditingSale = async (): Promise<void> => {
    if (!selectedSale || ['voided', 'refunded'].includes(selectedSale.sale.paymentStatus)) {
      return
    }

    setError('')
    setCorrectionReason('')
    setProductSearch('')

    try {
      const products = await window.api.getProducts()
      setAvailableProducts(products)

      const editableItems: EditableReceiptItem[] = selectedSale.items.map((item) => {
        if (item.itemType === 'product') {
          if (item.productId === null) {
            throw new Error('Invalid product receipt item.')
          }

          const product = products.find((p) => p.id === item.productId)

          return {
            lineId: `sale-item:${item.id}`,
            saleItemId: item.id,
            itemType: 'product',
            productId: item.productId,
            offerId: null,
            name: item.name,
            quantity: item.quantity,
            unitType: item.unitType,
            unitPriceLbp: item.unitPriceLbp,
            subtotalLbp: item.subtotalLbp,
            stockQuantity: Number(product?.stock_quantity || 0)
          }
        }

        if (item.offerId === null) {
          throw new Error('Invalid offer receipt item.')
        }

        return {
          lineId: `sale-item:${item.id}`,
          saleItemId: item.id,
          itemType: 'offer',
          productId: null,
          offerId: item.offerId,
          name: item.name,
          quantity: item.quantity,
          unitType: 'piece',
          unitPriceLbp: item.unitPriceLbp,
          subtotalLbp: item.subtotalLbp,
          stockQuantity: 0
        }
      })

      setEditItems(editableItems)
      setEditingSale(true)
    } catch (error) {
      console.error(error)
      setError(
        error instanceof Error ? error.message : 'Could not load products for receipt correction.'
      )
    }
  }

  // =====================================
  // ADD PRODUCT
  // =====================================

  const addEditProduct = (product: Product): void => {
    if (!product.is_active) return

    if (editItems.some((item) => item.itemType === 'product' && item.productId === product.id)) {
      setError('This product is already in the receipt.')
      return
    }

    if (Number(product.stock_quantity) <= 0) {
      setError('This product is out of stock.')
      return
    }

    setError('')

    setEditItems((previous) => [
      ...previous,
      {
        lineId: `product:${product.id}`,
        saleItemId: null,
        itemType: 'product',
        productId: product.id,
        offerId: null,
        name: product.name,
        quantity: 1,
        unitType: product.unit_type,
        unitPriceLbp: Number(product.selling_price_lbp),
        subtotalLbp: Number(product.selling_price_lbp),
        stockQuantity: Number(product.stock_quantity)
      }
    ])

    setProductSearch('')
  }

  // =====================================
  // UPDATE PRODUCT
  // =====================================

  const updateEditItem = (
    lineId: string,
    field: 'quantity' | 'unitPriceLbp',
    value: number
  ): void => {
    setEditItems((previous) =>
      previous.map((item) => {
        if (item.lineId !== lineId) return item

        const updated = {
          ...item,
          [field]: value
        }

        return {
          ...updated,
          subtotalLbp: Math.round(updated.quantity * updated.unitPriceLbp * 100) / 100
        }
      })
    )
  }

  // =====================================
  // REMOVE PRODUCT
  // =====================================

  const removeEditItem = (lineId: string): void => {
    setEditItems((previous) => previous.filter((item) => item.lineId !== lineId))
  }

  // =====================================
  // CORRECTED TOTALS
  // =====================================

  const correctedSubtotal =
    Math.round(editItems.reduce((sum, item) => sum + item.quantity * item.unitPriceLbp, 0) * 100) /
    100

  // Preserve the original discount.
  const preservedDiscount = selectedSale?.sale.discountLbp || 0

  const correctedTotal = Math.round((correctedSubtotal - preservedDiscount) * 100) / 100

  const correctionDifference =
    Math.round((correctedTotal - (selectedSale?.sale.totalLbp || 0)) * 100) / 100

  // =====================================
  // SAVE CORRECTION
  // =====================================

  const handleCorrectSale = async (): Promise<void> => {
    if (!selectedSale) return

    if (editItems.length === 0) {
      setError('A receipt must contain at least one product.')
      return
    }

    setCorrectionLoading(true)
    setError('')
    setMessage('')

    try {
      const result = await window.api.correctSale(selectedSale.sale.id, {
        reason: correctionReason,

        items: editItems.map((item) => {
          if (item.itemType === 'product') {
            if (item.productId === null) {
              throw new Error('Invalid product correction.')
            }

            return {
              itemType: 'product' as const,
              productId: item.productId,
              quantity: item.quantity,
              unitPriceLbp: item.unitPriceLbp
            }
          }

          if (item.saleItemId === null || item.offerId === null) {
            throw new Error('Invalid offer correction.')
          }

          return {
            itemType: 'offer' as const,
            saleItemId: item.saleItemId,
            offerId: item.offerId,
            quantity: item.quantity,
            unitPriceLbp: item.unitPriceLbp
          }
        })
      })

      if (!result.success) {
        setError(result.message)
        return
      }

      setMessage(result.message)
      setEditingSale(false)
      setSelectedSale(null)
      setCorrectionReason('')
      setEditItems([])

      await loadSales()
    } catch (error) {
      console.error(error)
      setError('Could not correct the receipt.')
    } finally {
      setCorrectionLoading(false)
    }
  }

  return (
    <div className="sales-history-page">
      <div className="sales-history-heading">
        <div>
          <h1>Sales History</h1>
          <p>View transactions and manage customer receipts.</p>
        </div>

        <button
          className="sales-history-refresh"
          onClick={() => void loadSales()}
          disabled={loading}
        >
          <RefreshCw size={17} />
          Refresh
        </button>
      </div>

      {error && <div className="sales-history-error">{error}</div>}
      {message && <div className="sales-history-success">{message}</div>}
      <div className="sales-history-stats">
        <div className="sales-history-stat">
          <div className="sales-history-stat-icon">
            <ReceiptIcon size={22} />
          </div>
          <div>
            <span>Total Transactions</span>
            <strong>{sales.length}</strong>
          </div>
        </div>

        <div className="sales-history-stat">
          <div className="sales-history-stat-icon">
            <CalendarDays size={22} />
          </div>
          <div>
            <span>Total Sales</span>
            <strong>{formatLBP(totalSales)}</strong>
          </div>
        </div>
      </div>

      <section className="sales-history-card">
        <div className="sales-history-toolbar">
          <h3>All Transactions</h3>

          <div className="sales-history-search">
            <Search size={18} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Receipt number or cashier name..."
            />
          </div>

          <input
            className="sales-history-date"
            type="date"
            value={startDate}
            onChange={(event) => {
              const date = event.target.value
              setStartDate(date)
              setEndDate(date)
            }}
            aria-label="Select transaction date"
          />

          <select
            className="sales-history-cashier"
            value={cashierId}
            onChange={(event) => setCashierId(event.target.value)}
            aria-label="Filter by cashier"
          >
            <option value="">All Cashiers</option>

            {cashiers.map((cashier) => (
              <option key={cashier.id} value={cashier.id}>
                {cashier.full_name}
                {!cashier.is_active ? ' (Inactive)' : ''}
              </option>
            ))}
          </select>
          <select
            className="sales-history-cashier"
            value={paymentStatus}
            onChange={(event) =>
              setPaymentStatus(
                event.target.value as '' | 'paid' | 'partially_paid' | 'unpaid' | 'voided'
              )
            }
            aria-label="Filter by payment status"
          >
            <option value="">All Statuses</option>
            <option value="paid">Paid</option>
            <option value="partially_paid">Partially Paid</option>
            <option value="unpaid">Unpaid</option>
            <option value="voided">Voided</option>
          </select>

          <button
            className="sales-history-filter-btn"
            onClick={() => void loadSales()}
            disabled={loading}
          >
            Search
          </button>
        </div>

        <div className="sales-history-table-wrapper">
          <table className="sales-history-table">
            <thead>
              <tr>
                <th>Receipt</th>
                <th>Date</th>
                <th>Cashier</th>
                <th>Total</th>
                <th>Payment</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>

            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} className="sales-history-empty">
                    Loading sales...
                  </td>
                </tr>
              ) : sales.length === 0 ? (
                <tr>
                  <td colSpan={7} className="sales-history-empty">
                    No transactions found.
                  </td>
                </tr>
              ) : (
                sales.map((sale) => (
                  <tr key={sale.id}>
                    <td className="sales-history-receipt">#{sale.saleNumber}</td>

                    <td>{new Date(sale.createdAt).toLocaleString()}</td>

                    <td>{sale.cashierName}</td>

                    <td className="sales-history-total">{formatLBP(sale.totalLbp)}</td>

                    <td>
                      <span className="sales-payment-method">{sale.paymentMethod}</span>
                    </td>

                    <td>
                      <span className={`sales-status ${sale.paymentStatus}`}>
                        {sale.paymentStatus.replace('_', ' ')}
                      </span>
                    </td>

                    <td>
                      <div className="sales-history-actions">
                        <button title="View receipt" onClick={() => void viewSale(sale.id)}>
                          <Eye size={17} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {selectedSale && (
        <div className="sale-details-overlay">
          <div className="sale-details-modal">
            <div className="sale-details-header">
              <div>
                <h2>Receipt #{selectedSale.sale.saleNumber}</h2>
                <p>{new Date(selectedSale.sale.createdAt).toLocaleString()}</p>
              </div>

              <button onClick={() => setSelectedSale(null)}>X</button>
            </div>

            <div className="sale-details-info">
              <p>
                Cashier: <strong>{selectedSale.sale.cashierName}</strong>
              </p>
              <p>
                Payment: <strong>{selectedSale.sale.paymentMethod}</strong>
              </p>
              <p>
                Status: <strong>{selectedSale.sale.paymentStatus}</strong>
              </p>
            </div>

            <div className="sale-details-items">
              {selectedSale.items.map((item, index) => (
                <div className="sale-details-item" key={index}>
                  <div>
                    <strong dir="auto">{item.name}</strong>
                    <span>
                      {item.quantity} {item.unitType} × {formatLBP(item.unitPriceLbp)}
                    </span>
                  </div>
                  <strong>{formatLBP(item.subtotalLbp)}</strong>
                </div>
              ))}
            </div>

            <div className="sale-details-total">
              {selectedSale.sale.discountLbp > 0 && (
                <>
                  <div>
                    <span>Original Subtotal</span>
                    <strong>{formatLBP(selectedSale.sale.originalSubtotalLbp)}</strong>
                  </div>

                  <div>
                    <span>Discount</span>
                    <strong className="discount-value">
                      -{formatLBP(selectedSale.sale.discountLbp)}
                    </strong>
                  </div>

                  {selectedSale.sale.discountNote && (
                    <div>
                      <span>Discount Reason</span>
                      <strong>{selectedSale.sale.discountNote}</strong>
                    </div>
                  )}
                </>
              )}

              <div>
                <span>Final Total</span>
                <strong>{formatLBP(selectedSale.sale.totalLbp)}</strong>
              </div>
            </div>

            <div className="sale-details-actions">
              <button onClick={() => setSelectedSale(null)}>Close</button>

              <button onClick={() => printSale(selectedSale)}>
                <Printer size={17} />
                Print Receipt
              </button>
              <button
                onClick={() => void startEditingSale()}
                disabled={['voided', 'refunded'].includes(selectedSale.sale.paymentStatus)}
              >
                <Pencil size={17} />
                Edit Receipt
              </button>

              <button
                className="sale-void-btn"
                onClick={() => {
                  setVoidSaleId(selectedSale.sale.id)
                  setVoidReason('')
                  setVoidModalError('')
                }}
              >
                Void Receipt
              </button>
            </div>
          </div>
        </div>
      )}

      {editingSale && selectedSale && (
        <div className="sale-details-overlay">
          <div className="sale-details-modal edit-receipt-modal">
            <div className="sale-details-header">
              <div>
                <h2>Edit Receipt #{selectedSale.sale.saleNumber}</h2>
                <p>Correct products, quantities and selling prices.</p>
              </div>

              <button onClick={() => setEditingSale(false)} disabled={correctionLoading}>
                X
              </button>
            </div>

            <div className="edit-receipt-product-search">
              <label>Add Product</label>

              <input
                value={productSearch}
                onChange={(event) => setProductSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()

                    const term = productSearch.trim().toLowerCase()

                    const exactProduct = availableProducts.find(
                      (product) =>
                        product.is_active &&
                        (product.barcode?.toLowerCase() === term ||
                          product.internal_code.toLowerCase() === term)
                    )

                    if (exactProduct) {
                      addEditProduct(exactProduct)
                    }
                  }
                }}
                placeholder="Scan barcode or search by product name..."
              />

              {productSearch.trim() && (
                <div className="edit-product-results">
                  {availableProducts
                    .filter(
                      (product) =>
                        product.is_active &&
                        (product.name.toLowerCase().includes(productSearch.toLowerCase()) ||
                          product.internal_code
                            .toLowerCase()
                            .includes(productSearch.toLowerCase()) ||
                          (product.barcode || '').includes(productSearch))
                    )
                    .slice(0, 10)
                    .map((product) => (
                      <button
                        type="button"
                        key={product.id}
                        onClick={() => addEditProduct(product)}
                      >
                        <span dir="auto">{product.name}</span>
                        <span>
                          {formatLBP(Number(product.selling_price_lbp))}
                          <Plus size={15} />
                        </span>
                      </button>
                    ))}
                </div>
              )}
            </div>

            <div className="edit-receipt-items">
              {editItems.map((item) => (
                <div className="edit-receipt-item" key={item.lineId}>
                  {' '}
                  <div className="edit-receipt-item-heading">
                    <strong dir="auto">{item.name}</strong>

                    <button
                      type="button"
                      onClick={() => removeEditItem(item.lineId)}
                      disabled={correctionLoading}
                      title="Remove product"
                    >
                      <Trash2 size={17} />
                    </button>
                  </div>
                  <div className="edit-receipt-fields">
                    <div>
                      <label>Quantity ({item.unitType})</label>
                      <input
                        type="number"
                        min="0.001"
                        step={item.unitType === 'kg' ? '0.001' : '1'}
                        value={item.quantity}
                        onChange={(event) =>
                          updateEditItem(item.lineId, 'quantity', Number(event.target.value))
                        }
                        disabled={correctionLoading}
                      />
                    </div>

                    <div>
                      <label>Unit Price (LBP)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={item.unitPriceLbp}
                        onChange={(event) =>
                          updateEditItem(item.lineId, 'unitPriceLbp', Number(event.target.value))
                        }
                        disabled={correctionLoading}
                      />
                    </div>

                    <div>
                      <label>Subtotal</label>
                      <strong>{formatLBP(item.subtotalLbp)}</strong>
                    </div>
                  </div>
                  {item.itemType === 'product' && (
                    <small className="edit-receipt-stock">
                      Current available stock: {item.stockQuantity} {item.unitType}
                    </small>
                  )}
                  {item.itemType === 'offer' && (
                    <small className="edit-receipt-stock">
                      Virtual offer — original component recipe preserved
                    </small>
                  )}
                </div>
              ))}
            </div>

            <div className="edit-receipt-calculation">
              <div>
                <span>Corrected Subtotal</span>
                <strong>{formatLBP(correctedSubtotal)}</strong>
              </div>

              <div>
                <span>Preserved Discount</span>
                <strong className="discount-value">-{formatLBP(preservedDiscount)}</strong>
              </div>

              {selectedSale.sale.discountNote && (
                <div>
                  <span>Discount Reason</span>
                  <strong>{selectedSale.sale.discountNote}</strong>
                </div>
              )}

              <div>
                <span>Corrected Final Total</span>
                <strong>{formatLBP(correctedTotal)}</strong>
              </div>

              <div className="edit-receipt-difference">
                <span>Difference to Settle</span>
                <strong>{formatLBP(correctionDifference)}</strong>
              </div>
            </div>

            <div className="edit-receipt-reason">
              <label>Correction Reason (Optional)</label>
              <textarea
                value={correctionReason}
                onChange={(event) => setCorrectionReason(event.target.value)}
                placeholder="Explain why this receipt is being corrected..."
                rows={3}
                disabled={correctionLoading}
              />
            </div>

            <div className="sale-details-actions">
              <button onClick={() => setEditingSale(false)} disabled={correctionLoading}>
                Cancel
              </button>

              <button
                onClick={() => void handleCorrectSale()}
                disabled={
                  correctionLoading ||
                  editItems.length === 0 ||
                  editItems.some(
                    (item) =>
                      !Number.isFinite(item.quantity) ||
                      item.quantity <= 0 ||
                      (item.unitType === 'piece' && !Number.isInteger(item.quantity)) ||
                      !Number.isFinite(item.unitPriceLbp) ||
                      item.unitPriceLbp < 0
                  )
                }
              >
                {correctionLoading ? 'Saving Correction...' : 'Confirm Correction'}
              </button>
            </div>
          </div>
        </div>
      )}

      {voidSaleId && (
        <div className="sale-details-overlay">
          <div className="sale-details-modal">
            <div className="sale-details-header">
              <div>
                <h2>Void Receipt</h2>
                <p>This action will reverse inventory and cash movements.</p>
              </div>

              <button
                onClick={() => {
                  setVoidSaleId('')
                  setVoidModalError('')
                }}
                disabled={voidLoading}
              >
                X
              </button>
            </div>

            {voidModalError && (
              <div className="sale-void-modal-error" role="alert">
                <AlertCircle size={18} />
                <span>{voidModalError}</span>
              </div>
            )}

            <div className="sale-void-reason">
              <label>Reason for cancellation (Optional)</label>
              <textarea
                value={voidReason}
                onChange={(event) => setVoidReason(event.target.value)}
                placeholder="Enter the reason for voiding this receipt..."
                rows={4}
              />
            </div>

            <div className="sale-details-actions">
              <button
                onClick={() => {
                  setVoidSaleId('')
                  setVoidModalError('')
                }}
                disabled={voidLoading}
              >
                Cancel
              </button>

              <button
                className="sale-void-btn"
                onClick={() => void handleVoidSale()}
                disabled={voidLoading}
              >
                {voidLoading ? 'Voiding...' : 'Confirm Void'}
              </button>
            </div>
          </div>
        </div>
      )}
      {receiptData && (
        <Receipt
          saleNumber={receiptData.saleNumber}
          cashierName={receiptData.cashierName}
          date={receiptData.date}
          items={receiptData.items}
          totalLbp={receiptData.totalLbp}
          originalSubtotalLbp={receiptData.originalSubtotalLbp}
          discountLbp={receiptData.discountLbp}
          discountNote={receiptData.discountNote}
          exchangeRate={receiptData.exchangeRate}
          onClose={() => setReceiptData(null)}
        />
      )}
    </div>
  )
}

export default SalesHistory
