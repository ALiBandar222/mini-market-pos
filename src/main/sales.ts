import { pool } from './database'
import { getCombinedDrawerBalance } from './cashDrawer'
export interface CashierSalesSummary {
  cashierId: string
  cashierName: string
  transactionCount: number
  refundedCount: number
  totalSalesLbp: number
  amountUsd: number
  amountLbp: number
  changeLbp: number
}

export type SaleItemInput =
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

interface SaleFifoAllocation {
  batchId: string
  quantity: number
  unitCostLbp: number | null
  previousQuantity: number
  resultingQuantity: number
}

interface PreparedSaleLine {
  itemType: 'product' | 'offer'
  productId: string | null
  offerId: string | null
  name: string
  quantity: number
  unitType: 'piece' | 'kg'
  unitPrice: number
  subtotal: number
  unitCost: number | null
  allocations: SaleFifoAllocation[]
  components: {
    productId: string
    productName: string
    unitType: 'piece' | 'kg'
    quantityPerOffer: number
    totalQuantity: number
    allocations: SaleFifoAllocation[]
  }[]
}

interface PreparedProductMovement {
  productId: string
  productName: string
  quantity: number
  before: number
  after: number
  allocations: SaleFifoAllocation[]
}

export interface CustomerDebtPaymentInput {
  customerId: string
  saleId: string
  amountUsd: number
  amountLbp: number
  notes?: string
}

export interface CorrectCustomerDebtPaymentInput {
  paymentId: string
  amountUsd: number
  amountLbp: number
  notes?: string
  reason: string
}

export interface CompleteSaleInput {
  items: SaleItemInput[]

  paymentMethod: 'USD' | 'LBP' | 'MIXED'

  amountUsd: number
  amountLbp: number

  saleType?: 'cash' | 'credit'
  customerId?: string

  discountLbp?: number
  discountNote?: string
}

export type CorrectSaleItemInput =
  | {
      itemType: 'product'
      productId: string
      quantity: number
      unitPriceLbp: number
    }
  | {
      itemType: 'offer'
      saleItemId: string
      offerId: string
      quantity: number
      unitPriceLbp: number
    }

export interface CorrectSaleInput {
  items: CorrectSaleItemInput[]
  reason?: string
}

