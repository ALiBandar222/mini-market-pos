import { pool } from './database'
import type { ManualProductStockAddition } from '../shared/productPurchase'

export interface ProductBatchDetails {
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
  expiry_date: string | null
  alert_date: string | null
}

export interface StockReconciliationAllocation {
  // Required for removals.
  // For additions, null means unknown purchase cost.
  batchId: string | null
  quantity: number
}

export interface StockReconciliationPreview {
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
}

function validateId(value: string, field: string): void {
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error(`Invalid ${field}.`)
  }
}

function validateReason(reason: string): string {
  const value = typeof reason === 'string' ? reason.trim() : ''

  if (!value) {
    throw new Error('A reason is required for stock adjustments.')
  }

  if (value.length > 1000) {
    throw new Error('The reason is too long.')
  }

  return value
}

function validateQuantity(quantity: number, unitType: string): void {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error('Quantity must be greater than zero.')
  }

  if (unitType === 'piece' && !Number.isInteger(quantity)) {
    throw new Error('Piece quantities must be whole numbers.')
  }

  if (Math.abs(quantity * 1000 - Math.round(quantity * 1000)) > 0.000001) {
    throw new Error('Quantity cannot have more than three decimal places.')
  }
}

function validateCost(cost: number): void {
  if (!Number.isFinite(cost) || cost < 0) {
    throw new Error('Purchase cost must be zero or greater.')
  }

  if (Math.round(cost * 100) !== cost * 100) {
    throw new Error('Purchase cost cannot have more than two decimal places.')
  }
}

/**
 * Verify that product stock matches the sum of all remaining FIFO batches.
 *
 * Call this inside a transaction after locking the product row.
 * This function does not modify inventory.
 */
async function assertProductStockMatchesBatches(
  client: import('pg').PoolClient,
  productId: string
): Promise<void> {
  const result = await client.query(
    `SELECT
       p.stock_quantity,
       COALESCE(SUM(pb.remaining_quantity), 0) AS fifo_remaining
     FROM products p
     LEFT JOIN product_batches pb
       ON pb.product_id = p.id
     WHERE p.id = $1
     GROUP BY p.id, p.stock_quantity`,
    [productId]
  )

  if (result.rowCount !== 1) {
    throw new Error('Product not found during FIFO stock verification.')
  }

  const productStock = Number(result.rows[0].stock_quantity)
  const fifoRemaining = Number(result.rows[0].fifo_remaining)

  if (
    !Number.isFinite(productStock) ||
    !Number.isFinite(fifoRemaining) ||
    Math.abs(productStock - fifoRemaining) > 0.001
  ) {
    throw new Error(
      `FIFO stock mismatch. Product stock: ${productStock}, ` +
        `remaining batch stock: ${fifoRemaining}. ` +
        'Reconcile inventory before continuing.'
    )
  }
}

async function validateActiveAdmin(adminId: string): Promise<void> {
  validateId(adminId, 'admin ID')

  const result = await pool.query(
    `SELECT id
     FROM users
     WHERE id = $1
       AND role = 'admin'
       AND is_active = TRUE`,
    [adminId]
  )

  if (result.rowCount === 0) {
    throw new Error('Only an active Admin can manage FIFO batches.')
  }
}

export async function getProductBatches(
  adminId: string,
  productId: string
): Promise<ProductBatchDetails[]> {
  await validateActiveAdmin(adminId)
  validateId(productId, 'product ID')

  const result = await pool.query(
    `SELECT
       pb.id,
       pb.product_id,
       p.name AS product_name,
       p.unit_type,
       pb.batch_type,
        pb.original_quantity,
        pb.remaining_quantity,

(
  COALESCE((
    SELECT SUM(a.quantity)
    FROM sale_batch_allocations a
    JOIN sale_items si
      ON si.id = a.sale_item_id
    JOIN sales s
      ON s.id = si.sale_id
    WHERE a.batch_id = pb.id
      AND s.payment_status IN (
        'paid',
        'unpaid',
        'partially_paid'
      )
  ), 0)

  +

  COALESCE((
    SELECT SUM(a.quantity)
    FROM sale_offer_component_allocations a
    JOIN sale_offer_component_snapshots ocs
      ON ocs.id = a.component_snapshot_id
    JOIN sale_offer_snapshots os
      ON os.id = ocs.snapshot_id
    JOIN sale_items si
      ON si.id = os.sale_item_id
    JOIN sales s
      ON s.id = si.sale_id
    WHERE a.batch_id = pb.id
      AND s.payment_status IN (
        'paid',
        'unpaid',
        'partially_paid'
      )
  ), 0)

  -

  COALESCE((
    SELECT SUM(a.quantity_change)
    FROM sale_offer_correction_allocations a
    JOIN sale_audit_logs sal
      ON sal.id = a.sale_audit_log_id
    JOIN sales s
      ON s.id = sal.sale_id
    WHERE a.batch_id = pb.id
      AND s.payment_status IN (
        'paid',
        'unpaid',
        'partially_paid'
      )
  ), 0)

  +

  COALESCE((
    SELECT SUM(
      abm.quantity_removed -
      abm.quantity_restored
    )
    FROM archived_batch_movements abm
    JOIN data_cleanup_runs dcr
      ON dcr.id = abm.cleanup_run_id
    WHERE abm.original_batch_id = pb.id
AND abm.source_kind IN (
  'standard_sale_allocation',
  'offer_sale_allocation'
)
        AND abm.movement_type = 'sale'
      AND dcr.status = 'completed'
  ), 0)

) AS sold_quantity,

        pb.unit_cost_lbp,
      pb.received_at,
      pb.expiry_date::text AS expiry_date,
      pb.alert_date::text AS alert_date,
      COALESCE(pb.supplier_name_override, sp.supplier_name) AS supplier_name,
    COALESCE(pb.invoice_number_override, sp.invoice_number) AS invoice_number
     FROM product_batches pb
     JOIN products p ON p.id = pb.product_id
     LEFT JOIN supplier_purchase_items spi
       ON spi.id = pb.purchase_item_id
     LEFT JOIN supplier_purchases sp
       ON sp.id = spi.purchase_id
     WHERE pb.product_id = $1
     ORDER BY pb.received_at ASC, pb.id ASC`,
    [productId]
  )

  return result.rows.map((row) => ({
    id: String(row.id),
    product_id: String(row.product_id),
    product_name: row.product_name,
    unit_type: row.unit_type,
    batch_type: row.batch_type,
    original_quantity: Number(row.original_quantity),
    remaining_quantity: Number(row.remaining_quantity),
    sold_quantity: Number(row.sold_quantity),
    unit_cost_lbp: row.unit_cost_lbp === null ? null : Number(row.unit_cost_lbp),
    received_at: new Date(row.received_at).toISOString(),
    expiry_date: row.expiry_date ?? null,
    alert_date: row.alert_date ?? null,
    supplier_name: row.supplier_name,
    invoice_number: row.invoice_number
  }))
}

/**
 * Remove stock from one specifically selected FIFO batch.
 * Does not automatically consume other batches.
 */
