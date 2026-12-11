import { useEffect, useMemo, useState } from 'react'
import { Plus, Pencil, Power, Search, Trash2, Save, X, Package, Layers } from 'lucide-react'
import {
  calculateSellingPrice,
  validateMoney,
  type ProfitMethod,
  type PurchaseCurrency
} from '../../../shared/productPurchase'
import '../assets/offers.css'

type AdminProduct = Awaited<ReturnType<typeof window.api.getAdminProducts>>['products'][number]

type Offer = Awaited<ReturnType<typeof window.api.getOffers>>[number]

interface OfferComponent {
  productId: string
  productName: string
  unitType: 'piece' | 'kg'
  quantity: string
  batchId: string | null
  batchCost: number | null
  batchRemaining: number | null
  fifoBatches: {
    id: string
    remaining_quantity: number
    unit_cost_lbp: number | null
    received_at: string
  }[]
}

async function getAvailableFifoBatches(productId: string) {
  const batches = await window.api.getProductBatches(productId)

  return batches
    .filter((batch) => Number(batch.remaining_quantity) > 0)
    .sort((a, b) => {
      const dateDifference = new Date(a.received_at).getTime() - new Date(b.received_at).getTime()

      return dateDifference !== 0 ? dateDifference : Number(a.id) - Number(b.id)
    })
    .map((batch) => ({
      id: batch.id,
      remaining_quantity: Number(batch.remaining_quantity),
      unit_cost_lbp: batch.unit_cost_lbp === null ? null : Number(batch.unit_cost_lbp),
      received_at: batch.received_at
    }))
}

function parseFormattedNumber(value: string): number {
  return Number(value.replace(/,/g, '').trim())
}

function formatNumberInput(value: string | number): string {
  const raw = String(value).replace(/,/g, '')

  if (raw === '' || raw === '.') return raw

  const parts = raw.split('.')

  const integer = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',')

  return parts.length > 1 ? `${integer}.${parts[1]}` : integer
}

const emptyOffer = {
  name: '',
  description: '',
  sellingPrice: '',
  profitMethod: 'percentage' as ProfitMethod,
  profitValue: '0',
  profitCurrency: 'LBP' as PurchaseCurrency
}

