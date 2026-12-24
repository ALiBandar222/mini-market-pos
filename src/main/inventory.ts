import { pool } from './database'
import type { PoolClient } from 'pg'

export interface InventoryItem {
  id: string
  internal_code: string
  name: string
  category_name: string
  unit_type: 'piece' | 'kg'
  stock_quantity: string
  minimum_stock: string
  is_active: boolean
}

export interface InventoryExpiryAlert {
  product_id: string
  product_name: string
  batch_id: string
  unit_type: 'piece' | 'kg'
  remaining_quantity: number
  expiry_date: string
  alert_date: string
  status: 'expiring_soon' | 'expired'
}

export interface StockMovement {
  id: string
  product_id: string
  product_name: string
  movement_type: string
  quantity_change: string
  quantity_before: string
  quantity_after: string
  reason: string | null
  user_name: string | null
  user_id: string | null
  created_at: string
}

// Validate product quantities
function validateQuantity(quantity: number, unit: string): void {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error('Quantity must be greater than zero.')
  }

  if (unit === 'piece' && !Number.isInteger(quantity)) {
    throw new Error('Piece quantities must be whole numbers.')
  }
}

function roundQuantity(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000
}

async function consumeFifoBatches(
  client: PoolClient,
  productId: string,
  quantity: number
): Promise<
  {
    batchId: string
    quantity: number
    unitCostLbp: number | null
    previousQuantity: number
    resultingQuantity: number
  }[]
> {
  const batches = await client.query(
    `SELECT id, remaining_quantity, unit_cost_lbp
     FROM product_batches
     WHERE product_id = $1
       AND remaining_quantity > 0
     ORDER BY received_at ASC, id ASC
     FOR UPDATE`,
    [productId]
  )

  const allocations: {
    batchId: string
    quantity: number
    unitCostLbp: number | null
    previousQuantity: number
    resultingQuantity: number
  }[] = []

  let remaining = quantity

  for (const batch of batches.rows) {
    if (remaining <= 0) break

    const previousQuantity = Number(batch.remaining_quantity)
    const allocated = Math.min(previousQuantity, remaining)
    const resultingQuantity = roundQuantity(previousQuantity - allocated)

    const result = await client.query(
      `UPDATE product_batches
       SET remaining_quantity = $1
       WHERE id = $2
         AND remaining_quantity >= $3
       RETURNING id`,
      [resultingQuantity, batch.id, allocated]
    )

    if (result.rowCount !== 1) {
      throw new Error('Could not allocate FIFO inventory.')
    }

    allocations.push({
      batchId: String(batch.id),
      quantity: allocated,
      unitCostLbp: batch.unit_cost_lbp === null ? null : Number(batch.unit_cost_lbp),
      previousQuantity,
      resultingQuantity
    })

    remaining = roundQuantity(remaining - allocated)
  }

  if (remaining > 0.000001) {
    throw new Error(
      `Insufficient FIFO batch stock. Missing quantity: ${remaining}. Reconcile inventory first.`
    )
  }

  return allocations
}

// Get inventory
export async function getInventory(): Promise<InventoryItem[]> {
  const result = await pool.query(`
    SELECT
      p.id,
      p.internal_code,
      p.barcode,
      p.name,
      c.name AS category_name,
      p.unit_type,
      p.stock_quantity,
      p.minimum_stock,
      p.is_active
    FROM products p
    JOIN categories c ON c.id = p.category_id
    ORDER BY p.name ASC
  `)

  return result.rows
}