export interface SaleResult {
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
export interface SalesHistoryFilters {
  cashierId?: string
  startDate?: string
  endDate?: string
  search?: string
  paymentStatus?: 'paid' | 'partially_paid' | 'unpaid' | 'voided' | 'refunded'
}

export interface SaleHistoryItem {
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

export interface SaleDetails {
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

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}
function roundQuantity(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000
}

export async function completeSale(
  cashierId: string,
  data: CompleteSaleInput
): Promise<SaleResult> {
  const client = await pool.connect()

  try {
    if (!data.items || data.items.length === 0) {
      throw new Error('The shopping cart is empty.')
    }

    const saleType = data.saleType ?? 'cash'

    if (!['cash', 'credit'].includes(saleType)) {
      throw new Error('Invalid sale type.')
    }

    if (!['USD', 'LBP', 'MIXED'].includes(data.paymentMethod)) {
      throw new Error('Invalid payment method.')
    }

    if (
      !Number.isFinite(data.amountUsd) ||
      !Number.isFinite(data.amountLbp) ||
      data.amountUsd < 0 ||
      data.amountLbp < 0
    ) {
      throw new Error('Invalid payment amounts.')
    }

    // Credit sales require a valid customer account.
    if (saleType === 'credit' && !data.customerId?.trim()) {
      throw new Error('Select a customer for a credit sale.')
    }

    if (saleType === 'cash') {
      if (data.paymentMethod === 'USD' && data.amountLbp !== 0) {
        throw new Error('Invalid USD payment.')
      }

      if (data.paymentMethod === 'LBP' && data.amountUsd !== 0) {
        throw new Error('Invalid LBP payment.')
      }

      if (data.paymentMethod === 'MIXED' && (data.amountUsd === 0) !== (data.amountLbp === 0)) {
        throw new Error('Mixed payment requires both USD and LBP.')
      }
    } else {
      if (data.paymentMethod === 'USD' && data.amountLbp !== 0) {
        throw new Error('Invalid USD payment.')
      }

      if (data.paymentMethod === 'LBP' && data.amountUsd !== 0) {
        throw new Error('Invalid LBP payment.')
      }

      if (data.paymentMethod === 'MIXED' && data.amountUsd <= 0 && data.amountLbp <= 0) {
        throw new Error('Enter at least one payment amount or use LBP.')
      }
    }

    await client.query('BEGIN')

    // Verify that the cashier account is still active.
    const cashierResult = await client.query(
      `SELECT id, full_name
       FROM users
       WHERE id = $1
         AND role = 'cashier'
         AND is_active = TRUE`,
      [cashierId]
    )

    if (cashierResult.rowCount === 0) {
      throw new Error('Cashier account is unavailable.')
    }
    // Verify the selected customer inside the transaction.
    let customerId: string | null = null

    if (saleType === 'credit') {
      const normalizedCustomerId = data.customerId?.trim()

      if (!normalizedCustomerId || !/^\d+$/.test(normalizedCustomerId)) {
        throw new Error('Invalid customer account.')
      }

      const customerResult = await client.query(
        `SELECT id, full_name
         FROM customers
         WHERE id = $1
           AND is_active = TRUE
         FOR UPDATE`,
        [normalizedCustomerId]
      )

      if (customerResult.rowCount === 0) {
        throw new Error('Customer account was not found or is inactive.')
      }

      customerId = String(customerResult.rows[0].id)
    }

    // Lock the shared drawer so simultaneous sales
    // cannot calculate cash balances independently.
    const drawerResult = await client.query(
      `SELECT id, opening_usd, opening_lbp,
        exchange_rate_lbp_per_usd
      FROM cash_drawers
      WHERE status = 'open'
      LIMIT 1
      FOR UPDATE`
    )

    if (drawerResult.rowCount === 0) {
      throw new Error('The shared cash drawer is closed. Ask the Admin to open it.')
    }

    const drawer = drawerResult.rows[0]
    const drawerId = String(drawer.id)

    // Use the original exchange rate saved when this drawer opened.
    const exchangeRate = Number(drawer.exchange_rate_lbp_per_usd)

    if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
      throw new Error('The original drawer exchange rate is unavailable.')
    }

    // Prepare commercial sale lines and aggregate all inventory demand.
    let totalLbp = 0
    const saleItems: PreparedSaleLine[] = []
    const demandByProduct = new Map<
      string,
      Array<{ lineIndex: number; componentIndex: number | null; quantity: number }>
    >()

    const addDemand = (
      productId: string,
      lineIndex: number,
      componentIndex: number | null,
      quantity: number
    ): void => {
      const entries = demandByProduct.get(productId) || []
      entries.push({ lineIndex, componentIndex, quantity })
      demandByProduct.set(productId, entries)
    }

    const offerIds = [
      ...new Set(
        data.items
          .filter(
            (item): item is Extract<SaleItemInput, { itemType: 'offer' }> =>
              item.itemType === 'offer'
          )
          .map((item) => item.offerId)
      )
    ]

    const offerMap = new Map<
      string,
      {
        id: string
        name: string
        sellingPrice: number
        components: {
          productId: string
          productName: string
          unitType: 'piece' | 'kg'
          quantityPerOffer: number
        }[]
      }
    >()

    if (offerIds.length > 0) {
      for (const offerId of offerIds) {
        if (!/^\d+$/.test(offerId)) throw new Error('Invalid offer.')
      }

      const offersResult = await client.query(
        `SELECT id, name, selling_price_lbp
         FROM product_offers
         WHERE id = ANY($1::bigint[])
           AND is_active = TRUE
         ORDER BY id
         FOR UPDATE`,
        [offerIds]
      )

      if (offersResult.rowCount !== offerIds.length) {
        throw new Error('One or more offers are unavailable or inactive.')
      }

      const componentsResult = await client.query(
        `SELECT
           oi.offer_id,
           p.id AS product_id,
           p.name AS product_name,
           p.unit_type,
           oi.quantity_per_offer
         FROM product_offer_items oi
         JOIN products p ON p.id = oi.product_id
         WHERE oi.offer_id = ANY($1::bigint[])
         ORDER BY oi.offer_id, p.id
         FOR SHARE OF oi`,
        [offerIds]
      )

      for (const row of offersResult.rows) {
        const id = String(row.id)
        const components = componentsResult.rows
          .filter((component) => String(component.offer_id) === id)
          .map((component) => ({
            productId: String(component.product_id),
            productName: component.product_name,
            unitType: component.unit_type as 'piece' | 'kg',
            quantityPerOffer: Number(component.quantity_per_offer)
          }))

        if (components.length === 0) throw new Error(`Offer ${row.name} has no components.`)
        offerMap.set(id, {
          id,
          name: row.name,
          sellingPrice: Number(row.selling_price_lbp),
          components
        })
      }
    }

    // Merge repeated ordinary product lines, preserving each offer as one commercial line.
    const directLineByProduct = new Map<string, number>()
    for (const input of data.items) {
      if (
        !Number.isFinite(input.quantity) ||
        input.quantity <= 0 ||
        Math.abs(input.quantity - roundQuantity(input.quantity)) > 0.000000001
      ) {
        throw new Error('Sale quantities must be positive and cannot exceed three decimal places.')
      }

      if (input.itemType === 'offer' && !Number.isInteger(input.quantity)) {
        throw new Error('Offer quantities must be whole numbers.')
      }

      if (input.itemType === 'product') {
        if (!/^\d+$/.test(input.productId)) throw new Error('Invalid product.')
        const existingIndex = directLineByProduct.get(input.productId)
        if (existingIndex !== undefined) {
          const existing = saleItems[existingIndex]
          existing.quantity = roundQuantity(existing.quantity + input.quantity)
          existing.subtotal = roundMoney(existing.unitPrice * existing.quantity)
          addDemand(input.productId, existingIndex, null, input.quantity)
        } else {
          const lineIndex = saleItems.length
          saleItems.push({
            itemType: 'product',
            productId: input.productId,
            offerId: null,
            name: '',
            quantity: input.quantity,
            unitType: 'piece',
            unitPrice: 0,
            subtotal: 0,
            unitCost: null,
            allocations: [],
            components: []
          })
          directLineByProduct.set(input.productId, lineIndex)
          addDemand(input.productId, lineIndex, null, input.quantity)
        }
      } else {
        if (!/^\d+$/.test(input.offerId)) throw new Error('Invalid offer.')
        const offer = offerMap.get(input.offerId)
        if (!offer) throw new Error('Offer is unavailable.')
        const lineIndex = saleItems.length
        const subtotal = roundMoney(offer.sellingPrice * input.quantity)
        saleItems.push({
          itemType: 'offer',
          productId: null,
          offerId: offer.id,
          name: offer.name,
          quantity: input.quantity,
          unitType: 'piece',
          unitPrice: offer.sellingPrice,
          subtotal,
          unitCost: null,
          allocations: [],
          components: offer.components.map((component) => ({
            ...component,
            totalQuantity: roundQuantity(component.quantityPerOffer * input.quantity),
            allocations: []
          }))
        })
        const line = saleItems[lineIndex]
        line.components.forEach((component, componentIndex) => {
          const exactRequired = component.quantityPerOffer * input.quantity
          if (Math.abs(exactRequired - roundQuantity(exactRequired)) > 0.000000001) {
            throw new Error(
              `${component.productName}: offer component quantity cannot exceed three decimal places.`
            )
          }
          addDemand(component.productId, lineIndex, componentIndex, component.totalQuantity)
        })
      }
    }

    // Lock all affected products in a stable order before locking their FIFO batches.
    const productIds = [...demandByProduct.keys()].sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true })
    )
    const productsResult = await client.query(
      `SELECT id, name, unit_type, selling_price_lbp, stock_quantity, is_active
       FROM products
       WHERE id = ANY($1::bigint[])
       ORDER BY id
       FOR UPDATE`,
      [productIds]
    )
    if (productsResult.rowCount !== productIds.length)
      throw new Error('One or more sale products no longer exist.')
    type LockedSaleProduct = {
      id: string | number
      name: string
      unit_type: 'piece' | 'kg'
      selling_price_lbp: string | number
      stock_quantity: string | number
      is_active: boolean
    }
    const products = new Map<string, LockedSaleProduct>(
      (productsResult.rows as LockedSaleProduct[]).map((product) => [String(product.id), product])
    )
    const productMovements: PreparedProductMovement[] = []

    for (const productId of productIds) {
      const product = products.get(productId)!
      if (!product.is_active) throw new Error(`${product.name} is inactive.`)
      const consumers = demandByProduct.get(productId)!
      const totalRequired = roundQuantity(consumers.reduce((sum, entry) => sum + entry.quantity, 0))
      if (product.unit_type === 'piece' && !Number.isInteger(totalRequired)) {
        throw new Error(`${product.name}: piece quantities must be whole numbers.`)
      }
      const before = Number(product.stock_quantity)
      if (totalRequired > before) throw new Error(`Insufficient stock for ${product.name}.`)

      const batchResult = await client.query(
        `SELECT id, remaining_quantity, unit_cost_lbp
         FROM product_batches
         WHERE product_id = $1 AND remaining_quantity > 0
         ORDER BY received_at ASC, id ASC
         FOR UPDATE`,
        [productId]
      )

      let consumerIndex = 0
      let consumerRemaining = consumers[0]?.quantity || 0
      let quantityToAllocate = totalRequired
      const movementAllocations: SaleFifoAllocation[] = []
      let allocatedTotal = 0

      for (const batch of batchResult.rows) {
        if (quantityToAllocate <= 0.000001) break
        let batchRemaining = Number(batch.remaining_quantity)
        const batchCost = batch.unit_cost_lbp === null ? null : Number(batch.unit_cost_lbp)
        if (batchCost !== null && (!Number.isFinite(batchCost) || batchCost < 0)) {
          throw new Error(`Invalid FIFO batch cost for ${product.name}.`)
        }

        while (batchRemaining > 0.000001 && quantityToAllocate > 0.000001) {
          while (consumerIndex < consumers.length && consumerRemaining <= 0.000001) {
            consumerIndex += 1
            consumerRemaining = consumers[consumerIndex]?.quantity || 0
          }
          if (consumerIndex >= consumers.length) break

          const allocated = roundQuantity(
            Math.min(batchRemaining, consumerRemaining, quantityToAllocate)
          )
          if (allocated <= 0) break
          const previousQuantity = batchRemaining
          const resultingQuantity = roundQuantity(batchRemaining - allocated)
          const allocation: SaleFifoAllocation = {
            batchId: String(batch.id),
            quantity: allocated,
            unitCostLbp: batchCost,
            previousQuantity,
            resultingQuantity
          }
          const consumer = consumers[consumerIndex]
          const line = saleItems[consumer.lineIndex]
          if (consumer.componentIndex === null) line.allocations.push(allocation)
          else line.components[consumer.componentIndex].allocations.push(allocation)
          movementAllocations.push(allocation)

          batchRemaining = resultingQuantity
          consumerRemaining = roundQuantity(consumerRemaining - allocated)
          quantityToAllocate = roundQuantity(quantityToAllocate - allocated)
          allocatedTotal = roundQuantity(allocatedTotal + allocated)
        }

        if (Number(batch.remaining_quantity) !== batchRemaining) {
          const updated = await client.query(
            `UPDATE product_batches
             SET remaining_quantity = $1
             WHERE id = $2 AND product_id = $3
             RETURNING id`,
            [batchRemaining, batch.id, productId]
          )
          if (updated.rowCount !== 1) throw new Error(`Could not update FIFO batch ${batch.id}.`)
        }
      }

      if (quantityToAllocate > 0.000001 || Math.abs(allocatedTotal - totalRequired) > 0.000001) {
        throw new Error(
          `${product.name}: insufficient FIFO batch stock. Missing quantity: ${quantityToAllocate}. Reconcile inventory before completing this sale.`
        )
      }

      productMovements.push({
        productId,
        productName: product.name,
        quantity: totalRequired,
        before,
        after: roundQuantity(before - totalRequired),
        allocations: movementAllocations
      })
    }

    // Calculate product and offer costs from their own exact FIFO allocations.
    for (const line of saleItems) {
      if (line.itemType === 'product') {
        const cost = line.allocations.reduce(
          (sum, allocation) =>
            allocation.unitCostLbp === null
              ? sum
              : sum + allocation.quantity * allocation.unitCostLbp,
          0
        )
        line.unitCost = line.allocations.some((allocation) => allocation.unitCostLbp === null)
          ? null
          : roundMoney(cost / line.quantity)
        const product = products.get(line.productId!)!
        line.name = product.name
        line.unitType = product.unit_type
        line.unitPrice = Number(product.selling_price_lbp)
        line.subtotal = roundMoney(line.unitPrice * line.quantity)
      } else {
        let offerCost = 0
        let unknownCost = false
        for (const component of line.components) {
          let componentCost = 0
          for (const allocation of component.allocations) {
            if (allocation.unitCostLbp === null) unknownCost = true
            else componentCost += allocation.quantity * allocation.unitCostLbp
          }
          offerCost += componentCost
        }
        line.unitCost = unknownCost ? null : roundMoney(offerCost / line.quantity)
      }
      totalLbp = roundMoney(totalLbp + line.subtotal)
    }

    if (totalLbp <= 0) throw new Error('Sale total must be greater than zero.')

    // Calculate and validate the receipt discount.
    const originalSubtotalLbp = totalLbp
    const discountLbp = roundMoney(data.discountLbp ?? 0)
    const discountNote = data.discountNote?.trim() || null

    if (!Number.isFinite(discountLbp) || discountLbp < 0) {
      throw new Error('Invalid discount amount.')
    }

    if (discountLbp > originalSubtotalLbp) {
      throw new Error('Discount cannot exceed the original subtotal.')
    }

    if (discountLbp === originalSubtotalLbp && !discountNote) {
      throw new Error('A reason is required for a 100% discount.')
    }

    if (discountNote && discountNote.length > 250) {
      throw new Error('Discount note cannot exceed 250 characters.')
    }

    // Final amount the customer must pay.
    totalLbp = roundMoney(originalSubtotalLbp - discountLbp)

    // Calculate the combined payment in LBP equivalent.
    const amountUsd = roundMoney(data.amountUsd)
    const amountLbp = roundMoney(data.amountLbp)

    const receivedLbp = roundMoney(amountLbp + amountUsd * exchangeRate)

    // Ordinary cash sales must be fully paid.
    if (saleType === 'cash' && receivedLbp < totalLbp) {
      throw new Error('Payment amount is insufficient.')
    }

    // Credit sales cannot receive more than the receipt total.
    // Overpayments must use the ordinary cash-sale workflow.
    if (saleType === 'credit' && receivedLbp > totalLbp) {
      throw new Error('Credit payment cannot exceed the receipt total.')
    }

    const outstandingLbp = roundMoney(totalLbp - receivedLbp)

    const paymentStatus =
      outstandingLbp <= 0 ? 'paid' : receivedLbp > 0 ? 'partially_paid' : 'unpaid'

    // Only ordinary cash sales can return change.
    const changeUsd = 0
    const finalChangeLbp = saleType === 'cash' ? roundMoney(receivedLbp - totalLbp) : 0

    // Validate combined drawer availability only when returning change.
    if (finalChangeLbp > 0) {
      const drawerBalance = await getCombinedDrawerBalance(client, drawerId)

      const totalAvailableLbp = roundMoney(
        drawerBalance.totalAvailableLbp + amountUsd * drawerBalance.exchangeRate + amountLbp
      )

      if (finalChangeLbp > totalAvailableLbp) {
        throw new Error('Insufficient combined cash value in the shared drawer to return change.')
      }
    }

    const totalUsd = roundMoney(totalLbp / exchangeRate)

    // Create the sale with its customer and payment status.
    const saleResult = await client.query(
      `INSERT INTO sales (
        cashier_id,
        drawer_id,
        customer_id,
        total_lbp,
        exchange_rate,
        discount_lbp,
        discount_note,
        payment_status
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING id, sale_number, created_at`,
      [
        cashierId,
        drawerId,
        customerId,
        totalLbp,
        exchangeRate,
        discountLbp,
        discountNote,
        paymentStatus
      ]
    )

    const sale = saleResult.rows[0]

    // Save commercial sale lines and their product/offer FIFO audit records.
    const movementAllocationsByProduct = new Map<
      string,
      Array<{
        allocation: SaleFifoAllocation
        allocationId: string
        sourceType: string
      }>
    >()

    for (const item of saleItems) {
      const saleItemResult = await client.query(
        `INSERT INTO sale_items (
           sale_id, product_id, offer_id, product_name, quantity,
           unit_type, unit_price_lbp, subtotal_lbp, unit_cost_lbp
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id`,
        [
          sale.id,
          item.productId,
          item.offerId,
          item.name,
          item.quantity,
          item.unitType,
          item.unitPrice,
          item.subtotal,
          item.unitCost
        ]
      )
      const saleItemId = String(saleItemResult.rows[0].id)

      if (item.itemType === 'product') {
        for (const allocation of item.allocations) {
          const allocationResult = await client.query(
            `INSERT INTO sale_batch_allocations (sale_item_id, batch_id, quantity, unit_cost_lbp)
             VALUES ($1, $2, $3, $4) RETURNING id`,
            [saleItemId, allocation.batchId, allocation.quantity, allocation.unitCostLbp]
          )
          const productId = item.productId!
          const records = movementAllocationsByProduct.get(productId) || []
          records.push({
            allocation,
            allocationId: String(allocationResult.rows[0].id),
            sourceType: 'sale_batch_allocation'
          })
          movementAllocationsByProduct.set(productId, records)
        }
      } else {
        const snapshotResult = await client.query(
          `INSERT INTO sale_offer_snapshots (
             sale_item_id, offer_id, offer_name, offer_quantity,
             selling_price_lbp, subtotal_lbp, expected_purchase_cost_lbp
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id`,
          [
            saleItemId,
            item.offerId,
            item.name,
            item.quantity,
            item.unitPrice,
            item.subtotal,
            item.unitCost
          ]
        )
        const snapshotId = String(snapshotResult.rows[0].id)

        for (const component of item.components) {
          const componentSnapshotResult = await client.query(
            `INSERT INTO sale_offer_component_snapshots (
               snapshot_id, product_id, product_name, unit_type,
               quantity_per_offer, total_quantity
             )
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING id`,
            [
              snapshotId,
              component.productId,
              component.productName,
              component.unitType,
              component.quantityPerOffer,
              component.totalQuantity
            ]
          )
          const componentSnapshotId = String(componentSnapshotResult.rows[0].id)

          for (const allocation of component.allocations) {
            const allocationResult = await client.query(
              `INSERT INTO sale_offer_component_allocations (
                 component_snapshot_id, batch_id, quantity, unit_cost_lbp
               )
               VALUES ($1, $2, $3, $4)
               RETURNING id`,
              [componentSnapshotId, allocation.batchId, allocation.quantity, allocation.unitCostLbp]
            )
            const records = movementAllocationsByProduct.get(component.productId) || []
            records.push({
              allocation,
              allocationId: String(allocationResult.rows[0].id),
              sourceType: 'sale_offer_component_allocation'
            })
            movementAllocationsByProduct.set(component.productId, records)
          }
        }
      }
    }

    // Update each affected product exactly once and record all its FIFO movements.
    for (const movement of productMovements) {
      await client.query(
        `UPDATE products SET stock_quantity = $1, updated_at = NOW() WHERE id = $2`,
        [movement.after, movement.productId]
      )

      const stockMovementResult = await client.query(
        `INSERT INTO stock_movements (
           product_id, user_id, movement_type, quantity_change,
           quantity_before, quantity_after, reason
         )
         VALUES ($1, $2, 'sale', $3, $4, $5, $6)
         RETURNING id`,
        [
          movement.productId,
          cashierId,
          -movement.quantity,
          movement.before,
          movement.after,
          `Sale #${sale.sale_number}`
        ]
      )
      const stockMovementId = String(stockMovementResult.rows[0].id)
      const allocationRecords = movementAllocationsByProduct.get(movement.productId) || []

      if (allocationRecords.length === 0) {
        throw new Error(`FIFO allocation audit records are missing for ${movement.productName}.`)
      }

      for (const record of allocationRecords) {
        await client.query(
          `INSERT INTO product_batch_movements (
             batch_id, movement_type, quantity_change, previous_quantity,
             resulting_quantity, source_type, source_id, idempotency_key,
             stock_movement_id, sale_id, reason, created_by
           )
           VALUES ($1, 'sale', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            record.allocation.batchId,
            -record.allocation.quantity,
            record.allocation.previousQuantity,
            record.allocation.resultingQuantity,
            record.sourceType,
            record.allocationId,
            `${record.sourceType}:${record.allocationId}`,
            stockMovementId,
            String(sale.id),
            `Sale #${sale.sale_number}`,
            cashierId
          ]
        )
      }
    }

    // Preserve the existing payment record for ordinary cash sales.
    if (saleType === 'cash' && receivedLbp > 0) {
      await client.query(
        `INSERT INTO payments (
          sale_id,
          payment_method,
          amount_usd,
          amount_lbp,
          change_usd,
          change_lbp
        )
        VALUES ($1, $2, $3, $4, $5, $6)`,
        [sale.id, data.paymentMethod, amountUsd, amountLbp, changeUsd, finalChangeLbp]
      )
    }

    let initialDebtPaymentId: string | null = null

    // Record an actual initial payment for a credit sale.
    // A completely unpaid receipt creates no zero-value payment record.
    if (saleType === 'credit' && receivedLbp > 0) {
      const paymentEquivalentLbp = roundMoney(amountLbp + amountUsd * exchangeRate)

      const initialPaymentResult = await client.query(
        `INSERT INTO customer_debt_payments (
          customer_id,
          sale_id,
          drawer_id,
          user_id,
          payment_type,
          amount_usd,
          amount_lbp,
          exchange_rate_lbp_per_usd,
          total_lbp_equivalent,
          notes
        )
        VALUES ($1, $2, $3, $4, 'initial', $5, $6, $7, $8, $9) 
        RETURNING id`,

        [
          customerId,
          sale.id,
          drawerId,
          cashierId,
          amountUsd,
          amountLbp,
          exchangeRate,
          paymentEquivalentLbp,
          `Initial payment for Sale #${sale.sale_number}`
        ]
      )
      initialDebtPaymentId = String(initialPaymentResult.rows[0].id)
    }

    // Record USD received by the shared drawer.
    if (amountUsd > 0) {
      await client.query(
        `INSERT INTO cash_movements (
      drawer_id,
      user_id,
      sale_id,
      customer_debt_payment_id,
      movement_type,
      currency,
      direction,
      amount,
      reason
    )
    VALUES ($1, $2, $3, $4, 'sale_payment', 'USD', 'IN', $5, $6)`,
        [
          drawerId,
          cashierId,
          sale.id,
          initialDebtPaymentId,
          amountUsd,
          `USD payment for Sale #${sale.sale_number}`
        ]
      )
    }

    // Record LBP received by the shared drawer.
    if (amountLbp > 0) {
      await client.query(
        `INSERT INTO cash_movements (
      drawer_id,
      user_id,
      sale_id,
      customer_debt_payment_id,
      movement_type,
      currency,
      direction,
      amount,
      reason
    )
    VALUES ($1, $2, $3, $4, 'sale_payment', 'LBP', 'IN', $5, $6)`,
        [
          drawerId,
          cashierId,
          sale.id,
          initialDebtPaymentId,
          amountLbp,
          `LBP payment for Sale #${sale.sale_number}`
        ]
      )
    }

    // Record LBP change returned to the customer.
    if (finalChangeLbp > 0) {
      await client.query(
        `INSERT INTO cash_movements (
      drawer_id,
      user_id,
      sale_id,
      movement_type,
      currency,
      direction,
      amount,
      reason
    )
    VALUES ($1, $2, $3, 'change_returned', 'LBP', 'OUT', $4, $5)`,
        [drawerId, cashierId, sale.id, finalChangeLbp, `LBP change for Sale #${sale.sale_number}`]
      )
    }
    await client.query('COMMIT')

    return {
      success: true,
      message: 'Sale completed successfully.',
      saleNumber: String(sale.sale_number),
      date: new Date(sale.created_at).toISOString(),
      totalLbp,
      totalUsd,
      originalSubtotalLbp,
      discountLbp,
      discountNote,
      changeUsd,
      changeLbp: finalChangeLbp,
      cashierName: cashierResult.rows[0].full_name,
      receiptItems: saleItems.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        unitType: item.unitType,
        unitPriceLbp: item.unitPrice,
        subtotalLbp: item.subtotal
      }))
    }
  } catch (error) {
    await client.query('ROLLBACK')

    console.error('Sale transaction failed:', error)

    return {
      success: false,
      message: error instanceof Error ? error.message : 'Could not complete the sale.'
    }
  } finally {
    client.release()
  }
}

// =====================================
// GET SALES HISTORY
// =====================================

