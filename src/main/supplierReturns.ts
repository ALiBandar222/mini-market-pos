import { pool } from './database'
import type { PoolClient } from 'pg'

export interface SupplierReturnInput {
  productId: string
  batchId: string
  quantity?: number
  returnAllRemaining?: boolean
  reason: string
}

export interface SupplierReturnResult {
  returnId: string
  stockMovementId: string
  returnedQuantity: number
  remainingQuantity: number
}

function validateId(value: string, field: string): void {
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error(`Invalid ${field}.`)
  }
}

function validateText(value: string, field: string, required = false, maxLength = 1000): string {
  const clean = typeof value === 'string' ? value.trim() : ''

  if (required && !clean) {
    throw new Error(`${field} is required.`)
  }

  if (clean.length > maxLength) {
    throw new Error(`${field} cannot exceed ${maxLength} characters.`)
  }

  return clean
}

function validateQuantity(quantity: number, unitType: string): void {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error('Return quantity must be greater than zero.')
  }

  if (unitType === 'piece' && !Number.isInteger(quantity)) {
    throw new Error('Piece quantities must be whole numbers.')
  }

  if (Math.abs(quantity * 1000 - Math.round(quantity * 1000)) > 0.000001) {
    throw new Error('Quantity cannot have more than three decimal places.')
  }
}

async function assertProductStockMatchesBatches(
  client: PoolClient,
  productId: string
): Promise<void> {
  const result = await client.query(
    `SELECT
       p.stock_quantity,
       COALESCE(SUM(pb.remaining_quantity), 0) AS fifo_remaining
     FROM products p
     LEFT JOIN product_batches pb ON pb.product_id = p.id
     WHERE p.id = $1
     GROUP BY p.id, p.stock_quantity`,
    [productId]
  )

  if (result.rowCount !== 1) {
    throw new Error('Product not found during FIFO verification.')
  }

  const stock = Number(result.rows[0].stock_quantity)
  const fifo = Number(result.rows[0].fifo_remaining)

  if (Math.abs(stock - fifo) > 0.001) {
    throw new Error('Product stock does not match FIFO batches. Reconcile inventory first.')
  }
}

/**
 * Record a supplier return against one existing FIFO batch.
 *
 * returnAllRemaining=true makes the backend use the current
 * eligible remaining quantity instead of trusting a UI quantity.
 *
 * This operation records physical inventory only.
 * Supplier financial settlement is not included.
 */