// Get FIFO batches that have reached their expiry alert date.
export async function getInventoryExpiryAlerts(): Promise<InventoryExpiryAlert[]> {
  const result = await pool.query(`
    SELECT
      p.id AS product_id,
      p.name AS product_name,
      pb.id AS batch_id,
      p.unit_type,
      pb.remaining_quantity,
      pb.expiry_date::text AS expiry_date,
      pb.alert_date::text AS alert_date,
      CASE
        WHEN CURRENT_DATE > pb.expiry_date THEN 'expired'
        ELSE 'expiring_soon'
      END AS status
    FROM product_batches pb
    JOIN products p ON p.id = pb.product_id
    WHERE pb.remaining_quantity > 0
      AND pb.expiry_date IS NOT NULL
      AND pb.alert_date IS NOT NULL
      AND CURRENT_DATE >= pb.alert_date
    ORDER BY
      CASE
        WHEN CURRENT_DATE > pb.expiry_date THEN 0
        ELSE 1
      END,
      pb.expiry_date ASC,
      p.name ASC,
      pb.id ASC
  `)

  return result.rows.map((row) => ({
    product_id: String(row.product_id),
    product_name: row.product_name,
    batch_id: String(row.batch_id),
    unit_type: row.unit_type,
    remaining_quantity: Number(row.remaining_quantity),
    expiry_date: row.expiry_date,
    alert_date: row.alert_date,
    status: row.status
  }))
}

export async function getInventoryDisplay(
  search: string = '',
  display: 'recent' | 'low-stock' | 'out-of-stock' = 'recent'
): Promise<InventoryItem[]> {
  const term = search.trim()

  let filterCondition = ''
  let orderCondition = 'p.created_at DESC, p.id DESC'
  let limitCondition = 'LIMIT 20'

  if (display === 'low-stock') {
    filterCondition = `
      AND p.stock_quantity <= p.minimum_stock
    `
    orderCondition = 'p.stock_quantity ASC, p.name ASC'
    limitCondition = ''
  } else if (display === 'out-of-stock') {
    filterCondition = `
      AND p.stock_quantity = 0
    `
    orderCondition = 'p.name ASC'
    limitCondition = ''
  } else if (display !== 'recent') {
    throw new Error('Invalid inventory display filter.')
  }

  const result = await pool.query(
    `SELECT
       p.id,
       p.internal_code,
       p.barcode,
       p.name,
       c.name AS category_name,
       p.unit_type,
       p.stock_quantity,
       p.minimum_stock,
       p.is_active
     FROM products p
     JOIN categories c ON c.id = p.category_id
     WHERE (
       $1 = ''
       OR p.name ILIKE $2
       OR COALESCE(p.barcode, '') ILIKE $2
       OR c.name ILIKE $2
     )
     ${filterCondition}
     ORDER BY ${orderCondition}
     ${limitCondition}`,
    [term, `%${term}%`]
  )

  return result.rows
}