export async function removeStockFromBatch(
  adminId: string,
  productId: string,
  batchId: string,
  quantity: number,
  reason: string
): Promise<void> {
  validateId(adminId, 'admin ID')
  validateId(productId, 'product ID')
  validateId(batchId, 'batch ID')

  const cleanReason = validateReason(reason)
  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const adminResult = await client.query(
      `SELECT id
       FROM users
       WHERE id = $1
         AND role = 'admin'
         AND is_active = TRUE
       FOR SHARE`,
      [adminId]
    )

    if (adminResult.rowCount !== 1) {
      throw new Error('Only an active Admin can manage FIFO batches.')
    }

    // Lock the product first to serialize stock changes.
    const productResult = await client.query(
      `SELECT id, unit_type, stock_quantity, is_active
       FROM products
       WHERE id = $1
       FOR UPDATE`,
      [productId]
    )

    if (productResult.rowCount !== 1) {
      throw new Error('Product not found.')
    }

    const product = productResult.rows[0]

    if (!product.is_active) {
      throw new Error('Cannot remove stock from an inactive product.')
    }
    await assertProductStockMatchesBatches(client, productId)
    validateQuantity(quantity, product.unit_type)

    // Lock only the selected batch.
    const batchResult = await client.query(
      `SELECT id, remaining_quantity, unit_cost_lbp
       FROM product_batches
       WHERE id = $1
         AND product_id = $2
       FOR UPDATE`,
      [batchId, productId]
    )

    if (batchResult.rowCount !== 1) {
      throw new Error('The selected FIFO batch does not belong to this product.')
    }

    const batch = batchResult.rows[0]
    const batchRemaining = Number(batch.remaining_quantity)

    if (quantity > batchRemaining) {
      throw new Error(`Insufficient quantity in the selected batch. Available: ${batchRemaining}.`)
    }

    const before = Number(product.stock_quantity)
    const after = before - quantity

    if (after < 0) {
      throw new Error('Insufficient total product stock.')
    }

    // Reduce only the selected batch.
    const batchUpdate = await client.query(
      `UPDATE product_batches
       SET remaining_quantity = remaining_quantity - $1
       WHERE id = $2
         AND product_id = $3
         AND remaining_quantity >= $1
       RETURNING id`,
      [quantity, batchId, productId]
    )

    if (batchUpdate.rowCount !== 1) {
      throw new Error('Could not update the selected FIFO batch.')
    }

    // Record the stock movement.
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
       VALUES ($1, $2, 'removal', $3, $4, $5, $6)
       RETURNING id`,
      [productId, adminId, -quantity, before, after, cleanReason]
    )

    const movementId = String(movementResult.rows[0].id)

    // Link the removal to its exact FIFO batch.
    await client.query(
      `INSERT INTO stock_movement_batch_allocations (
         stock_movement_id,
         batch_id,
         quantity,
         unit_cost_lbp
       )
       VALUES ($1, $2, $3, $4)`,
      [movementId, batchId, quantity, batch.unit_cost_lbp]
    )

    await client.query(
      `UPDATE products
       SET stock_quantity = $1,
           updated_at = NOW()
       WHERE id = $2`,
      [after, productId]
    )

    await assertProductStockMatchesBatches(client, productId)

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error('FIFO batch removal rollback failed:', rollbackError)
    })

    throw error
  } finally {
    client.release()
  }
}

/**
 * Add stock to an existing FIFO batch.
 * Preserves original purchase quantity and batch information.
 */
export async function addStockToExistingBatch(
  adminId: string,
  productId: string,
  batchId: string,
  quantity: number,
  reason: string
): Promise<void> {
  validateId(adminId, 'admin ID')
  validateId(productId, 'product ID')
  validateId(batchId, 'batch ID')

  const cleanReason = validateReason(reason)
  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const adminResult = await client.query(
      `SELECT id
       FROM users
       WHERE id = $1
         AND role = 'admin'
         AND is_active = TRUE
       FOR SHARE`,
      [adminId]
    )

    if (adminResult.rowCount !== 1) {
      throw new Error('Only an active Admin can manage FIFO batches.')
    }

    // Lock the product before changing stock.
    const productResult = await client.query(
      `SELECT id, unit_type, stock_quantity, is_active
       FROM products
       WHERE id = $1
       FOR UPDATE`,
      [productId]
    )

    if (productResult.rowCount !== 1) {
      throw new Error('Product not found.')
    }

    const product = productResult.rows[0]

    if (!product.is_active) {
      throw new Error('Cannot add stock to an inactive product.')
    }

    validateQuantity(quantity, product.unit_type)

    await assertProductStockMatchesBatches(client, productId)

    // Lock the existing batch. Do not create a new batch.
    const batchResult = await client.query(
      `SELECT id, remaining_quantity, unit_cost_lbp
       FROM product_batches
       WHERE id = $1
         AND product_id = $2
       FOR UPDATE`,
      [batchId, productId]
    )

    if (batchResult.rowCount !== 1) {
      throw new Error('The selected FIFO batch does not belong to this product.')
    }

    const batch = batchResult.rows[0]

    const previousRemaining = Number(batch.remaining_quantity)
    const newRemaining = previousRemaining + quantity

    const stockBefore = Number(product.stock_quantity)
    const stockAfter = stockBefore + quantity

    // Record the stock movement.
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
      [productId, adminId, quantity, stockBefore, stockAfter, cleanReason]
    )

    const movementId = String(movementResult.rows[0].id)

    // Increase only the existing batch's remaining quantity.
    // original_quantity and purchase information remain untouched.
    const batchUpdate = await client.query(
      `UPDATE product_batches
      SET remaining_quantity = $1
      WHERE id = $2
        AND product_id = $3
      RETURNING id`,
      [newRemaining, batchId, productId]
    )

    if (batchUpdate.rowCount !== 1) {
      throw new Error('Could not add stock to the selected FIFO batch.')
    }

    // Link the addition to the existing batch and preserve its cost.
    const additionResult = await client.query(
      `INSERT INTO stock_movement_batch_additions (
         stock_movement_id,
         batch_id,
         quantity,
         unit_cost_lbp
       )
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [movementId, batchId, quantity, batch.unit_cost_lbp]
    )

    const additionId = String(additionResult.rows[0].id)

    // Record the immutable FIFO batch movement.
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
         reason,
         created_by
       )
       VALUES (
         $1, 'addition', $2, $3, $4,
         'stock_movement_batch_addition',
         $5, $6, $7, $8, $9
       )`,
      [
        batchId,
        quantity,
        previousRemaining,
        newRemaining,
        additionId,
        `stock_movement_batch_addition:${additionId}`,
        movementId,
        'Manual stock addition',
        adminId
      ]
    )

    await client.query(
      `UPDATE products
       SET stock_quantity = $1,
           updated_at = NOW()
       WHERE id = $2`,
      [stockAfter, productId]
    )

    await assertProductStockMatchesBatches(client, productId)

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error('Existing FIFO batch stock addition rollback failed:', rollbackError)
    })

    throw error
  } finally {
    client.release()
  }
}

/**
 * Add manually valued stock as a NEW FIFO adjustment batch.
 * Does not modify any existing batch.
 */
export async function addProductStockManually(
  adminId: string,
  productId: string,
  data: ManualProductStockAddition
): Promise<void> {
  validateId(adminId, 'admin ID')
  validateId(productId, 'product ID')

  if (!data || typeof data !== 'object') {
    throw new Error('Invalid manual stock information.')
  }

  validateCost(data.purchasePriceLbp)

  const expiryDate = data.expiryDate || null
  const alertDate = data.alertDate || null

  const isValidDate = (value: string): boolean => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false

    const date = new Date(`${value}T00:00:00.000Z`)

    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  }

  if (expiryDate || alertDate) {
    if (!expiryDate || !alertDate) {
      throw new Error('Enter both expiry date and alert date.')
    }

    if (!isValidDate(expiryDate) || !isValidDate(alertDate)) {
      throw new Error('Enter valid expiry and alert dates.')
    }

    if (alertDate > expiryDate) {
      throw new Error('Alert date cannot be later than expiry date.')
    }
  }

  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const adminResult = await client.query(
      `SELECT id
       FROM users
       WHERE id = $1
         AND role = 'admin'
         AND is_active = TRUE
       FOR SHARE`,
      [adminId]
    )

    if (adminResult.rowCount !== 1) {
      throw new Error('Only an active Admin can add stock.')
    }

    const productResult = await client.query(
      `SELECT
         id,
         unit_type,
         stock_quantity,
         purchase_price_lbp,
         is_active
       FROM products
       WHERE id = $1
       FOR UPDATE`,
      [productId]
    )

    if (productResult.rowCount !== 1) {
      throw new Error('Product not found.')
    }

    const product = productResult.rows[0]

    if (!product.is_active) {
      throw new Error('Cannot add stock to an inactive product.')
    }

    validateQuantity(data.quantity, product.unit_type)

    await assertProductStockMatchesBatches(client, productId)

    const stockBefore = Number(product.stock_quantity)
    const stockAfter = stockBefore + data.quantity

    // Create a separate FIFO adjustment batch.
    const batchResult = await client.query(
      `INSERT INTO product_batches (
         product_id,
         purchase_item_id,
         batch_type,
         original_quantity,
         remaining_quantity,
         unit_cost_lbp,
         created_by,
         expiry_date,
         alert_date
       )
       VALUES ($1, NULL, 'adjustment', $2, $2, $3, $4, $5, $6)
       RETURNING id`,
      [productId, data.quantity, data.purchasePriceLbp, adminId, expiryDate, alertDate]
    )

    const batchId = String(batchResult.rows[0].id)

    // Record the stock movement.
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
      [productId, adminId, data.quantity, stockBefore, stockAfter, 'Manual stock addition']
    )

    const movementId = String(movementResult.rows[0].id)

    // Link the new batch to the stock movement.
    const additionResult = await client.query(
      `INSERT INTO stock_movement_batch_additions (
         stock_movement_id,
         batch_id,
         quantity,
         unit_cost_lbp
       )
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [movementId, batchId, data.quantity, data.purchasePriceLbp]
    )

    const additionId = String(additionResult.rows[0].id)

    // Record the immutable FIFO batch movement.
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
         reason,
         created_by
       )
       VALUES (
         $1, 'addition', $2, 0, $2,
         'stock_movement_batch_addition',
         $3, $4, $5, $6, $7
       )`,
      [
        batchId,
        data.quantity,
        additionId,
        `stock_movement_batch_addition:${additionId}`,
        movementId,
        'Manual stock addition',
        adminId
      ]
    )

    // Update product stock and latest reference prices.
    await client.query(
      `UPDATE products
        SET stock_quantity = $1,
            purchase_price_lbp = $2,
            updated_at = NOW()
        WHERE id = $3`,
      [stockAfter, data.purchasePriceLbp, productId]
    )

    await assertProductStockMatchesBatches(client, productId)

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error('Manual product stock addition rollback failed:', rollbackError)
    })

    throw error
  } finally {
    client.release()
  }
}

export async function correctBatchExpiryDates(
  adminId: string,
  productId: string,
  batchId: string,
  expiryDate: string | null,
  alertDate: string | null,
  reason: string
): Promise<void> {
  validateId(adminId, 'admin ID')
  validateId(productId, 'product ID')
  validateId(batchId, 'batch ID')

  const cleanReason = validateReason(reason)

  const isValidDate = (value: string): boolean => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false

    const date = new Date(`${value}T00:00:00.000Z`)

    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  }

  if (Boolean(expiryDate) !== Boolean(alertDate)) {
    throw new Error('Enter both expiry date and alert date.')
  }

  if (expiryDate && alertDate) {
    if (!isValidDate(expiryDate) || !isValidDate(alertDate)) {
      throw new Error('Enter valid expiry and alert dates.')
    }

    if (alertDate > expiryDate) {
      throw new Error('Alert date cannot be later than expiry date.')
    }
  }

  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const adminResult = await client.query(
      `SELECT id
       FROM users
       WHERE id = $1
         AND role = 'admin'
         AND is_active = TRUE
       FOR SHARE`,
      [adminId]
    )

    if (adminResult.rowCount !== 1) {
      throw new Error('Only an active Admin can edit FIFO batch expiry dates.')
    }

    const productResult = await client.query(
      `SELECT id
       FROM products
       WHERE id = $1
       FOR UPDATE`,
      [productId]
    )

    if (productResult.rowCount !== 1) {
      throw new Error('Product not found.')
    }

    const batchResult = await client.query(
      `SELECT
     id,
     expiry_date::text AS expiry_date,
     alert_date::text AS alert_date
   FROM product_batches
   WHERE id = $1
     AND product_id = $2
   FOR UPDATE`,
      [batchId, productId]
    )

    if (batchResult.rowCount !== 1) {
      throw new Error('Selected batch does not belong to this product.')
    }

    const batch = batchResult.rows[0]

    const previousExpiryDate: string | null = batch.expiry_date ?? null

    const previousAlertDate: string | null = batch.alert_date ?? null

    if (previousExpiryDate === expiryDate && previousAlertDate === alertDate) {
      throw new Error('The expiry information is unchanged.')
    }

    await client.query(
      `UPDATE product_batches
       SET expiry_date = $1,
           alert_date = $2
       WHERE id = $3
         AND product_id = $4`,
      [expiryDate, alertDate, batchId, productId]
    )

    await client.query(
      `INSERT INTO product_batch_expiry_history (
         batch_id,
         previous_expiry_date,
         new_expiry_date,
         previous_alert_date,
         new_alert_date,
         reason,
         changed_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [batchId, previousExpiryDate, expiryDate, previousAlertDate, alertDate, cleanReason, adminId]
    )

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error('Batch expiry correction rollback failed:', rollbackError)
    })

    throw error
  } finally {
    client.release()
  }
}

/**
 * Correct the approved cost of one FIFO batch.
 *
 * If the previous cost was unknown, resolve previously unknown
 * historical allocation costs for this batch.
 *
 * Previously known allocation costs are never overwritten.
 */
export async function correctBatchCost(
  adminId: string,
  productId: string,
  batchId: string,
  newUnitCostLbp: number,
  reason: string
): Promise<void> {
  validateId(adminId, 'admin ID')
  validateId(productId, 'product ID')
  validateId(batchId, 'batch ID')
  validateCost(newUnitCostLbp)

  const cleanReason = validateReason(reason)
  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const adminResult = await client.query(
      `SELECT id
       FROM users
       WHERE id = $1
         AND role = 'admin'
         AND is_active = TRUE
       FOR SHARE`,
      [adminId]
    )

    if (adminResult.rowCount !== 1) {
      throw new Error('Only an active Admin can correct FIFO batch costs.')
    }

    // Lock the product to serialize inventory operations.
    const productResult = await client.query(
      `SELECT id
       FROM products
       WHERE id = $1
       FOR UPDATE`,
      [productId]
    )

    if (productResult.rowCount !== 1) {
      throw new Error('Product not found.')
    }
    await assertProductStockMatchesBatches(client, productId)
    const batchResult = await client.query(
      `SELECT id, unit_cost_lbp, remaining_quantity
       FROM product_batches
       WHERE id = $1
         AND product_id = $2
       FOR UPDATE`,
      [batchId, productId]
    )

    if (batchResult.rowCount !== 1) {
      throw new Error('The selected batch does not belong to this product.')
    }

    const batch = batchResult.rows[0]

    const previousCost = batch.unit_cost_lbp === null ? null : Number(batch.unit_cost_lbp)

    const previousRemaining = Number(batch.remaining_quantity)

    if (previousCost === newUnitCostLbp) {
      throw new Error('The new purchase cost is the same as the current cost.')
    }

    // Update the selected batch only.
    await client.query(
      `UPDATE product_batches
       SET unit_cost_lbp = $1
       WHERE id = $2
         AND product_id = $3`,
      [newUnitCostLbp, batchId, productId]
    )

    let correctedSaleAllocations = 0
    let correctedRemovalAllocations = 0
    let correctedAdditionRecords = 0

    // Only resolve historical allocations if the batch previously
    // had an unknown cost. Never overwrite known historical costs.
    if (previousCost === null) {
      const salesCorrection = await client.query(
        `UPDATE sale_batch_allocations
         SET unit_cost_lbp = $1
         WHERE batch_id = $2
           AND unit_cost_lbp IS NULL`,
        [newUnitCostLbp, batchId]
      )

      correctedSaleAllocations = salesCorrection.rowCount ?? 0

      const removalCorrection = await client.query(
        `UPDATE stock_movement_batch_allocations
         SET unit_cost_lbp = $1
         WHERE batch_id = $2
           AND unit_cost_lbp IS NULL`,
        [newUnitCostLbp, batchId]
      )

      correctedRemovalAllocations = removalCorrection.rowCount ?? 0

      const additionCorrection = await client.query(
        `UPDATE stock_movement_batch_additions
         SET unit_cost_lbp = $1
         WHERE batch_id = $2
           AND unit_cost_lbp IS NULL`,
        [newUnitCostLbp, batchId]
      )

      correctedAdditionRecords = additionCorrection.rowCount ?? 0
    }

    // Record the complete correction audit.
    await client.query(
      `INSERT INTO product_batch_adjustment_history (
         batch_id,
         related_batch_id,
         adjustment_type,
         previous_unit_cost_lbp,
         new_unit_cost_lbp,
         previous_remaining_quantity,
         new_remaining_quantity,
         quantity_change,
         reason,
         changed_by,
         resolved_sale_allocations,
         resolved_removal_allocations,
         resolved_addition_records
       )
       VALUES (
         $1, NULL, 'cost_correction', $2, $3, $4, $4, 0,
         $5, $6, $7, $8, $9
       )`,
      [
        batchId,
        previousCost,
        newUnitCostLbp,
        previousRemaining,
        cleanReason,
        adminId,
        correctedSaleAllocations,
        correctedRemovalAllocations,
        correctedAdditionRecords
      ]
    )

    await client.query('COMMIT')

    console.info('FIFO batch cost correction completed:', {
      batchId,
      previousCost,
      newUnitCostLbp,
      correctedSaleAllocations,
      correctedRemovalAllocations,
      correctedAdditionRecords
    })
  } catch (error) {
    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error('FIFO batch cost correction rollback failed:', rollbackError)
    })

    throw error
  } finally {
    client.release()
  }
}