export async function getSalesHistory(
  filters: SalesHistoryFilters = {}
): Promise<SaleHistoryItem[]> {
  const result = await pool.query(
    `WITH correction_totals AS (
       SELECT
         sale_id,
         SUM(
           CASE
             WHEN currency = 'LBP' AND direction = 'IN'
               THEN amount
             WHEN currency = 'LBP' AND direction = 'OUT'
               THEN -amount
             ELSE 0
           END
         ) AS net_lbp
       FROM cash_movements
       WHERE reason LIKE 'Correction settlement for Sale #%'
       GROUP BY sale_id
     )

     SELECT
       s.id,
       s.sale_number,
       s.cashier_id,
       u.full_name AS cashier_name,
       s.total_lbp,
       s.discount_lbp,
       s.discount_note,
       (s.total_lbp + s.discount_lbp) AS original_subtotal_lbp,
      s.exchange_rate,
       s.payment_status,
       s.created_at,

      CASE
        WHEN s.payment_status IN ('unpaid', 'voided', 'refunded')
          THEN NULL

        WHEN s.payment_status = 'partially_paid'
          AND initial_credit.sale_id IS NOT NULL THEN
            CASE
              WHEN initial_credit.amount_usd > 0
                AND initial_credit.amount_lbp > 0 THEN 'MIXED'
              WHEN initial_credit.amount_usd > 0 THEN 'USD'
              WHEN initial_credit.amount_lbp > 0 THEN 'LBP'
              ELSE NULL
            END

        ELSE p.payment_method
      END AS payment_method,
      p.amount_usd,

       COALESCE(p.amount_lbp, 0)
         + COALESCE(c.net_lbp, 0) AS amount_lbp,

       p.change_lbp

     FROM sales s

     JOIN users u ON u.id = s.cashier_id
    LEFT JOIN payments p ON p.sale_id = s.id

LEFT JOIN customer_debt_payments initial_credit
  ON initial_credit.sale_id = s.id
  AND initial_credit.payment_type = 'initial'

LEFT JOIN correction_totals c ON c.sale_id = s.id

     WHERE
       ($1::text IS NULL OR s.cashier_id::text = $1)
       AND
($2::date IS NULL OR
 s.created_at >= ($2::date::timestamp AT TIME ZONE 'Asia/Beirut'))
AND
($3::date IS NULL OR
 s.created_at < (($3::date + INTERVAL '1 day')::timestamp AT TIME ZONE 'Asia/Beirut'))
          AND
    (
      $4::text IS NULL
      OR s.sale_number::text ILIKE $4
      OR u.full_name ILIKE $4
    )
    AND
    (
      $5::text IS NULL
      OR s.payment_status = $5
    )

     ORDER BY s.created_at DESC, s.id DESC`,
    [
      filters.cashierId || null,
      filters.startDate || null,
      filters.endDate || null,
      filters.search?.trim() ? `%${filters.search.trim()}%` : null,
      filters.paymentStatus || null
    ]
  )

  return result.rows.map((row) => ({
    id: String(row.id),
    saleNumber: String(row.sale_number),
    cashierId: String(row.cashier_id),
    cashierName: row.cashier_name,
    totalLbp: Number(row.total_lbp),
    originalSubtotalLbp: Number(row.original_subtotal_lbp),
    discountLbp: Number(row.discount_lbp),
    discountNote: row.discount_note,
    exchangeRate: Number(row.exchange_rate),
    paymentMethod: row.payment_method,
    amountUsd: Number(row.amount_usd || 0),
    amountLbp: Number(row.amount_lbp || 0),
    changeLbp: Number(row.change_lbp || 0),
    paymentStatus: row.payment_status,
    createdAt: new Date(row.created_at).toISOString()
  }))
}

// =====================================
// GET COMPLETE SALE DETAILS
// =====================================

export async function getSaleDetails(saleId: string): Promise<SaleDetails | null> {
  const saleResult = await pool.query(
    `SELECT
       s.id,
       s.sale_number,
       s.cashier_id,
       u.full_name AS cashier_name,
       s.total_lbp,
       s.discount_lbp,
       s.discount_note,
       (s.total_lbp + s.discount_lbp) AS original_subtotal_lbp,
       s.exchange_rate,
       s.payment_status,
       s.created_at,
       p.payment_method,
       p.amount_usd,
       p.amount_lbp,
       p.change_lbp
     FROM sales s
     JOIN users u ON u.id = s.cashier_id
     LEFT JOIN payments p ON p.sale_id = s.id
     WHERE s.id = $1
     LIMIT 1`,
    [saleId]
  )

  if (saleResult.rows.length === 0) return null

  const row = saleResult.rows[0]

  const itemsResult = await pool.query(
    `SELECT
       si.id,
       si.product_id,
       si.offer_id,
       si.product_name,
       COALESCE(cl.quantity, si.quantity) AS quantity,
       si.unit_type,
       COALESCE(cl.selling_price_lbp, si.unit_price_lbp) AS unit_price_lbp,
       COALESCE(cl.subtotal_lbp, si.subtotal_lbp) AS subtotal_lbp
     FROM sale_items si
     LEFT JOIN LATERAL (
       SELECT
         quantity,
         selling_price_lbp,
         subtotal_lbp
       FROM sale_offer_correction_lines
       WHERE sale_item_id = si.id
       ORDER BY id DESC
       LIMIT 1
     ) cl ON si.offer_id IS NOT NULL
     WHERE si.sale_id = $1
     ORDER BY si.id ASC`,
    [saleId]
  )

  const offerItemIds = itemsResult.rows
    .filter((item) => item.offer_id !== null)
    .map((item) => String(item.id))

  const componentsByItem = new Map<
    string,
    Map<
      string,
      {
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
      }
    >
  >()

  if (offerItemIds.length > 0) {
    const componentsResult = await pool.query(
      `SELECT
         os.sale_item_id,
         cs.id AS component_snapshot_id,
         cs.product_id,
         cs.product_name,
         cs.unit_type,
         cs.quantity_per_offer,
         cs.total_quantity,
         a.batch_id,
         a.quantity AS allocated_quantity,
         a.unit_cost_lbp
       FROM sale_offer_snapshots os
       JOIN sale_offer_component_snapshots cs
         ON cs.snapshot_id = os.id
       LEFT JOIN sale_offer_component_allocations a
         ON a.component_snapshot_id = cs.id
       WHERE os.sale_item_id = ANY($1::bigint[])
       ORDER BY cs.id, a.id`,
      [offerItemIds]
    )

    for (const component of componentsResult.rows) {
      const saleItemId = String(component.sale_item_id)
      const snapshotId = String(component.component_snapshot_id)

      if (!componentsByItem.has(saleItemId)) {
        componentsByItem.set(saleItemId, new Map())
      }

      const itemComponents = componentsByItem.get(saleItemId)!

      if (!itemComponents.has(snapshotId)) {
        itemComponents.set(snapshotId, {
          snapshotId,
          productId: String(component.product_id),
          productName: component.product_name,
          unitType: component.unit_type,
          quantityPerOffer: Number(component.quantity_per_offer),
          totalQuantity: Number(component.total_quantity),
          allocations: []
        })
      }

      if (component.batch_id !== null) {
        itemComponents.get(snapshotId)!.allocations.push({
          batchId: String(component.batch_id),
          quantity: Number(component.allocated_quantity),
          unitCostLbp: component.unit_cost_lbp === null ? null : Number(component.unit_cost_lbp)
        })
      }
    }
  }

  return {
    sale: {
      id: String(row.id),
      saleNumber: String(row.sale_number),
      cashierId: String(row.cashier_id),
      cashierName: row.cashier_name,
      totalLbp: Number(row.total_lbp),
      originalSubtotalLbp: Number(row.original_subtotal_lbp),
      discountLbp: Number(row.discount_lbp),
      discountNote: row.discount_note,
      exchangeRate: Number(row.exchange_rate),
      paymentMethod: row.payment_method,
      amountUsd: Number(row.amount_usd || 0),
      amountLbp: Number(row.amount_lbp || 0),
      changeLbp: Number(row.change_lbp || 0),
      paymentStatus: row.payment_status,
      createdAt: new Date(row.created_at).toISOString()
    },

    items: itemsResult.rows.map((item) => ({
      id: String(item.id),
      itemType: item.offer_id === null ? ('product' as const) : ('offer' as const),
      productId: item.product_id === null ? null : String(item.product_id),
      offerId: item.offer_id === null ? null : String(item.offer_id),
      name: item.product_name,
      quantity: Number(item.quantity),
      unitType: item.unit_type,
      unitPriceLbp: Number(item.unit_price_lbp),
      subtotalLbp: Number(item.subtotal_lbp),
      components: Array.from(componentsByItem.get(String(item.id))?.values() || [])
    }))
  }
}

// =====================================
// CASHIER SALES PERFORMANCE
// =====================================

export async function getCashierSalesSummary(
  startDate?: string,
  endDate?: string
): Promise<CashierSalesSummary[]> {
  const result = await pool.query(
    `WITH correction_totals AS (
       SELECT
         sale_id,
         SUM(
           CASE
             WHEN currency = 'LBP' AND direction = 'IN'
               THEN amount
             WHEN currency = 'LBP' AND direction = 'OUT'
               THEN -amount
             ELSE 0
           END
         ) AS net_lbp
       FROM cash_movements
       WHERE reason LIKE 'Correction settlement for Sale #%'
       GROUP BY sale_id
     )

     SELECT
       u.id,
       u.full_name,

       COUNT(s.id) FILTER (
         WHERE s.payment_status = 'paid'
       ) AS transaction_count,

       COUNT(s.id) FILTER (
         WHERE s.payment_status = 'refunded'
       ) AS refunded_count,

       COALESCE(SUM(s.total_lbp) FILTER (
         WHERE s.payment_status = 'paid'
       ), 0) AS total_sales_lbp,

       COALESCE(SUM(p.amount_usd) FILTER (
         WHERE s.payment_status = 'paid'
       ), 0) AS amount_usd,

       COALESCE(SUM(
         COALESCE(p.amount_lbp, 0)
         + COALESCE(c.net_lbp, 0)
       ) FILTER (
         WHERE s.payment_status = 'paid'
       ), 0) AS amount_lbp,

       COALESCE(SUM(p.change_lbp) FILTER (
         WHERE s.payment_status = 'paid'
       ), 0) AS change_lbp

     FROM users u

     LEFT JOIN sales s
       ON s.cashier_id = u.id
       AND ($1::date IS NULL OR s.created_at >= $1::date)
       AND ($2::date IS NULL OR s.created_at < ($2::date + INTERVAL '1 day'))

     LEFT JOIN payments p
       ON p.sale_id = s.id

     LEFT JOIN correction_totals c
       ON c.sale_id = s.id

     WHERE u.role = 'cashier'

     GROUP BY u.id, u.full_name
     ORDER BY u.full_name ASC`,
    [startDate || null, endDate || null]
  )

  return result.rows.map((row) => ({
    cashierId: String(row.id),
    cashierName: row.full_name,
    transactionCount: Number(row.transaction_count),
    refundedCount: Number(row.refunded_count),
    totalSalesLbp: Number(row.total_sales_lbp),
    amountUsd: Number(row.amount_usd),
    amountLbp: Number(row.amount_lbp),
    changeLbp: Number(row.change_lbp)
  }))
}

// =====================================
// ADMIN VOID RECEIPT
// =====================================