export async function createSupplierReturn(
  adminId: string,
  data: SupplierReturnInput
): Promise<SupplierReturnResult> {
  validateId(adminId, 'Admin ID')
  validateId(data.productId, 'product ID')
  validateId(data.batchId, 'batch ID')

  const reason = validateText(data.reason, 'Reason', true)

  if (typeof data.returnAllRemaining !== 'boolean') {
    throw new Error('Select partial return or full remaining return.')
  }

  if (!data.returnAllRemaining) {
    if (data.quantity === undefined) {
      throw new Error('Enter the supplier return quantity.')
    }
  }

  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const admin = await client.query(
      `SELECT id
       FROM users
       WHERE id = $1
         AND role = 'admin'
         AND is_active = TRUE
       FOR SHARE`,
      [adminId]
    )

    if (admin.rowCount !== 1) {
      throw new Error('Only an active Admin can record supplier returns.')
    }

    const productResult = await client.query(
      `SELECT id, unit_type, stock_quantity, is_active
       FROM products
       WHERE id = $1
       FOR UPDATE`,
      [data.productId]
    )

    if (productResult.rowCount !== 1 || !productResult.rows[0].is_active) {
      throw new Error('Product not found or inactive.')
    }

    const product = productResult.rows[0]

    await assertProductStockMatchesBatches(client, data.productId)

    const batchResult = await client.query(
      `SELECT
         pb.id,
         remaining_quantity,
         original_quantity,
         unit_cost_lbp,
         COALESCE(
           pb.supplier_name_override,
           sp.supplier_name
         ) AS supplier_name,
         COALESCE(
           pb.invoice_number_override,
           sp.invoice_number
         ) AS invoice_number
       FROM product_batches pb
       LEFT JOIN supplier_purchase_items spi
         ON spi.id = pb.purchase_item_id
       LEFT JOIN supplier_purchases sp
         ON sp.id = spi.purchase_id
       WHERE pb.id = $1
         AND pb.product_id = $2
       FOR UPDATE OF pb`,
      [data.batchId, data.productId]
    )

    if (batchResult.rowCount !== 1) {
      throw new Error('Selected FIFO batch does not belong to this product.')
    }

    const batch = batchResult.rows[0]
    const previousRemaining = Number(batch.remaining_quantity)

    const quantity = data.returnAllRemaining ? previousRemaining : Number(data.quantity)

    validateQuantity(quantity, product.unit_type)

    if (quantity > previousRemaining) {
      throw new Error(
        `Insufficient available stock. Maximum return quantity: ${previousRemaining}.`
      )
    }
    const newRemaining = Number((previousRemaining - quantity).toFixed(3))

    const stockBefore = Number(product.stock_quantity)

    const stockAfter = Number((stockBefore - quantity).toFixed(3))
    if (stockAfter < 0) {
      throw new Error('Insufficient total product stock.')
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
      [data.productId, adminId, -quantity, stockBefore, stockAfter, `Supplier return: ${reason}`]
    )

    const movementId = String(movementResult.rows[0].id)

    const batchUpdate = await client.query(
      `UPDATE product_batches
       SET remaining_quantity = remaining_quantity - $1
       WHERE id = $2
         AND product_id = $3
         AND remaining_quantity >= $1
       RETURNING id`,
      [quantity, data.batchId, data.productId]
    )

    if (batchUpdate.rowCount !== 1) {
      throw new Error('Could not update the selected FIFO batch.')
    }

    await client.query(
      `UPDATE products
       SET stock_quantity = $1,
           updated_at = NOW()
       WHERE id = $2`,
      [stockAfter, data.productId]
    )

    await client.query(
      `INSERT INTO stock_movement_batch_allocations (
     stock_movement_id,
     batch_id,
     quantity,
     unit_cost_lbp
   )
   VALUES ($1, $2, $3, $4)`,
      [movementId, data.batchId, quantity, batch.unit_cost_lbp]
    )

    const returnResult = await client.query(
      `INSERT INTO supplier_returns (
         product_id,
         batch_id,
         stock_movement_id,
         supplier_name,
         invoice_number,
         original_quantity,
         current_quantity,
         unit_cost_lbp,
         reason,
         created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9)
       RETURNING id`,
      [
        data.productId,
        data.batchId,
        movementId,
        batch.supplier_name ?? null,
        batch.invoice_number ?? null,
        quantity,
        batch.unit_cost_lbp,
        reason,
        adminId
      ]
    )
    const returnId = String(returnResult.rows[0].id)

    // Record the actual FIFO batch quantity reduction.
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
     supplier_return_id,
     reason,
     created_by
   )
   VALUES (
     $1, 'supplier_return', $2, $3, $4,
     'supplier_return',
     $5, $6, $7, $8, $9, $10
   )`,
      [
        data.batchId,
        -quantity,
        previousRemaining,
        newRemaining,
        returnId,
        `supplier_return:${returnId}`,
        movementId,
        returnId,
        reason,
        adminId
      ]
    )

    await assertProductStockMatchesBatches(client, data.productId)

    await client.query('COMMIT')

    return {
      returnId,
      stockMovementId: movementId,
      returnedQuantity: quantity,
      remainingQuantity: newRemaining
    }
  } catch (error) {
    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error('Supplier return rollback failed:', rollbackError)
    })

    throw error
  } finally {
    client.release()
  }
}

export async function getSupplierReturns(adminId: string, batchId: string) {
  validateId(adminId, 'Admin ID')
  validateId(batchId, 'batch ID')

  const admin = await pool.query(
    `SELECT id FROM users
     WHERE id = $1 AND role = 'admin' AND is_active = TRUE`,
    [adminId]
  )

  if (admin.rowCount !== 1) {
    throw new Error('Only an active Admin can view supplier returns.')
  }

  const result = await pool.query(
    `SELECT
       sr.id,
       sr.product_id,
       sr.batch_id,
       sr.supplier_name,
       sr.invoice_number,
       sr.original_quantity,
       sr.current_quantity,
       sr.unit_cost_lbp,
       sr.reason,
       sr.created_at,
       u.full_name AS created_by_name,
       COALESCE(
         json_agg(
           json_build_object(
             'id', c.id,
             'previousQuantity', c.previous_quantity,
             'newQuantity', c.new_quantity,
             'quantityChange', c.quantity_change,
             'reason', c.reason,
             'createdAt', c.created_at,
             'changedBy', cu.full_name
           )
           ORDER BY c.created_at, c.id
         ) FILTER (WHERE c.id IS NOT NULL),
         '[]'::json
       ) AS corrections
     FROM supplier_returns sr
     LEFT JOIN users u ON u.id = sr.created_by
     LEFT JOIN supplier_return_corrections c
       ON c.supplier_return_id = sr.id
     LEFT JOIN users cu ON cu.id = c.changed_by
     WHERE sr.batch_id = $1
     GROUP BY sr.id, u.full_name
     ORDER BY sr.created_at DESC, sr.id DESC`,
    [batchId]
  )

  return result.rows
}

export async function correctSupplierReturn(
  adminId: string,
  returnId: string,
  newQuantity: number,
  reason: string
): Promise<{
  returnId: string
  previousQuantity: number
  newQuantity: number
  inventoryChange: number
  remainingQuantity: number
}> {
  validateId(adminId, 'Admin ID')
  validateId(returnId, 'supplier return ID')

  const cleanReason = validateText(reason, 'Correction reason', true)

  if (!Number.isFinite(newQuantity) || newQuantity < 0) {
    throw new Error('Corrected return quantity cannot be negative.')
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
      throw new Error('Only an active Admin can correct supplier returns.')
    }

    // Read the return to identify its product and batch.
    const initialReturn = await client.query(
      `SELECT id, product_id, batch_id
       FROM supplier_returns
       WHERE id = $1`,
      [returnId]
    )

    if (initialReturn.rowCount !== 1) {
      throw new Error('Supplier return not found.')
    }

    const productId = String(initialReturn.rows[0].product_id)
    const batchId = String(initialReturn.rows[0].batch_id)

    // Use the same locking order as other inventory operations.
    const productResult = await client.query(
      `SELECT id, unit_type, stock_quantity, is_active
       FROM products
       WHERE id = $1
       FOR UPDATE`,
      [productId]
    )

    if (productResult.rowCount !== 1 || !productResult.rows[0].is_active) {
      throw new Error('Product not found or inactive.')
    }

    const product = productResult.rows[0]

    const batchResult = await client.query(
      `SELECT id, original_quantity, remaining_quantity, unit_cost_lbp
       FROM product_batches
       WHERE id = $1
         AND product_id = $2
       FOR UPDATE`,
      [batchId, productId]
    )

    if (batchResult.rowCount !== 1) {
      throw new Error('Original FIFO batch not found.')
    }

    const batch = batchResult.rows[0]

    const returnResult = await client.query(
      `SELECT *
       FROM supplier_returns
       WHERE id = $1
       FOR UPDATE`,
      [returnId]
    )

    const supplierReturn = returnResult.rows[0]

    const previousQuantity = Number(supplierReturn.current_quantity)
    const originalQuantity = Number(batch.original_quantity)
    const currentRemaining = Number(batch.remaining_quantity)

    if (product.unit_type === 'piece' && !Number.isInteger(newQuantity)) {
      throw new Error('Piece quantities must be whole numbers.')
    }

    if (Math.abs(newQuantity * 1000 - Math.round(newQuantity * 1000)) > 0.000001) {
      throw new Error('Quantity cannot have more than three decimal places.')
    }

    if (newQuantity === previousQuantity) {
      throw new Error('The corrected return quantity is unchanged.')
    }

    // Verify current product/FIFO consistency before changing inventory.
    await assertProductStockMatchesBatches(client, productId)

    // Exclude the original return and all its previous corrections
    // when calculating the inventory available for this correction.
    const correctionMovements = await client.query(
      `SELECT stock_movement_id
       FROM supplier_return_corrections
       WHERE supplier_return_id = $1`,
      [returnId]
    )

    const excludedMovementIds = [
      String(supplierReturn.stock_movement_id),
      ...correctionMovements.rows.map((row) => String(row.stock_movement_id))
    ]
    const historyResult = await client.query(
      `SELECT
    (
      -- Effective standard sales consumption.
      COALESCE((
        SELECT SUM(a.quantity)
        FROM sale_batch_allocations a
        JOIN sale_items si
          ON si.id = a.sale_item_id
        JOIN sales s
          ON s.id = si.sale_id
        WHERE a.batch_id = $1
          AND s.payment_status IN (
            'paid',
            'unpaid',
            'partially_paid'
          )
      ), 0)

      +

      -- Original offer component consumption.
      COALESCE((
        SELECT SUM(a.quantity)
        FROM sale_offer_component_allocations a
        JOIN sale_offer_component_snapshots cs
          ON cs.id = a.component_snapshot_id
        JOIN sale_offer_snapshots os
          ON os.id = cs.snapshot_id
        JOIN sale_items si
          ON si.id = os.sale_item_id
        JOIN sales s
          ON s.id = si.sale_id
        WHERE a.batch_id = $1
          AND s.payment_status IN (
            'paid',
            'unpaid',
            'partially_paid'
          )
      ), 0)

      -

      -- Signed offer correction movements.
      COALESCE((
        SELECT SUM(a.quantity_change)
        FROM sale_offer_correction_allocations a
        JOIN sale_audit_logs sal
          ON sal.id = a.sale_audit_log_id
        JOIN sales s
          ON s.id = sal.sale_id
        WHERE a.batch_id = $1
          AND s.payment_status IN (
            'paid',
            'unpaid',
            'partially_paid'
          )
      ), 0)

      +

      -- Standard sales consumption preserved by cleanup.
      COALESCE((
        SELECT SUM(
          abm.quantity_removed -
          abm.quantity_restored
        )
        FROM archived_batch_movements abm
        JOIN data_cleanup_runs dcr
          ON dcr.id = abm.cleanup_run_id
        WHERE abm.original_batch_id = $1
AND abm.source_kind IN (
  'standard_sale_allocation',
  'offer_sale_allocation'
)
            AND abm.movement_type = 'sale'
          AND dcr.status = 'completed'
      ), 0)

    ) AS active_sales,

    -- Independent inventory removals.
    COALESCE((
      SELECT SUM(a.quantity)
      FROM stock_movement_batch_allocations a
      JOIN stock_movements sm
        ON sm.id = a.stock_movement_id
      WHERE a.batch_id = $1

        AND NOT (
          a.stock_movement_id = ANY($2::bigint[])
        )

        AND NOT EXISTS (
          SELECT 1
          FROM product_batch_movements pbm
          WHERE pbm.batch_id = a.batch_id
            AND pbm.stock_movement_id = a.stock_movement_id
            AND pbm.movement_type IN (
              'sale',
              'sale_correction',
              'voided_sale'
            )
            AND pbm.sale_id IS NOT NULL
        )

        AND COALESCE(sm.reason, '') !~
          '^(Sale|Voided Sale|Correction for Sale) #[0-9]+$'

    ), 0) AS other_removals,

    -- Independent inventory additions.
    COALESCE((
      SELECT SUM(a.quantity)
      FROM stock_movement_batch_additions a
      JOIN stock_movements sm
        ON sm.id = a.stock_movement_id
      JOIN product_batches b
        ON b.id = a.batch_id
      WHERE a.batch_id = $1

        AND sm.created_at > b.created_at

        AND NOT (
          a.stock_movement_id = ANY($2::bigint[])
        )

        AND NOT EXISTS (
          SELECT 1
          FROM product_batch_movements pbm
          WHERE pbm.batch_id = a.batch_id
            AND pbm.stock_movement_id = a.stock_movement_id
            AND pbm.movement_type IN (
              'sale',
              'sale_correction',
              'voided_sale'
            )
            AND pbm.sale_id IS NOT NULL
        )

        AND COALESCE(sm.reason, '') !~
          '^(Sale|Voided Sale|Correction for Sale) #[0-9]+$'

    ), 0) AS other_additions`,
      [batchId, excludedMovementIds]
    )

    const activeSales = Number(historyResult.rows[0].active_sales)
    const otherRemovals = Number(historyResult.rows[0].other_removals)
    const otherAdditions = Number(historyResult.rows[0].other_additions)

    // Historical inventory calculations must remain valid
    // before a supplier return correction can change stock.
    if (
      !Number.isFinite(activeSales) ||
      !Number.isFinite(otherRemovals) ||
      !Number.isFinite(otherAdditions) ||
      activeSales < 0 ||
      otherRemovals < 0 ||
      otherAdditions < 0
    ) {
      throw new Error(
        'Cannot correct this supplier return because the batch inventory history is inconsistent.'
      )
    }

    const reconstructedRemaining =
      originalQuantity - activeSales - otherRemovals + otherAdditions - previousQuantity

    if (Math.abs(reconstructedRemaining - currentRemaining) > 0.0005) {
      throw new Error(
        'Cannot correct this supplier return because the historical batch quantity does not match its current remaining quantity. ' +
          'Review the batch activity history before continuing.'
      )
    }
    const maximumSafeRemaining = Math.max(
      0,
      Number((originalQuantity - activeSales - otherRemovals + otherAdditions).toFixed(3))
    )

    // A lower returned quantity restores stock.
    // A higher returned quantity removes additional stock.
    const inventoryChange = Number((previousQuantity - newQuantity).toFixed(3))

    const newRemaining = Number((currentRemaining + inventoryChange).toFixed(3))

    if (inventoryChange > 0 && newRemaining > maximumSafeRemaining + 0.001) {
      throw new Error(
        `Cannot restore this quantity. Maximum safe batch quantity is ${maximumSafeRemaining}. ` +
          'Some stock is allocated to sales or other inventory movements.'
      )
    }

    if (inventoryChange < 0 && Math.abs(inventoryChange) > currentRemaining) {
      throw new Error('Insufficient remaining stock for the corrected return.')
    }

    const stockBefore = Number(product.stock_quantity)

    const stockAfter = Number((stockBefore + inventoryChange).toFixed(3))

    if (stockAfter < 0) {
      throw new Error('Insufficient total product stock.')
    }

    const movementType = inventoryChange > 0 ? 'addition' : 'removal'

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
        movementType,
        inventoryChange,
        stockBefore,
        stockAfter,
        `Supplier return correction #${returnId}: ${cleanReason}`
      ]
    )

    const movementId = String(movementResult.rows[0].id)

    const batchUpdate = await client.query(
      `UPDATE product_batches
   SET remaining_quantity = $1::numeric
   WHERE id = $2
     AND product_id = $3
     AND $1::numeric >= 0::numeric
   RETURNING id`,
      [newRemaining, batchId, productId]
    )

    if (batchUpdate.rowCount !== 1) {
      throw new Error('Could not update the original FIFO batch.')
    }

    await client.query(
      `UPDATE products
       SET stock_quantity = $1,
           updated_at = NOW()
       WHERE id = $2`,
      [stockAfter, productId]
    )

    // Link the correction movement to the original FIFO batch.
    if (inventoryChange > 0) {
      await client.query(
        `INSERT INTO stock_movement_batch_additions (
           stock_movement_id,
           batch_id,
           quantity,
           unit_cost_lbp
         )
         VALUES ($1, $2, $3, $4)`,
        [movementId, batchId, inventoryChange, batch.unit_cost_lbp]
      )
    } else {
      await client.query(
        `INSERT INTO stock_movement_batch_allocations (
           stock_movement_id,
           batch_id,
           quantity,
           unit_cost_lbp
         )
         VALUES ($1, $2, $3, $4)`,
        [movementId, batchId, Math.abs(inventoryChange), batch.unit_cost_lbp]
      )
    }

    // Keep the original return record and update its effective quantity.
    await client.query(
      `UPDATE supplier_returns
       SET current_quantity = $1
       WHERE id = $2`,
      [newQuantity, returnId]
    )

    const correctionResult = await client.query(
      `INSERT INTO supplier_return_corrections (
     supplier_return_id,
     previous_quantity,
     new_quantity,
     quantity_change,
     stock_movement_id,
     reason,
     changed_by
   )
   VALUES ($1, $2, $3, $4, $5, $6, $7)
   RETURNING id`,
      [
        returnId,
        previousQuantity,
        newQuantity,
        newQuantity - previousQuantity,
        movementId,
        cleanReason,
        adminId
      ]
    )

    const correctionId = String(correctionResult.rows[0].id)

    // Record the actual inventory effect of the correction.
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
     supplier_return_id,
     supplier_return_correction_id,
     reason,
     created_by
   )
   VALUES (
     $1, 'supplier_return_correction', $2, $3, $4,
     'supplier_return_correction',
     $5, $6, $7, $8, $9, $10, $11
   )`,
      [
        batchId,
        inventoryChange,
        currentRemaining,
        newRemaining,
        correctionId,
        `supplier_return_correction:${correctionId}`,
        movementId,
        returnId,
        correctionId,
        cleanReason,
        adminId
      ]
    )

    await assertProductStockMatchesBatches(client, productId)

    await client.query('COMMIT')

    return {
      returnId,
      previousQuantity,
      newQuantity,
      inventoryChange,
      remainingQuantity: newRemaining
    }
  } catch (error) {
    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error('Supplier return correction rollback failed:', rollbackError)
    })

    throw error
  } finally {
    client.release()
  }
}