/**
 * Correct the effective quantity of a selected FIFO cost group.
 *
 * Decreases are removed from the selected batch.
 * Increases create a separately traceable adjustment batch
 * using the selected batch's approved cost.
 */
export async function correctBatchQuantity(
  adminId: string,
  productId: string,
  batchId: string,
  targetQuantity: number,
  reason: string
): Promise<{ adjustmentBatchId: string | null }> {
  validateId(adminId, 'admin ID')
  validateId(productId, 'product ID')
  validateId(batchId, 'batch ID')

  const cleanReason = validateReason(reason)

  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const adminResult = await client.query(
      `SELECT id
       FROM users
       WHERE id = $1
         AND role = 'admin'
         AND is_active = TRUE
       FOR SHARE`,
      [adminId]
    )

    if (adminResult.rowCount !== 1) {
      throw new Error('Only an active Admin can correct FIFO quantities.')
    }

    const productResult = await client.query(
      `SELECT id, unit_type, stock_quantity, is_active
       FROM products
       WHERE id = $1
       FOR UPDATE`,
      [productId]
    )

    if (productResult.rowCount !== 1) {
      throw new Error('Product not found.')
    }
    await assertProductStockMatchesBatches(client, productId)
    const product = productResult.rows[0]

    if (!product.is_active) {
      throw new Error('Cannot correct stock for an inactive product.')
    }

    if (!Number.isFinite(targetQuantity) || targetQuantity < 0) {
      throw new Error('Invalid target quantity.')
    }

    if (product.unit_type === 'piece' && !Number.isInteger(targetQuantity)) {
      throw new Error('Piece quantities must be whole numbers.')
    }

    if (Math.abs(targetQuantity * 1000 - Math.round(targetQuantity * 1000)) > 0.000001) {
      throw new Error('Quantity cannot have more than three decimal places.')
    }

    const batchResult = await client.query(
      `SELECT
        id,
        remaining_quantity,
        unit_cost_lbp,
        expiry_date,
        alert_date
      FROM product_batches
      WHERE id = $1
        AND product_id = $2
      FOR UPDATE`,
      [batchId, productId]
    )

    if (batchResult.rowCount !== 1) {
      throw new Error('Selected batch does not belong to this product.')
    }

    const batch = batchResult.rows[0]
    const previousRemaining = Number(batch.remaining_quantity)
    const difference = targetQuantity - previousRemaining

    if (Math.abs(difference) < 0.000001) {
      throw new Error('The target quantity is unchanged.')
    }

    const before = Number(product.stock_quantity)
    const after = before + difference

    if (after < 0) {
      throw new Error('Insufficient total product stock.')
    }

    let adjustmentBatchId: string | null = null
    let stockMovementId = ''
    if (difference < 0) {
      const quantityToRemove = Math.abs(difference)

      // Reduce only the selected batch.
      const updateResult = await client.query(
        `UPDATE product_batches
         SET remaining_quantity = remaining_quantity - $1
         WHERE id = $2
           AND product_id = $3
           AND remaining_quantity >= $1
         RETURNING id`,
        [quantityToRemove, batchId, productId]
      )

      if (updateResult.rowCount !== 1) {
        throw new Error('Could not correct the selected batch quantity.')
      }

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
         VALUES ($1, $2, 'removal', $3, $4, $5, $6)
         RETURNING id`,
        [productId, adminId, -quantityToRemove, before, after, cleanReason]
      )

      stockMovementId = String(movementResult.rows[0].id)

      await client.query(
        `INSERT INTO stock_movement_batch_allocations (
           stock_movement_id,
           batch_id,
           quantity,
           unit_cost_lbp
         )
         VALUES ($1, $2, $3, $4)`,
        [String(movementResult.rows[0].id), batchId, quantityToRemove, batch.unit_cost_lbp]
      )
    } else {
      // Never rewrite the original purchase quantity.
      // Create a separate batch at the same approved cost.
      const quantityToAdd = difference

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
        [productId, adminId, quantityToAdd, before, after, cleanReason]
      )
      stockMovementId = String(movementResult.rows[0].id)

      const newBatchResult = await client.query(
        `INSERT INTO product_batches (
        product_id,
        purchase_item_id,
        batch_type,
        original_quantity,
        remaining_quantity,
        unit_cost_lbp,
        created_by,
        expiry_date,
        alert_date
      )
      VALUES ($1, NULL, 'adjustment', $2, $2, $3, $4, $5, $6)
      RETURNING id`,
        [
          productId,
          quantityToAdd,
          batch.unit_cost_lbp,
          adminId,
          batch.expiry_date,
          batch.alert_date
        ]
      )

      adjustmentBatchId = String(newBatchResult.rows[0].id)

      await client.query(
        `INSERT INTO stock_movement_batch_additions (
           stock_movement_id,
           batch_id,
           quantity,
           unit_cost_lbp
         )
         VALUES ($1, $2, $3, $4)`,
        [String(movementResult.rows[0].id), adjustmentBatchId, quantityToAdd, batch.unit_cost_lbp]
      )
    }

    await client.query(
      `UPDATE products
       SET stock_quantity = $1,
           updated_at = NOW()
       WHERE id = $2`,
      [after, productId]
    )

    const adjustmentHistoryResult = await client.query(
      `INSERT INTO product_batch_adjustment_history (
         batch_id,
         related_batch_id,
         adjustment_type,
         previous_unit_cost_lbp,
         new_unit_cost_lbp,
         previous_remaining_quantity,
         new_remaining_quantity,
         quantity_change,
         reason,
         changed_by
       )
       VALUES ($1, $2, 'quantity_correction', $3, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [
        difference > 0 ? adjustmentBatchId : batchId,
        difference > 0 ? batchId : null,
        batch.unit_cost_lbp,
        difference > 0 ? 0 : previousRemaining,
        difference > 0 ? difference : targetQuantity,
        difference,
        cleanReason,
        adminId
      ]
    )

    const adjustmentHistoryId = String(adjustmentHistoryResult.rows[0].id)

    const affectedBatchId = difference > 0 ? adjustmentBatchId! : batchId

    const previousBatchQuantity = difference > 0 ? 0 : previousRemaining
    const resultingBatchQuantity = difference > 0 ? difference : targetQuantity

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
         adjustment_history_id,
         reason,
         created_by
       )
       VALUES ($1, 'quantity_correction', $2, $3, $4, 'quantity_correction', $5, $6, $7, $8, $9, $10)`,
      [
        affectedBatchId,
        difference,
        previousBatchQuantity,
        resultingBatchQuantity,
        adjustmentHistoryId,
        `quantity_correction:${adjustmentHistoryId}`,
        stockMovementId,
        adjustmentHistoryId,
        cleanReason,
        adminId
      ]
    )

    await assertProductStockMatchesBatches(client, productId)
    await client.query('COMMIT')

    return { adjustmentBatchId }
  } catch (error) {
    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error('FIFO quantity correction rollback failed:', rollbackError)
    })

    throw error
  } finally {
    client.release()
  }
}

export async function correctBatchDetails(
  adminId: string,
  productId: string,
  batchId: string,
  newUnitCostLbp: number | null,
  supplierName: string,
  invoiceNumber: string,
  reason: string
): Promise<void> {
  validateId(adminId, 'admin ID')
  validateId(productId, 'product ID')
  validateId(batchId, 'batch ID')

  if (newUnitCostLbp !== null) {
    validateCost(newUnitCostLbp)
  }

  const cleanReason = validateReason(reason)
  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const adminResult = await client.query(
      `SELECT id
       FROM users
       WHERE id = $1
         AND role = 'admin'
         AND is_active = TRUE
       FOR SHARE`,
      [adminId]
    )

    if (adminResult.rowCount !== 1) {
      throw new Error('Only an active Admin can manage FIFO batches.')
    }

    const productResult = await client.query(
      `SELECT id, is_active
       FROM products
       WHERE id = $1
       FOR UPDATE`,
      [productId]
    )

    if (productResult.rowCount !== 1) {
      throw new Error('Product not found.')
    }

    const product = productResult.rows[0]

    if (!product.is_active) {
      throw new Error('Cannot manage batches of an inactive product.')
    }

    await assertProductStockMatchesBatches(client, productId)

    const batchResult = await client.query(
      `SELECT
     pb.id,
     pb.unit_cost_lbp,
     pb.original_quantity,
     pb.remaining_quantity,
     pb.supplier_name_override,
     pb.invoice_number_override,
     COALESCE(pb.supplier_name_override, sp.supplier_name) AS supplier_name,
     COALESCE(pb.invoice_number_override, sp.invoice_number) AS invoice_number
   FROM product_batches pb
   LEFT JOIN supplier_purchase_items spi
     ON spi.id = pb.purchase_item_id
   LEFT JOIN supplier_purchases sp
     ON sp.id = spi.purchase_id
   WHERE pb.id = $1
     AND pb.product_id = $2
   FOR UPDATE OF pb`,
      [batchId, productId]
    )

    if (batchResult.rowCount !== 1) {
      throw new Error('Selected batch does not belong to this product.')
    }

    const batch = batchResult.rows[0]
    const previousCost = batch.unit_cost_lbp === null ? null : Number(batch.unit_cost_lbp)
    const previousQuantity = Number(batch.remaining_quantity)

    const cleanSupplierName = supplierName.trim()
    const cleanInvoiceNumber = invoiceNumber.trim()

    if (cleanSupplierName.length > 150) {
      throw new Error('Supplier name cannot exceed 150 characters.')
    }

    if (cleanInvoiceNumber.length > 150) {
      throw new Error('Invoice number cannot exceed 150 characters.')
    }

    const supplierChanged = cleanSupplierName !== (batch.supplier_name ?? '')

    const invoiceChanged = cleanInvoiceNumber !== (batch.invoice_number ?? '')

    const costChanged = newUnitCostLbp !== null && newUnitCostLbp !== previousCost

    if (!costChanged && !supplierChanged && !invoiceChanged) {
      throw new Error('No changes were made to this batch.')
    }

    if (supplierChanged || invoiceChanged) {
      await client.query(
        `UPDATE product_batches
     SET supplier_name_override =
           CASE WHEN $1 THEN NULLIF($2, '') ELSE supplier_name_override END,
         invoice_number_override =
           CASE WHEN $3 THEN NULLIF($4, '') ELSE invoice_number_override END
     WHERE id = $5
       AND product_id = $6`,
        [supplierChanged, cleanSupplierName, invoiceChanged, cleanInvoiceNumber, batchId, productId]
      )

      await client.query(
        `INSERT INTO product_batch_metadata_history (
       batch_id,
       previous_supplier_name,
       new_supplier_name,
       previous_invoice_number,
       new_invoice_number,
       reason,
       changed_by
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          batchId,
          batch.supplier_name,
          cleanSupplierName || null,
          batch.invoice_number,
          cleanInvoiceNumber || null,
          cleanReason,
          adminId
        ]
      )
    }
    // Correct the purchase cost of the selected batch only.
    if (costChanged) {
      await client.query(
        `UPDATE product_batches
         SET unit_cost_lbp = $1
         WHERE id = $2
           AND product_id = $3`,
        [newUnitCostLbp, batchId, productId]
      )

      // Resolve previously unknown historical costs only.
      if (previousCost === null) {
        await client.query(
          `UPDATE sale_batch_allocations
           SET unit_cost_lbp = $1
           WHERE batch_id = $2
             AND unit_cost_lbp IS NULL`,
          [newUnitCostLbp, batchId]
        )

        await client.query(
          `UPDATE stock_movement_batch_allocations
           SET unit_cost_lbp = $1
           WHERE batch_id = $2
             AND unit_cost_lbp IS NULL`,
          [newUnitCostLbp, batchId]
        )

        await client.query(
          `UPDATE stock_movement_batch_additions
           SET unit_cost_lbp = $1
           WHERE batch_id = $2
             AND unit_cost_lbp IS NULL`,
          [newUnitCostLbp, batchId]
        )
      }

      await client.query(
        `INSERT INTO product_batch_adjustment_history (
           batch_id,
           related_batch_id,
           adjustment_type,
           previous_unit_cost_lbp,
           new_unit_cost_lbp,
           previous_remaining_quantity,
           new_remaining_quantity,
           quantity_change,
           reason,
           changed_by
         )
         VALUES ($1, NULL, 'cost_correction', $2, $3, $4, $5, 0, $6, $7)`,
        [
          batchId,
          previousCost,
          newUnitCostLbp,
          previousQuantity,
          previousQuantity,
          cleanReason,
          adminId
        ]
      )
    }

    await assertProductStockMatchesBatches(client, productId)

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error('Combined batch correction rollback failed:', rollbackError)
    })

    throw error
  } finally {
    client.release()
  }
}