function OffersManager(): React.JSX.Element {
  const [offers, setOffers] = useState<Offer[]>([])
  const [products, setProducts] = useState<AdminProduct[]>([])
  const [exchangeRate, setExchangeRate] = useState<number | null>(null)

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const [editingId, setEditingId] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)

  const [form, setForm] = useState(emptyOffer)
  const [components, setComponents] = useState<OfferComponent[]>([])

  const [productSearch, setProductSearch] = useState('')
  const [searchingProducts, setSearchingProducts] = useState(false)
  const [selectedProductId, setSelectedProductId] = useState('')

  const [costInputs, setCostInputs] = useState<Record<string, string>>({})
  const [costReasons, setCostReasons] = useState<Record<string, string>>({})

  const [editingCostBatch, setEditingCostBatch] = useState<{
    productId: string
    batchId: string
  } | null>(null)

  const [correctingBatch, setCorrectingBatch] = useState<string | null>(null)
  const loadData = async (): Promise<void> => {
    setLoading(true)
    setError('')

    try {
      const [offerData, productData, rate] = await Promise.all([
        window.api.getOffers(),
        window.api.getAdminProducts('', 'recent'),
        window.api.getExchangeRate()
      ])

      setOffers(offerData)
      setProducts(productData.products)
      setExchangeRate(rate)
    } catch (err) {
      console.error(err)
      setError(err instanceof Error ? err.message : 'Could not load offers.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadData()
  }, [])

  const searchAvailableProducts = async (term: string): Promise<void> => {
    setProductSearch(term)

    if (!term.trim()) {
      try {
        const result = await window.api.getAdminProducts('', 'recent')
        setProducts(result.products)
      } catch (err) {
        console.error(err)
      }
      return
    }

    setSearchingProducts(true)

    try {
      const result = await window.api.getAdminProducts(term, 'recent')
      setProducts(result.products)
    } catch (err) {
      console.error(err)
      setError('Could not search products.')
    } finally {
      setSearchingProducts(false)
    }
  }

  const fifoCostResult = useMemo(() => {
    const componentResults = components.map((component) => {
      const requiredQuantity = Number(component.quantity)
      const totalAvailable = component.fifoBatches.reduce(
        (sum, batch) => sum + batch.remaining_quantity,
        0
      )

      const validQuantity = Number.isFinite(requiredQuantity) && requiredQuantity > 0

      let remainingRequired = validQuantity ? requiredQuantity : 0
      let componentCost = 0
      let hasUnknownCost = false

      const batchAllocations = component.fifoBatches.map((batch) => {
        const consumed = Math.min(remainingRequired, batch.remaining_quantity)

        remainingRequired = Math.max(0, remainingRequired - consumed)

        const batchCost = batch.unit_cost_lbp === null ? null : consumed * batch.unit_cost_lbp

        if (consumed > 0 && batch.unit_cost_lbp === null) {
          hasUnknownCost = true
        }

        if (batchCost !== null) {
          componentCost += batchCost
        }

        return {
          batchId: batch.id,
          available: batch.remaining_quantity,
          consumed,
          remaining: batch.remaining_quantity - consumed,
          unitCost: batch.unit_cost_lbp,
          totalCost: batchCost
        }
      })

      const shortage = validQuantity ? remainingRequired : 0

      return {
        productId: component.productId,
        productName: component.productName,
        required: requiredQuantity,
        totalAvailable,
        shortage,
        validQuantity,
        hasUnknownCost,
        componentCost,
        batchAllocations
      }
    })

    const insufficientProducts = componentResults
      .filter((item) => item.shortage > 0 || !item.validQuantity)
      .map((item) => item.productName)

    const unknownCostProducts = componentResults
      .filter((item) => item.hasUnknownCost)
      .map((item) => item.productName)

    const totalCost =
      componentResults.length === 0 ||
      insufficientProducts.length > 0 ||
      unknownCostProducts.length > 0
        ? null
        : componentResults.reduce((sum, item) => sum + item.componentCost, 0)

    return {
      totalCost,
      componentResults,
      insufficientProducts,
      unknownCostProducts
    }
  }, [components])

  const totalPurchaseCost = fifoCostResult.totalCost

  const suggestedSellingPrice = useMemo(() => {
    if (totalPurchaseCost === null) return null

    try {
      return calculateSellingPrice(
        totalPurchaseCost,
        form.profitMethod,
        parseFormattedNumber(form.profitValue || '0'),
        form.profitCurrency,
        exchangeRate
      )
    } catch {
      return null
    }
  }, [totalPurchaseCost, form.profitMethod, form.profitValue, form.profitCurrency, exchangeRate])

  const resetForm = (): void => {
    setForm(emptyOffer)
    setComponents([])
    setEditingId(null)
    setSelectedProductId('')
    setProductSearch('')
    setCostInputs({})
    setCostReasons({})
    setError('')
    setFormOpen(false)
  }

  const openNewOffer = (): void => {
    resetForm()
    setFormOpen(true)
  }

  const openEditOffer = async (offerId: string): Promise<void> => {
    setError('')
    setMessage('')

    try {
      const details = await window.api.getOfferDetails(offerId)

      if (!details) {
        throw new Error('Offer not found.')
      }

      setEditingId(offerId)
      setForm({
        name: details.name,
        description: details.description || '',
        sellingPrice: String(details.selling_price_lbp),
        profitMethod: details.profit_method,
        profitValue: String(details.profit_value),
        profitCurrency: details.profit_currency
      })

      const loadedComponents = await Promise.all(
        details.components.map(async (component) => {
          const fifoBatches = await getAvailableFifoBatches(component.product_id)
          const nextBatch = fifoBatches[0]

          return {
            productId: component.product_id,
            productName: component.product_name,
            unitType: component.unit_type,
            quantity: String(component.quantity_per_offer),
            batchId: nextBatch?.id ?? null,
            batchCost: nextBatch?.unit_cost_lbp ?? null,
            batchRemaining: nextBatch?.remaining_quantity ?? null,
            fifoBatches
          }
        })
      )

      setComponents(loadedComponents)

      setFormOpen(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open offer.')
    }
  }

  const addComponent = async (): Promise<void> => {
    const product = products.find((item) => item.id === selectedProductId)

    if (!product) {
      setError('Select a valid product.')
      return
    }

    if (components.some((item) => item.productId === product.id)) {
      setError('This product is already in the offer.')
      return
    }

    try {
      const fifoBatches = await getAvailableFifoBatches(product.id)

      const totalAvailable = fifoBatches.reduce((sum, batch) => sum + batch.remaining_quantity, 0)

      if (totalAvailable <= 0) {
        setError(`${product.name} is out of stock and cannot be added to an offer.`)
        return
      }

      const nextBatch = fifoBatches[0]

      setComponents((current) => [
        ...current,
        {
          productId: product.id,
          productName: product.name,
          unitType: product.unit_type,
          quantity: '1',
          batchId: nextBatch?.id ?? null,
          batchCost: nextBatch?.unit_cost_lbp ?? null,
          batchRemaining: nextBatch?.remaining_quantity ?? null,
          fifoBatches
        }
      ])

      setSelectedProductId('')
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not retrieve FIFO batches.')
    }
  }

  const updateComponent = (
    productId: string,
    field: 'quantity' | 'batchCost',
    value: string
  ): void => {
    setComponents((current) =>
      current.map((component) => {
        if (component.productId !== productId) return component

        return {
          ...component,
          [field]: field === 'quantity' ? value : value === '' ? null : Number(value)
        }
      })
    )
  }

  const removeComponent = (productId: string): void => {
    setComponents((current) => current.filter((component) => component.productId !== productId))
  }

  const correctCurrentBatchCost = async (
    component: OfferComponent,
    batchId: string
  ): Promise<void> => {
    const newCost = parseFormattedNumber(costInputs[batchId] || '')
    const reason = costReasons[batchId]?.trim() || ''

    if (!Number.isFinite(newCost) || newCost < 0) {
      setError('Enter a valid non-negative batch purchase cost.')
      return
    }

    if (!reason) {
      setError('A reason is required for a FIFO cost correction.')
      return
    }

    setCorrectingBatch(batchId)
    setError('')
    setMessage('')

    try {
      const currentBatches = await getAvailableFifoBatches(component.productId)

      if (!currentBatches.some((batch) => batch.id === batchId)) {
        throw new Error('This batch is no longer available. Refresh the offer and try again.')
      }

      const result = await window.api.correctBatchCost(
        component.productId,
        batchId,
        newCost,
        reason
      )

      if (!result.success) {
        throw new Error(result.message)
      }

      // Refresh every available batch for this product.
      const refreshedBatches = await getAvailableFifoBatches(component.productId)
      const nextBatch = refreshedBatches[0]

      setComponents((current) =>
        current.map((item) =>
          item.productId === component.productId
            ? {
                ...item,
                fifoBatches: refreshedBatches,
                batchId: nextBatch?.id ?? null,
                batchCost: nextBatch?.unit_cost_lbp ?? null,
                batchRemaining: nextBatch?.remaining_quantity ?? null
              }
            : item
        )
      )

      setCostInputs((current) => ({
        ...current,
        [batchId]: ''
      }))

      setCostReasons((current) => ({
        ...current,
        [batchId]: ''
      }))

      setEditingCostBatch(null)

      setMessage(`Purchase cost corrected for ${component.productName}, batch #${batchId}.`)

      await loadData()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not correct FIFO batch cost.')
    } finally {
      setCorrectingBatch(null)
    }
  }

  const saveOffer = async (): Promise<void> => {
    setError('')
    setMessage('')

    if (!form.name.trim()) {
      setError('Enter an offer name.')
      return
    }

    if (components.length === 0) {
      setError('Add at least one component product.')
      return
    }

    if (
      components.some(
        (component) =>
          !Number.isFinite(Number(component.quantity)) || Number(component.quantity) <= 0
      )
    ) {
      setError('Every component must have a valid quantity.')
      return
    }

    if (totalPurchaseCost === null) {
      setError('Every component must have a current FIFO batch with a known purchase cost.')
      return
    }

    const sellingPrice = parseFormattedNumber(form.sellingPrice)
    try {
      validateMoney(sellingPrice, 'Offer selling price', false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid selling price.')
      return
    }

    if (!Number.isFinite(suggestedSellingPrice)) {
      setError(
        'The profit calculator could not calculate a selling price. Check the exchange rate and profit value.'
      )
      return
    }

    setSaving(true)

    try {
      const data = {
        name: form.name.trim(),
        description: form.description.trim(),
        sellingPriceLbp: sellingPrice,
        profitMethod: form.profitMethod,
        profitValue: Number(form.profitValue || 0),
        profitCurrency: form.profitCurrency,
        components: components.map((component) => ({
          productId: component.productId,
          quantity: Number(component.quantity)
        }))
      }

      if (editingId) {
        await window.api.updateOffer(editingId, data)
        setMessage('Offer updated successfully.')
      } else {
        await window.api.createOffer(data)
        setMessage('Offer created successfully.')
      }

      resetForm()
      await loadData()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save offer.')
    } finally {
      setSaving(false)
    }
  }

  const handleToggleOffer = async (offerId: string): Promise<void> => {
    setError('')
    setMessage('')

    try {
      await window.api.toggleOffer(offerId)
      setMessage('Offer status updated.')
      await loadData()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update offer.')
    }
  }

  if (loading) {
    return <div className="offers-loading">Loading offers...</div>
  }

  return (
    <div className="offers-manager">
      <div className="offers-heading">
        <div>
          <h2>Virtual Offers</h2>
          <p>Combine existing products into one offer without physically assembling stock.</p>
        </div>

        <button className="offers-primary-btn" onClick={openNewOffer} type="button">
          <Plus size={18} /> Create Offer
        </button>
      </div>

      {message && (
        <p className="offers-success" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="offers-error" role="alert">
          {error}
        </p>
      )}

      {!formOpen ? (
        <div className="offers-list">
          {offers.length === 0 ? (
            <div className="offers-empty">
              <Layers size={34} />
              <h3>No offers created yet</h3>
              <p>Create your first virtual product offer.</p>
            </div>
          ) : (
            offers.map((offer) => (
              <div className="offer-card" key={offer.id}>
                <div className="offer-card-main">
                  <div className="offer-card-icon">
                    <Package size={22} />
                  </div>
                  <div>
                    <h3>{offer.name}</h3>
                    <p>{offer.component_count} component products</p>
                  </div>
                </div>

                <div className="offer-card-price">
                  <strong>{offer.selling_price_lbp.toLocaleString('en-US')} LBP</strong>
                  <span className={offer.is_active ? 'offer-active' : 'offer-inactive'}>
                    {offer.is_active ? 'Active' : 'Inactive'}
                  </span>
                </div>

                <div className="offer-card-actions">
                  <button type="button" onClick={() => void openEditOffer(offer.id)}>
                    <Pencil size={16} /> Edit
                  </button>
                  <button type="button" onClick={() => void handleToggleOffer(offer.id)}>
                    <Power size={16} />
                    {offer.is_active ? 'Deactivate' : 'Activate'}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="offer-form">
          <div className="offer-form-heading">
            <div>
              <h3>{editingId ? 'Edit Offer' : 'Create New Offer'}</h3>
              <p>Choose the products and quantities included in this offer.</p>
            </div>
            <button type="button" className="offers-icon-btn" onClick={resetForm}>
              <X size={19} />
            </button>
          </div>

          <div className="offer-form-fields">
            <label>
              Offer name *
              <input
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                placeholder="e.g. Family Breakfast Offer"
                maxLength={150}
              />
            </label>

            <label>
              Description
              <input
                value={form.description}
                onChange={(event) => setForm({ ...form, description: event.target.value })}
                placeholder="Optional offer description"
              />
            </label>
          </div>

          <div className="offer-component-section">
            <h3>Offer Components</h3>

            <div className="offer-product-picker">
              <div className="offer-product-search">
                <Search size={17} />
                <input
                  value={productSearch}
                  onChange={(event) => void searchAvailableProducts(event.target.value)}
                  placeholder="Search active products..."
                />
              </div>

              <select
                value={selectedProductId}
                onChange={(event) => setSelectedProductId(event.target.value)}
              >
                <option value="">Select a product</option>
                {products
                  .filter((product) => !components.some((item) => item.productId === product.id))
                  .map((product) => {
                    const outOfStock = Number(product.stock_quantity) <= 0

                    return (
                      <option key={product.id} value={product.id} disabled={outOfStock}>
                        {product.name} —{' '}
                        {outOfStock
                          ? 'Out of stock'
                          : `${Number(product.stock_quantity).toLocaleString('en-US')} in stock`}
                      </option>
                    )
                  })}
              </select>

              <button type="button" onClick={addComponent} disabled={!selectedProductId}>
                <Plus size={17} /> Add
              </button>
            </div>

            {searchingProducts && <p className="offers-help">Searching products...</p>}

            {components.length === 0 ? (
              <div className="offers-empty-small">No component products selected.</div>
            ) : (
              <div className="offer-components">
                {components.map((component) => (
                  <div className="offer-component-card" key={component.productId}>
                    <div className="offer-component-top">
                      <div>
                        <strong>{component.productName}</strong>
                        <span>{component.unitType === 'kg' ? 'Kilograms' : 'Pieces'}</span>
                      </div>
                      <button
                        type="button"
                        className="offers-remove-btn"
                        onClick={() => removeComponent(component.productId)}
                        aria-label={`Remove ${component.productName}`}
                      >
                        <Trash2 size={17} />
                      </button>
                    </div>

                    <div className="offer-component-grid">
                      <label>
                        Quantity per offer
                        <input
                          type="number"
                          min="0.001"
                          step="0.001"
                          value={component.quantity}
                          onChange={(event) =>
                            updateComponent(component.productId, 'quantity', event.target.value)
                          }
                        />
                      </label>

                      <div className="offer-batch-info">
                        <span>Current FIFO batch</span>
                        <strong>
                          {component.batchId ? `#${component.batchId}` : 'No available batch'}
                        </strong>
                        <small>
                          Remaining: {component.batchRemaining?.toLocaleString('en-US') ?? '—'}
                        </small>
                      </div>

                      <div className="offer-batch-cost">
                        <span>Current purchase cost / {component.unitType}</span>
                        <strong>
                          {component.batchCost === null
                            ? 'Unknown cost'
                            : `${component.batchCost.toLocaleString('en-US')} LBP`}
                        </strong>
                      </div>
                    </div>

                    {(() => {
                      const fifo = fifoCostResult.componentResults.find(
                        (item) => item.productId === component.productId
                      )

                      if (!fifo) return null

                      return (
                        <div className="offer-fifo-breakdown">
                          <h4>FIFO Allocation Breakdown</h4>

                          <div className="offer-fifo-summary">
                            <div>
                              <span>Required quantity</span>
                              <strong>{fifo.required.toLocaleString('en-US')}</strong>
                            </div>

                            <div>
                              <span>Total available stock</span>
                              <strong>{fifo.totalAvailable.toLocaleString('en-US')}</strong>
                            </div>

                            <div>
                              <span>Shortage</span>
                              <strong className={fifo.shortage > 0 ? 'fifo-shortage' : 'fifo-ok'}>
                                {fifo.shortage.toLocaleString('en-US')}
                              </strong>
                            </div>
                          </div>

                          <div className="offer-fifo-table-wrapper">
                            <table className="offer-fifo-table">
                              <thead>
                                <tr>
                                  <th>FIFO Batch</th>
                                  <th>Available</th>
                                  <th>Consumed</th>
                                  <th>Remaining</th>
                                  <th>Unit Cost</th>
                                  <th>Batch Total</th>
                                  <th>Actions</th>
                                </tr>
                              </thead>

                              <tbody>
                                {fifo.batchAllocations
                                  .filter((batch) => batch.consumed > 0)
                                  .map((batch) => (
                                    <>
                                      <tr key={batch.batchId}>
                                        <td>#{batch.batchId}</td>

                                        <td>{batch.available.toLocaleString('en-US')}</td>

                                        <td className="fifo-consumed">
                                          {batch.consumed.toLocaleString('en-US')}
                                        </td>

                                        <td>{batch.remaining.toLocaleString('en-US')}</td>

                                        <td>
                                          {batch.unitCost === null
                                            ? 'Unknown'
                                            : `${batch.unitCost.toLocaleString('en-US')} LBP`}
                                        </td>

                                        <td>
                                          {batch.totalCost === null
                                            ? 'Unknown'
                                            : `${batch.totalCost.toLocaleString('en-US')} LBP`}
                                        </td>

                                        <td>
                                          <button
                                            type="button"
                                            className="offers-secondary-btn"
                                            onClick={() => {
                                              setEditingCostBatch(
                                                editingCostBatch?.productId ===
                                                  component.productId &&
                                                  editingCostBatch.batchId === batch.batchId
                                                  ? null
                                                  : {
                                                      productId: component.productId,
                                                      batchId: batch.batchId
                                                    }
                                              )
                                              setError('')
                                            }}
                                            disabled={correctingBatch !== null}
                                          >
                                            <Pencil size={14} />
                                            {editingCostBatch?.productId === component.productId &&
                                            editingCostBatch.batchId === batch.batchId
                                              ? 'Close'
                                              : 'Edit'}
                                          </button>
                                        </td>
                                      </tr>

                                      {editingCostBatch?.productId === component.productId &&
                                        editingCostBatch.batchId === batch.batchId && (
                                          <tr className="offer-batch-editor-row">
                                            <td colSpan={7}>
                                              <div className="offer-inline-batch-editor">
                                                <h4>Editing FIFO Batch #{batch.batchId}</h4>

                                                <label>
                                                  New purchase cost (LBP)
                                                  <input
                                                    type="text"
                                                    inputMode="decimal"
                                                    value={costInputs[batch.batchId] || ''}
                                                    onChange={(event) =>
                                                      setCostInputs((current) => ({
                                                        ...current,
                                                        [batch.batchId]: formatNumberInput(
                                                          event.target.value
                                                        )
                                                      }))
                                                    }
                                                    placeholder="Enter new cost"
                                                  />
                                                </label>

                                                <label>
                                                  Correction reason *
                                                  <input
                                                    value={costReasons[batch.batchId] || ''}
                                                    onChange={(event) =>
                                                      setCostReasons((current) => ({
                                                        ...current,
                                                        [batch.batchId]: event.target.value
                                                      }))
                                                    }
                                                    placeholder="Reason for correction"
                                                  />
                                                </label>

                                                <button
                                                  type="button"
                                                  className="offers-primary-btn"
                                                  disabled={correctingBatch === batch.batchId}
                                                  onClick={() =>
                                                    void correctCurrentBatchCost(
                                                      component,
                                                      batch.batchId
                                                    )
                                                  }
                                                >
                                                  {correctingBatch === batch.batchId
                                                    ? 'Saving...'
                                                    : 'Save Batch Cost'}
                                                </button>
                                              </div>
                                            </td>
                                          </tr>
                                        )}
                                    </>
                                  ))}
                              </tbody>
                            </table>
                          </div>

                          <div className="offer-component-total">
                            <span>Total purchase cost for this component</span>
                            <strong>
                              {fifo.shortage > 0 || fifo.hasUnknownCost || !fifo.validQuantity
                                ? 'Cost unavailable'
                                : `${fifo.componentCost.toLocaleString('en-US', {
                                    maximumFractionDigits: 2
                                  })} LBP`}
                            </strong>
                          </div>
                        </div>
                      )
                    })()}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="offer-pricing-section">
            <h3>Offer Pricing</h3>

            <div className="offer-cost-summary">
              <span>Overall purchase price (current FIFO estimate)</span>
              <strong>
                {totalPurchaseCost === null
                  ? 'Cost unavailable'
                  : `${totalPurchaseCost.toLocaleString('en-US', {
                      maximumFractionDigits: 2
                    })} LBP`}
              </strong>
            </div>

            {fifoCostResult.insufficientProducts.length > 0 && (
              <p className="offers-error">
                Insufficient stock for:{' '}
                {[...new Set(fifoCostResult.insufficientProducts)].join(', ')}
              </p>
            )}

            {fifoCostResult.unknownCostProducts.length > 0 && (
              <p className="offers-error">
                Unknown purchase cost in FIFO batches for:{' '}
                {[...new Set(fifoCostResult.unknownCostProducts)].join(', ')}
              </p>
            )}

            <h4>Profit Calculator</h4>

            <div className="offer-form-fields">
              <label>
                Profit method
                <select
                  value={form.profitMethod}
                  onChange={(event) =>
                    setForm({ ...form, profitMethod: event.target.value as ProfitMethod })
                  }
                >
                  <option value="percentage">Percentage added to purchase cost</option>
                  <option value="fixed">Fixed amount added per offer</option>
                </select>
              </label>

              <label>
                Profit currency
                <select
                  value={form.profitCurrency}
                  onChange={(event) =>
                    setForm({ ...form, profitCurrency: event.target.value as PurchaseCurrency })
                  }
                >
                  <option value="LBP">LBP</option>
                  <option value="USD">USD</option>
                </select>
              </label>

              <label>
                {form.profitMethod === 'percentage' ? 'Markup (%)' : 'Profit per offer'}
                <input
                  type="text"
                  inputMode="decimal"
                  value={
                    form.profitMethod === 'fixed' && form.profitCurrency === 'LBP'
                      ? formatNumberInput(form.profitValue)
                      : form.profitValue
                  }
                  onChange={(event) =>
                    setForm({
                      ...form,
                      profitValue:
                        form.profitMethod === 'fixed' && form.profitCurrency === 'LBP'
                          ? formatNumberInput(event.target.value)
                          : event.target.value
                    })
                  }
                />
              </label>

              <label>
                Overall selling price (LBP) *
                <input
                  type="text"
                  inputMode="decimal"
                  value={form.sellingPrice}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      sellingPrice: formatNumberInput(event.target.value)
                    })
                  }
                  placeholder="Enter selling price"
                />
              </label>
            </div>

            <div className="offer-profit-result">
              <span>Suggested selling price</span>
              <strong>
                {suggestedSellingPrice === null
                  ? 'Enter valid FIFO costs and profit values'
                  : `${suggestedSellingPrice.toLocaleString('en-US', {
                      maximumFractionDigits: 2
                    })} LBP`}
              </strong>
              <small>The Admin can enter a different overall selling price above.</small>
            </div>

            <div className="offer-profit-result">
              <span>Expected profit at entered selling price</span>
              <strong>
                {totalPurchaseCost === null ||
                form.sellingPrice.trim() === '' ||
                !Number.isFinite(parseFormattedNumber(form.sellingPrice))
                  ? '—'
                  : `${(parseFormattedNumber(form.sellingPrice) - totalPurchaseCost).toLocaleString(
                      'en-US',
                      {
                        maximumFractionDigits: 2
                      }
                    )} LBP`}
              </strong>
            </div>
          </div>

          <div className="offer-form-actions">
            <button
              type="button"
              className="offers-cancel-btn"
              onClick={resetForm}
              disabled={saving}
            >
              Cancel
            </button>
            <button
              type="button"
              className="offers-primary-btn"
              onClick={() => void saveOffer()}
              disabled={saving}
            >
              <Save size={17} />
              {saving ? 'Saving...' : editingId ? 'Save Offer Changes' : 'Create Offer'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default OffersManager
