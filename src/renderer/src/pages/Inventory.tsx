import { useEffect, useState } from 'react'
import { Search, RefreshCw, Package, AlertTriangle, ClipboardList, X, History } from 'lucide-react'
import '../assets/inventory.css'

interface InventoryItem {
  id: string
  internal_code: string
  name: string
  category_name: string
  unit_type: 'piece' | 'kg'
  stock_quantity: string
  barcode: string | null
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

type BatchDetails = Awaited<ReturnType<typeof window.api.getProductBatches>>[number]

type ReconciliationPreview = Awaited<ReturnType<typeof window.api.previewStockReconciliation>>

interface CostGroup {
  key: string
  batchId: string
  unitCostLbp: number
  batches: BatchDetails[]
  totalRemaining: number
}

function getTodayLocalDate(): string {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')

  return `${year}-${month}-${day}`
}

function Inventory(): React.JSX.Element {
  const [items, setItems] = useState<InventoryItem[]>([])
  const [displayItems, setDisplayItems] = useState<InventoryItem[]>([])

  const [expiryAlerts, setExpiryAlerts] = useState<
    Awaited<ReturnType<typeof window.api.getInventoryExpiryAlerts>>
  >([])

  const [history, setHistory] = useState<StockMovement[]>([])

  const [reconciliationHistory, setReconciliationHistory] = useState<
    Awaited<ReturnType<typeof window.api.getInventoryReconciliationHistory>>
  >([])

  const [reconciliationHistoryOpen, setReconciliationHistoryOpen] = useState(false)

  const [reconciliationHistoryMonth, setReconciliationHistoryMonth] = useState('')

  const [reconciliationHistoryLoading, setReconciliationHistoryLoading] = useState(false)
  const [reconciliationHistoryError, setReconciliationHistoryError] = useState('')
  const [reconciliationHistoryProduct, setReconciliationHistoryProduct] = useState('')
  const [expandedReconciliation, setExpandedReconciliation] = useState<string | null>(null)

  const [selectedHistoryDate, setSelectedHistoryDate] = useState(getTodayLocalDate())
  const [search, setSearch] = useState('')
  const [inventoryDisplay, setInventoryDisplay] = useState<
    'recent' | 'low-stock' | 'out-of-stock' | 'expiry-alerts'
  >('recent')

  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')

  const loadStockHistory = async (date: string): Promise<void> => {
    try {
      const historyData = await window.api.getStockHistoryForDate(date)
      setHistory(historyData)
    } catch (error) {
      console.error(error)
      setMessage('Could not load stock movements.')
    }
  }

  const [modalOpen, setModalOpen] = useState(false)
  const [selectedProduct, setSelectedProduct] = useState('')
  const [physicalStock, setPhysicalStock] = useState('')
  const [batches, setBatches] = useState<BatchDetails[]>([])
  const [allocations, setAllocations] = useState<Record<string, string>>({})
  const [selectedCostGroup, setSelectedCostGroup] = useState('')
  const [unknownCostSelected, setUnknownCostSelected] = useState(false)
  const [reason, setReason] = useState('')
  const [preview, setPreview] = useState<ReconciliationPreview | null>(null)

  const [batchSearch, setBatchSearch] = useState('')

  const [batchSearchOpen, setBatchSearchOpen] = useState(false)

  const [reconciliationStep, setReconciliationStep] = useState<'count' | 'allocate' | 'review'>(
    'count'
  )

  const [saving, setSaving] = useState(false)
  const [loadingBatches, setLoadingBatches] = useState(false)

  const loadInventory = async (): Promise<void> => {
    setLoading(true)

    try {
      const [inventoryData, historyData, expiryData] = await Promise.all([
        window.api.getInventory(),
        window.api.getStockHistoryForDate(selectedHistoryDate),
        window.api.getInventoryExpiryAlerts()
      ])

      if (inventoryDisplay !== 'expiry-alerts') {
        const displayData = await window.api.getInventoryDisplay(search, inventoryDisplay)

        setDisplayItems(displayData)
      }

      setItems(inventoryData)
      setHistory(historyData)
      setExpiryAlerts(expiryData)
      setMessage('')
    } catch (error) {
      console.error(error)
      setMessage('Could not load inventory. Check the database connection.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadInventory()
  }, [])

  const activeItems = items.filter((item) => item.is_active)

  const lowStockItems = activeItems.filter(
    (item) => Number(item.stock_quantity) <= Number(item.minimum_stock)
  )

  const filteredExpiryAlerts = expiryAlerts.filter((alert) => {
    const term = search.trim().toLowerCase()

    if (!term) return true

    return alert.product_name.toLowerCase().includes(term) || alert.batch_id.includes(term)
  })

  useEffect(() => {
    if (inventoryDisplay === 'expiry-alerts') {
      setLoading(false)
      return
    }
    const timer = window.setTimeout(
      async () => {
        try {
          setLoading(true)

          const result = await window.api.getInventoryDisplay(search, inventoryDisplay)
          setDisplayItems(result)
        } catch (error) {
          console.error(error)
          setMessage('Could not search inventory.')
        } finally {
          setLoading(false)
        }
      },
      search.trim() ? 250 : 0
    )

    return () => window.clearTimeout(timer)
  }, [search, inventoryDisplay])

  const openReconciliation = async (productId = ''): Promise<void> => {
    setSelectedProduct(productId)
    setPhysicalStock('')
    setBatches([])
    setAllocations({})
    setSelectedCostGroup('')
    setUnknownCostSelected(false)
    setReason('')
    setPreview(null)
    setReconciliationStep('count')
    setMessage('')
    setModalOpen(true)

    if (!productId) return

    setLoadingBatches(true)

    try {
      const result = await window.api.getProductBatches(productId)
      setBatches(result)
    } catch (error) {
      console.error(error)
      setMessage('Could not load FIFO batches.')
    } finally {
      setLoadingBatches(false)
    }
  }

  const openReconciliationHistory = async (productId: string): Promise<void> => {
    setReconciliationHistoryProduct(productId)
    setReconciliationHistory([])
    setReconciliationHistoryError('')
    setExpandedReconciliation(null)
    setReconciliationHistoryOpen(true)
    setReconciliationHistoryLoading(true)

    try {
      const result = await window.api.getInventoryReconciliationHistory(productId, null)
      setReconciliationHistory(result)
    } catch (error) {
      setReconciliationHistoryError(
        error instanceof Error ? error.message : 'Could not load reconciliation history.'
      )
    } finally {
      setReconciliationHistoryLoading(false)
    }
  }

  const handleReconciliationHistoryMonthChange = async (month: string): Promise<void> => {
    setReconciliationHistoryMonth(month)
    setReconciliationHistoryLoading(true)
    setReconciliationHistoryError('')
    setExpandedReconciliation(null)

    try {
      const result = await window.api.getInventoryReconciliationHistory(
        reconciliationHistoryProduct,
        month || null
      )

      setReconciliationHistory(result)
    } catch (error) {
      setReconciliationHistoryError(
        error instanceof Error ? error.message : 'Could not load reconciliation history.'
      )
    } finally {
      setReconciliationHistoryLoading(false)
    }
  }

  const handleProductChange = async (productId: string): Promise<void> => {
    setSelectedProduct(productId)
    setPhysicalStock('')
    setBatches([])
    setAllocations({})
    setSelectedCostGroup('')
    setUnknownCostSelected(false)
    setPreview(null)
    setReason('')
    setMessage('')

    if (!productId) return

    setLoadingBatches(true)

    try {
      const result = await window.api.getProductBatches(productId)
      setBatches(result)
    } catch (error) {
      console.error(error)
      setMessage('Could not load FIFO batches.')
    } finally {
      setLoadingBatches(false)
    }
  }

  const selectedItem = items.find((item) => item.id === selectedProduct)

  const isZeroStockAddition =
    selectedItem !== undefined &&
    Number(selectedItem.stock_quantity) === 0 &&
    Number(physicalStock) > 0

  // Sort newest first before grouping so each group's
  // reference batch is its newest eligible batch.
  const eligibleBatches = (
    isZeroStockAddition
      ? batches.filter((batch) => batch.unit_cost_lbp !== null)
      : batches.filter((batch) => batch.remaining_quantity > 0 && batch.unit_cost_lbp !== null)
  ).sort(
    (a, b) =>
      new Date(b.received_at).getTime() - new Date(a.received_at).getTime() ||
      Number(b.id) - Number(a.id)
  )

  // When POS stock is zero and physical stock is positive,
  // use the four newest historical batches with known costs.
  const batchesForCostSelection = isZeroStockAddition
    ? eligibleBatches.slice(0, 4)
    : eligibleBatches

  const costGroups: CostGroup[] = Object.values(
    batchesForCostSelection.reduce<Record<string, CostGroup>>((groups, batch) => {
      if (batch.unit_cost_lbp === null) return groups

      const key = String(batch.unit_cost_lbp)

      if (!groups[key]) {
        groups[key] = {
          key,
          batchId: batch.id,
          unitCostLbp: batch.unit_cost_lbp,
          batches: [],
          totalRemaining: 0
        }
      }

      groups[key].batches.push(batch)
      groups[key].totalRemaining += batch.remaining_quantity

      return groups
    }, {})
  ).sort(
    (a, b) =>
      new Date(b.batches[0].received_at).getTime() - new Date(a.batches[0].received_at).getTime() ||
      Number(b.batchId) - Number(a.batchId)
  )

  const matchesBatchSearch = (batch: BatchDetails): boolean => {
    const query = batchSearch.trim().toLowerCase()
    const normalizedQuery = query.replace(/,/g, '')

    const matchesText = Boolean(
      !query ||
      batch.id.toLowerCase().includes(normalizedQuery) ||
      String(batch.unit_cost_lbp ?? '').includes(normalizedQuery) ||
      batch.supplier_name?.toLowerCase().includes(query) ||
      batch.invoice_number?.toLowerCase().includes(query)
    )

    return matchesText
  }
  const filteredRemovalBatches = batches
    .filter((batch) => batch.remaining_quantity > 0)
    .filter((batch) => matchesBatchSearch(batch) || Number(allocations[batch.id] ?? 0) > 0)
    .sort(
      (a, b) =>
        new Date(b.received_at).getTime() - new Date(a.received_at).getTime() ||
        Number(b.id) - Number(a.id)
    )
  const filteredCostGroups = costGroups.filter(
    (group) => group.batches.some(matchesBatchSearch) || selectedCostGroup === group.key
  )

  const getReconciliationAllocations = (): {
    batchId: string | null
    quantity: number
  }[] => {
    if (!selectedItem) {
      throw new Error('Select a product first.')
    }

    const currentStock = Number(selectedItem.stock_quantity)
    const targetStock = Number(physicalStock)
    const difference = targetStock - currentStock

    if (difference > 0) {
      if (unknownCostSelected) {
        return [{ batchId: null, quantity: difference }]
      }

      const group = costGroups.find((item) => item.key === selectedCostGroup)

      if (!group) {
        throw new Error('Select a purchase-cost group for the additional stock.')
      }

      return [{ batchId: group.batchId, quantity: difference }]
    }

    if (difference < 0) {
      const result = Object.entries(allocations)
        .filter(([, value]) => value.trim() !== '' && Number(value) > 0)
        .map(([batchId, value]) => ({
          batchId,
          quantity: Number(value)
        }))

      if (result.length === 0) {
        throw new Error('Select the batch or batches from which stock will be removed.')
      }

      const allocated = result.reduce((sum, item) => sum + item.quantity, 0)

      if (Math.abs(allocated - Math.abs(difference)) > 0.001) {
        throw new Error(
          `Allocate exactly ${Math.abs(difference)} ${selectedItem.unit_type === 'kg' ? 'kg' : 'pieces'}.`
        )
      }

      return result
    }

    throw new Error('Physical stock already matches the POS stock.')
  }

  const handleContinueToAllocation = (): void => {
    if (!selectedItem) {
      setMessage('Select a product.')
      return
    }

    const target = Number(physicalStock)

    if (!physicalStock.trim() || !Number.isFinite(target) || target < 0) {
      setMessage('Enter a valid physical stock quantity.')
      return
    }

    if (selectedItem.unit_type === 'piece' && !Number.isInteger(target)) {
      setMessage('Piece quantities must be whole numbers.')
      return
    }

    if (Math.abs(target * 1000 - Math.round(target * 1000)) > 0.000001) {
      setMessage('Quantity cannot have more than three decimal places.')
      return
    }

    if (Math.abs(target - Number(selectedItem.stock_quantity)) < 0.001) {
      setMessage('Physical stock already matches POS stock.')
      return
    }

    setAllocations({})
    setSelectedCostGroup('')
    setUnknownCostSelected(false)
    setMessage('')
    setReconciliationStep('allocate')
  }

  const handlePreviewReconciliation = async (): Promise<void> => {
    if (!selectedItem) {
      setMessage('Select a product.')
      return
    }

    if (!reason.trim()) {
      setMessage('A reason is required for stock reconciliation.')
      return
    }

    if (reason.trim().length > 1000) {
      setMessage('Reason cannot exceed 1000 characters.')
      return
    }

    setSaving(true)
    setMessage('')

    try {
      const reconciliationAllocations = getReconciliationAllocations()

      const result = await window.api.previewStockReconciliation(
        selectedProduct,
        Number(physicalStock),
        reconciliationAllocations
      )

      setPreview(result)
      setReconciliationStep('review')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not preview stock reconciliation.')
    } finally {
      setSaving(false)
    }
  }

  const handleApplyReconciliation = async (): Promise<void> => {
    if (!selectedItem || !preview) {
      setMessage('Generate a valid reconciliation preview first.')
      return
    }

    setSaving(true)
    setMessage('')

    try {
      const reconciliationAllocations = getReconciliationAllocations()

      const result = await window.api.applyStockReconciliation(
        selectedProduct,
        Number(physicalStock),
        preview.currentStock,
        reconciliationAllocations,
        reason.trim()
      )

      if (!result.success) {
        setMessage(result.message)
        return
      }

      setModalOpen(false)
      setPreview(null)
      await loadInventory()

      setMessage(result.message)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not apply stock reconciliation.')
    } finally {
      setSaving(false)
    }
  }

  const formatQuantity = (value: string, unit: string): string => {
    const number = Number(value)
    return `${number.toLocaleString('en-US')} ${unit === 'kg' ? 'kg' : 'pcs'}`
  }

  return (
    <div className="inventory-page">
      <div className="inventory-heading">
        <div>
          <h1>Inventory</h1>
          <p>Monitor stock levels and manage stock movements.</p>
        </div>

        <button
          className="inventory-refresh"
          onClick={() => void loadInventory()}
          title="Refresh inventory"
        >
          <RefreshCw size={17} />
          Refresh
        </button>
      </div>

      <div className="inventory-stats">
        <div className="inventory-stat-card">
          <div className="inventory-stat-icon blue">
            <Package size={23} />
          </div>
          <div>
            <span>Active Products</span>
            <strong>{activeItems.length}</strong>
          </div>
        </div>

        <div className="inventory-stat-card">
          <div className="inventory-stat-icon orange">
            <AlertTriangle size={23} />
          </div>
          <div>
            <span>Low Stock</span>
            <strong>{lowStockItems.length}</strong>
          </div>
        </div>

        <div className="inventory-stat-card">
          <div className="inventory-stat-icon green">
            <ClipboardList size={23} />
          </div>
          <div>
            <span>Stock Movements</span>
            <strong>{history.length}</strong>
          </div>
        </div>
      </div>

      <div className="inventory-card">
        <div className="inventory-toolbar">
          <h3>{inventoryDisplay === 'expiry-alerts' ? 'Expiry Alerts' : 'Current Inventory'}</h3>
          <select
            className="inventory-display-filter"
            value={inventoryDisplay}
            onChange={(event) =>
              setInventoryDisplay(
                event.target.value as 'recent' | 'low-stock' | 'out-of-stock' | 'expiry-alerts'
              )
            }
          >
            <option value="recent">Last 20 Added Products</option>
            <option value="low-stock">Low Stock First</option>
            <option value="out-of-stock">Out of Stock</option>
            <option value="expiry-alerts">Expiry Alerts</option>
          </select>

          <div className="inventory-search">
            <Search size={18} />
            <input
              placeholder="Search by product name or barcode..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </div>

        {message && !modalOpen && (
          <p
            className={
              message === 'Physical stock reconciliation completed.'
                ? 'inventory-success'
                : 'inventory-error'
            }
            role="status"
          >
            {message}
          </p>
        )}
        {inventoryDisplay === 'expiry-alerts' ? (
          loading ? (
            <div className="inventory-empty">Loading expiry alerts...</div>
          ) : filteredExpiryAlerts.length === 0 ? (
            <div className="inventory-empty">
              <Package size={35} />
              <strong>No expiry alerts</strong>
              <span>
                No FIFO batches have reached their alert date while stock remains available.
              </span>
            </div>
          ) : (
            <div className="inventory-table-wrapper current-inventory-scroll">
              <table className="inventory-table">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Batch Number</th>
                    <th>Remaining Quantity</th>
                    <th>Alert Date</th>
                    <th>Expiry Date</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredExpiryAlerts.map((alert) => (
                    <tr key={alert.batch_id}>
                      <td className="inventory-product-name">{alert.product_name}</td>
                      <td>#{alert.batch_id}</td>
                      <td>{formatQuantity(String(alert.remaining_quantity), alert.unit_type)}</td>
                      <td>{alert.alert_date.split('-').reverse().join('/')}</td>
                      <td>{alert.expiry_date.split('-').reverse().join('/')}</td>
                      <td>
                        <span className="inventory-status low">
                          {alert.status === 'expired' ? 'Expired' : 'Expiring Soon'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : loading ? (
          <div className="inventory-empty">Loading inventory...</div>
        ) : displayItems.length === 0 ? (
          <div className="inventory-empty">
            <Package size={35} />
            <strong>No products found</strong>
            <span>Add products to start managing inventory.</span>
          </div>
        ) : (
          <div className="inventory-table-wrapper current-inventory-scroll">
            {' '}
            <table className="inventory-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Code</th>
                  <th>Category</th>
                  <th>Current Stock</th>
                  <th>Minimum Stock</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>

              <tbody>
                {[...displayItems]
                  .sort((a, b) => {
                    const aLowStock = Number(a.stock_quantity) <= Number(a.minimum_stock)

                    const bLowStock = Number(b.stock_quantity) <= Number(b.minimum_stock)

                    return Number(bLowStock) - Number(aLowStock)
                  })
                  .map((item) => {
                    const lowStock = Number(item.stock_quantity) <= Number(item.minimum_stock)

                    return (
                      <tr key={item.id}>
                        <td className="inventory-product-name">{item.name}</td>
                        <td>{item.internal_code}</td>
                        <td>{item.category_name}</td>
                        <td className={lowStock ? 'low-stock-value' : ''}>
                          {formatQuantity(item.stock_quantity, item.unit_type)}
                        </td>
                        <td>{formatQuantity(item.minimum_stock, item.unit_type)}</td>
                        <td>
                          <span className={`inventory-status ${lowStock ? 'low' : 'normal'}`}>
                            {lowStock ? 'Low Stock' : 'Normal'}
                          </span>
                        </td>
                        <td>
                          {item.is_active ? (
                            <div className="inventory-actions">
                              <button
                                title="Adjust physical stock"
                                className="stock-adjust-btn"
                                onClick={() => void openReconciliation(item.id)}
                                disabled={saving || loadingBatches}
                              >
                                <ClipboardList size={17} />
                                <span>Adjust Stock</span>
                              </button>

                              <button
                                title="View reconciliation history"
                                className="stock-adjust-btn"
                                onClick={() => void openReconciliationHistory(item.id)}
                              >
                                <History size={17} />
                                <span>History</span>
                              </button>
                            </div>
                          ) : (
                            <span className="inventory-muted">Inactive</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="inventory-card history-card">
        <div className="inventory-toolbar">
          <h3>
            <History size={18} /> Recent Stock Movements
          </h3>

          <div className="inventory-date-filter">
            <label htmlFor="stock-history-date">Select date:</label>

            <input
              id="stock-history-date"
              type="date"
              value={selectedHistoryDate}
              max={getTodayLocalDate()}
              onChange={(event) => {
                const date = event.target.value

                if (!date) return

                setSelectedHistoryDate(date)
                void loadStockHistory(date)
              }}
            />
          </div>
        </div>

        {history.length === 0 ? (
          <div className="inventory-empty">
            <History size={30} />
            <strong>No stock movements yet</strong>
            <span>Stock changes will be recorded here.</span>
          </div>
        ) : (
          <div className="inventory-table-wrapper stock-movements-scroll">
            {' '}
            <table className="inventory-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Product</th>
                  <th>Operation</th>
                  <th>Change</th>
                  <th>Before</th>
                  <th>After</th>
                  <th>Performed By</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {history.map((movement) => (
                  <tr key={movement.id}>
                    <td>{new Date(movement.created_at).toLocaleString()}</td>
                    <td className="inventory-product-name">{movement.product_name}</td>
                    <td>{movement.movement_type}</td>
                    <td>{Number(movement.quantity_change).toLocaleString()}</td>
                    <td>{Number(movement.quantity_before).toLocaleString()}</td>
                    <td>{Number(movement.quantity_after).toLocaleString()}</td>
                    <td>{movement.user_name || 'System / Unknown'}</td>
                    <td>{movement.reason || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modalOpen && (
        <div className="inventory-modal-overlay">
          <div className="inventory-modal reconciliation-modal">
            <div className="inventory-modal-header">
              <div>
                <h2>Adjust Stock</h2>
                <p>Reconcile physical stock with your FIFO inventory.</p>
              </div>

              <button
                className="inventory-close-btn"
                onClick={() => !saving && setModalOpen(false)}
                disabled={saving}
                title="Close"
              >
                <X size={20} />
              </button>
            </div>

            <div className="reconciliation-steps">
              <span className={reconciliationStep === 'count' ? 'active' : 'completed'}>
                1. Stock count
              </span>
              <span
                className={
                  reconciliationStep === 'allocate' ? 'active' : preview ? 'completed' : ''
                }
              >
                2. Batch allocation
              </span>
              <span className={reconciliationStep === 'review' ? 'active' : ''}>3. Review</span>
            </div>

            {reconciliationStep === 'count' && (
              <>
                <label>Product</label>
                <select
                  value={selectedProduct}
                  onChange={(event) => void handleProductChange(event.target.value)}
                  disabled={Boolean(selectedProduct) || loadingBatches}
                >
                  <option value="">Select product</option>
                  {activeItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({item.internal_code})
                    </option>
                  ))}
                </select>

                {selectedItem && (
                  <>
                    <div className="inventory-current-stock">
                      Current POS stock:{' '}
                      <strong>
                        {formatQuantity(selectedItem.stock_quantity, selectedItem.unit_type)}
                      </strong>
                    </div>

                    <label>Physical stock quantity</label>
                    <input
                      type="number"
                      min="0"
                      step={selectedItem.unit_type === 'kg' ? '0.001' : '1'}
                      value={physicalStock}
                      onChange={(event) => {
                        setPhysicalStock(event.target.value)
                        setMessage('')
                      }}
                      placeholder="Enter the quantity counted physically"
                    />

                    {physicalStock.trim() && Number.isFinite(Number(physicalStock)) && (
                      <div className="reconciliation-difference">
                        Difference:{' '}
                        <strong>
                          {(
                            Number(physicalStock) - Number(selectedItem.stock_quantity)
                          ).toLocaleString('en-US')}{' '}
                          {selectedItem.unit_type === 'kg' ? 'kg' : 'pieces'}
                        </strong>
                        <span>
                          {Number(physicalStock) > Number(selectedItem.stock_quantity)
                            ? 'Stock increase'
                            : Number(physicalStock) < Number(selectedItem.stock_quantity)
                              ? 'Stock decrease'
                              : 'No difference'}
                        </span>
                      </div>
                    )}
                  </>
                )}

                {loadingBatches && <p className="product-pricing-help">Loading FIFO batches...</p>}

                <div className="inventory-modal-actions">
                  <button
                    className="inventory-cancel-btn"
                    onClick={() => setModalOpen(false)}
                    disabled={saving}
                  >
                    Cancel
                  </button>

                  <button
                    className="inventory-save-btn"
                    onClick={handleContinueToAllocation}
                    disabled={!selectedItem || loadingBatches}
                  >
                    Continue
                  </button>
                </div>
              </>
            )}

            {reconciliationStep === 'allocate' && selectedItem && (
              <>
                <div className="inventory-current-stock">
                  POS stock:{' '}
                  <strong>{Number(selectedItem.stock_quantity).toLocaleString('en-US')}</strong>
                  {' · '}
                  Physical stock: <strong>{Number(physicalStock).toLocaleString('en-US')}</strong>
                </div>

                <div className="reconciliation-search-toggle">
                  <button
                    type="button"
                    onClick={() => setBatchSearchOpen((open) => !open)}
                    aria-expanded={batchSearchOpen}
                  >
                    <Search size={17} />
                    <span>Search by filter</span>
                    <span className="reconciliation-search-chevron">
                      {batchSearchOpen ? '▲' : '▼'}
                    </span>
                  </button>

                  <small>Find batches by ID, purchase cost, supplier, invoice or date.</small>
                </div>

                {batchSearchOpen && (
                  <div className="reconciliation-batch-search">
                    <div className="reconciliation-search-input">
                      <Search size={17} />
                      <input
                        type="text"
                        value={batchSearch}
                        onChange={(event) => setBatchSearch(event.target.value)}
                        placeholder="Batch ID, purchase cost, supplier or invoice..."
                      />
                    </div>

                    <button
                      type="button"
                      className="inventory-cancel-btn"
                      onClick={() => {
                        setBatchSearch('')
                        setBatchSearchOpen(false)
                      }}
                      disabled={!batchSearch}
                    >
                      Clear filters
                    </button>
                  </div>
                )}

                {Number(physicalStock) > Number(selectedItem.stock_quantity) && (
                  <>
                    <h3 className="reconciliation-section-title">Select the purchase-cost group</h3>

                    <p className="product-pricing-help">
                      {isZeroStockAddition
                        ? 'This product is out of stock. Select one of its four most recent historical batches to determine the cost of the new adjustment batch.'
                        : 'Additional stock will create a separate adjustment batch using the selected cost. Only batches with remaining stock are displayed.'}{' '}
                      Original batches will remain unchanged.
                    </p>

                    {filteredCostGroups.map((group) => (
                      <label key={group.key} className="reconciliation-choice">
                        <input
                          type="radio"
                          name="costGroup"
                          checked={selectedCostGroup === group.key && !unknownCostSelected}
                          onChange={() => {
                            setSelectedCostGroup(group.key)
                            setUnknownCostSelected(false)
                            setMessage('')
                          }}
                        />

                        <span>
                          <strong>{group.unitCostLbp.toLocaleString('en-US')} LBP per unit</strong>
                          <small>
                            {group.batches.length} batch(es) ·{' '}
                            {group.totalRemaining.toLocaleString('en-US')} remaining
                          </small>
                          <small>{group.batches.map((batch) => `#${batch.id}`).join(', ')}</small>
                        </span>
                      </label>
                    ))}

                    <label className="reconciliation-choice">
                      <input
                        type="radio"
                        name="costGroup"
                        checked={unknownCostSelected}
                        onChange={() => {
                          setUnknownCostSelected(true)
                          setSelectedCostGroup('')
                          setMessage('')
                        }}
                      />

                      <span>
                        <strong>Unknown purchase cost</strong>
                        <small>
                          Record the additional stock without an approved purchase cost.
                        </small>
                      </span>
                    </label>
                  </>
                )}

                {Number(physicalStock) < Number(selectedItem.stock_quantity) && (
                  <>
                    <h3 className="reconciliation-section-title">Allocate stock removal</h3>

                    <p className="product-pricing-help">
                      Select the exact batches from which the missing stock should be removed. You
                      can distribute the difference across multiple batches.
                    </p>

                    {filteredRemovalBatches.map((batch) => (
                      <div key={batch.id} className="reconciliation-batch-row">
                        <div>
                          <strong>
                            Batch #{batch.id} ·{' '}
                            {batch.unit_cost_lbp === null
                              ? 'Unknown cost'
                              : `${batch.unit_cost_lbp.toLocaleString('en-US')} LBP`}
                          </strong>
                          <small>
                            {batch.batch_type} · Available:{' '}
                            {batch.remaining_quantity.toLocaleString('en-US')}
                          </small>
                          <small>
                            {batch.supplier_name || 'No supplier'}
                            {batch.invoice_number ? ` · Invoice ${batch.invoice_number}` : ''}
                          </small>
                        </div>

                        <input
                          type="number"
                          min="0"
                          max={batch.remaining_quantity}
                          step={selectedItem.unit_type === 'kg' ? '0.001' : '1'}
                          value={allocations[batch.id] ?? ''}
                          placeholder="0"
                          disabled={batch.remaining_quantity <= 0}
                          onChange={(event) => {
                            setAllocations((previous) => ({
                              ...previous,
                              [batch.id]: event.target.value
                            }))
                            setMessage('')
                          }}
                        />
                      </div>
                    ))}
                    {filteredRemovalBatches.length === 0 && (
                      <p className="product-pricing-help">No matching FIFO batches found.</p>
                    )}
                  </>
                )}

                <label>
                  Reason <span className="reconciliation-required">*</span>
                </label>
                <textarea
                  value={reason}
                  maxLength={1000}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Explain why the physical stock differs from the POS stock."
                />

                {message && (
                  <p className="inventory-error" role="alert">
                    {message}
                  </p>
                )}

                <div className="inventory-modal-actions">
                  <button
                    className="inventory-cancel-btn"
                    onClick={() => {
                      setReconciliationStep('count')
                      setPreview(null)
                      setMessage('')
                    }}
                    disabled={saving}
                  >
                    Back
                  </button>

                  <button
                    className="inventory-save-btn"
                    onClick={() => void handlePreviewReconciliation()}
                    disabled={
                      saving ||
                      loadingBatches ||
                      !reason.trim() ||
                      (Number(physicalStock) > Number(selectedItem.stock_quantity) &&
                        !selectedCostGroup &&
                        !unknownCostSelected)
                    }
                  >
                    {saving ? 'Preparing preview...' : 'Preview Changes'}
                  </button>
                </div>
              </>
            )}

            {reconciliationStep === 'review' && preview && (
              <>
                <h3 className="reconciliation-section-title">Reconciliation preview</h3>

                <div className="reconciliation-summary">
                  <div>
                    <span>Current POS stock</span>
                    <strong>{preview.currentStock.toLocaleString('en-US')}</strong>
                  </div>
                  <div>
                    <span>Physical stock</span>
                    <strong>{preview.physicalStock.toLocaleString('en-US')}</strong>
                  </div>
                  <div>
                    <span>Difference</span>
                    <strong>
                      {preview.difference > 0 ? '+' : ''}
                      {preview.difference.toLocaleString('en-US')}
                    </strong>
                  </div>
                </div>

                <h4>Batch changes</h4>

                <div className="reconciliation-preview-list">
                  {preview.allocations.map((allocation, index) => (
                    <div
                      key={`${allocation.batchId}-${index}`}
                      className="reconciliation-preview-item"
                    >
                      <strong>
                        {allocation.quantityChange > 0
                          ? allocation.batchId
                            ? `New adjustment batch (cost based on Batch #${allocation.batchId})`
                            : 'New adjustment batch (unknown purchase cost)'
                          : `Batch #${allocation.batchId}`}
                      </strong>
                      <span>
                        {allocation.quantityChange > 0 ? '+' : ''}
                        {allocation.quantityChange.toLocaleString('en-US')}
                      </span>
                      <small>
                        Purchase cost:{' '}
                        {allocation.unitCostLbp === null
                          ? 'Unknown'
                          : `${allocation.unitCostLbp.toLocaleString('en-US')} LBP`}
                      </small>
                      <small>
                        Resulting remaining quantity:{' '}
                        {allocation.resultingRemaining.toLocaleString('en-US')}
                      </small>
                    </div>
                  ))}
                </div>

                <div className="inventory-current-stock">
                  <strong>Reason:</strong> {reason.trim()}
                </div>

                {message && (
                  <p className="inventory-error" role="alert">
                    {message}
                  </p>
                )}

                <div className="inventory-modal-actions">
                  <button
                    className="inventory-cancel-btn"
                    onClick={() => {
                      setPreview(null)
                      setReconciliationStep('allocate')
                      setMessage('')
                    }}
                    disabled={saving}
                  >
                    Back
                  </button>

                  <button
                    className="inventory-save-btn"
                    onClick={() => void handleApplyReconciliation()}
                    disabled={saving}
                  >
                    {saving ? 'Applying...' : 'Confirm Reconciliation'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {reconciliationHistoryOpen && (
        <div className="inventory-modal-overlay">
          <div className="inventory-modal reconciliation-history-modal">
            <div className="inventory-modal-header">
              <div>
                <h2>Physical Reconciliation History</h2>
                <p>{items.find((item) => item.id === reconciliationHistoryProduct)?.name}</p>
              </div>

              <button
                className="inventory-close-btn"
                onClick={() => setReconciliationHistoryOpen(false)}
                title="Close"
              >
                <X size={20} />
              </button>
            </div>

            <div className="reconciliation-history-filters">
              <div>
                <label htmlFor="reconciliation-history-month">Filter by month</label>

                <input
                  id="reconciliation-history-month"
                  type="month"
                  value={reconciliationHistoryMonth}
                  onChange={(event) =>
                    void handleReconciliationHistoryMonthChange(event.target.value)
                  }
                />
              </div>

              <button
                type="button"
                className="inventory-cancel-btn"
                onClick={() => void handleReconciliationHistoryMonthChange('')}
                disabled={!reconciliationHistoryMonth}
              >
                Latest 10
              </button>
            </div>

            {reconciliationHistoryLoading ? (
              <div className="inventory-empty">Loading reconciliation history...</div>
            ) : reconciliationHistoryError ? (
              <p className="inventory-error" role="alert">
                {reconciliationHistoryError}
              </p>
            ) : reconciliationHistory.length === 0 ? (
              <div className="inventory-empty">
                <History size={35} />
                <strong>No reconciliation history</strong>
                <span>No recorded physical reconciliations for this product yet.</span>
              </div>
            ) : (
              <div className="reconciliation-history-list">
                {reconciliationHistory.map((record) => (
                  <div key={record.id} className="reconciliation-history-card">
                    <button
                      type="button"
                      className="reconciliation-history-toggle"
                      onClick={() =>
                        setExpandedReconciliation((previous) =>
                          previous === record.id ? null : record.id
                        )
                      }
                      aria-expanded={expandedReconciliation === record.id}
                    >
                      <div>
                        <strong>Reconciliation #{record.id}</strong>
                        <small>{new Date(record.created_at).toLocaleString()}</small>
                      </div>

                      <div className="reconciliation-history-difference">
                        <strong>
                          {record.quantity_change > 0 ? '+' : ''}
                          {record.quantity_change.toLocaleString('en-US')}
                        </strong>
                        <small>{record.allocations.length} affected batch(es)</small>
                      </div>

                      <span>{expandedReconciliation === record.id ? '▲' : '▼'}</span>
                    </button>

                    <div className="reconciliation-history-summary">
                      <div>
                        <span>POS stock before</span>
                        <strong>{record.previous_stock.toLocaleString('en-US')}</strong>
                      </div>

                      <div>
                        <span>Physical count</span>
                        <strong>{record.physical_stock.toLocaleString('en-US')}</strong>
                      </div>

                      <div>
                        <span>Admin</span>
                        <strong>{record.created_by_name || 'Unknown'}</strong>
                      </div>
                    </div>

                    {expandedReconciliation === record.id && (
                      <div className="reconciliation-history-details">
                        <h4>Affected FIFO Batches</h4>

                        <div className="reconciliation-history-table-wrap">
                          <table className="reconciliation-history-table">
                            <thead>
                              <tr>
                                <th>Batch ID</th>
                                <th>Type</th>
                                <th>Previous</th>
                                <th>Change</th>
                                <th>Result</th>
                                <th>Purchase Cost</th>
                                <th>Movement</th>
                              </tr>
                            </thead>

                            <tbody>
                              {record.allocations.map((allocation) => (
                                <tr key={allocation.id}>
                                  <td>
                                    <strong>#{allocation.batch_id}</strong>
                                  </td>
                                  <td>{allocation.batch_type}</td>
                                  <td>
                                    {allocation.previous_remaining_quantity.toLocaleString('en-US')}
                                  </td>
                                  <td>
                                    <strong>
                                      {allocation.quantity_change > 0 ? '+' : ''}
                                      {allocation.quantity_change.toLocaleString('en-US')}
                                    </strong>
                                  </td>
                                  <td>
                                    {allocation.resulting_remaining_quantity.toLocaleString(
                                      'en-US'
                                    )}
                                  </td>
                                  <td>
                                    {allocation.unit_cost_lbp === null
                                      ? 'Unknown'
                                      : `${allocation.unit_cost_lbp.toLocaleString('en-US')} LBP`}
                                  </td>
                                  <td>#{allocation.stock_movement_id}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        <div className="inventory-current-stock">
                          <strong>Reason:</strong> {record.reason}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export default Inventory