/**
 * Preview physical stock reconciliation.
 *
 * This function is READ-ONLY.
 * It never modifies products, batches or stock movements.
 */

/**
 * Preview physical stock reconciliation.
 * Read-only: never modifies inventory.
 */
export async function previewStockReconciliation(
  adminId: string,
  productId: string,
  physicalStock: number,
  allocations: StockReconciliationAllocation[]
): Promise<StockReconciliationPreview> {
  validateId(adminId, 'admin ID')
  validateId(productId, 'product ID')
  await validateActiveAdmin(adminId)

  if (!Array.isArray(allocations)) {
    throw new Error('Invalid reconciliation allocations.')
  }

  if (!Number.isFinite(physicalStock) || physicalStock < 0) {
    throw new Error('Invalid physical stock quantity.')
  }

  const productResult = await pool.query(
    `SELECT id, name, unit_type, stock_quantity
     FROM products
     WHERE id = $1
       AND is_active = TRUE`,
    [productId]
  )

  if (productResult.rowCount !== 1) {
    throw new Error('Product not found or inactive.')
  }

  const product = productResult.rows[0]
  const currentStock = Number(product.stock_quantity)

  if (product.unit_type === 'piece' && !Number.isInteger(physicalStock)) {
    throw new Error('Piece quantities must be whole numbers.')
  }

  if (Math.abs(physicalStock * 1000 - Math.round(physicalStock * 1000)) > 0.000001) {
    throw new Error('Physical quantity cannot exceed three decimal places.')
  }

  const batchResult = await pool.query(
    `SELECT id, batch_type, remaining_quantity, unit_cost_lbp
     FROM product_batches
     WHERE product_id = $1
     ORDER BY received_at ASC, id ASC`,
    [productId]
  )

  const fifoRemaining = batchResult.rows.reduce(
    (total, batch) => total + Number(batch.remaining_quantity),
    0
  )

  if (Math.abs(currentStock - fifoRemaining) > 0.001) {
    throw new Error(
      'Current product stock does not match FIFO batches. ' +
        'Resolve the existing discrepancy before reconciliation.'
    )
  }

  const difference = physicalStock - currentStock
  const requiredQuantity = Math.abs(difference)

  if (requiredQuantity < 0.001) {
    if (allocations.length > 0) {
      throw new Error('No reconciliation allocations are needed.')
    }

    return {
      productId,
      productName: product.name,
      unitType: product.unit_type,
      currentStock,
      physicalStock,
      difference,
      allocations: []
    }
  }

  if (allocations.length === 0) {
    throw new Error('Allocate the entire stock difference between batches.')
  }

  // Combine duplicate batch selections before validating quantities.
  const grouped = new Map<string, number>()

  for (const allocation of allocations) {
    if (!allocation || !Number.isFinite(allocation.quantity) || allocation.quantity <= 0) {
      throw new Error('Invalid reconciliation allocation.')
    }

    validateQuantity(allocation.quantity, product.unit_type)

    if (difference < 0 && allocation.batchId === null) {
      throw new Error('A specific batch must be selected for stock removal.')
    }

    const key = allocation.batchId ?? '__UNKNOWN_COST__'

    if (key !== '__UNKNOWN_COST__') {
      validateId(key, 'batch ID')
    }

    grouped.set(key, (grouped.get(key) ?? 0) + allocation.quantity)
  }

  const allocatedTotal = Array.from(grouped.values()).reduce(
    (total, quantity) => total + quantity,
    0
  )

  if (Math.abs(allocatedTotal - requiredQuantity) > 0.001) {
    throw new Error(`Allocations must equal the stock difference of ${requiredQuantity}.`)
  }

  const batchesById = new Map(batchResult.rows.map((batch) => [String(batch.id), batch]))

  const previewAllocations: StockReconciliationPreview['allocations'] = []

  // Validate combined quantities and build the preview.
  for (const [key, quantity] of grouped) {
    if (key === '__UNKNOWN_COST__') {
      previewAllocations.push({
        batchId: '',
        batchType: 'adjustment',
        unitCostLbp: null,
        currentRemaining: 0,
        quantityChange: quantity,
        resultingRemaining: quantity
      })

      continue
    }

    const batch = batchesById.get(key)

    if (!batch) {
      throw new Error('A selected batch does not belong to this product.')
    }

    const remaining = Number(batch.remaining_quantity)
    const unitCostLbp = batch.unit_cost_lbp === null ? null : Number(batch.unit_cost_lbp)

    if (difference < 0) {
      if (quantity > remaining) {
        throw new Error(`Insufficient quantity in batch ${key}. Available: ${remaining}.`)
      }

      previewAllocations.push({
        batchId: key,
        batchType: batch.batch_type,
        unitCostLbp,
        currentRemaining: remaining,
        quantityChange: -quantity,
        resultingRemaining: remaining - quantity
      })
    } else {
      previewAllocations.push({
        batchId: key,
        batchType: 'adjustment',
        unitCostLbp,
        currentRemaining: 0,
        quantityChange: quantity,
        resultingRemaining: quantity
      })
    }
  }

  return {
    productId,
    productName: product.name,
    unitType: product.unit_type,
    currentStock,
    physicalStock,
    difference,
    allocations: previewAllocations
  }
}

/**
 * Apply an Admin-confirmed physical stock reconciliation.
 *
 * Revalidates all quantities inside a transaction.
 * Does not trust a previously generated preview.
 */