export async function voidSale(
  adminId: string,
  saleId: string,
  reason?: string
): Promise<{ success: boolean; message: string }> {
  if (!saleId || !/^\d+$/.test(saleId)) {
    return { success: false, message: 'Invalid receipt.' }
  }

  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    // Verify Admin account.
    const adminResult = await client.query(
      `SELECT id
       FROM users
       WHERE id = $1
         AND role = 'admin'
         AND is_active = TRUE`,
      [adminId]
    )

    if (adminResult.rowCount === 0) {
      throw new Error('Only an active Admin can void receipts.')
    }

    // Lock the receipt.
    const saleResult = await client.query(
      `SELECT *
       FROM sales
       WHERE id = $1
       FOR UPDATE`,
      [saleId]
    )

    if (saleResult.rowCount === 0) {
      throw new Error('Receipt not found.')
    }

    const sale = saleResult.rows[0]

    if (['refunded', 'voided'].includes(sale.payment_status)) {
      throw new Error('This receipt is already refunded or voided.')
    }

    if (!['paid', 'unpaid', 'partially_paid'].includes(sale.payment_status)) {
      throw new Error('This receipt has an unsupported payment status.')
    }

    const isCreditSale =
      sale.customer_id !== null && ['unpaid', 'partially_paid'].includes(sale.payment_status)

    // Retrieve original items and payment.
    const itemsResult = await client.query(
      `SELECT *
       FROM sale_items
       WHERE sale_id = $1
       ORDER BY id ASC`,
      [saleId]
    )

    // Retrieve the latest effective commercial correction for each offer.
    const effectiveOfferLinesResult = await client.query(
      `SELECT DISTINCT ON (cl.sale_item_id)
         cl.sale_item_id,
         cl.quantity,
         cl.selling_price_lbp,
         cl.subtotal_lbp
       FROM sale_offer_correction_lines cl
       JOIN sale_audit_logs al
         ON al.id = cl.sale_audit_log_id
       WHERE al.sale_id = $1
         AND al.action_type = 'correction'
       ORDER BY cl.sale_item_id, cl.id DESC`,
      [saleId]
    )

    const effectiveOfferQuantities = new Map<string, number>(
      effectiveOfferLinesResult.rows.map((line) => [
        String(line.sale_item_id),
        Number(line.quantity)
      ])
    )

    const paymentResult = await client.query(
      `SELECT *
       FROM payments
       WHERE sale_id = $1`,
      [saleId]
    )

    // Retrieve all cash movements for this receipt.
    const movementsResult = await client.query(
      `SELECT *
       FROM cash_movements
       WHERE sale_id = $1
         AND reason NOT LIKE 'Void reversal for Sale #%'
       ORDER BY id ASC`,
      [saleId]
    )

    // Separate original movements from correction settlements.
    const originalRecordedMovements = movementsResult.rows.filter(
      (movement) => !String(movement.reason || '').startsWith('Correction settlement for Sale #')
    )

    const correctionMovements = movementsResult.rows.filter((movement) =>
      String(movement.reason || '').startsWith('Correction settlement for Sale #')
    )

    // This array will contain every movement that must be reversed.
    const originalMovements = [...originalRecordedMovements]

    // Reconstruct original payments for older ordinary cash receipts.
    if (originalRecordedMovements.length === 0) {
      if (isCreditSale) {
        // An unpaid credit receipt legitimately has no cash movements.
        // A partially paid credit receipt must have recorded cash movements.
        if (sale.payment_status === 'partially_paid') {
          throw new Error(
            'This partially paid credit receipt has no original cash movements. ' +
              'Cannot safely void it until its payment history is reconciled.'
          )
        }
      } else {
        if (paymentResult.rows.length === 0) {
          throw new Error(
            'Original payment information is missing. Cannot safely void this receipt.'
          )
        }

        const payment = paymentResult.rows[0]

        if (Number(payment.amount_usd) > 0) {
          originalMovements.push({
            movement_type: 'sale_payment',
            currency: 'USD',
            direction: 'IN',
            amount: Number(payment.amount_usd)
          })
        }

        if (Number(payment.amount_lbp) > 0) {
          originalMovements.push({
            movement_type: 'sale_payment',
            currency: 'LBP',
            direction: 'IN',
            amount: Number(payment.amount_lbp)
          })
        }

        if (Number(payment.change_lbp) > 0) {
          originalMovements.push({
            movement_type: 'change_returned',
            currency: 'LBP',
            direction: 'OUT',
            amount: Number(payment.change_lbp)
          })
        }

        if (originalMovements.length === 0) {
          throw new Error('No valid original payment movements could be reconstructed.')
        }
      }
    }

    // Include every correction collection and refund.
    originalMovements.push(...correctionMovements)

    // Only require an open drawer when actual cash movements
    // must be reversed. Completely unpaid credit receipts
    // have no cash movements to reverse.
    let drawerId: string | null = null

    if (originalMovements.length > 0) {
      const drawerResult = await client.query(
        `SELECT id, opening_usd, opening_lbp
         FROM cash_drawers
         WHERE status = 'open'
         LIMIT 1
         FOR UPDATE`
      )

      if (drawerResult.rowCount === 0) {
        throw new Error('Open the shared cash drawer before reversing actual payments.')
      }

      drawerId = String(drawerResult.rows[0].id)
      const drawer = drawerResult.rows[0]

      const balanceResult = await client.query(
        `SELECT
           currency,
           SUM(
             CASE
               WHEN direction = 'IN' THEN amount
               ELSE -amount
             END
           ) AS balance
         FROM cash_movements
         WHERE drawer_id = $1
         GROUP BY currency`,
        [drawerId]
      )

      const balances: Record<'USD' | 'LBP', number> = {
        USD: Number(drawer.opening_usd),
        LBP: Number(drawer.opening_lbp)
      }

      for (const row of balanceResult.rows) {
        balances[row.currency as 'USD' | 'LBP'] += Number(row.balance)
      }

      const drawerBalance = await getCombinedDrawerBalance(client, drawerId)

      let requiredNetOutLbp = 0

      for (const movement of originalMovements) {
        const amount = Number(movement.amount)

        const valueLbp = movement.currency === 'USD' ? amount * drawerBalance.exchangeRate : amount

        requiredNetOutLbp += movement.direction === 'IN' ? valueLbp : -valueLbp
      }

      requiredNetOutLbp = roundMoney(requiredNetOutLbp)

      if (requiredNetOutLbp > drawerBalance.totalAvailableLbp) {
        throw new Error(
          'Insufficient combined cash value in the shared drawer to reverse this receipt.'
        )
      }
    }

    // Collect ordinary product FIFO allocations.
    const ordinaryAllocationsResult = await client.query(
      `SELECT
         a.id AS allocation_id,
         si.id AS sale_item_id,
         si.product_id,
         si.product_name,
         a.batch_id,
         a.quantity
       FROM sale_batch_allocations a
       JOIN sale_items si ON si.id = a.sale_item_id
       WHERE si.sale_id = $1
       ORDER BY si.product_id, a.id
       FOR UPDATE OF a`,
      [saleId]
    )

    // Collect offer component snapshots.
    const componentResult = await client.query(
      `SELECT
         cs.id,
         cs.snapshot_id,
         cs.product_id,
         cs.product_name,
       cs.total_quantity,
cs.quantity_per_offer,
os.sale_item_id
       FROM sale_offer_component_snapshots cs
       JOIN sale_offer_snapshots os ON os.id = cs.snapshot_id
       JOIN sale_items si ON si.id = os.sale_item_id
       WHERE si.sale_id = $1
       ORDER BY cs.product_id, cs.id
       FOR UPDATE OF cs`,
      [saleId]
    )

    // Collect the exact FIFO batches consumed by offer components.
    const offerAllocationsResult = await client.query(
      `SELECT
         a.id AS allocation_id,
         a.component_snapshot_id,
         cs.product_id,
         cs.product_name,
         cs.total_quantity,
         a.batch_id,
         a.quantity
       FROM sale_offer_component_allocations a
       JOIN sale_offer_component_snapshots cs
         ON cs.id = a.component_snapshot_id
       JOIN sale_offer_snapshots os
         ON os.id = cs.snapshot_id
       JOIN sale_items si
         ON si.id = os.sale_item_id
       WHERE si.sale_id = $1
       ORDER BY cs.product_id, a.id
       FOR UPDATE OF a`,
      [saleId]
    )

    // Retrieve all FIFO adjustments made by previous offer corrections.
    const offerCorrectionResult = await client.query(
      `SELECT
  c.id,
  c.component_snapshot_id,
  cs.product_id,
  cs.product_name,
  c.batch_id,
  c.quantity_change
FROM sale_offer_correction_allocations c
JOIN sale_offer_component_snapshots cs
  ON cs.id = c.component_snapshot_id
JOIN sale_audit_logs a
  ON a.id = c.sale_audit_log_id
WHERE a.sale_id = $1
  AND a.action_type = 'correction'
ORDER BY c.id
FOR UPDATE OF c`,
      [saleId]
    )

    // Validate that every ordinary product has complete allocations.
    for (const item of itemsResult.rows) {
      if (item.product_id !== null) {
        const allocations = ordinaryAllocationsResult.rows.filter(
          (allocation) => String(allocation.sale_item_id) === String(item.id)
        )

        const allocated = allocations.reduce(
          (sum, allocation) => sum + Number(allocation.quantity),
          0
        )

        if (allocations.length === 0 || Math.abs(allocated - Number(item.quantity)) > 0.000001) {
          throw new Error(
            `Cannot void Sale #${sale.sale_number}: incomplete FIFO allocations for ${item.product_name}.`
          )
        }
      }
    }

    // Validate offer snapshots and calculate net FIFO consumption
    // after applying every recorded offer correction.
    const offerItems = itemsResult.rows.filter((item) => item.offer_id !== null)

    const netOfferAllocations: {
      allocationId: string
      productId: string
      productName: string
      batchId: string
      quantity: number
    }[] = []

    for (const item of offerItems) {
      const snapshotResult = await client.query(
        `SELECT id
         FROM sale_offer_snapshots
         WHERE sale_item_id = $1
         FOR UPDATE`,
        [item.id]
      )

      if (snapshotResult.rowCount !== 1) {
        throw new Error(
          `Cannot void Sale #${sale.sale_number}: offer snapshot is missing for ${item.product_name}.`
        )
      }

      const snapshotId = String(snapshotResult.rows[0].id)

      const components = componentResult.rows.filter(
        (component) => String(component.snapshot_id) === snapshotId
      )

      if (components.length === 0) {
        throw new Error(
          `Cannot void Sale #${sale.sale_number}: offer component history is missing.`
        )
      }

      for (const component of components) {
        const componentId = String(component.id)

        const originalAllocations = offerAllocationsResult.rows.filter(
          (allocation) => String(allocation.component_snapshot_id) === componentId
        )

        const correctionAllocations = offerCorrectionResult.rows.filter(
          (allocation) => String(allocation.component_snapshot_id) === componentId
        )

        if (originalAllocations.length === 0) {
          throw new Error(
            `Cannot void Sale #${sale.sale_number}: original FIFO allocations are missing for ${component.product_name}.`
          )
        }
        const originalAllocatedQuantity = roundQuantity(
          originalAllocations.reduce((sum, allocation) => sum + Number(allocation.quantity), 0)
        )

        if (Math.abs(originalAllocatedQuantity - Number(component.total_quantity)) > 0.000001) {
          throw new Error(
            `Cannot void Sale #${sale.sale_number}: original FIFO allocation history does not match the component snapshot for ${component.product_name}.`
          )
        }

        // Group original allocations by exact FIFO batch.
        const originalByBatch = new Map<string, number>()

        for (const allocation of originalAllocations) {
          const batchId = String(allocation.batch_id)

          originalByBatch.set(
            batchId,
            (originalByBatch.get(batchId) || 0) + Number(allocation.quantity)
          )
        }

        // Group signed correction adjustments by exact FIFO batch.
        const correctionsByBatch = new Map<string, number>()

        for (const allocation of correctionAllocations) {
          const batchId = String(allocation.batch_id)

          correctionsByBatch.set(
            batchId,
            (correctionsByBatch.get(batchId) || 0) + Number(allocation.quantity_change)
          )
        }

        // Include batches consumed by corrections, even if they
        // were not part of the original offer allocation.
        const batchIds = new Set([...originalByBatch.keys(), ...correctionsByBatch.keys()])

        let totalNetConsumption = 0

        for (const batchId of batchIds) {
          const originalQuantity = originalByBatch.get(batchId) || 0
          const correctedQuantity = correctionsByBatch.get(batchId) || 0

          const netQuantity = roundQuantity(originalQuantity - correctedQuantity)

          if (netQuantity < -0.000001) {
            throw new Error(
              `Cannot void Sale #${sale.sale_number}: invalid negative net FIFO consumption for ${component.product_name}, batch ${batchId}.`
            )
          }

          if (netQuantity <= 0.000001) continue

          totalNetConsumption = roundQuantity(totalNetConsumption + netQuantity)

          netOfferAllocations.push({
            allocationId: `offer-net:${componentId}:${batchId}`,
            productId: String(component.product_id),
            productName: component.product_name,
            batchId,
            quantity: netQuantity
          })
        }

        // Verify the net FIFO consumption matches the current
        // commercial offer quantity and its original component recipe.
        const effectiveOfferQuantity =
          effectiveOfferQuantities.get(String(item.id)) ?? Number(item.quantity)

        const expectedQuantity = roundQuantity(
          effectiveOfferQuantity * Number(component.quantity_per_offer)
        )

        if (Math.abs(totalNetConsumption - expectedQuantity) > 0.000001) {
          throw new Error(
            `Cannot void Sale #${sale.sale_number}: net FIFO quantity does not match the current offer quantity for ${component.product_name}.`
          )
        }
      }
    }

    // Combine ordinary product allocations with net offer allocations.
    const restorationAllocations = [
      ...ordinaryAllocationsResult.rows.map((allocation) => ({
        allocationId: String(allocation.allocation_id),
        productId: String(allocation.product_id),
        productName: allocation.product_name,
        batchId: String(allocation.batch_id),
        quantity: Number(allocation.quantity)
      })),
      ...netOfferAllocations
    ]
    // Aggregate restoration quantities by product.
    const restorationByProduct = new Map<string, typeof restorationAllocations>()

    for (const allocation of restorationAllocations) {
      const existing = restorationByProduct.get(allocation.productId) || []
      existing.push(allocation)
      restorationByProduct.set(allocation.productId, existing)
    }

    const productIds = [...restorationByProduct.keys()].sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true })
    )

    // Lock affected products in a stable order.
    const lockedProductsResult = await client.query(
      `SELECT id, stock_quantity
       FROM products
       WHERE id = ANY($1::bigint[])
       ORDER BY id
       FOR UPDATE`,
      [productIds]
    )

    if (lockedProductsResult.rowCount !== productIds.length) {
      throw new Error('One or more products no longer exist.')
    }

    const productStocks = new Map(
      lockedProductsResult.rows.map((product) => [
        String(product.id),
        Number(product.stock_quantity)
      ])
    )

    // Restore all original batches, then update each product once.
    for (const productId of productIds) {
      const allocations = restorationByProduct.get(productId)!

      const quantity = roundQuantity(
        allocations.reduce((sum, allocation) => sum + allocation.quantity, 0)
      )

      const productBefore = productStocks.get(productId)!

      let productAfter = productBefore

      const restoredRecords: {
        allocation: (typeof restorationAllocations)[number]
        previousQuantity: number
        resultingQuantity: number
        unitCostLbp: number | null
      }[] = []

      // Restore each exact original FIFO batch.
      for (const allocation of allocations) {
        const restored = await client.query(
          `UPDATE product_batches
           SET remaining_quantity = remaining_quantity + $1
           WHERE id = $2
             AND product_id = $3
           RETURNING remaining_quantity, unit_cost_lbp`,
          [allocation.quantity, allocation.batchId, productId]
        )

        if (restored.rowCount !== 1) {
          throw new Error(
            `Cannot restore FIFO batch ${allocation.batchId} for ${allocation.productName}.`
          )
        }

        const resultingQuantity = Number(restored.rows[0].remaining_quantity)

        restoredRecords.push({
          allocation,
          previousQuantity: roundQuantity(resultingQuantity - allocation.quantity),
          resultingQuantity,
          unitCostLbp:
            restored.rows[0].unit_cost_lbp === null ? null : Number(restored.rows[0].unit_cost_lbp)
        })
      }

      productAfter = roundQuantity(productBefore + quantity)

      await client.query(
        `UPDATE products
         SET stock_quantity = $1,
             updated_at = NOW()
         WHERE id = $2`,
        [productAfter, productId]
      )

      productStocks.set(productId, productAfter)

      // Record one stock movement per affected product.
      const movementResult = await client.query(
        `INSERT INTO stock_movements (
           product_id,
           user_id,
           movement_type,
           quantity_change,
           quantity_before,
           quantity_after,
           reason
         )
         VALUES ($1, $2, 'addition', $3, $4, $5, $6)
         RETURNING id`,
        [
          productId,
          adminId,
          quantity,
          productBefore,
          productAfter,
          `Voided Sale #${sale.sale_number}`
        ]
      )

      const voidMovementId = String(movementResult.rows[0].id)

      // Preserve the exact restored batch history.
      for (const record of restoredRecords) {
        const additionResult = await client.query(
          `INSERT INTO stock_movement_batch_additions (
             stock_movement_id,
             batch_id,
             quantity,
             unit_cost_lbp
           )
           VALUES ($1, $2, $3, $4)
           RETURNING id`,
          [
            voidMovementId,
            record.allocation.batchId,
            record.allocation.quantity,
            record.unitCostLbp
          ]
        )

        const additionId = String(additionResult.rows[0].id)

        await client.query(
          `INSERT INTO product_batch_movements (
             batch_id,
             movement_type,
             quantity_change,
             previous_quantity,
             resulting_quantity,
             source_type,
             source_id,
             idempotency_key,
             stock_movement_id,
             sale_id,
             reason,
             created_by
           )
           VALUES (
             $1, 'voided_sale', $2, $3, $4,
             'voided_sale_batch_addition',
             $5, $6, $7, $8, $9, $10
           )`,
          [
            record.allocation.batchId,
            record.allocation.quantity,
            record.previousQuantity,
            record.resultingQuantity,
            additionId,
            `voided_sale_batch_addition:${additionId}`,
            voidMovementId,
            String(sale.id),
            `Voided Sale #${sale.sale_number}`,
            adminId
          ]
        )
      }
    }

    // Verify FIFO consistency after restoring all receipt items.
    const consistencyResult = await client.query(
      `SELECT
         p.id,
         p.name,
         p.stock_quantity,
         COALESCE(SUM(pb.remaining_quantity), 0) AS fifo_remaining
       FROM products p
       LEFT JOIN product_batches pb
         ON pb.product_id = p.id
       WHERE p.id = ANY($1::bigint[])
       GROUP BY p.id, p.name, p.stock_quantity
       HAVING ABS(
         p.stock_quantity -
         COALESCE(SUM(pb.remaining_quantity), 0)
       ) > 0.001`,
      [productIds]
    )

    if (consistencyResult.rowCount !== 0) {
      throw new Error(
        'FIFO stock consistency check failed after receipt restoration. ' +
          'The receipt void has been cancelled.'
      )
    }

    // Reverse actual cash movements only.
    // Unpaid credit receipts have no cash to reverse.
    if (drawerId !== null) {
      for (const movement of originalMovements) {
        const reverseDirection = movement.direction === 'IN' ? 'OUT' : 'IN'

        await client.query(
          `INSERT INTO cash_movements (
            drawer_id,
            user_id,
            sale_id,
            movement_type,
            currency,
            direction,
            amount,
            reason
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            drawerId,
            adminId,
            saleId,
            movement.movement_type,
            movement.currency,
            reverseDirection,
            movement.amount,
            `Void reversal for Sale #${sale.sale_number}`
          ]
        )
      }
    }

    // Preserve original receipt and payment information.
    const oldData = {
      sale,
      items: itemsResult.rows,
      payments: paymentResult.rows,
      originalCashMovements: originalMovements
    }

    // Mark the receipt as voided.
    await client.query(
      `UPDATE sales
       SET payment_status = 'voided'
       WHERE id = $1`,
      [saleId]
    )

    // Record the Admin action permanently.
    await client.query(
      `INSERT INTO sale_audit_logs (
        sale_id,
        admin_id,
        action_type,
        reason,
        old_data,
        new_data
      )
      VALUES ($1, $2, 'void', $3, $4::jsonb, $5::jsonb)`,
      [
        saleId,
        adminId,
        reason?.trim() || 'Voided by Admin',
        JSON.stringify(oldData),
        JSON.stringify({ paymentStatus: 'voided' })
      ]
    )

    await client.query('COMMIT')

    return {
      success: true,
      message: `Receipt #${sale.sale_number} voided successfully. Inventory and cash movements reversed.`
    }
  } catch (error) {
    await client.query('ROLLBACK')

    console.error('Void receipt error:', error)

    return {
      success: false,
      message: error instanceof Error ? error.message : 'Could not void receipt.'
    }
  } finally {
    client.release()
  }
}

