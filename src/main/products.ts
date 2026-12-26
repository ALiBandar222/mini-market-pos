import { pool } from './database'
import { addProductWithInitialPurchase, updateProductDetails } from './productPurchasing'
import type { ProductWriteInput } from '../shared/productPurchase'

export interface Product {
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

// 1. Retrieve all products
export async function getProducts(): Promise<Product[]> {
  const result = await pool.query(`
    SELECT
      p.*,
      c.name AS category_name
    FROM products p
    JOIN categories c ON c.id = p.category_id
    ORDER BY p.name ASC
  `)

  return result.rows
}

export async function getAdminProducts(
  search: string,
  display: 'recent' | 'deactivated' | 'quick' = 'recent'
): Promise<{
  products: Product[]
  totalCount: number
}> {
  const term = search.trim()

  const displayCondition = {
    recent: 'p.is_active = TRUE',
    deactivated: 'p.is_active = FALSE',
    quick: 'p.is_active = TRUE AND p.show_in_quick_products = TRUE'
  }[display]

  if (!displayCondition) {
    throw new Error('Invalid product display filter.')
  }
  const productQuery = `
  SELECT
    p.*,
    c.name AS category_name,
    next_batch.id AS next_fifo_batch_id,
    next_batch.unit_cost_lbp AS next_fifo_unit_cost_lbp,
    next_batch.remaining_quantity AS next_fifo_remaining_quantity
  FROM products p
  JOIN categories c ON c.id = p.category_id
  LEFT JOIN LATERAL (
    SELECT
      pb.id,
      pb.unit_cost_lbp,
      pb.remaining_quantity
    FROM product_batches pb
    WHERE pb.product_id = p.id
      AND pb.remaining_quantity > 0
    ORDER BY pb.received_at ASC, pb.id ASC
    LIMIT 1
  ) next_batch ON TRUE
    WHERE (
      $1 = ''
      OR p.name ILIKE $2
      OR COALESCE(p.barcode, '') ILIKE $2
      OR c.name ILIKE $2
    )
  AND ${displayCondition}
  ORDER BY p.created_at DESC, p.id DESC
  ${display === 'recent' ? 'LIMIT 20' : ''}
`

  const [productsResult, countResult] = await Promise.all([
    pool.query(productQuery, [term, `%${term}%`]),
    pool.query(
      `SELECT COUNT(*)::int AS total_count
       FROM products p
       JOIN categories c ON c.id = p.category_id
      WHERE (
      $1 = ''
      OR p.name ILIKE $2
      OR COALESCE(p.barcode, '') ILIKE $2
      OR c.name ILIKE $2
    )
       AND ${displayCondition}`,
      [term, `%${term}%`]
    )
  ])

  return {
    products: productsResult.rows,
    totalCount: countResult.rows[0].total_count
  }
}

export async function getProductHistory(productId: string): Promise<{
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
    unit_cost_lbp: number | null
    received_at: string
    expiry_date: string | null
    alert_date: string | null
    supplier_name: string | null
    invoice_number: string | null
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
}> {
  if (!/^[1-9]\d*$/.test(productId)) {
    throw new Error('Invalid product ID.')
  }

  const productResult = await pool.query(
    `SELECT
       id,
       name,
       purchase_price_lbp,
       selling_price_lbp,
       stock_quantity,
       unit_type
     FROM products
     WHERE id = $1`,
    [productId]
  )

  if (productResult.rowCount === 0) {
    throw new Error('Product not found.')
  }

  const [batchResult, nextFifoBatchResult, historyResult] = await Promise.all([
    pool.query(
      `SELECT
         pb.id,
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

          COALESCE((
  SELECT SUM(smba.quantity)
  FROM stock_movement_batch_allocations smba
  JOIN stock_movements sm
    ON sm.id = smba.stock_movement_id
  WHERE smba.batch_id = pb.id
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
), 0) AS manually_removed_quantity,
    pb.unit_cost_lbp,
    pb.received_at,
    pb.expiry_date::text AS expiry_date,
    pb.alert_date::text AS alert_date,
    COALESCE(pb.supplier_name_override, sp.supplier_name) AS supplier_name,
      COALESCE(pb.invoice_number_override, sp.invoice_number) AS invoice_number
       FROM product_batches pb
       LEFT JOIN supplier_purchase_items spi
         ON spi.id = pb.purchase_item_id
       LEFT JOIN supplier_purchases sp
         ON sp.id = spi.purchase_id
       WHERE pb.product_id = $1
       ORDER BY pb.received_at DESC, pb.id DESC`,
      [productId]
    ),

    pool.query(
      `SELECT
     id,
      remaining_quantity,
      unit_cost_lbp,
      received_at,
      expiry_date,
      alert_date
      FROM product_batches
       WHERE product_id = $1
         AND remaining_quantity > 0
       ORDER BY received_at ASC, id ASC
       LIMIT 1`,
      [productId]
    ),

    pool.query(
      `SELECT
         h.id,
         h.change_type,
         h.previous_purchase_price_lbp,
         h.new_purchase_price_lbp,
         h.previous_selling_price_lbp,
         h.new_selling_price_lbp,
         u.full_name AS admin_name,
         h.created_at
       FROM product_price_history h
       LEFT JOIN users u ON u.id = h.changed_by
       WHERE h.product_id = $1
       ORDER BY h.created_at DESC, h.id DESC`,
      [productId]
    )
  ])

  const product = productResult.rows[0]

  const nextFifoBatch = nextFifoBatchResult.rows[0] ?? null

  return {
    product: {
      id: String(product.id),
      name: product.name,
      purchase_price_lbp: Number(product.purchase_price_lbp),
      selling_price_lbp: Number(product.selling_price_lbp),
      stock_quantity: Number(product.stock_quantity),
      unit_type: product.unit_type
    },

    batches: batchResult.rows.map((row) => ({
      id: String(row.id),
      batch_type: row.batch_type,
      original_quantity: Number(row.original_quantity),
      remaining_quantity: Number(row.remaining_quantity),
      sold_quantity: Number(row.sold_quantity),
      manually_removed_quantity: Number(row.manually_removed_quantity),
      unit_cost_lbp: row.unit_cost_lbp === null ? null : Number(row.unit_cost_lbp),
      received_at: new Date(row.received_at).toISOString(),
      expiry_date: row.expiry_date ?? null,
      alert_date: row.alert_date ?? null,
      supplier_name: row.supplier_name,
      invoice_number: row.invoice_number
    })),

    nextFifoBatch: nextFifoBatch
      ? {
          id: String(nextFifoBatch.id),
          remaining_quantity: Number(nextFifoBatch.remaining_quantity),
          unit_cost_lbp:
            nextFifoBatch.unit_cost_lbp === null ? null : Number(nextFifoBatch.unit_cost_lbp),

          received_at: new Date(nextFifoBatch.received_at).toISOString(),
          expiry_date: nextFifoBatch.expiry_date
            ? new Date(nextFifoBatch.expiry_date).toISOString().slice(0, 10)
            : null,
          alert_date: nextFifoBatch.alert_date
            ? new Date(nextFifoBatch.alert_date).toISOString().slice(0, 10)
            : null
        }
      : null,

    priceChanges: historyResult.rows.map((row) => ({
      id: String(row.id),
      change_type: row.change_type,
      previous_purchase_price_lbp:
        row.previous_purchase_price_lbp === null ? null : Number(row.previous_purchase_price_lbp),
      new_purchase_price_lbp: Number(row.new_purchase_price_lbp),
      previous_selling_price_lbp:
        row.previous_selling_price_lbp === null ? null : Number(row.previous_selling_price_lbp),
      new_selling_price_lbp: Number(row.new_selling_price_lbp),
      admin_name: row.admin_name,
      created_at: new Date(row.created_at).toISOString()
    }))
  }
}

// 2. Add a product
export async function addProduct(adminId: string, data: ProductWriteInput): Promise<void> {
  // product-pricing-v1: preserve one transaction for each product write.
  await addProductWithInitialPurchase(adminId, data)
}

// 3. Update a product
export async function updateProduct(
  adminId: string,
  id: string,
  data: ProductWriteInput
): Promise<void> {
  // product-pricing-v1: preserve one transaction for each product write.
  await updateProductDetails(adminId, id, data)
}

// 4. Activate or deactivate a product
export async function toggleProduct(id: string): Promise<void> {
  const result = await pool.query(
    `UPDATE products
     SET is_active = NOT is_active,
         updated_at = NOW()
     WHERE id = $1`,
    [id]
  )

  if (result.rowCount === 0) {
    throw new Error('Product not found.')
  }
}

export async function getExchangeRate(): Promise<number | null> {
  const result = await pool.query(`
    SELECT exchange_rate_lbp_per_usd
    FROM store_settings
    WHERE id = 1
  `)

  const rate = result.rows[0]?.exchange_rate_lbp_per_usd

  return rate === null || rate === undefined ? null : Number(rate)
}

export interface CheckoutProduct {
  id: string
  internal_code: string
  barcode: string | null
  name: string
  category_name: string
  selling_price_lbp: string
  unit_type: 'piece' | 'kg'
  stock_quantity: string
}

export async function searchCheckoutProducts(search: string): Promise<CheckoutProduct[]> {
  const term = search.trim()

  if (!term) return []

  const result = await pool.query(
    `SELECT
       p.id,
       p.internal_code,
       p.barcode,
       p.name,
       c.name AS category_name,
       p.selling_price_lbp,
       p.unit_type,
       p.stock_quantity
     FROM products p
     JOIN categories c ON c.id = p.category_id
     WHERE p.is_active = TRUE
       AND c.is_active = TRUE
      AND (
      p.barcode = $1
      OR p.name ILIKE $2
    )
    ORDER BY
      CASE
        WHEN p.barcode = $1 THEN 1
        ELSE 2
      END,
       p.name ASC
     LIMIT 20`,
    [term, `%${term}%`]
  )

  return result.rows
}

export async function getQuickCheckoutProducts(): Promise<CheckoutProduct[]> {
  const result = await pool.query(
    `SELECT
       p.id,
       p.internal_code,
       p.barcode,
       p.name,
       c.name AS category_name,
       p.selling_price_lbp,
       p.unit_type,
       p.stock_quantity
     FROM products p
     JOIN categories c ON c.id = p.category_id
     WHERE p.is_active = TRUE
       AND c.is_active = TRUE
       AND p.show_in_quick_products = TRUE
     ORDER BY c.name ASC, p.name ASC`
  )

  return result.rows
}

// Restore products belonging to an unfinished receipt.
export async function getCheckoutProductsByIds(productIds: string[]): Promise<CheckoutProduct[]> {
  const ids = [...new Set(productIds.filter(Boolean))]

  if (ids.length === 0) return []

  const result = await pool.query(
    `SELECT
       p.id,
       p.internal_code,
       p.barcode,
       p.name,
       c.name AS category_name,
       p.selling_price_lbp,
       p.unit_type,
       p.stock_quantity
     FROM products p
     JOIN categories c ON c.id = p.category_id
     WHERE p.id = ANY($1::bigint[])
       AND p.is_active = TRUE
       AND c.is_active = TRUE
     ORDER BY p.name ASC`,
    [ids]
  )

  return result.rows
}