export async function applyStockReconciliation(
  adminId: string,
  productId: string,
  physicalStock: number,
  expectedCurrentStock: number,
  allocations: StockReconciliationAllocation[],
  reason: string
): Promise<{ createdBatchIds: string[] }> {
  validateId(adminId, 'admin ID')
  validateId(productId, 'product ID')

  const cleanReason = validateReason(reason)

  if (!Number.isFinite(expectedCurrentStock) || expectedCurrentStock < 0) {
    throw new Error('Invalid expected stock quantity.')
  }

  if (!Array.isArray(allocations)) {
    throw new Error('Invalid reconciliation allocations.')
  }

  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const adminResult = await client.query(
      `SELECT id
       FROM users
       WHERE id = $1
         AND role = 'admin'
         AND is_active = TRUE
       FOR SHARE`,
      [adminId]
    )

    if (adminResult.rowCount !== 1) {
      throw new Error('Only an active Admin can reconcile stock.')
    }

    // Lock the product before accessing its FIFO batches.
    const productResult = await client.query(
      `SELECT id, name, unit_type, stock_quantity, is_active
       FROM products
       WHERE id = $1
       FOR UPDATE`,
      [productId]
    )

    if (productResult.rowCount !== 1) {
      throw new Error('Product not found.')
    }

    const product = productResult.rows[0]

    if (!product.is_active) {
      throw new Error('Cannot reconcile an inactive product.')
    }

    if (!Number.isFinite(physicalStock) || physicalStock < 0) {
      throw new Error('Invalid physical stock quantity.')
    }

    if (product.unit_type === 'piece' && !Number.isInteger(physicalStock)) {
      throw new Error('Piece quantities must be whole numbers.')
    }

    if (Math.abs(physicalStock * 1000 - Math.round(physicalStock * 1000)) > 0.000001) {
      throw new Error('Physical quantity cannot exceed three decimal places.')
    }

    // Lock all batches in a consistent order.
    const batchesResult = await client.query(
      `SELECT id, batch_type, remaining_quantity, unit_cost_lbp
       FROM product_batches
       WHERE product_id = $1
       ORDER BY id ASC
       FOR UPDATE`,
      [productId]
    )

    const before = Number(product.stock_quantity)

    if (Math.abs(before - expectedCurrentStock) > 0.001) {
      throw new Error(
        'Product stock changed after the preview. ' +
          'Generate a new reconciliation preview before confirming.'
      )
    }

    const fifoRemaining = batchesResult.rows.reduce(
      (total, batch) => total + Number(batch.remaining_quantity),
      0
    )

    if (Math.abs(before - fifoRemaining) > 0.001) {
      throw new Error(
        'Existing product stock does not match FIFO batches. ' +
          'Resolve the discrepancy before reconciliation.'
      )
    }

    const difference = physicalStock - before

    if (Math.abs(difference) < 0.001) {
      throw new Error('Physical stock already matches the POS quantity.')
    }

    if (allocations.length === 0) {
      throw new Error('Batch allocations are required.')
    }

    // Combine repeated selections of the same batch.
    const grouped = new Map<string, number>()

    for (const allocation of allocations) {
      if (!allocation || !Number.isFinite(allocation.quantity) || allocation.quantity <= 0) {
        throw new Error('Invalid reconciliation allocation.')
      }

      validateQuantity(allocation.quantity, product.unit_type)

      const key = allocation.batchId ?? '__UNKNOWN_COST__'

      if (difference < 0 && allocation.batchId === null) {
        throw new Error('Select a specific batch for every stock removal.')
      }

      grouped.set(key, (grouped.get(key) ?? 0) + allocation.quantity)
    }

    const totalAllocated = Array.from(grouped.values()).reduce(
      (total, quantity) => total + quantity,
      0
    )

    if (Math.abs(totalAllocated - Math.abs(difference)) > 0.001) {
      throw new Error(`Allocations must equal the stock difference of ${Math.abs(difference)}.`)
    }

    const batchesById = new Map(batchesResult.rows.map((batch) => [String(batch.id), batch]))

    // Validate every selected batch before making any changes.
    for (const [key, quantity] of grouped) {
      if (key === '__UNKNOWN_COST__') {
        if (difference < 0) {
          throw new Error('Unknown-cost allocation cannot be used for removal.')
        }
        continue
      }

      validateId(key, 'batch ID')

      const batch = batchesById.get(key)

      if (!batch) {
        throw new Error('A selected batch does not belong to this product.')
      }

      if (difference < 0 && quantity > Number(batch.remaining_quantity)) {
        throw new Error(
          `Insufficient stock in batch ${key}. ` + `Available: ${batch.remaining_quantity}.`
        )
      }
    }

    const reconciliationResult = await client.query(
      `INSERT INTO inventory_reconciliations (
     product_id,
     previous_stock,
     physical_stock,
     quantity_change,
     reason,
     created_by
   )
   VALUES ($1, $2, $3, $4, $5, $6)
   RETURNING id`,
      [productId, before, physicalStock, difference, cleanReason, adminId]
    )

    const reconciliationId = String(reconciliationResult.rows[0].id)

    let runningStock = before
    const createdBatchIds: string[] = []

    for (const [key, quantity] of grouped) {
      const isAddition = difference > 0
      const batch = key === '__UNKNOWN_COST__' ? null : batchesById.get(key)

      const unitCostLbp = batch?.unit_cost_lbp ?? null
      const after = runningStock + (isAddition ? quantity : -quantity)

      let affectedBatchId: string
      let previousRemaining: number
      let resultingRemaining: number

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
          isAddition ? 'addition' : 'removal',
          isAddition ? quantity : -quantity,
          runningStock,
          after,
          cleanReason
        ]
      )

      const movementId = String(movementResult.rows[0].id)

      if (isAddition) {
        // Each addition becomes a separate traceable adjustment batch.
        const newBatchResult = await client.query(
          `INSERT INTO product_batches (
             product_id,
             purchase_item_id,
             batch_type,
             original_quantity,
             remaining_quantity,
             unit_cost_lbp,
             created_by
           )
           VALUES ($1, NULL, 'adjustment', $2, $2, $3, $4)
           RETURNING id`,
          [productId, quantity, unitCostLbp, adminId]
        )

        const newBatchId = String(newBatchResult.rows[0].id)
        createdBatchIds.push(newBatchId)

        affectedBatchId = newBatchId
        previousRemaining = 0
        resultingRemaining = quantity

        await client.query(
          `INSERT INTO stock_movement_batch_additions (
             stock_movement_id,
             batch_id,
             quantity,
             unit_cost_lbp
           )
           VALUES ($1, $2, $3, $4)`,
          [movementId, newBatchId, quantity, unitCostLbp]
        )

        await client.query(
          `INSERT INTO product_batch_adjustment_history (
             batch_id,
             related_batch_id,
             adjustment_type,
             previous_unit_cost_lbp,
             new_unit_cost_lbp,
             previous_remaining_quantity,
             new_remaining_quantity,
             quantity_change,
             reason,
             changed_by
           )
           VALUES ($1, $2, 'physical_reconciliation', $3, $3, 0, $4, $4, $5, $6)`,
          [newBatchId, batch ? key : null, unitCostLbp, quantity, cleanReason, adminId]
        )
      } else {
        // Remove only from the specifically selected batch.
        const updateResult = await client.query(
          `UPDATE product_batches
           SET remaining_quantity = remaining_quantity - $1
           WHERE id = $2
             AND product_id = $3
             AND remaining_quantity >= $1
           RETURNING id`,
          [quantity, key, productId]
        )

        if (updateResult.rowCount !== 1) {
          throw new Error('Could not remove stock from the selected batch.')
        }

        affectedBatchId = key
        previousRemaining = Number(batch!.remaining_quantity)
        resultingRemaining = previousRemaining - quantity

        await client.query(
          `INSERT INTO stock_movement_batch_allocations (
             stock_movement_id,
             batch_id,
             quantity,
             unit_cost_lbp
           )
           VALUES ($1, $2, $3, $4)`,
          [movementId, key, quantity, unitCostLbp]
        )

        await client.query(
          `INSERT INTO product_batch_adjustment_history (
             batch_id,
             related_batch_id,
             adjustment_type,
             previous_unit_cost_lbp,
             new_unit_cost_lbp,
             previous_remaining_quantity,
             new_remaining_quantity,
             quantity_change,
             reason,
             changed_by
           )
           VALUES ($1, NULL, 'physical_reconciliation', $2, $2, $3, $4, $5, $6, $7)`,
          [
            key,
            unitCostLbp,
            Number(batch!.remaining_quantity),
            Number(batch!.remaining_quantity) - quantity,
            -quantity,
            cleanReason,
            adminId
          ]
        )
      }

      const reconciliationAllocationResult = await client.query(
        `INSERT INTO inventory_reconciliation_allocations (
          reconciliation_id,
          batch_id,
          stock_movement_id,
          previous_remaining_quantity,
          quantity_change,
          resulting_remaining_quantity,
          unit_cost_lbp
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id`,
        [
          reconciliationId,
          affectedBatchId,
          movementId,
          previousRemaining,
          isAddition ? quantity : -quantity,
          resultingRemaining,
          unitCostLbp
        ]
      )

      const reconciliationAllocationId = String(reconciliationAllocationResult.rows[0].id)

      // Record the exact FIFO batch balance change.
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
          reconciliation_allocation_id,
          reason,
          created_by
        )
        VALUES (
          $1, 'physical_reconciliation', $2, $3, $4,
          'inventory_reconciliation_allocation',
          $5, $6, $7, $8, $9, $10
        )`,
        [
          affectedBatchId,
          isAddition ? quantity : -quantity,
          previousRemaining,
          resultingRemaining,
          reconciliationAllocationId,
          `inventory_reconciliation_allocation:${reconciliationAllocationId}`,
          movementId,
          reconciliationAllocationId,
          cleanReason,
          adminId
        ]
      )

      runningStock = after
    }

    await client.query(
      `UPDATE products
       SET stock_quantity = $1,
           updated_at = NOW()
       WHERE id = $2`,
      [physicalStock, productId]
    )

    await assertProductStockMatchesBatches(client, productId)

    await client.query('COMMIT')

    return { createdBatchIds }
  } catch (error) {
    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error('Physical stock reconciliation rollback failed:', rollbackError)
    })

    throw error
  } finally {
    client.release()
  }
}

export interface InventoryReconciliationHistory {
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
}

export async function getInventoryReconciliationHistory(
  adminId: string,
  productId: string,
  selectedMonth?: string | null
): Promise<InventoryReconciliationHistory[]> {
  await validateActiveAdmin(adminId)
  validateId(productId, 'product ID')
  if (
    selectedMonth !== undefined &&
    selectedMonth !== null &&
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(selectedMonth)
  ) {
    throw new Error('Invalid reconciliation history month.')
  }

  const result = await pool.query(
    `SELECT
       r.id::text AS id,
       r.product_id::text AS product_id,
       p.name AS product_name,
       r.previous_stock::numeric AS previous_stock,
       r.physical_stock::numeric AS physical_stock,
       r.quantity_change::numeric AS quantity_change,
       r.reason,
       u.full_name AS created_by_name,
       r.created_at,

       COALESCE(
         json_agg(
           json_build_object(
             'id', a.id::text,
             'batch_id', a.batch_id::text,
             'stock_movement_id', a.stock_movement_id::text,
             'batch_type', b.batch_type,
             'previous_remaining_quantity', a.previous_remaining_quantity,
             'quantity_change', a.quantity_change,
             'resulting_remaining_quantity', a.resulting_remaining_quantity,
             'unit_cost_lbp', a.unit_cost_lbp
           )
           ORDER BY a.id
         ) FILTER (WHERE a.id IS NOT NULL),
         '[]'::json
       ) AS allocations

     FROM inventory_reconciliations r
     JOIN products p ON p.id = r.product_id
     LEFT JOIN users u ON u.id = r.created_by
     LEFT JOIN inventory_reconciliation_allocations a
       ON a.reconciliation_id = r.id
     LEFT JOIN product_batches b ON b.id = a.batch_id

    WHERE r.product_id = $1
  AND (
    $2::text IS NULL
    OR TO_CHAR(r.created_at, 'YYYY-MM') = $2
  )

    GROUP BY r.id, p.name, u.full_name
    ORDER BY r.created_at DESC, r.id DESC
    LIMIT CASE
      WHEN $2::text IS NULL THEN 10
      ELSE NULL::bigint
    END`,
    [productId, selectedMonth ?? null]
  )

  return result.rows.map((row) => ({
    ...row,
    previous_stock: Number(row.previous_stock),
    physical_stock: Number(row.physical_stock),
    quantity_change: Number(row.quantity_change),
    allocations: (row.allocations ?? []).map(
      (allocation: {
        id: string
        batch_id: string
        stock_movement_id: string
        batch_type: string
        previous_remaining_quantity: string | number
        quantity_change: string | number
        resulting_remaining_quantity: string | number
        unit_cost_lbp: string | number | null
      }) => ({
        ...allocation,
        previous_remaining_quantity: Number(allocation.previous_remaining_quantity),
        quantity_change: Number(allocation.quantity_change),
        resulting_remaining_quantity: Number(allocation.resulting_remaining_quantity),
        unit_cost_lbp: allocation.unit_cost_lbp === null ? null : Number(allocation.unit_cost_lbp)
      })
    )
  }))
}

export interface BatchAuditEvent {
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
}

export async function getBatchAuditHistory(
  adminId: string,
  batchId: string,
  fromDate: string,
  toDate: string
): Promise<BatchAuditEvent[]> {
  await validateActiveAdmin(adminId)
  validateId(batchId, 'batch ID')

  const isValidDate = (value: string): boolean => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false

    const date = new Date(`${value}T00:00:00.000Z`)

    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  }

  if (!isValidDate(fromDate) || !isValidDate(toDate)) {
    throw new Error('Invalid batch activity date range.')
  }

  if (fromDate > toDate) {
    throw new Error('The start date cannot be later than the end date.')
  }

  const startAt = new Date(`${fromDate}T00:00:00`).toISOString()

  const endDate = new Date(`${toDate}T00:00:00`)
  endDate.setDate(endDate.getDate() + 1)

  const endAt = endDate.toISOString()

  const batchResult = await pool.query(
    `SELECT 1
   FROM product_batches
   WHERE id = $1

   UNION ALL

   SELECT 1
   FROM archived_batch_movements abm
   JOIN data_cleanup_runs dcr
     ON dcr.id = abm.cleanup_run_id
   WHERE abm.original_batch_id = $1
     AND dcr.status = 'completed'

   LIMIT 1`,
    [batchId]
  )

  if (batchResult.rowCount !== 1) {
    throw new Error('FIFO batch not found.')
  }

  const queries = await Promise.all([
    // Authoritative FIFO quantity movements.
    pool.query(
      `SELECT
         CASE
           WHEN pbm.movement_type = 'purchase'
             THEN 'supplier_purchase'
           WHEN pbm.movement_type = 'opening'
             THEN 'opening_stock'
           WHEN pbm.movement_type = 'addition'
             THEN 'stock_addition'
           WHEN pbm.movement_type = 'removal'
             THEN 'stock_removal'
           ELSE pbm.movement_type
         END AS event_type,

         pbm.id::text AS id,
         pbm.created_at,
         ABS(pbm.quantity_change)::numeric AS quantity,
         pbm.quantity_change::numeric AS quantity_change,
         pbm.previous_quantity::numeric AS previous_quantity,
         pbm.resulting_quantity::numeric AS new_quantity,

         COALESCE(
           sba.unit_cost_lbp,
           smba.unit_cost_lbp,
           smr.unit_cost_lbp,
           sr.unit_cost_lbp,
           pb.unit_cost_lbp
         )::numeric AS unit_cost_lbp,

         NULL::numeric AS previous_cost_lbp,
         NULL::numeric AS new_cost_lbp,

         COALESCE(sr.supplier_name, sp.supplier_name) AS supplier_name,
         COALESCE(sr.invoice_number, sp.invoice_number) AS invoice_number,

         s.sale_number::text AS receipt_number,
         cashier.full_name AS cashier_name,
         admin.full_name AS admin_name,

         pbm.reason,
         NULL::text AS related_batch_id

       FROM product_batch_movements pbm

       JOIN product_batches pb
         ON pb.id = pbm.batch_id

       LEFT JOIN users admin
         ON admin.id = pbm.created_by

       LEFT JOIN sales s
         ON s.id = pbm.sale_id

       LEFT JOIN users cashier
         ON cashier.id = s.cashier_id

       LEFT JOIN sale_batch_allocations sba
         ON sba.id = pbm.source_id
        AND pbm.source_type = 'sale_batch_allocation'

       LEFT JOIN stock_movement_batch_additions smba
         ON smba.id = pbm.source_id
        AND pbm.source_type IN (
          'stock_movement_batch_addition',
          'voided_sale_batch_addition'
        )

       LEFT JOIN stock_movement_batch_allocations smr
         ON smr.id = pbm.source_id
        AND pbm.source_type = 'stock_movement_batch_allocation'

       LEFT JOIN supplier_returns sr
         ON sr.id = pbm.supplier_return_id

       LEFT JOIN supplier_purchase_items spi
         ON spi.id = pb.purchase_item_id

       LEFT JOIN supplier_purchases sp
         ON sp.id = spi.purchase_id

       WHERE pbm.batch_id = $1
         AND pbm.created_at >= $2::timestamptz
         AND pbm.created_at < $3::timestamptz`,
      [batchId, startAt, endAt]
    ),

    // Original supplier purchase
    pool.query(
      `SELECT
         'supplier_purchase'::text AS event_type,
         pb.id::text AS id,
         pb.created_at,
         spi.quantity::numeric AS quantity,
         NULL::numeric AS previous_quantity,
         NULL::numeric AS new_quantity,
         pb.unit_cost_lbp::numeric AS unit_cost_lbp,
         NULL::numeric AS previous_cost_lbp,
         NULL::numeric AS new_cost_lbp,
         sp.supplier_name,
         sp.invoice_number,
         NULL::text AS receipt_number,
         NULL::text AS cashier_name,
         u.full_name AS admin_name,
         COALESCE(sp.notes, 'Original supplier purchase') AS reason,
         NULL::text AS related_batch_id
       FROM product_batches pb
       LEFT JOIN supplier_purchase_items spi
         ON spi.id = pb.purchase_item_id
       LEFT JOIN supplier_purchases sp
         ON sp.id = spi.purchase_id
       LEFT JOIN users u ON u.id = sp.created_by
      WHERE pb.id = $1
      AND pb.batch_type = 'purchase'
      AND pb.created_at >= $2::timestamptz
      AND pb.created_at < $3::timestamptz
      AND NOT EXISTS (
      SELECT 1
      FROM product_batch_movements pbm
      WHERE pbm.batch_id = pb.id
      AND pbm.movement_type = 'purchase'
      AND pbm.source_type IN (
      'initial_purchase_batch',
      'supplier_purchase_batch'
    )
)`,
      [batchId, startAt, endAt]
    ),

    // Manual stock additions
    pool.query(
      `SELECT
         'stock_addition'::text AS event_type,
         sm.id::text AS id,
         sm.created_at,
        smba.quantity::numeric AS quantity,
        sm.quantity_before::numeric AS previous_quantity,
        sm.quantity_after::numeric AS new_quantity,
         smba.unit_cost_lbp::numeric AS unit_cost_lbp,
         NULL::numeric AS previous_cost_lbp,
         NULL::numeric AS new_cost_lbp,
         NULL::text AS supplier_name,
         NULL::text AS invoice_number,
         NULL::text AS receipt_number,
         NULL::text AS cashier_name,
         u.full_name AS admin_name,
         sm.reason,
         NULL::text AS related_batch_id
       FROM stock_movement_batch_additions smba
       JOIN stock_movements sm
         ON sm.id = smba.stock_movement_id
       LEFT JOIN users u ON u.id = sm.user_id
      WHERE smba.batch_id = $1
      AND NOT EXISTS (
      SELECT 1
      FROM product_batch_movements pbm
      WHERE pbm.batch_id = smba.batch_id
        AND pbm.source_type = 'stock_movement_batch_addition'
        AND pbm.source_id = smba.id
      )
     AND sm.reason NOT LIKE 'Voided Sale #%'
    AND NOT EXISTS (
    SELECT 1
    FROM supplier_returns sr
    WHERE sr.stock_movement_id = sm.id
      AND sr.batch_id = smba.batch_id
  )
  AND NOT EXISTS (
    SELECT 1
    FROM supplier_return_corrections src
    JOIN supplier_returns sr
      ON sr.id = src.supplier_return_id
    WHERE src.stock_movement_id = sm.id
      AND sr.batch_id = smba.batch_id
  )
  AND NOT EXISTS (
    SELECT 1
    FROM product_batch_adjustment_history h
    WHERE h.batch_id = smba.batch_id
      AND h.adjustment_type IN (
        'quantity_correction',
        'physical_reconciliation'
      )
      AND h.reason = sm.reason
      AND h.changed_by = sm.user_id
      AND h.created_at BETWEEN
        sm.created_at - INTERVAL '10 seconds'
        AND sm.created_at + INTERVAL '10 seconds'
  )
        
    AND sm.created_at >= $2::timestamptz
  AND sm.created_at < $3::timestamptz`,
      [batchId, startAt, endAt]
    ),

    // Manual stock removals
    pool.query(
      `SELECT
         'stock_removal'::text AS event_type,
         sm.id::text AS id,
         sm.created_at,
         smba.quantity::numeric AS quantity,
         NULL::numeric AS previous_quantity,
         NULL::numeric AS new_quantity,
         smba.unit_cost_lbp::numeric AS unit_cost_lbp,
         NULL::numeric AS previous_cost_lbp,
         NULL::numeric AS new_cost_lbp,
         NULL::text AS supplier_name,
         NULL::text AS invoice_number,
         NULL::text AS receipt_number,
         NULL::text AS cashier_name,
         u.full_name AS admin_name,
         sm.reason,
         NULL::text AS related_batch_id
       FROM stock_movement_batch_allocations smba
       JOIN stock_movements sm
         ON sm.id = smba.stock_movement_id
       LEFT JOIN users u ON u.id = sm.user_id
     WHERE smba.batch_id = $1
     AND NOT EXISTS (
      SELECT 1
      FROM product_batch_movements pbm
      WHERE pbm.batch_id = smba.batch_id
        AND pbm.source_type = 'stock_movement_batch_allocation'
        AND pbm.source_id = smba.id
)
  AND NOT EXISTS (
    SELECT 1
    FROM supplier_returns sr
    WHERE sr.stock_movement_id = sm.id
      AND sr.batch_id = smba.batch_id
  )
  AND NOT EXISTS (
    SELECT 1
    FROM supplier_return_corrections src
    JOIN supplier_returns sr
      ON sr.id = src.supplier_return_id
    WHERE src.stock_movement_id = sm.id
      AND sr.batch_id = smba.batch_id
  )
  AND NOT EXISTS (
    SELECT 1
    FROM product_batch_adjustment_history h
    WHERE h.batch_id = smba.batch_id
      AND h.adjustment_type IN (
        'quantity_correction',
        'physical_reconciliation'
      )
      AND h.reason = sm.reason
      AND h.changed_by = sm.user_id
      AND h.created_at BETWEEN
        sm.created_at - INTERVAL '10 seconds'
        AND sm.created_at + INTERVAL '10 seconds'
  )
        
  AND sm.created_at >= $2::timestamptz