// =====================================
// ADMIN CORRECT RECEIPT
// =====================================

export async function correctSale(
  adminId: string,
  saleId: string,
  data: CorrectSaleInput
): Promise<{ success: boolean; message: string }> {
  if (!saleId || !/^\d+$/.test(saleId)) {
    return { success: false, message: 'Invalid receipt.' }
  }

  if (!Array.isArray(data.items) || data.items.length === 0) {
    return { success: false, message: 'A receipt must contain at least one product.' }
  }

  // Separate ordinary products and existing offer lines.
  const productItems = data.items.filter(
    (item): item is Extract<CorrectSaleItemInput, { itemType: 'product' }> =>
      item.itemType === 'product'
  )

  const offerItems = data.items.filter(
    (item): item is Extract<CorrectSaleItemInput, { itemType: 'offer' }> =>
      item.itemType === 'offer'
  )

  const seenProducts = new Set<string>()
  const seenOfferSaleItems = new Set<string>()

  // Validate ordinary products.
  for (const item of productItems) {
    if (
      !item.productId ||
      !/^\d+$/.test(item.productId) ||
      !Number.isFinite(item.quantity) ||
      item.quantity <= 0 ||
      !Number.isFinite(item.unitPriceLbp) ||
      item.unitPriceLbp < 0
    ) {
      return {
        success: false,
        message: 'Invalid product, quantity or price.'
      }
    }

    if (seenProducts.has(item.productId)) {
      return {
        success: false,
        message: 'Each product must appear only once in the correction.'
      }
    }

    seenProducts.add(item.productId)
  }

  // Validate existing offer correction requests.
  for (const item of offerItems) {
    if (
      !item.saleItemId ||
      !/^\d+$/.test(item.saleItemId) ||
      !item.offerId ||
      !/^\d+$/.test(item.offerId) ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 0 ||
      !Number.isFinite(item.unitPriceLbp) ||
      item.unitPriceLbp < 0
    ) {
      return {
        success: false,
        message: 'Invalid offer, receipt line, quantity or price.'
      }
    }

    if (seenOfferSaleItems.has(item.saleItemId)) {
      return {
        success: false,
        message: 'Each original offer line must appear only once.'
      }
    }

    seenOfferSaleItems.add(item.saleItemId)
  }

  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    // Verify Admin.
    const adminResult = await client.query(
      `SELECT id
       FROM users
       WHERE id = $1
         AND role = 'admin'
         AND is_active = TRUE`,
      [adminId]
    )

    if (adminResult.rowCount === 0) {
      throw new Error('Only an active Admin can correct receipts.')
    }

    // Lock original receipt.
    const saleResult = await client.query(
      `SELECT *
       FROM sales
       WHERE id = $1
       FOR UPDATE`,
      [saleId]
    )

    if (saleResult.rowCount === 0) {
      throw new Error('Receipt not found.')
    }

    const sale = saleResult.rows[0]

    if (['voided', 'refunded'].includes(sale.payment_status)) {
      throw new Error('Voided or refunded receipts cannot be corrected.')
    }

    if (!['paid', 'unpaid', 'partially_paid'].includes(sale.payment_status)) {
      throw new Error('Unsupported receipt payment status.')
    }

    // Retrieve original products.
    const oldItemsResult = await client.query(
      `SELECT *
       FROM sale_items
       WHERE sale_id = $1
       ORDER BY id ASC`,
      [saleId]
    )

    const paymentResult = await client.query(
      `SELECT *
       FROM payments
       WHERE sale_id = $1`,
      [saleId]
    )

    const debtPaymentsResult = await client.query(
      `SELECT *
       FROM customer_debt_payments
       WHERE sale_id = $1
       ORDER BY id ASC`,
      [saleId]
    )
    const isCreditSale =
      sale.customer_id !== null &&
      (['unpaid', 'partially_paid'].includes(sale.payment_status) ||
        debtPaymentsResult.rows.length > 0)

    if (isCreditSale) {
      if (paymentResult.rows.length > 0) {
        throw new Error('Unexpected ordinary payment record found on a customer credit receipt.')
      }
    } else if (paymentResult.rows.length === 0) {
      throw new Error('Original payment information is missing.')
    }

    const totalCreditPaidLbp = debtPaymentsResult.rows.reduce(
      (sum, payment) => sum + Number(payment.total_lbp_equivalent),
      0
    )

    const oldItems = oldItemsResult.rows

    // Retrieve immutable original offer snapshots.
    const offerSnapshotsResult = await client.query(
      `SELECT
         os.id AS snapshot_id,
         os.sale_item_id,
         os.offer_id,
         os.offer_name,
         os.offer_quantity,
         os.selling_price_lbp,
         os.subtotal_lbp
       FROM sale_offer_snapshots os
       JOIN sale_items si ON si.id = os.sale_item_id
       WHERE si.sale_id = $1
       ORDER BY os.id
       FOR UPDATE OF os`,
      [saleId]
    )

    // Verify every requested offer belongs to this exact receipt line.
    for (const requestedOffer of offerItems) {
      const originalItem = oldItems.find((item) => String(item.id) === requestedOffer.saleItemId)

      const originalSnapshot = offerSnapshotsResult.rows.find(
        (snapshot) => String(snapshot.sale_item_id) === requestedOffer.saleItemId
      )

      if (
        !originalItem ||
        originalItem.offer_id === null ||
        String(originalItem.offer_id) !== requestedOffer.offerId ||
        !originalSnapshot ||
        String(originalSnapshot.offer_id) !== requestedOffer.offerId
      ) {
        throw new Error('The requested offer does not belong to this original receipt line.')
      }
    }

    // Retrieve original component recipes.
    const offerComponentsResult = await client.query(
      `SELECT
         cs.id AS component_snapshot_id,
         cs.snapshot_id,
         cs.product_id,
         cs.product_name,
         cs.unit_type,
         cs.quantity_per_offer,
         cs.total_quantity
       FROM sale_offer_component_snapshots cs
       JOIN sale_offer_snapshots os ON os.id = cs.snapshot_id
       JOIN sale_items si ON si.id = os.sale_item_id
       WHERE si.sale_id = $1
       ORDER BY cs.id
       FOR UPDATE OF cs`,
      [saleId]
    )

    // Retrieve original component FIFO allocations.
    const offerFifoResult = await client.query(
      `SELECT
         a.id,
         a.component_snapshot_id,
         a.batch_id,
         a.quantity,
         a.unit_cost_lbp
       FROM sale_offer_component_allocations a
       JOIN sale_offer_component_snapshots cs
         ON cs.id = a.component_snapshot_id
       JOIN sale_offer_snapshots os ON os.id = cs.snapshot_id
       JOIN sale_items si ON si.id = os.sale_item_id
       WHERE si.sale_id = $1
       ORDER BY a.id
       FOR UPDATE OF a`,
      [saleId]
    )

    // Retrieve the latest effective correction for each offer line.
    const previousOfferCorrectionsResult = await client.query(
      `SELECT DISTINCT ON (cl.sale_item_id)
         cl.sale_item_id,
         cl.quantity,
         cl.selling_price_lbp,
         cl.subtotal_lbp
       FROM sale_offer_correction_lines cl
       JOIN sale_audit_logs al ON al.id = cl.sale_audit_log_id
       WHERE al.sale_id = $1
         AND al.action_type = 'correction'
       ORDER BY cl.sale_item_id, cl.id DESC`,
      [saleId]
    )

    // Retrieve all previous offer FIFO adjustments.
    const previousOfferAllocationsResult = await client.query(
      `SELECT
         ca.id,
         ca.component_snapshot_id,
         ca.batch_id,
         ca.quantity_change,
         ca.unit_cost_lbp
       FROM sale_offer_correction_allocations ca
       JOIN sale_audit_logs al ON al.id = ca.sale_audit_log_id
       WHERE al.sale_id = $1
        AND al.action_type = 'correction'
      ORDER BY ca.id
      FOR UPDATE OF ca`,
      [saleId]
    )

    // Retrieve FIFO batch receipt dates for accurate reverse restoration.
    const offerBatchDatesResult = await client.query(
      `SELECT DISTINCT
         pb.id AS batch_id,
         pb.received_at
       FROM product_batches pb
       WHERE pb.id = ANY($1::bigint[])`,
      [
        [
          ...offerFifoResult.rows.map((row) => String(row.batch_id)),
          ...previousOfferAllocationsResult.rows.map((row) => String(row.batch_id))
        ]
      ]
    )

    // Preserve original FIFO allocations before receipt correction.

    const oldAllocationsResult = await client.query(
      `SELECT
     a.id,
     a.sale_item_id,
     si.product_id,
     a.batch_id,
     a.quantity,
     a.unit_cost_lbp,
     b.received_at
   FROM sale_batch_allocations a
   JOIN sale_items si ON si.id = a.sale_item_id
   JOIN product_batches b ON b.id = a.batch_id
   WHERE si.sale_id = $1
   ORDER BY
     si.product_id ASC,
     b.received_at ASC,
     b.id ASC,
     a.id ASC
   FOR UPDATE OF a, b`,
      [saleId]
    )

    const oldAllocations = oldAllocationsResult.rows

    // Verify that every original sale item has complete FIFO allocations.
    for (const item of oldItems) {
      if (item.product_id === null) {
        continue
      }
      const itemAllocations = oldAllocations.filter(
        (allocation) => String(allocation.sale_item_id) === String(item.id)
      )

      const allocatedQuantity = itemAllocations.reduce(
        (sum, allocation) => sum + Number(allocation.quantity),
        0
      )

      if (
        itemAllocations.length === 0 ||
        Math.abs(allocatedQuantity - Number(item.quantity)) > 0.000001
      ) {
        throw new Error(
          `Cannot correct Sale #${sale.sale_number}: ` +
            `FIFO allocations are missing or incomplete for ${item.product_name}.`
        )
      }
    }

    // Verify every original offer has a complete immutable snapshot.

    const originalOfferItems = oldItems.filter((item) => item.offer_id !== null)

    // Every original offer line must be explicitly included
    // in the correction request, including removed offers.
    const originalOfferSaleItemIds = new Set(originalOfferItems.map((item) => String(item.id)))

    if (
      originalOfferSaleItemIds.size !== seenOfferSaleItems.size ||
      [...originalOfferSaleItemIds].some((id) => !seenOfferSaleItems.has(id))
    ) {
      throw new Error('Every original offer line must be included in the correction.')
    }

    for (const item of originalOfferItems) {
      const snapshots = offerSnapshotsResult.rows.filter(
        (snapshot) => String(snapshot.sale_item_id) === String(item.id)
      )

      if (snapshots.length !== 1) {
        throw new Error(
          `Cannot correct Sale #${sale.sale_number}: offer snapshot is missing for ${item.product_name}.`
        )
      }

      const components = offerComponentsResult.rows.filter(
        (component) => String(component.snapshot_id) === String(snapshots[0].snapshot_id)
      )

      if (components.length === 0) {
        throw new Error(
          `Cannot correct Sale #${sale.sale_number}: offer component history is missing.`
        )
      }

      for (const component of components) {
        const allocations = offerFifoResult.rows.filter(
          (allocation) =>
            String(allocation.component_snapshot_id) === String(component.component_snapshot_id)
        )

        const allocatedQuantity = allocations.reduce(
          (sum, allocation) => sum + Number(allocation.quantity),
          0
        )

        if (
          allocations.length === 0 ||
          Math.abs(allocatedQuantity - Number(component.total_quantity)) > 0.000001
        ) {
          throw new Error(
            `Cannot correct Sale #${sale.sale_number}: incomplete original FIFO allocations for ${component.product_name}.`
          )
        }
      }
    }

    // Calculate the latest effective commercial state of each
    // original offer line without modifying its immutable snapshot.
    const effectiveOfferStateBySaleItem = new Map<
      string,
      {
        quantity: number
        sellingPriceLbp: number
        subtotalLbp: number
      }
    >()

    for (const snapshot of offerSnapshotsResult.rows) {
      const saleItemId = String(snapshot.sale_item_id)

      const latestCorrection = previousOfferCorrectionsResult.rows.find(
        (correction) => String(correction.sale_item_id) === saleItemId
      )

      effectiveOfferStateBySaleItem.set(saleItemId, {
        quantity: Number(latestCorrection?.quantity ?? snapshot.offer_quantity),
        sellingPriceLbp: Number(latestCorrection?.selling_price_lbp ?? snapshot.selling_price_lbp),
        subtotalLbp: Number(latestCorrection?.subtotal_lbp ?? snapshot.subtotal_lbp)
      })
    }

    // Prepare corrected versions of existing offer lines.
    const correctedOfferLines = offerItems.map((item) => {
      const snapshot = offerSnapshotsResult.rows.find(
        (snapshot) => String(snapshot.sale_item_id) === item.saleItemId
      )

      if (!snapshot || String(snapshot.offer_id) !== item.offerId) {
        throw new Error('Original offer snapshot does not match the requested correction.')
      }

      const components = offerComponentsResult.rows.filter(
        (component) => String(component.snapshot_id) === String(snapshot.snapshot_id)
      )

      const subtotal = roundMoney(item.quantity * item.unitPriceLbp)

      return {
        saleItemId: item.saleItemId,
        offerId: item.offerId,
        name: snapshot.offer_name,
        quantity: item.quantity,
        unitPriceLbp: roundMoney(item.unitPriceLbp),
        subtotalLbp: subtotal,
        components: components.map((component) => ({
          componentSnapshotId: String(component.component_snapshot_id),
          productId: String(component.product_id),
          productName: component.product_name,
          unitType: component.unit_type as 'piece' | 'kg',
          quantityPerOffer: Number(component.quantity_per_offer),
          correctedTotalQuantity: roundQuantity(
            item.quantity * Number(component.quantity_per_offer)
          )
        }))
      }
    })

    const oldData = {
      sale,
      items: oldItems,
      effectiveOfferState: Array.from(effectiveOfferStateBySaleItem.entries()),
      // Ordinary product FIFO history.
      fifoAllocations: oldAllocations,

      // Immutable original offer history.
      offerSnapshots: offerSnapshotsResult.rows,
      offerComponents: offerComponentsResult.rows,
      offerFifoAllocations: offerFifoResult.rows,

      // Previous offer corrections.
      previousOfferCorrections: previousOfferCorrectionsResult.rows,
      previousOfferAllocations: previousOfferAllocationsResult.rows,

      payments: paymentResult.rows,
      customerDebtPayments: debtPaymentsResult.rows,
      totalCreditPaidLbp: roundMoney(totalCreditPaidLbp)
    }

    // Combine original ordinary product quantities only.
    // Offer component quantities are handled separately.
    const oldQuantities = new Map<string, number>()

    for (const item of oldItems) {
      if (item.product_id === null) continue

      const id = String(item.product_id)

      oldQuantities.set(id, (oldQuantities.get(id) || 0) + Number(item.quantity))
    }

    // Preserve every actual FIFO batch movement caused by this correction.
    const correctionBatchMovements: {
      productId: string
      batchId: string
      quantityChange: number
      previousQuantity: number
      resultingQuantity: number
    }[] = []

    // Calculate the net inventory restoration required
    // by each corrected offer component.
    const offerQuantityChangesByProduct = new Map<string, number>()

    for (const offer of correctedOfferLines) {
      const currentState = effectiveOfferStateBySaleItem.get(offer.saleItemId)

      if (!currentState) {
        throw new Error(`Current offer state is missing for receipt line ${offer.saleItemId}.`)
      }

      const originalComponents = offerComponentsResult.rows.filter((component) =>
        offer.components.some(
          (corrected) => corrected.componentSnapshotId === String(component.component_snapshot_id)
        )
      )

      for (const component of originalComponents) {
        const productId = String(component.product_id)

        const previousQuantity = roundQuantity(
          currentState.quantity * Number(component.quantity_per_offer)
        )

        const correctedQuantity = roundQuantity(
          offer.quantity * Number(component.quantity_per_offer)
        )

        const restoration = roundQuantity(previousQuantity - correctedQuantity)

        offerQuantityChangesByProduct.set(
          productId,
          roundQuantity((offerQuantityChangesByProduct.get(productId) || 0) + restoration)
        )
      }
    }

    // Lock all affected products in consistent order.
    const productIds = [
      ...new Set([
        ...oldQuantities.keys(),
        ...productItems.map((item) => item.productId),
        ...offerQuantityChangesByProduct.keys()
      ])
    ].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))

    const productsResult = await client.query(
      `SELECT
        id,
        name,
        unit_type,
        purchase_price_lbp,
        stock_quantity,
        is_active
      FROM products
       WHERE id = ANY($1::bigint[])
       ORDER BY id
       FOR UPDATE`,
      [productIds]
    )

    type LockedSaleProduct = {
      id: string | number
      name: string
      unit_type: 'piece' | 'kg'
      selling_price_lbp: string | number
      stock_quantity: string | number
      is_active: boolean
    }
    const products = new Map<string, LockedSaleProduct>(
      (productsResult.rows as LockedSaleProduct[]).map((product) => [String(product.id), product])
    )

    if (products.size !== productIds.length) {
      throw new Error('One or more products no longer exist.')
    }

    // Prepare corrected items and calculate new total.
    let newTotalLbp = 0

    const correctedItems: {
      productId: string
      name: string
      quantity: number
      unitType: 'piece' | 'kg'
      unitPrice: number
      unitCostLbp: number | null
      allocations: {
        batchId: string
        quantity: number
        unitCostLbp: number | null
      }[]
      subtotal: number
    }[] = productItems.map((item) => {
      const product = products.get(item.productId)!

      if (!product.is_active) {
        throw new Error(`${product.name} is inactive.`)
      }

      if (product.unit_type === 'piece' && !Number.isInteger(item.quantity)) {
        throw new Error(`${product.name}: piece quantities must be whole numbers.`)
      }

      const unitPrice = roundMoney(item.unitPriceLbp)
      const subtotal = roundMoney(item.quantity * unitPrice)

      newTotalLbp = roundMoney(newTotalLbp + subtotal)

      // FIFO cost will be calculated after restoring the original allocations.
      const unitCostLbp: number | null = null

      const allocations: {
        batchId: string
        quantity: number
        unitCostLbp: number | null
      }[] = []
      return {
        productId: item.productId,
        name: product.name,
        quantity: item.quantity,
        unitType: product.unit_type,
        unitPrice,
        unitCostLbp,
        allocations,
        subtotal
      }
    })

    // Include corrected virtual offer subtotals.
    for (const offer of correctedOfferLines) {
      newTotalLbp = roundMoney(newTotalLbp + offer.subtotalLbp)
    }

    if (newTotalLbp <= 0) {
      throw new Error('Corrected receipt total must be greater than zero.')
    }

    // Calculate the difference using the original receipt total.
    // Preserve the discount when correcting sale items.
    const oldTotalLbp = Number(sale.total_lbp)
    const existingDiscountLbp = roundMoney(Number(sale.discount_lbp || 0))

    if (existingDiscountLbp >= newTotalLbp) {
      throw new Error('The existing discount exceeds the corrected subtotal.')
    }

    const correctedSubtotalLbp = newTotalLbp

    const correctedFinalTotalLbp = roundMoney(correctedSubtotalLbp - existingDiscountLbp)

    const differenceLbp = roundMoney(correctedFinalTotalLbp - oldTotalLbp)

    // Credit receipt corrections must preserve all money already received.
    if (isCreditSale && correctedFinalTotalLbp < totalCreditPaidLbp) {
      throw new Error(
        `Corrected total cannot be lower than the amount already paid: ${totalCreditPaidLbp.toLocaleString('en-US')} LBP.`
      )
    }

    // Cash sales settle corrections through the shared drawer.
    // Customer credit sales adjust outstanding debt instead.
    let drawerId: string | null = null

    if (!isCreditSale && differenceLbp !== 0) {
      const drawerResult = await client.query(
        `SELECT id
         FROM cash_drawers
         WHERE status = 'open'
         LIMIT 1
         FOR UPDATE`
      )

      if (drawerResult.rowCount === 0) {
        throw new Error('Open the shared cash drawer before settling a cash receipt correction.')
      }

      drawerId = String(drawerResult.rows[0].id)

      // Check available value if the cash customer must receive a refund.
      if (differenceLbp < 0) {
        const drawerBalance = await getCombinedDrawerBalance(client, drawerId)

        const refundValueLbp = Math.abs(differenceLbp)

        if (refundValueLbp > drawerBalance.totalAvailableLbp) {
          throw new Error('Insufficient combined cash value in the shared drawer for this refund.')
        }
      }
    }

    // Validate KG and piece quantity precision before FIFO processing.
    for (const item of correctedItems) {
      if (Math.abs(item.quantity * 1000 - Math.round(item.quantity * 1000)) > 0.000001) {
        throw new Error(`Quantity for ${item.name} cannot have more than three decimal places.`)
      }
    }

    // 1. Preserve original FIFO allocations.
    // When reducing quantity, restore the reduction to the
    // oldest originally allocated batches first.

    type PreservedAllocation = {
      batchId: string
      quantity: number
      unitCostLbp: number | null
    }

    const preservedByProduct = new Map<string, PreservedAllocation[]>()

    const allocationsByProduct = new Map<string, typeof oldAllocations>()

    for (const allocation of oldAllocations) {
      const productId = String(allocation.product_id)

      const existing = allocationsByProduct.get(productId) || []
      existing.push(allocation)
      allocationsByProduct.set(productId, existing)
    }

    for (const [productId, oldQuantity] of oldQuantities) {
      const correctedItem = correctedItems.find((item) => item.productId === productId)

      const newQuantity = correctedItem?.quantity || 0

      // Only the reduction is restored.
      let quantityToRestore = Math.max(0, roundQuantity(oldQuantity - newQuantity))

      const originalAllocations = allocationsByProduct.get(productId) || []
      const preserved: PreservedAllocation[] = []

      // Allocations are already ordered oldest batch first.
      for (const allocation of originalAllocations) {
        const allocatedQuantity = Number(allocation.quantity)

        const restoreQuantity = Math.min(allocatedQuantity, quantityToRestore)

        const retainedQuantity = roundQuantity(allocatedQuantity - restoreQuantity)

        // Restore only the removed quantity and capture the exact batch balance.
        if (restoreQuantity > 0) {
          const restored = await client.query(
            `UPDATE product_batches
             SET remaining_quantity = remaining_quantity + $1
             WHERE id = $2
               AND product_id = $3
             RETURNING remaining_quantity`,
            [restoreQuantity, allocation.batch_id, productId]
          )

          if (restored.rowCount !== 1) {
            throw new Error(`Could not restore original FIFO batch ${allocation.batch_id}.`)
          }

          const resultingQuantity = Number(restored.rows[0].remaining_quantity)

          correctionBatchMovements.push({
            productId,
            batchId: String(allocation.batch_id),
            quantityChange: restoreQuantity,
            previousQuantity: roundQuantity(resultingQuantity - restoreQuantity),
            resultingQuantity
          })

          quantityToRestore = roundQuantity(quantityToRestore - restoreQuantity)
        }

        // Keep the remaining original allocation unchanged.
        if (retainedQuantity > 0) {
          preserved.push({
            batchId: String(allocation.batch_id),
            quantity: retainedQuantity,
            unitCostLbp: allocation.unit_cost_lbp == null ? null : Number(allocation.unit_cost_lbp)
          })
        }
      }

      if (quantityToRestore > 0.000001) {
        throw new Error(`Could not preserve FIFO allocations for ${productId}.`)
      }

      preservedByProduct.set(productId, preserved)
    }

    // 2. Preserve existing allocations and allocate only
    // additional quantities through FIFO.

    for (const item of correctedItems) {
      const oldQuantity = oldQuantities.get(item.productId) || 0

      const preserved = preservedByProduct.get(item.productId) || []

      item.allocations.push(...preserved)

      let quantityToAllocate = roundQuantity(Math.max(0, item.quantity - oldQuantity))

      let totalCostLbp = 0
      let hasUnknownCost = false

      // Include the original preserved FIFO costs.
      for (const allocation of preserved) {
        if (allocation.unitCostLbp === null) {
          hasUnknownCost = true
        } else {
          totalCostLbp += allocation.quantity * allocation.unitCostLbp
        }
      }

      // Only an increase requires new FIFO allocation.
      if (quantityToAllocate > 0.000001) {
        const batchResult = await client.query(
          `SELECT
             id,
             remaining_quantity,
             unit_cost_lbp
           FROM product_batches
           WHERE product_id = $1
             AND remaining_quantity > 0
           ORDER BY received_at ASC, id ASC
           FOR UPDATE`,
          [item.productId]
        )

        for (const batch of batchResult.rows) {
          if (quantityToAllocate <= 0.000001) break

          const available = Number(batch.remaining_quantity)

          const allocated = Math.min(available, quantityToAllocate)

          const previousQuantity = available
          const resultingQuantity = roundQuantity(available - allocated)

          const batchCost = batch.unit_cost_lbp === null ? null : Number(batch.unit_cost_lbp)

          if (batchCost !== null && (!Number.isFinite(batchCost) || batchCost < 0)) {
            throw new Error(`Invalid FIFO batch cost for ${item.name}.`)
          }

          // Preserve the additional FIFO allocation in the corrected receipt.
          item.allocations.push({
            batchId: String(batch.id),
            quantity: allocated,
            unitCostLbp: batchCost
          })

          correctionBatchMovements.push({
            productId: item.productId,
            batchId: String(batch.id),
            quantityChange: -allocated,
            previousQuantity,
            resultingQuantity
          })

          if (batchCost === null) {
            hasUnknownCost = true
          } else {
            totalCostLbp += allocated * batchCost
          }

          const deduction = await client.query(
            `UPDATE product_batches
             SET remaining_quantity = remaining_quantity - $1
             WHERE id = $2
               AND remaining_quantity >= $1
             RETURNING remaining_quantity`,
            [allocated, batch.id]
          )

          if (deduction.rowCount !== 1) {
            throw new Error(`Could not allocate FIFO stock for ${item.name}.`)
          }

          const actualResultingQuantity = Number(deduction.rows[0].remaining_quantity)

          correctionBatchMovements[correctionBatchMovements.length - 1].resultingQuantity =
            actualResultingQuantity

          quantityToAllocate = roundQuantity(quantityToAllocate - allocated)
        }
      }

      if (quantityToAllocate > 0.000001) {
        throw new Error(
          `${item.name}: insufficient FIFO stock for the corrected receipt. ` +
            `Missing quantity: ${quantityToAllocate}.`
        )
      }

      // Recalculate historical weighted average cost.
      item.unitCostLbp = hasUnknownCost ? null : roundMoney(totalCostLbp / item.quantity)

      // Ensure corrected receipt quantity matches its FIFO allocations.
      const allocatedTotal = roundQuantity(
        item.allocations.reduce((sum, allocation) => sum + allocation.quantity, 0)
      )

      if (Math.abs(allocatedTotal - item.quantity) > 0.000001) {
        throw new Error(
          `FIFO allocation mismatch for ${item.name}: ` +
            `receipt quantity ${item.quantity}, allocated quantity ${allocatedTotal}. ` +
            'Receipt correction has been cancelled.'
        )
      }
    }

    // Track pending immutable offer FIFO correction records.
    const pendingOfferFifoCorrections: {
      componentSnapshotId: string
      productId: string
      batchId: string
      quantityChange: number
      unitCostLbp: number | null
      previousQuantity: number
      resultingQuantity: number
    }[] = []

    const batchDateById = new Map(
      offerBatchDatesResult.rows.map((row) => [
        String(row.batch_id),
        new Date(row.received_at).getTime()
      ])
    )

    // Apply corrections independently to each original offer component.
    for (const offer of correctedOfferLines) {
      const currentState = effectiveOfferStateBySaleItem.get(offer.saleItemId)!

      for (const component of offer.components) {
        const originalAllocations = offerFifoResult.rows.filter(
          (row) => String(row.component_snapshot_id) === component.componentSnapshotId
        )

        const previousCorrections = previousOfferAllocationsResult.rows.filter(
          (row) => String(row.component_snapshot_id) === component.componentSnapshotId
        )

        const netByBatch = new Map<string, number>()
        const costByBatch = new Map<string, number | null>()

        for (const allocation of originalAllocations) {
          const batchId = String(allocation.batch_id)

          netByBatch.set(batchId, (netByBatch.get(batchId) || 0) + Number(allocation.quantity))

          costByBatch.set(
            batchId,
            allocation.unit_cost_lbp == null ? null : Number(allocation.unit_cost_lbp)
          )
        }

        for (const correction of previousCorrections) {
          const batchId = String(correction.batch_id)

          netByBatch.set(
            batchId,
            roundQuantity((netByBatch.get(batchId) || 0) - Number(correction.quantity_change))
          )

          costByBatch.set(
            batchId,
            correction.unit_cost_lbp == null ? null : Number(correction.unit_cost_lbp)
          )
        }

        const currentConsumption = roundQuantity(
          [...netByBatch.values()].reduce((sum, quantity) => sum + quantity, 0)
        )

        const expectedCurrentConsumption = roundQuantity(
          currentState.quantity * component.quantityPerOffer
        )

        if (Math.abs(currentConsumption - expectedCurrentConsumption) > 0.000001) {
          throw new Error(`Existing FIFO consumption does not match ${component.productName}.`)
        }

        const targetConsumption = component.correctedTotalQuantity

        let quantityToRestore = Math.max(0, roundQuantity(currentConsumption - targetConsumption))

        let quantityToConsume = Math.max(0, roundQuantity(targetConsumption - currentConsumption))

        // Restore the newest consumed batches first.
        const consumedBatches = [...netByBatch.entries()]
          .filter(([, quantity]) => quantity > 0.000001)
          .sort((a, b) => (batchDateById.get(b[0]) ?? 0) - (batchDateById.get(a[0]) ?? 0))

        for (const [batchId, netQuantity] of consumedBatches) {
          if (quantityToRestore <= 0.000001) break

          const restoreQuantity = Math.min(netQuantity, quantityToRestore)

          const restored = await client.query(
            `UPDATE product_batches
             SET remaining_quantity = remaining_quantity + $1
             WHERE id = $2
               AND product_id = $3
             RETURNING remaining_quantity, unit_cost_lbp`,
            [restoreQuantity, batchId, component.productId]
          )

          if (restored.rowCount !== 1) {
            throw new Error(`Could not restore offer FIFO batch ${batchId}.`)
          }

          const resultingQuantity = Number(restored.rows[0].remaining_quantity)

          const previousQuantity = roundQuantity(resultingQuantity - restoreQuantity)

          const cost =
            restored.rows[0].unit_cost_lbp == null ? null : Number(restored.rows[0].unit_cost_lbp)

          pendingOfferFifoCorrections.push({
            componentSnapshotId: component.componentSnapshotId,
            productId: component.productId,
            batchId,
            quantityChange: restoreQuantity,
            unitCostLbp: cost,
            previousQuantity,
            resultingQuantity
          })

          correctionBatchMovements.push({
            productId: component.productId,
            batchId,
            quantityChange: restoreQuantity,
            previousQuantity,
            resultingQuantity
          })

          quantityToRestore = roundQuantity(quantityToRestore - restoreQuantity)
        }

        if (quantityToRestore > 0.000001) {
          throw new Error(
            `Could not restore the required FIFO quantity for ${component.productName}.`
          )
        }

        // Consume additional quantities through FIFO.
        if (quantityToConsume > 0.000001) {
          const batches = await client.query(
            `SELECT id, remaining_quantity, unit_cost_lbp
             FROM product_batches
             WHERE product_id = $1
               AND remaining_quantity > 0
             ORDER BY received_at ASC, id ASC
             FOR UPDATE`,
            [component.productId]
          )

          for (const batch of batches.rows) {
            if (quantityToConsume <= 0.000001) break

            const available = Number(batch.remaining_quantity)
            const allocated = roundQuantity(Math.min(available, quantityToConsume))

            if (allocated <= 0) continue

            const previousQuantity = available

            const deduction = await client.query(
              `UPDATE product_batches
               SET remaining_quantity = remaining_quantity - $1
               WHERE id = $2
                 AND product_id = $3
                 AND remaining_quantity >= $1
               RETURNING remaining_quantity`,
              [allocated, batch.id, component.productId]
            )

            if (deduction.rowCount !== 1) {
              throw new Error(`Could not consume offer FIFO batch ${batch.id}.`)
            }

            const resultingQuantity = Number(deduction.rows[0].remaining_quantity)

            const cost = batch.unit_cost_lbp == null ? null : Number(batch.unit_cost_lbp)

            pendingOfferFifoCorrections.push({
              componentSnapshotId: component.componentSnapshotId,
              productId: component.productId,
              batchId: String(batch.id),
              quantityChange: -allocated,
              unitCostLbp: cost,
              previousQuantity,
              resultingQuantity
            })

            correctionBatchMovements.push({
              productId: component.productId,
              batchId: String(batch.id),
              quantityChange: -allocated,
              previousQuantity,
              resultingQuantity
            })

            quantityToConsume = roundQuantity(quantityToConsume - allocated)
          }
        }

        if (quantityToConsume > 0.000001) {
          throw new Error(`Insufficient FIFO stock for offer component ${component.productName}.`)
        }
      }
    }

    // 3. Delete old allocation links and sale items only after
    // their batch adjustments have been calculated successfully.

    // Delete ordinary product allocation links only.
    // Original offer snapshots and their sale items must remain immutable.
    const oldProductSaleItemIds = oldItems
      .filter((item) => item.product_id !== null)
      .map((item) => item.id)

    if (oldProductSaleItemIds.length > 0) {
      await client.query(
        `DELETE FROM sale_batch_allocations
         WHERE sale_item_id = ANY($1::bigint[])`,
        [oldProductSaleItemIds]
      )

      await client.query(
        `DELETE FROM sale_items
         WHERE id = ANY($1::bigint[])
           AND product_id IS NOT NULL`,
        [oldProductSaleItemIds]
      )
    }

    // Recalculate the payment status for customer credit receipts.
    const correctedPaymentStatus = !isCreditSale
      ? sale.payment_status
      : totalCreditPaidLbp >= correctedFinalTotalLbp
        ? 'paid'
        : totalCreditPaidLbp > 0
          ? 'partially_paid'
          : 'unpaid'

    // Update the receipt total without changing its original number.
    await client.query(
      `UPDATE sales
       SET total_lbp = $1,
           payment_status = $2
       WHERE id = $3`,
      [correctedFinalTotalLbp, correctedPaymentStatus, saleId]
    )

    const newData = {
      saleNumber: String(sale.sale_number),
      previousTotalLbp: oldTotalLbp,
      correctedSubtotalLbp,
      discountLbp: existingDiscountLbp,
      correctedTotalLbp: correctedFinalTotalLbp,
      differenceLbp,
      items: correctedItems,
      offers: correctedOfferLines,
      offerFifoAdjustments: pendingOfferFifoCorrections,
      previousPaymentStatus: sale.payment_status,
      correctedPaymentStatus,
      totalCreditPaidLbp: roundMoney(totalCreditPaidLbp),
      remainingCreditDebtLbp: isCreditSale
        ? roundMoney(correctedFinalTotalLbp - totalCreditPaidLbp)
        : 0
    }

    // Create the permanent audit record before recording batch movements.
    const auditResult = await client.query(
      `INSERT INTO sale_audit_logs (
        sale_id,
        admin_id,
        action_type,
        reason,
        old_data,
        new_data
      )
      VALUES ($1, $2, 'correction', $3, $4::jsonb, $5::jsonb)
      RETURNING id`,
      [
        saleId,
        adminId,
        data.reason?.trim() || 'No reason provided',
        JSON.stringify(oldData),
        JSON.stringify(newData)
      ]
    )

    const saleAuditLogId = String(auditResult.rows[0].id)

    // 5. Update each affected product once and preserve every
    // actual FIFO batch movement, including zero-net stock changes.
    for (const productId of productIds) {
      const product = products.get(productId)!

      const oldQuantity = oldQuantities.get(productId) || 0

      const correctedItem = correctedItems.find((item) => item.productId === productId)

      const newQuantity = correctedItem?.quantity || 0

      const offerRestoration = offerQuantityChangesByProduct.get(productId) || 0

      const quantityChange = roundQuantity(oldQuantity - newQuantity + offerRestoration)

      const before = Number(product.stock_quantity)
      const after = roundQuantity(before + quantityChange)

      if (after < 0) {
        throw new Error(`Insufficient stock to correct ${product.name}.`)
      }

      const affectedBatchMovements = correctionBatchMovements.filter(
        (movement) => movement.productId === productId
      )

      // Every aggregate stock change must equal the sum of its
      // individual FIFO batch changes.
      const batchQuantityChange = roundQuantity(
        affectedBatchMovements.reduce((sum, movement) => sum + movement.quantityChange, 0)
      )

      if (Math.abs(batchQuantityChange - quantityChange) > 0.001) {
        throw new Error(
          `FIFO movement mismatch for ${product.name}: ` +
            `product change ${quantityChange}, batch change ${batchQuantityChange}.`
        )
      }

      let movementId: string | null = null

      // Do not create an artificial zero-quantity stock movement.
      if (quantityChange !== 0) {
        await client.query(
          `UPDATE products
           SET stock_quantity = $1,
               updated_at = NOW()
           WHERE id = $2`,
          [after, productId]
        )

        const movementResult = await client.query(
          `INSERT INTO stock_movements (
            product_id,
            user_id,
            movement_type,
            quantity_change,
            quantity_before,
            quantity_after,
            reason
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7)
          RETURNING id`,
          [
            productId,
            adminId,
            quantityChange > 0 ? 'addition' : 'removal',
            quantityChange,
            before,
            after,
            `Correction for Sale #${sale.sale_number}`
          ]
        )

        movementId = String(movementResult.rows[0].id)
      }

      // Record every real batch movement. The aggregate movement
      // reference is nullable when the net product change is zero.
      for (const [index, movement] of affectedBatchMovements.entries()) {
        const sourceType = movementId ? 'sale_correction_stock_movement' : 'sale_correction_audit'

        const sourceId = movementId || saleAuditLogId

        await client.query(
          `INSERT INTO product_batch_movements (
            batch_id,
            movement_type,
            quantity_change,
            previous_quantity,
            resulting_quantity,
            source_type,
            source_id,
            idempotency_key,
            stock_movement_id,
            sale_id,
            reason,
            created_by
          )
          VALUES (
            $1, 'sale_correction', $2, $3, $4,
            $5, $6, $7, $8, $9, $10, $11
          )`,
          [
            movement.batchId,
            movement.quantityChange,
            movement.previousQuantity,
            movement.resultingQuantity,
            sourceType,
            sourceId,
            `sale_correction:${saleAuditLogId}:${productId}:${index}`,
            movementId,
            saleId,
            `Correction for Sale #${sale.sale_number}`,
            adminId
          ]
        )
      }
    }

    // Verify product stock matches the total remaining FIFO batch stock.
    const fifoConsistencyResult = await client.query(
      `SELECT
         p.id,
         p.name,
         p.stock_quantity,
         COALESCE(SUM(pb.remaining_quantity), 0) AS fifo_remaining
       FROM products p
       LEFT JOIN product_batches pb
         ON pb.product_id = p.id
       WHERE p.id = ANY($1::bigint[])
       GROUP BY p.id, p.name, p.stock_quantity
       HAVING ABS(
         p.stock_quantity -
         COALESCE(SUM(pb.remaining_quantity), 0)
       ) > 0.001`,
      [productIds]
    )

    if (fifoConsistencyResult.rowCount !== 0) {
      throw new Error(
        'FIFO stock consistency check failed after receipt correction. ' +
          'The correction has been cancelled.'
      )
    }

    // 6. Insert corrected receipt items and their FIFO allocations.
    for (const item of correctedItems) {
      const saleItemResult = await client.query(
        `INSERT INTO sale_items (
          sale_id,
          product_id,
          product_name,
          quantity,
          unit_type,
          unit_price_lbp,
          subtotal_lbp,
          unit_cost_lbp
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING id`,
        [
          saleId,
          item.productId,
          item.name,
          item.quantity,
          item.unitType,
          item.unitPrice,
          item.subtotal,
          item.unitCostLbp
        ]
      )

      const saleItemId = saleItemResult.rows[0].id

      for (const allocation of item.allocations) {
        await client.query(
          `INSERT INTO sale_batch_allocations (
            sale_item_id,
            batch_id,
            quantity,
            unit_cost_lbp
          )
          VALUES ($1, $2, $3, $4)`,
          [saleItemId, allocation.batchId, allocation.quantity, allocation.unitCostLbp]
        )
      }
    }

    // Settle the difference in LBP.
    if (differenceLbp !== 0 && drawerId) {
      const direction = differenceLbp > 0 ? 'IN' : 'OUT'

      await client.query(
        `INSERT INTO cash_movements (
          drawer_id,
          user_id,
          sale_id,
          movement_type,
          currency,
          direction,
          amount,
          reason
        )
        VALUES ($1, $2, $3, $4, 'LBP', $5, $6, $7)`,
        [
          drawerId,
          adminId,
          saleId,
          differenceLbp > 0 ? 'sale_payment' : 'change_returned',
          direction,
          Math.abs(differenceLbp),
          `Correction settlement for Sale #${sale.sale_number}`
        ]
      )
    }

    // Save corrected commercial information for every original offer line.
    for (const offer of correctedOfferLines) {
      await client.query(
        `INSERT INTO sale_offer_correction_lines (
          sale_audit_log_id,
          sale_item_id,
          quantity,
          selling_price_lbp,
          subtotal_lbp
        )
        VALUES ($1, $2, $3, $4, $5)`,
        [saleAuditLogId, offer.saleItemId, offer.quantity, offer.unitPriceLbp, offer.subtotalLbp]
      )
    }

    // Save exact FIFO batch adjustments for future corrections and voids.
    for (const [index, correction] of pendingOfferFifoCorrections.entries()) {
      await client.query(
        `INSERT INTO sale_offer_correction_allocations (
          sale_audit_log_id,
          component_snapshot_id,
          batch_id,
          quantity_change,
          unit_cost_lbp,
          previous_quantity,
          resulting_quantity,
          idempotency_key
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          saleAuditLogId,
          correction.componentSnapshotId,
          correction.batchId,
          correction.quantityChange,
          correction.unitCostLbp,
          correction.previousQuantity,
          correction.resultingQuantity,
          `sale_offer_correction:${saleAuditLogId}:${index}`
        ]
      )
    }

    await client.query('COMMIT')

    return {
      success: true,
      message:
        `Receipt #${sale.sale_number} corrected successfully. ` +
        `Difference: ${differenceLbp.toLocaleString('en-US')} LBP.`
    }
  } catch (error) {
    await client.query('ROLLBACK')

    console.error('Receipt correction error:', error)

    return {
      success: false,
      message: error instanceof Error ? error.message : 'Could not correct receipt.'
    }
  } finally {
    client.release()
  }
}