// Add stock
export async function addStock(
  adminId: string,
  productId: string,
  quantity: number,
  reason: string
): Promise<void> {
  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const result = await client.query(
      `SELECT stock_quantity, unit_type
       FROM products
       WHERE id = $1 AND is_active = TRUE
       FOR UPDATE`,
      [productId]
    )

    if (result.rowCount === 0) {
      throw new Error('Product not found or inactive.')
    }

    const product = result.rows[0]
    validateQuantity(quantity, product.unit_type)

    const before = Number(product.stock_quantity)
    const after = before + quantity

    await client.query(
      `UPDATE products
       SET stock_quantity = $1, updated_at = NOW()
       WHERE id = $2`,
      [after, productId]
    )

    await client.query(
      `INSERT INTO stock_movements
   (product_id, user_id, movement_type, quantity_change,
    quantity_before, quantity_after, reason)
   VALUES ($1, $2, 'addition', $3, $4, $5, $6)`,
      [productId, adminId, quantity, before, after, reason.trim() || null]
    )

    // Create a new FIFO adjustment batch.
    // Historical purchase cost is unknown, so preserve NULL.
    await client.query(
      `INSERT INTO product_batches (
    product_id,
    purchase_item_id,
    batch_type,
    original_quantity,
    remaining_quantity,
    unit_cost_lbp,
    created_by
  )
  VALUES ($1, NULL, 'adjustment', $2, $2, NULL, $3)`,
      [productId, quantity, adminId]
    )

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

// Remove stock
export async function removeStock(
  adminId: string,
  productId: string,
  quantity: number,
  reason: string
): Promise<void> {
  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const result = await client.query(
      `SELECT stock_quantity, unit_type
       FROM products
       WHERE id = $1 AND is_active = TRUE
       FOR UPDATE`,
      [productId]
    )

    if (result.rowCount === 0) {
      throw new Error('Product not found or inactive.')
    }

    const product = result.rows[0]
    validateQuantity(quantity, product.unit_type)

    const before = Number(product.stock_quantity)
    const after = before - quantity

    if (after < 0) {
      throw new Error('Insufficient stock.')
    }
    const allocations = await consumeFifoBatches(client, productId, quantity)

    await client.query(
      `UPDATE products
       SET stock_quantity = $1, updated_at = NOW()
       WHERE id = $2`,
      [after, productId]
    )

    const movementResult = await client.query(
      `INSERT INTO stock_movements
   (product_id, user_id, movement_type, quantity_change,
    quantity_before, quantity_after, reason)
   VALUES ($1, $2, 'removal', $3, $4, $5, $6)
   RETURNING id`,
      [productId, adminId, -quantity, before, after, reason.trim() || null]
    )

    const movementId = movementResult.rows[0].id

    // Save each FIFO allocation and its immutable batch movement.
    for (const allocation of allocations) {
      const allocationResult = await client.query(
        `INSERT INTO stock_movement_batch_allocations (
           stock_movement_id,
           batch_id,
           quantity,
           unit_cost_lbp
         )
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [movementId, allocation.batchId, allocation.quantity, allocation.unitCostLbp]
      )

      const allocationId = String(allocationResult.rows[0].id)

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
           $1, 'removal', $2, $3, $4,
           'stock_movement_batch_allocation',
           $5, $6, $7, $8, $9
         )`,
        [
          allocation.batchId,
          -allocation.quantity,
          allocation.previousQuantity,
          allocation.resultingQuantity,
          allocationId,
          `stock_movement_batch_allocation:${allocationId}`,
          movementId,
          reason.trim() || null,
          adminId
        ]
      )
    }

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

// Adjust stock to match physical inventory
export async function adjustStock(
  adminId: string,
  productId: string,
  newQuantity: number,
  reason: string
): Promise<void> {
  const client = await pool.connect()

  try {
    await client.query('BEGIN')

    const result = await client.query(
      `SELECT stock_quantity, unit_type
       FROM products
       WHERE id = $1 AND is_active = TRUE
       FOR UPDATE`,
      [productId]
    )

    if (result.rowCount === 0) {
      throw new Error('Product not found or inactive.')
    }

    const product = result.rows[0]

    if (!Number.isFinite(newQuantity) || newQuantity < 0) {
      throw new Error('Invalid stock quantity.')
    }

    if (product.unit_type === 'piece' && !Number.isInteger(newQuantity)) {
      throw new Error('Piece quantities must be whole numbers.')
    }

    const before = Number(product.stock_quantity)
    const difference = newQuantity - before

    if (difference === 0) {
      throw new Error('New quantity is the same as current stock.')
    }

    const quantityChange = roundQuantity(difference)

    // If physical stock is lower, consume FIFO batches first.
    let allocations: {
      batchId: string
      quantity: number
      unitCostLbp: number | null
    }[] = []

    if (quantityChange < 0) {
      allocations = await consumeFifoBatches(client, productId, Math.abs(quantityChange))
    }

    // Update the product's physical stock.
    await client.query(
      `UPDATE products
   SET stock_quantity = $1, updated_at = NOW()
   WHERE id = $2`,
      [newQuantity, productId]
    )

    // Record the adjustment.
    const movementResult = await client.query(
      `INSERT INTO stock_movements
   (product_id, user_id, movement_type, quantity_change,
    quantity_before, quantity_after, reason)
   VALUES ($1, $2, 'adjustment', $3, $4, $5, $6)
   RETURNING id`,
      [productId, adminId, quantityChange, before, newQuantity, reason.trim() || null]
    )

    const movementId = movementResult.rows[0].id

    if (quantityChange > 0) {
      // Physical stock is higher: create an adjustment batch.
      await client.query(
        `INSERT INTO product_batches (
      product_id,
      purchase_item_id,
      batch_type,
      original_quantity,
      remaining_quantity,
      unit_cost_lbp,
      created_by
    )
    VALUES ($1, NULL, 'adjustment', $2, $2, NULL, $3)`,
        [productId, quantityChange, adminId]
      )
    } else {
      // Physical stock is lower: save the consumed FIFO batches.
      for (const allocation of allocations) {
        await client.query(
          `INSERT INTO stock_movement_batch_allocations (
        stock_movement_id,
        batch_id,
        quantity,
        unit_cost_lbp
      )
      VALUES ($1, $2, $3, $4)`,
          [movementId, allocation.batchId, allocation.quantity, allocation.unitCostLbp]
        )
      }
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

// Get stock movement history, including completed historical archives.
export async function getStockHistory(productId?: string): Promise<StockMovement[]> {
  const result = await pool.query(
    `WITH combined_stock_history AS (
      SELECT
        sm.id::text AS id,
        sm.product_id,
        sm.user_id,
        sm.movement_type,
        sm.quantity_change,
        sm.quantity_before,
        sm.quantity_after,
        sm.reason,
        sm.created_at,
        sm.id AS movement_order_id

      FROM stock_movements sm

      WHERE (
        $1::BIGINT IS NULL
        OR sm.product_id = $1
      )

      UNION ALL

      SELECT
        'archive-' || asm.id::text AS id,
        asm.product_id,
        NULL::bigint AS user_id,
        'archived_summary'::varchar AS movement_type,
        asm.quantity_change,
        asm.quantity_before,
        asm.quantity_after,

        CONCAT(
          'Historical cleanup summary: ',
          asm.original_record_count,
          ' movements from ',
          TO_CHAR(
            asm.first_movement_at AT TIME ZONE 'Asia/Beirut',
            'YYYY-MM-DD HH24:MI:SS'
          ),
          ' to ',
          TO_CHAR(
            asm.last_movement_at AT TIME ZONE 'Asia/Beirut',
            'YYYY-MM-DD HH24:MI:SS'
          )
        ) AS reason,

        asm.first_movement_at AS created_at,
        asm.first_movement_id AS movement_order_id

      FROM archived_stock_movements asm

      JOIN data_cleanup_runs dcr
        ON dcr.id = asm.cleanup_run_id

      WHERE dcr.status = 'completed'
        AND (
          $1::BIGINT IS NULL
          OR asm.product_id = $1
        )
    )

    SELECT
      sm.id,
      sm.product_id,
      p.name AS product_name,
      sm.user_id,
      u.full_name AS user_name,
      sm.movement_type,
      sm.quantity_change,
      sm.quantity_before,
      sm.quantity_after,
      sm.reason,
      sm.created_at

    FROM combined_stock_history sm

    JOIN products p
      ON p.id = sm.product_id

    LEFT JOIN users u
      ON u.id = sm.user_id

    ORDER BY
      sm.created_at DESC,
      sm.movement_order_id DESC`,
    [productId || null]
  )

  return result.rows
}
export async function getStockHistoryForDate(date: string): Promise<StockMovement[]> {
  const result = await pool.query(
    `SELECT
       sm.*,
       p.name AS product_name,
       u.full_name AS user_name
     FROM stock_movements sm
     JOIN products p ON p.id = sm.product_id
     LEFT JOIN users u ON u.id = sm.user_id
     WHERE sm.created_at >= (
       $1::date::timestamp AT TIME ZONE 'Asia/Beirut'
     )
     AND sm.created_at < (
       ($1::date + 1)::timestamp AT TIME ZONE 'Asia/Beirut'
     )
     ORDER BY sm.created_at DESC, sm.id DESC`,
    [date]
  )

  return result.rows
}