AND sm.created_at < $3::timestamptz`,
      [batchId, startAt, endAt]
    ),

    // Archived modern ledger quantity history.
    // Financial FIFO summaries are retained separately.
    pool.query(
      `SELECT
         'archived_summary'::text AS event_type,

         'ledger-archive-' || als.id::text AS id,

         als.last_movement_at AS created_at,

         als.last_movement_id::text AS history_sort_id,

         ABS(als.quantity_change)::numeric AS quantity,
         als.quantity_change::numeric AS quantity_change,

         als.previous_quantity::numeric AS previous_quantity,
         als.resulting_quantity::numeric AS new_quantity,

         NULL::numeric AS unit_cost_lbp,
         NULL::numeric AS previous_cost_lbp,
         NULL::numeric AS new_cost_lbp,

         NULL::text AS supplier_name,
         NULL::text AS invoice_number,
         NULL::text AS receipt_number,
         NULL::text AS cashier_name,
         NULL::text AS admin_name,

         CONCAT(
           'Historical ledger summary: ',
           als.original_record_count,
           ' original movements. Period: ',
           TO_CHAR(
             als.first_movement_at AT TIME ZONE 'Asia/Beirut',
             'YYYY-MM-DD HH24:MI:SS'
           ),
           ' to ',
           TO_CHAR(
             als.last_movement_at AT TIME ZONE 'Asia/Beirut',
             'YYYY-MM-DD HH24:MI:SS'
           ),
           '. Historical unit cost is not available for this segment.',
           CASE
             WHEN als.first_movement_at < $2::timestamptz
               OR als.last_movement_at >= $3::timestamptz
             THEN ' Partial date-range overlap: quantities represent the entire archived segment.'
             ELSE ''
           END
         ) AS reason,

         NULL::text AS related_batch_id

       FROM archived_batch_ledger_segments als

       JOIN data_cleanup_runs dcr
         ON dcr.id = als.cleanup_run_id

       WHERE als.original_batch_id = $1
         AND dcr.status = 'completed'
         AND als.last_movement_at >= $2::timestamptz
         AND als.first_movement_at < $3::timestamptz`,
      [batchId, startAt, endAt]
    ),

    // Archived legacy FIFO sales summaries
    pool.query(
      `SELECT
         'archived_summary'::text AS event_type,
         'archive-' || abm.id::text AS id,

         abm.first_movement_at AS created_at,

         abm.quantity_removed::numeric AS quantity,
         abm.net_quantity_change::numeric AS quantity_change,

         NULL::numeric AS previous_quantity,
         NULL::numeric AS new_quantity,

         CASE
           WHEN abm.quantity_removed > 0
             AND abm.removed_cost_lbp IS NOT NULL
           THEN abm.removed_cost_lbp / abm.quantity_removed
           ELSE NULL
         END::numeric AS unit_cost_lbp,

         NULL::numeric AS previous_cost_lbp,
         NULL::numeric AS new_cost_lbp,

         abm.supplier_name,
         abm.invoice_number,

         NULL::text AS receipt_number,
         NULL::text AS cashier_name,
         NULL::text AS admin_name,

         CONCAT(
           'Historical FIFO summary: ',
           abm.original_record_count,
           ' allocations. Period: ',
           TO_CHAR(
             abm.first_movement_at AT TIME ZONE 'Asia/Beirut',
             'YYYY-MM-DD HH24:MI:SS'
           ),
           ' to ',
           TO_CHAR(
             abm.last_movement_at AT TIME ZONE 'Asia/Beirut',
             'YYYY-MM-DD HH24:MI:SS'
           ),
           '. Total historical cost (LBP): ',
           COALESCE(abm.removed_cost_lbp::text, 'Unknown')
         ) AS reason,

         NULL::text AS related_batch_id

       FROM archived_batch_movements abm

       JOIN data_cleanup_runs dcr
         ON dcr.id = abm.cleanup_run_id

       WHERE abm.original_batch_id = $1
         AND dcr.status = 'completed'
         AND abm.history_representation = 'legacy_fifo'