export async function recordCustomerDebtPayment(
  userId: string,
  data: CustomerDebtPaymentInput
): Promise<{ success: boolean; message: string; remainingDebtLbp?: number }> {
  const client = await pool.connect()

  try {
    const amountUsd = roundMoney(data.amountUsd)
    const amountLbp = roundMoney(data.amountLbp)

    if (
      !Number.isFinite(amountUsd) ||
      !Number.isFinite(amountLbp) ||
      amountUsd < 0 ||
      amountLbp < 0 ||
      (amountUsd === 0 && amountLbp === 0)
    ) {
      throw new Error('Enter a valid repayment amount.')
    }

    if (!/^\d+$/.test(data.customerId) || !/^\d+$/.test(data.saleId)) {
      throw new Error('Invalid customer or receipt.')
    }

    await client.query('BEGIN')

    // Verify the active user.
    const userResult = await client.query(
      `SELECT id
       FROM users
       WHERE id = $1
         AND role IN ('admin', 'cashier')
         AND is_active = TRUE`,
      [userId]
    )

    if (userResult.rowCount === 0) {
      throw new Error('User account is unavailable.')
    }

    // Lock the receipt to prevent simultaneous repayments.
    const saleResult = await client.query(
      `SELECT id, sale_number, customer_id, total_lbp, payment_status
       FROM sales
       WHERE id = $1
       FOR UPDATE`,
      [data.saleId]
    )

    if (saleResult.rowCount === 0) {
      throw new Error('Receipt not found.')
    }

    const sale = saleResult.rows[0]

    if (String(sale.customer_id) !== data.customerId) {
      throw new Error('This receipt does not belong to the selected customer.')
    }

    if (!['unpaid', 'partially_paid'].includes(sale.payment_status)) {
      throw new Error('This receipt has no outstanding customer debt.')
    }

    // Lock the currently open shared drawer.
    const drawerResult = await client.query(
      `SELECT id, exchange_rate_lbp_per_usd
       FROM cash_drawers
       WHERE status = 'open'
       LIMIT 1
       FOR UPDATE`
    )

    if (drawerResult.rowCount === 0) {
      throw new Error('The shared cash drawer is closed.')
    }

    const drawerId = String(drawerResult.rows[0].id)
    const exchangeRate = Number(drawerResult.rows[0].exchange_rate_lbp_per_usd)

    if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
      throw new Error('The drawer exchange rate is unavailable.')
    }

    // Calculate all previous payments against this receipt.
    const previousPaymentsResult = await client.query(
      `SELECT COALESCE(SUM(total_lbp_equivalent), 0) AS total_paid
       FROM customer_debt_payments
       WHERE sale_id = $1`,
      [data.saleId]
    )

    const totalPaidLbp = Number(previousPaymentsResult.rows[0].total_paid)

    const totalLbp = Number(sale.total_lbp)

    const remainingBefore = roundMoney(totalLbp - totalPaidLbp)

    if (remainingBefore <= 0) {
      throw new Error('This receipt has already been fully paid.')
    }

    // Use the saved rate of the currently open drawer.
    const paymentEquivalentLbp = roundMoney(amountLbp + amountUsd * exchangeRate)

    if (paymentEquivalentLbp > remainingBefore) {
      throw new Error(
        `Payment exceeds the outstanding debt of ${remainingBefore.toLocaleString('en-US')} LBP.`
      )
    }

    const remainingDebtLbp = roundMoney(remainingBefore - paymentEquivalentLbp)

    const newPaymentStatus = remainingDebtLbp <= 0 ? 'paid' : 'partially_paid'

    // Save the repayment and retrieve its permanent ID.
    const repaymentResult = await client.query(
      `INSERT INTO customer_debt_payments (
        customer_id,
        sale_id,
        drawer_id,
        user_id,
        payment_type,
        amount_usd,
        amount_lbp,
        exchange_rate_lbp_per_usd,
        total_lbp_equivalent,
        notes
      )
      VALUES ($1, $2, $3, $4, 'repayment', $5, $6, $7, $8, $9)
      RETURNING id`,
      [
        data.customerId,
        data.saleId,
        drawerId,
        userId,
        amountUsd,
        amountLbp,
        exchangeRate,
        paymentEquivalentLbp,
        data.notes?.trim() || `Customer repayment for Sale #${sale.sale_number}`
      ]
    )

    const repaymentId = String(repaymentResult.rows[0].id)

    // Record USD received and link it to this exact repayment.
    if (amountUsd > 0) {
      await client.query(
        `INSERT INTO cash_movements (
          drawer_id,
          user_id,
          sale_id,
          customer_debt_payment_id,
          movement_type,
          currency,
          direction,
          amount,
          reason
        )
        VALUES ($1, $2, $3, $4, 'sale_payment', 'USD', 'IN', $5, $6)`,
        [
          drawerId,
          userId,
          data.saleId,
          repaymentId,
          amountUsd,
          `Customer debt repayment for Sale #${sale.sale_number}`
        ]
      )
    }

    // Record LBP received and link it to this exact repayment.
    if (amountLbp > 0) {
      await client.query(
        `INSERT INTO cash_movements (
          drawer_id,
          user_id,
          sale_id,
          customer_debt_payment_id,
          movement_type,
          currency,
          direction,
          amount,
          reason
        )
        VALUES ($1, $2, $3, $4, 'sale_payment', 'LBP', 'IN', $5, $6)`,
        [
          drawerId,
          userId,
          data.saleId,
          repaymentId,
          amountLbp,
          `Customer debt repayment for Sale #${sale.sale_number}`
        ]
      )
    }

    // Update the receipt payment status.
    await client.query(
      `UPDATE sales
       SET payment_status = $1
       WHERE id = $2`,
      [newPaymentStatus, data.saleId]
    )

    await client.query('COMMIT')

    return {
      success: true,
      message: `Repayment recorded. Remaining debt: ${remainingDebtLbp.toLocaleString('en-US')} LBP.`,
      remainingDebtLbp
    }
  } catch (error) {
    await client.query('ROLLBACK')

    console.error('Customer debt repayment error:', error)

    return {
      success: false,
      message: error instanceof Error ? error.message : 'Could not record customer repayment.'
    }
  } finally {
    client.release()
  }
}