AND abm.source_kind IN (
  'standard_sale_allocation',
  'offer_sale_allocation'
)
           AND abm.movement_type = 'sale'
         AND abm.first_movement_at >= $2::timestamptz
         AND abm.last_movement_at < $3::timestamptz`,
      [batchId, startAt, endAt]
    ),
    // Legacy FIFO sales and receipt corrections
    pool.query(
      `WITH relevant_sales AS MATERIALIZED (
         SELECT si.sale_id
         FROM sale_batch_allocations a
         JOIN sale_items si
           ON si.id = a.sale_item_id
         WHERE a.batch_id = $1

         UNION

         SELECT pbm.sale_id
         FROM product_batch_movements pbm
         WHERE pbm.batch_id = $1
           AND pbm.sale_id IS NOT NULL

         UNION

         SELECT sal.sale_id
         FROM sale_audit_logs sal
         CROSS JOIN LATERAL jsonb_array_elements(
           CASE
             WHEN jsonb_typeof(
               sal.old_data::jsonb->'fifoAllocations'
             ) = 'array'
             THEN sal.old_data::jsonb->'fifoAllocations'
             ELSE '[]'::jsonb
           END
         ) AS a(value)
         WHERE a.value->>'batch_id' = $1::text
       ),

       correction_audits AS MATERIALIZED (
         SELECT
           sal.id AS audit_id,
           sal.sale_id,
           sal.created_at,
           sal.admin_id AS corrected_by,
           sal.old_data::jsonb AS old_data,
           sal.new_data::jsonb AS new_data,

           ROW_NUMBER() OVER (
             PARTITION BY sal.sale_id
             ORDER BY sal.created_at, sal.id
           ) AS audit_position,

           LEAD(sal.id) OVER (
             PARTITION BY sal.sale_id
             ORDER BY sal.created_at, sal.id
           ) AS next_audit_id

         FROM sale_audit_logs sal
         JOIN relevant_sales rs
           ON rs.sale_id = sal.sale_id

         WHERE jsonb_typeof(
           sal.old_data::jsonb->'fifoAllocations'
         ) = 'array'

           AND jsonb_typeof(
             sal.new_data::jsonb->'items'
           ) = 'array'
       ),

       old_allocations AS MATERIALIZED (
         SELECT
           ca.audit_id,
           ca.sale_id,

           SUM(
             (a.value->>'quantity')::numeric
           ) AS quantity

         FROM correction_audits ca

         CROSS JOIN LATERAL jsonb_array_elements(
           ca.old_data->'fifoAllocations'
         ) AS a(value)

         WHERE a.value->>'batch_id' = $1::text

         GROUP BY
           ca.audit_id,
           ca.sale_id
       ),

       new_allocations AS MATERIALIZED (
         SELECT
           ca.audit_id,
           ca.sale_id,

           SUM(
             (a.value->>'quantity')::numeric
           ) AS quantity

         FROM correction_audits ca

         CROSS JOIN LATERAL jsonb_array_elements(
           ca.new_data->'items'
         ) AS i(value)

         CROSS JOIN LATERAL jsonb_array_elements(
           CASE
             WHEN jsonb_typeof(
               i.value->'allocations'
             ) = 'array'
             THEN i.value->'allocations'
             ELSE '[]'::jsonb
           END
         ) AS a(value)

         WHERE a.value->>'batchId' = $1::text
           AND i.value->>'offerId' IS NULL

         GROUP BY
           ca.audit_id,
           ca.sale_id
       ),

       current_allocations AS MATERIALIZED (
         SELECT
           si.sale_id,
           SUM(a.quantity) AS quantity,

           CASE
             WHEN COUNT(a.unit_cost_lbp) = COUNT(*)
               AND SUM(a.quantity) > 0
             THEN SUM(
               a.quantity * a.unit_cost_lbp
             ) / SUM(a.quantity)
             ELSE NULL
           END AS unit_cost_lbp

         FROM sale_batch_allocations a

         JOIN sale_items si
           ON si.id = a.sale_item_id

         WHERE a.batch_id = $1

         GROUP BY si.sale_id
       ),

       offer_pairs AS MATERIALIZED (
         SELECT si.sale_id

         FROM sale_offer_component_allocations a

         JOIN sale_offer_component_snapshots ocs
           ON ocs.id = a.component_snapshot_id

         JOIN sale_offer_snapshots os
           ON os.id = ocs.snapshot_id

         JOIN sale_items si
           ON si.id = os.sale_item_id

         WHERE a.batch_id = $1

         UNION

         SELECT sal.sale_id

         FROM sale_offer_correction_allocations a

         JOIN sale_audit_logs sal
           ON sal.id = a.sale_audit_log_id

         WHERE a.batch_id = $1
       ),

       original_sale_events AS MATERIALIZED (
         SELECT
           'legacy-original-sale-' ||
             s.id::text || '-' || $1::text AS id,

           'sale'::text AS event_type,
           s.id AS sale_id,
           s.created_at,
           -oa.quantity AS quantity_change,
           NULL::numeric AS unit_cost_lbp,
           NULL::bigint AS admin_id,

           'Legacy original sale reconstructed from first correction audit'
             AS reason

         FROM correction_audits ca

         JOIN old_allocations oa
           ON oa.audit_id = ca.audit_id

         JOIN sales s
           ON s.id = ca.sale_id

         WHERE ca.audit_position = 1
           AND oa.quantity > 0

           AND NOT EXISTS (
             SELECT 1
             FROM offer_pairs op
             WHERE op.sale_id = s.id
           )

           AND NOT EXISTS (
             SELECT 1
             FROM product_batch_movements pbm
             WHERE pbm.batch_id = $1
               AND pbm.sale_id = s.id
               AND pbm.movement_type = 'sale'
           )

         UNION ALL

         SELECT
           'legacy-original-sale-' ||
             s.id::text || '-' || $1::text AS id,

           'sale'::text AS event_type,
           s.id AS sale_id,
           s.created_at,
           -cf.quantity AS quantity_change,
           cf.unit_cost_lbp,
           NULL::bigint AS admin_id,

           'Legacy FIFO sale allocation' AS reason

         FROM current_allocations cf

         JOIN sales s
           ON s.id = cf.sale_id

         WHERE cf.quantity > 0

           AND NOT EXISTS (
             SELECT 1
             FROM correction_audits ca
             WHERE ca.sale_id = s.id
           )

           AND NOT EXISTS (
             SELECT 1
             FROM offer_pairs op
             WHERE op.sale_id = s.id
           )

           AND NOT EXISTS (
             SELECT 1
             FROM product_batch_movements pbm
             WHERE pbm.batch_id = $1
               AND pbm.sale_id = s.id
               AND pbm.movement_type IN (
                 'sale',
                 'sale_correction'
               )
           )
       ),

       correction_comparison AS MATERIALIZED (
         SELECT
           ca.audit_id,
           ca.sale_id,
           ca.created_at,
           ca.corrected_by,

           COALESCE(oa.quantity, 0)
             AS old_quantity,

           COALESCE(na.quantity, 0)
             AS snapshot_new_quantity,

           CASE
             WHEN ca.next_audit_id IS NOT NULL
             THEN COALESCE(next_oa.quantity, 0)
             ELSE COALESCE(cf.quantity, 0)
           END AS corroborated_new_quantity

         FROM correction_audits ca

         LEFT JOIN old_allocations oa
           ON oa.audit_id = ca.audit_id

         LEFT JOIN new_allocations na
           ON na.audit_id = ca.audit_id

         LEFT JOIN old_allocations next_oa
           ON next_oa.audit_id = ca.next_audit_id

         LEFT JOIN current_allocations cf
           ON cf.sale_id = ca.sale_id

         WHERE NOT EXISTS (
           SELECT 1
           FROM offer_pairs op
           WHERE op.sale_id = ca.sale_id
         )
       ),

       legacy_correction_events AS MATERIALIZED (
         SELECT
           'legacy-correction-' ||
             cc.audit_id::text || '-' ||
             $1::text AS id,

           'sale_correction'::text AS event_type,
           cc.sale_id,
           cc.created_at,

           cc.old_quantity -
             cc.corroborated_new_quantity
               AS quantity_change,

           NULL::numeric AS unit_cost_lbp,
           cc.corrected_by AS admin_id,

           'Legacy receipt correction reconstructed from corroborated FIFO audit snapshots'
             AS reason

         FROM correction_comparison cc

         WHERE cc.snapshot_new_quantity =
               cc.corroborated_new_quantity

           AND cc.old_quantity <>
               cc.corroborated_new_quantity

           AND NOT EXISTS (
             SELECT 1
             FROM product_batch_movements pbm
             WHERE pbm.batch_id = $1
               AND pbm.sale_id = cc.sale_id
               AND pbm.movement_type =
                   'sale_correction'
               AND pbm.created_at = cc.created_at
           )
       ),

       reconstructed_events AS (
         SELECT *
         FROM original_sale_events

         UNION ALL

         SELECT *
         FROM legacy_correction_events
       )

       SELECT
         re.event_type,
         re.id,
         re.created_at,

         ABS(re.quantity_change)::numeric
           AS quantity,

         re.quantity_change::numeric
           AS quantity_change,

         NULL::numeric AS previous_quantity,
         NULL::numeric AS new_quantity,

         re.unit_cost_lbp,

         NULL::numeric AS previous_cost_lbp,
         NULL::numeric AS new_cost_lbp,
         NULL::text AS supplier_name,
         NULL::text AS invoice_number,

         s.sale_number::text AS receipt_number,
         cashier.full_name AS cashier_name,
         admin.full_name AS admin_name,

         re.reason,

         NULL::text AS related_batch_id

       FROM reconstructed_events re

       JOIN sales s
         ON s.id = re.sale_id

       LEFT JOIN users cashier
         ON cashier.id = s.cashier_id

       LEFT JOIN users admin
         ON admin.id = re.admin_id

       WHERE re.created_at >= $2::timestamptz
         AND re.created_at < $3::timestamptz`,
      [batchId, startAt, endAt]
    ),

    // Stock restored by voided receipts
    pool.query(
      `SELECT
         'voided_sale'::text AS event_type,
         sm.id::text AS id,
         sm.created_at,
         smba.quantity::numeric AS quantity,
         NULL::numeric AS previous_quantity,
         NULL::numeric AS new_quantity,
         smba.unit_cost_lbp::numeric AS unit_cost_lbp,
         NULL::numeric AS previous_cost_lbp,
         NULL::numeric AS new_cost_lbp,
         NULL::text AS supplier_name,
         NULL::text AS invoice_number,
         NULL::text AS receipt_number,
         NULL::text AS cashier_name,
         u.full_name AS admin_name,
         sm.reason,
         NULL::text AS related_batch_id
       FROM stock_movement_batch_additions smba
       JOIN stock_movements sm
         ON sm.id = smba.stock_movement_id
       LEFT JOIN users u ON u.id = sm.user_id
       WHERE smba.batch_id = $1
       AND NOT EXISTS (
      SELECT 1
      FROM product_batch_movements pbm
      WHERE pbm.batch_id = smba.batch_id
        AND pbm.source_type = 'voided_sale_batch_addition'
        AND pbm.source_id = smba.id
    )
         AND sm.reason LIKE 'Voided Sale #%'
         AND sm.created_at >= $2::timestamptz
         AND sm.created_at < $3::timestamptz`,
      [batchId, startAt, endAt]
    ),

    // Legacy void restorations without batch-level ledger records
    pool.query(
      `WITH relevant_voided_sales AS MATERIALIZED (
         SELECT DISTINCT
           s.id AS sale_id,
           s.sale_number,
           s.cashier_id

         FROM sale_batch_allocations a

         JOIN sale_items si
           ON si.id = a.sale_item_id

         JOIN sales s
           ON s.id = si.sale_id

         WHERE a.batch_id = $1
           AND s.payment_status = 'voided'

           -- Preserve authoritative modern void history.
           AND NOT EXISTS (
             SELECT 1
             FROM product_batch_movements pbm
             WHERE pbm.sale_id = s.id
               AND pbm.movement_type = 'voided_sale'
           )

           -- Exclude receipts with explicit batch restorations.
           AND NOT EXISTS (
             SELECT 1
             FROM stock_movements sm

             JOIN stock_movement_batch_additions smba
               ON smba.stock_movement_id = sm.id

             WHERE sm.reason =
               'Voided Sale #' || s.sale_number::text
           )

           -- Do not reconstruct offer receipts.
           AND NOT EXISTS (
             SELECT 1
             FROM sale_items offer_item
             WHERE offer_item.sale_id = s.id
               AND offer_item.offer_id IS NOT NULL
           )

           AND NOT EXISTS (
             SELECT 1
             FROM sale_items offer_item
             JOIN sale_offer_snapshots os
               ON os.sale_item_id = offer_item.id
             WHERE offer_item.sale_id = s.id
           )

           AND NOT EXISTS (
             SELECT 1
             FROM sale_audit_logs sal
             JOIN sale_offer_correction_allocations oca
               ON oca.sale_audit_log_id = sal.id
             WHERE sal.sale_id = s.id
           )
       ),

       voided_allocations AS MATERIALIZED (
         SELECT
           rs.sale_id,
           pb.product_id,
           a.batch_id,

           SUM(a.quantity) AS quantity,

           COUNT(*) FILTER (
             WHERE a.quantity IS NULL
                OR a.quantity <= 0
                OR si.product_id IS DISTINCT FROM pb.product_id
           ) AS invalid_allocations,

           CASE
             WHEN COUNT(a.unit_cost_lbp) = COUNT(*)
               AND MIN(a.unit_cost_lbp) >= 0
               AND SUM(a.quantity) > 0
             THEN SUM(
               a.quantity * a.unit_cost_lbp
             ) / SUM(a.quantity)
             ELSE NULL
           END AS unit_cost_lbp

         FROM relevant_voided_sales rs

         JOIN sale_items si
           ON si.sale_id = rs.sale_id

         JOIN sale_batch_allocations a
           ON a.sale_item_id = si.id

         JOIN product_batches pb
           ON pb.id = a.batch_id

         GROUP BY
           rs.sale_id,
           pb.product_id,
           a.batch_id
       ),

       product_totals AS MATERIALIZED (
         SELECT
           sale_id,
           product_id,
           COUNT(*) AS batch_count,
           SUM(quantity) AS allocated_quantity,
           SUM(invalid_allocations)
             AS invalid_allocations

         FROM voided_allocations

         GROUP BY
           sale_id,
           product_id
       ),

       void_audits AS MATERIALIZED (
         SELECT
           sal.sale_id,
           COUNT(*) AS audit_count,
           MIN(sal.created_at) AS void_created_at,
           MIN(sal.admin_id) AS admin_id

         FROM sale_audit_logs sal

         JOIN relevant_voided_sales rs
           ON rs.sale_id = sal.sale_id

         WHERE sal.new_data::jsonb->>'paymentStatus'
           = 'voided'

         GROUP BY sal.sale_id
       ),

       restoration_movements AS MATERIALIZED (
         SELECT
           rs.sale_id,
           sm.product_id,

           COUNT(*) AS restoration_count,

           SUM(
             sm.quantity_after -
             sm.quantity_before
           ) AS restored_quantity,

           MIN(sm.created_at)
             AS restoration_created_at,

           COUNT(*) FILTER (
             WHERE sm.quantity_before IS NULL
                OR sm.quantity_after IS NULL
                OR sm.quantity_after <= sm.quantity_before
           ) AS invalid_movements

         FROM relevant_voided_sales rs

         JOIN stock_movements sm
           ON sm.reason =
             'Voided Sale #' || rs.sale_number::text

         GROUP BY
           rs.sale_id,
           sm.product_id
       ),

       validated_restorations AS MATERIALIZED (
         SELECT
           a.sale_id,
           a.batch_id,
           a.product_id,
           a.quantity,
           a.unit_cost_lbp,
           pt.batch_count,
           va.void_created_at,
           va.admin_id

         FROM voided_allocations a

         JOIN product_totals pt
           ON pt.sale_id = a.sale_id
          AND pt.product_id = a.product_id

         JOIN void_audits va
           ON va.sale_id = a.sale_id

         JOIN restoration_movements rm
           ON rm.sale_id = a.sale_id
          AND rm.product_id = a.product_id

         WHERE a.batch_id = $1

           AND a.quantity > 0
           AND pt.invalid_allocations = 0
           AND rm.invalid_movements = 0

           AND va.audit_count = 1
           AND rm.restoration_count = 1

           AND va.void_created_at =
               rm.restoration_created_at

           AND rm.restored_quantity =
               pt.allocated_quantity

           AND va.void_created_at >= $2::timestamptz
           AND va.void_created_at < $3::timestamptz
       )

       SELECT
         'voided_sale'::text AS event_type,

         'legacy-void-' ||
           vr.sale_id::text || '-' ||
           vr.batch_id::text AS id,

         vr.void_created_at AS created_at,

         vr.quantity::numeric AS quantity,
         vr.quantity::numeric AS quantity_change,

         NULL::numeric AS previous_quantity,
         NULL::numeric AS new_quantity,

         vr.unit_cost_lbp::numeric AS unit_cost_lbp,

         NULL::numeric AS previous_cost_lbp,
         NULL::numeric AS new_cost_lbp,

         NULL::text AS supplier_name,
         NULL::text AS invoice_number,

         rs.sale_number::text AS receipt_number,

         cashier.full_name AS cashier_name,
         admin.full_name AS admin_name,

         CASE
           WHEN vr.batch_count = 1
           THEN CONCAT(
             'Legacy void restoration reconstructed ',
             'from FIFO allocation and matching ',
             'product stock restoration. Sale #',
             rs.sale_number
           )

           ELSE CONCAT(
             'Legacy void restoration inferred ',
             'from FIFO allocations across ',
             vr.batch_count,
             ' batches and matching product stock ',
             'restoration. Sale #',
             rs.sale_number
           )
         END AS reason,

         NULL::text AS related_batch_id

       FROM validated_restorations vr

       JOIN relevant_voided_sales rs
         ON rs.sale_id = vr.sale_id

       LEFT JOIN users cashier
         ON cashier.id = rs.cashier_id

       LEFT JOIN users admin
         ON admin.id = vr.admin_id`,
      [batchId, startAt, endAt]
    ),

    // Batch corrections and physical reconciliation
    pool.query(
      `SELECT
         h.adjustment_type::text AS event_type,
         h.id::text AS id,
         h.created_at,
         ABS(h.quantity_change)::numeric AS quantity,
         h.previous_remaining_quantity::numeric AS previous_quantity,
         h.new_remaining_quantity::numeric AS new_quantity,
         NULL::numeric AS unit_cost_lbp,
         h.previous_unit_cost_lbp::numeric AS previous_cost_lbp,
         h.new_unit_cost_lbp::numeric AS new_cost_lbp,
         NULL::text AS supplier_name,
         NULL::text AS invoice_number,
         NULL::text AS receipt_number,
         NULL::text AS cashier_name,
         u.full_name AS admin_name,
         h.reason,
         h.related_batch_id::text AS related_batch_id
       FROM product_batch_adjustment_history h
       LEFT JOIN users u ON u.id = h.changed_by
      