export async function correctCustomerDebtPayment(
  adminId: string,
  data: CorrectCustomerDebtPaymentInput
): Promise<{ success: boolean; message: string; remainingDebtLbp?: number }> {
  const client = await pool.connect()

  try {
    const amountUsd = roundMoney(data.amountUsd)
    const amountLbp = roundMoney(data.amountLbp)
    const reason = data.reason?.trim()

    if (
      !/^\d+$/.test(data.paymentId) ||
      !Number.isFinite(amountUsd) ||
      !Number.isFinite(amountLbp) ||
      amountUsd < 0 ||
      amountLbp < 0 ||
      (amountUsd === 0 && amountLbp === 0)
    ) {
      throw new Error('Enter valid payment amounts.')
    }

    if (!reason || reason.length < 5) {
      throw new Error('Enter a correction reason of at least 5 characters.')
    }

    await client.query('BEGIN')

    const adminResult = await client.query(
      `SELECT id
       FROM users
       WHERE id = $1
         AND role = 'admin'
         AND is_active = TRUE`,
      [adminId]
    )

    if (adminResult.rowCount === 0) {
      throw new Error('Active Admin account required.')
    }

    const paymentResult = await client.query(
      `SELECT
         p.*,
         s.sale_number,
         s.total_lbp,
         s.payment_status
       FROM customer_debt_payments p
       JOIN sales s ON s.id = p.sale_id
       WHERE p.id = $1
       FOR UPDATE OF p, s`,
      [data.paymentId]
    )

    if (paymentResult.rowCount === 0) {
      throw new Error('Customer payment not found.')
    }

    const payment = paymentResult.rows[0]

    if (!['initial', 'repayment'].includes(payment.payment_type)) {
      throw new Error('Unsupported customer payment type.')
    }

    if (payment.payment_status === 'voided' || payment.payment_status === 'refunded') {
      throw new Error('Payments belonging to voided or refunded receipts cannot be edited.')
    }

    // Prevent editing repayments belonging to closed drawer sessions.
    const drawerResult = await client.query(
      `SELECT id, status
       FROM cash_drawers
       WHERE id = $1
       FOR UPDATE`,
      [payment.drawer_id]
    )

    if (drawerResult.rowCount === 0) {
      throw new Error('Original cash drawer session was not found.')
    }

    if (drawerResult.rows[0].status !== 'open') {
      throw new Error(
        'This payment belongs to a closed cash drawer. Closed-session payment corrections are not yet supported.'
      )
    }

    const exchangeRate = Number(payment.exchange_rate_lbp_per_usd)

    const correctedEquivalent = roundMoney(amountLbp + amountUsd * exchangeRate)

    // Calculate debt excluding the payment being corrected.
    const otherPaymentsResult = await client.query(
      `SELECT COALESCE(SUM(total_lbp_equivalent), 0) AS total_paid
       FROM customer_debt_payments
       WHERE sale_id = $1
         AND id <> $2`,
      [payment.sale_id, data.paymentId]
    )

    const otherPayments = Number(otherPaymentsResult.rows[0].total_paid)

    const remainingBefore = roundMoney(Number(payment.total_lbp) - otherPayments)

    if (correctedEquivalent > remainingBefore) {
      throw new Error(
        `Corrected payment exceeds the remaining debt of ${remainingBefore.toLocaleString('en-US')} LBP.`
      )
    }

    // Lock and verify the exact cash movements linked to this payment.
    const movementResult = await client.query(
      `SELECT id, sale_id, drawer_id, currency, amount, movement_type, direction
       FROM cash_movements
       WHERE customer_debt_payment_id = $1
       ORDER BY id
       FOR UPDATE`,
      [data.paymentId]
    )

    const movements = movementResult.rows
    const existingCurrencies = movements.map((movement) => movement.currency)

    const expectedOriginalCurrencies = [
      ...(Number(payment.amount_usd) > 0 ? ['USD'] : []),
      ...(Number(payment.amount_lbp) > 0 ? ['LBP'] : [])
    ]

    if (
      new Set(existingCurrencies).size !== existingCurrencies.length ||
      existingCurrencies.length !== expectedOriginalCurrencies.length ||
      expectedOriginalCurrencies.some((currency) => !existingCurrencies.includes(currency)) ||
      movements.some((movement) => {
        if (
          movement.movement_type !== 'sale_payment' ||
          movement.direction !== 'IN' ||
          String(movement.sale_id) !== String(payment.sale_id) ||
          String(movement.drawer_id) !== String(payment.drawer_id)
        ) {
          return true
        }

        const expectedAmount =
          movement.currency === 'USD' ? Number(payment.amount_usd) : Number(payment.amount_lbp)

        return Math.abs(Number(movement.amount) - expectedAmount) > 0.001
      })
    ) {
      throw new Error(
        'Original cash movements cannot be reliably identified. This payment cannot be edited safely.'
      )
    }

    // Preserve the complete original financial values.
    await client.query(
      `INSERT INTO customer_debt_payment_audit (
        customer_debt_payment_id,
        corrected_by,
        original_amount_usd,
        original_amount_lbp,
        original_exchange_rate,
        original_total_lbp_equivalent,
        original_notes,
        corrected_amount_usd,
        corrected_amount_lbp,
        corrected_exchange_rate,
        corrected_total_lbp_equivalent,
        corrected_notes,
        correction_reason
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11, $12, $13
      )`,
      [
        data.paymentId,
        adminId,
        payment.amount_usd,
        payment.amount_lbp,
        payment.exchange_rate_lbp_per_usd,
        payment.total_lbp_equivalent,
        payment.notes,
        amountUsd,
        amountLbp,
        exchangeRate,
        correctedEquivalent,
        data.notes?.trim() || null,
        reason
      ]
    )

    await client.query(
      `UPDATE customer_debt_payments
       SET amount_usd = $1,
           amount_lbp = $2,
           total_lbp_equivalent = $3,
           notes = $4
       WHERE id = $5`,
      [amountUsd, amountLbp, correctedEquivalent, data.notes?.trim() || null, data.paymentId]
    )

    // Update, insert or remove the linked currency movements.
    for (const currency of ['USD', 'LBP'] as const) {
      const amount = currency === 'USD' ? amountUsd : amountLbp

      const existing = movements.find((movement) => movement.currency === currency)

      if (amount === 0) {
        if (existing) {
          await client.query(`DELETE FROM cash_movements WHERE id = $1`, [existing.id])
        }

        continue
      }

      if (existing) {
        await client.query(
          `UPDATE cash_movements
           SET amount = $1,
               reason = $2
           WHERE id = $3`,
          [amount, `Corrected customer repayment for Sale #${payment.sale_number}`, existing.id]
        )
      } else {
        await client.query(
          `INSERT INTO cash_movements (
            drawer_id,
            user_id,
            sale_id,
            customer_debt_payment_id,
            movement_type,
            currency,
            direction,
            amount,
            reason
          )
          VALUES ($1, $2, $3, $4, 'sale_payment', $5, 'IN', $6, $7)`,
          [
            payment.drawer_id,
            adminId,
            payment.sale_id,
            data.paymentId,
            currency,
            amount,
            `Corrected customer repayment for Sale #${payment.sale_number}`
          ]
        )
      }
    }

    const updatedPaymentsResult = await client.query(
      `SELECT COALESCE(SUM(total_lbp_equivalent), 0) AS total_paid
       FROM customer_debt_payments
       WHERE sale_id = $1`,
      [payment.sale_id]
    )

    const totalPaid = Number(updatedPaymentsResult.rows[0].total_paid)

    const remainingDebtLbp = roundMoney(Math.max(0, Number(payment.total_lbp) - totalPaid))

    const newStatus = remainingDebtLbp <= 0 ? 'paid' : totalPaid > 0 ? 'partially_paid' : 'unpaid'

    await client.query(
      `UPDATE sales
       SET payment_status = $1
       WHERE id = $2`,
      [newStatus, payment.sale_id]
    )

    await client.query('COMMIT')

    return {
      success: true,
      message: 'Customer repayment corrected successfully.',
      remainingDebtLbp
    }
  } catch (error) {
    await client.query('ROLLBACK')

    console.error('Customer repayment correction error:', error)

    return {
      success: false,
      message: error instanceof Error ? error.message : 'Could not correct customer repayment.'
    }
  } finally {
    client.release()
  }
}