WHERE h.batch_id = $1
  AND h.created_at >= $2::timestamptz
  AND h.created_at < $3::timestamptz

  -- Exclude corrections already recorded in the FIFO ledger.
  AND NOT EXISTS (
    SELECT 1
    FROM product_batch_movements pbm
    WHERE pbm.adjustment_history_id = h.id
  )

  -- Exclude physical reconciliations already recorded in the FIFO ledger.
  AND NOT EXISTS (
    SELECT 1
    FROM product_batch_movements pbm
    WHERE pbm.batch_id = h.batch_id
      AND pbm.movement_type = 'physical_reconciliation'
      AND pbm.reason = h.reason
      AND pbm.created_by = h.changed_by
      AND pbm.created_at BETWEEN
        h.created_at - INTERVAL '10 seconds'
        AND h.created_at + INTERVAL '10 seconds'

  )`,
      [batchId, startAt, endAt]
    ),

    // Original supplier returns
    pool.query(
      `SELECT
         'supplier_return'::text AS event_type,
         sr.id::text AS id,
         sr.created_at,
         sr.original_quantity::numeric AS quantity,
         NULL::numeric AS previous_quantity,
         NULL::numeric AS new_quantity,
         sr.unit_cost_lbp::numeric AS unit_cost_lbp,
         NULL::numeric AS previous_cost_lbp,
         NULL::numeric AS new_cost_lbp,
         sr.supplier_name,
         sr.invoice_number,
         NULL::text AS receipt_number,
         NULL::text AS cashier_name,
         u.full_name AS admin_name,
         sr.reason,
         NULL::text AS related_batch_id
       FROM supplier_returns sr
       LEFT JOIN users u ON u.id = sr.created_by
      WHERE sr.batch_id = $1
      AND NOT EXISTS (
      SELECT 1
      FROM product_batch_movements pbm
      WHERE pbm.batch_id = sr.batch_id
        AND pbm.source_type = 'supplier_return'
        AND pbm.source_id = sr.id
    )
            AND sr.created_at >= $2::timestamptz
        AND sr.created_at < $3::timestamptz`,
      [batchId, startAt, endAt]
    ),

    // Corrections to existing supplier returns
    pool.query(
      `SELECT
         'supplier_return_correction'::text AS event_type,
         c.id::text AS id,
         c.created_at,
         ABS(c.quantity_change)::numeric AS quantity,
         c.previous_quantity::numeric AS previous_quantity,
         c.new_quantity::numeric AS new_quantity,
         sr.unit_cost_lbp::numeric AS unit_cost_lbp,
         NULL::numeric AS previous_cost_lbp,
         NULL::numeric AS new_cost_lbp,
         sr.supplier_name,
         sr.invoice_number,
         sr.id::text AS receipt_number,
         NULL::text AS cashier_name,
         u.full_name AS admin_name,
         c.reason,
         NULL::text AS related_batch_id
       FROM supplier_return_corrections c
       JOIN supplier_returns sr
         ON sr.id = c.supplier_return_id
       LEFT JOIN users u ON u.id = c.changed_by
        WHERE sr.batch_id = $1
        AND NOT EXISTS (
        SELECT 1
        FROM product_batch_movements pbm
        WHERE pbm.batch_id = sr.batch_id
          AND pbm.source_type = 'supplier_return_correction'
          AND pbm.source_id = c.id
      )
      AND c.created_at >= $2::timestamptz
      AND c.created_at < $3::timestamptz`,
      [batchId, startAt, endAt]
    ),

    // Supplier and invoice metadata corrections
    pool.query(
      `SELECT
         'supplier_invoice_correction'::text AS event_type,
         h.id::text AS id,
         h.created_at,
         NULL::numeric AS quantity,
         NULL::numeric AS previous_quantity,
         NULL::numeric AS new_quantity,
         NULL::numeric AS unit_cost_lbp,
         NULL::numeric AS previous_cost_lbp,
         NULL::numeric AS new_cost_lbp,
         h.new_supplier_name AS supplier_name,
         h.new_invoice_number AS invoice_number,
         h.previous_supplier_name,
         h.new_supplier_name,
         h.previous_invoice_number,
         h.new_invoice_number,
         NULL::text AS receipt_number,
         NULL::text AS cashier_name,
         u.full_name AS admin_name,
         h.reason,
         NULL::text AS related_batch_id
       FROM product_batch_metadata_history h
       LEFT JOIN users u ON u.id = h.changed_by
        WHERE h.batch_id = $1
      AND h.created_at >= $2::timestamptz
      AND h.created_at < $3::timestamptz`,
      [batchId, startAt, endAt]
    ),

    // Expiry and alert date corrections
    pool.query(
      `SELECT
         'expiry_correction'::text AS event_type,
         h.id::text AS id,
         h.created_at,
         NULL::numeric AS quantity,
         NULL::numeric AS quantity_change,
         NULL::numeric AS previous_quantity,
         NULL::numeric AS new_quantity,
         NULL::numeric AS unit_cost_lbp,
         NULL::numeric AS previous_cost_lbp,
         NULL::numeric AS new_cost_lbp,
         NULL::text AS supplier_name,
         NULL::text AS invoice_number,
         NULL::text AS previous_supplier_name,
         NULL::text AS new_supplier_name,
         NULL::text AS previous_invoice_number,
         NULL::text AS new_invoice_number,
         h.previous_expiry_date::text AS previous_expiry_date,
         h.new_expiry_date::text AS new_expiry_date,
         h.previous_alert_date::text AS previous_alert_date,
         h.new_alert_date::text AS new_alert_date,
         NULL::text AS receipt_number,
         NULL::text AS cashier_name,
         u.full_name AS admin_name,
         h.reason,
         NULL::text AS related_batch_id
       FROM product_batch_expiry_history h
       LEFT JOIN users u ON u.id = h.changed_by
       WHERE h.batch_id = $1
         AND h.created_at >= $2::timestamptz
         AND h.created_at < $3::timestamptz`,
      [batchId, startAt, endAt]
    )
  ])

  const history = queries
    .flatMap((result) => result.rows)
    .map((row) => ({
      ...row,
      previous_expiry_date: row.previous_expiry_date ?? null,
      new_expiry_date: row.new_expiry_date ?? null,
      previous_alert_date: row.previous_alert_date ?? null,
      new_alert_date: row.new_alert_date ?? null,
      quantity: row.quantity === null ? null : Number(row.quantity),
      quantity_change: row.quantity_change == null ? null : Number(row.quantity_change),
      previous_quantity: row.previous_quantity === null ? null : Number(row.previous_quantity),
      new_quantity: row.new_quantity === null ? null : Number(row.new_quantity),
      unit_cost_lbp: row.unit_cost_lbp === null ? null : Number(row.unit_cost_lbp),
      previous_cost_lbp: row.previous_cost_lbp === null ? null : Number(row.previous_cost_lbp),
      new_cost_lbp: row.new_cost_lbp === null ? null : Number(row.new_cost_lbp)
    }))
    .sort((a, b) => {
      const timeDifference = new Date(b.created_at).getTime() - new Date(a.created_at).getTime()

      if (timeDifference !== 0) {
        return timeDifference
      }

      const aId = String(a.history_sort_id ?? a.id)
      const bId = String(b.history_sort_id ?? b.id)

      const aIsNumeric = /^\d+$/.test(aId)
      const bIsNumeric = /^\d+$/.test(bId)

      // Preserve descending numeric order for records
      // sharing the same timestamp.
      if (aIsNumeric && bIsNumeric) {
        if (aId.length !== bId.length) {
          return bId.length - aId.length
        }

        const idDifference = bId.localeCompare(aId)

        if (idDifference !== 0) {
          return idDifference
        }
      }

      // Deterministic ordering for reconstructed
      // and archived history identifiers.
      if (aIsNumeric !== bIsNumeric) {
        return aIsNumeric ? -1 : 1
      }

      const idDifference = bId.localeCompare(aId)

      if (idDifference !== 0) {
        return idDifference
      }

      return String(a.event_type).localeCompare(String(b.event_type))
    })

  // TEMPORARY: Historical cleanup Activity History diagnostics.
  const diagnosticTargets: Record<string, string[]> = {
    '11': ['365206'],
    '27': ['365205'],
    '25112': ['365214', '365215', '365229', '365245'],
    '51003': ['365209'],
    '51004': ['365210', '365213', '365217'],
    '51005': ['365210'],
    '49993': ['365203', '365207', '365223', '365231', '365232', '365238'],
    '49994': ['365203'],
    '51006': ['365210'],
    '51007': ['365210'],
    '51002': ['365208'],
    '51015': ['365223', '365224', '365225', '365226', '365227', '365228'],
    '51008': ['365223', '365231', '365232', '365238'],
    '49874': ['365229', '365245'],
    '49875': ['365245']
  }

  const targetReceipts = diagnosticTargets[String(batchId)]

  if (targetReceipts) {
    const commercialEvents = history.filter(
      (row) =>
        ['sale', 'sale_correction', 'voided_sale'].includes(row.event_type) &&
        targetReceipts.includes(String(row.receipt_number))
    )

    const receiptDiagnostics = targetReceipts.map((receiptNumber) => {
      const events = commercialEvents.filter((row) => String(row.receipt_number) === receiptNumber)

      const identifiers = events.map((row) => `${row.event_type}:${row.id}`)

      const duplicateIdentifiers = identifiers.length - new Set(identifiers).size

      const invalidQuantities = events.filter(
        (row) => row.quantity_change == null || !Number.isFinite(row.quantity_change)
      ).length

      const inconsistentBalances = events.filter(
        (row) =>
          row.previous_quantity != null &&
          row.new_quantity != null &&
          row.quantity_change != null &&
          Math.abs(row.previous_quantity + row.quantity_change - row.new_quantity) > 0.000001
      ).length

      const netQuantityChange =
        invalidQuantities === 0
          ? Number(events.reduce((total, row) => total + (row.quantity_change ?? 0), 0).toFixed(6))
          : null

      return {
        receiptNumber,
        eventCount: events.length,

        saleEvents: events.filter((row) => row.event_type === 'sale').length,

        correctionEvents: events.filter((row) => row.event_type === 'sale_correction').length,

        voidEvents: events.filter((row) => row.event_type === 'voided_sale').length,

        duplicateIdentifiers,
        invalidQuantities,
        inconsistentBalances,
        netQuantityChange,

        events: [...events].reverse().map((row) => ({
          id: row.id,
          eventType: row.event_type,
          createdAt: row.created_at,
          quantity: row.quantity,
          quantityChange: row.quantity_change,
          previousQuantity: row.previous_quantity,
          resultingQuantity: row.new_quantity,
          reason: row.reason
        }))
      }
    })

    console.log('===== BATCH ACTIVITY HISTORY DIAGNOSTICS =====')

    console.log(
      JSON.stringify(
        {
          batchId,
          startAt,
          endAt,
          totalHistoryEvents: history.length,
          receipts: receiptDiagnostics
        },
        null,
        2
      )
    )

    console.log('==============================================')
  }

  return history
}
