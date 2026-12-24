import type { PoolClient } from 'pg'
import { pool } from './database'
import {
  calculatePurchase,
  validateExchangeRate,
  validateMoney,
  validateQuantity,
  type InitialProductPurchase,
  type ProductWriteInput,
  type PurchaseCalculation
} from '../shared/productPurchase'

function validateId(value: string, label: string): void {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw new Error(`Invalid ${label}.`)
  }
}

function validateBatchExpiryDates(expiryDate?: string | null, alertDate?: string | null): void {
  const expiry = expiryDate || null
  const alert = alertDate || null

  if (!expiry && !alert) return

  if (!expiry || !alert) {
    throw new Error('Enter both expiry date and alert date.')
  }

  const isValidDate = (value: string): boolean => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false

    const date = new Date(`${value}T00:00:00.000Z`)

    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  }

  if (!isValidDate(expiry) || !isValidDate(alert)) {
    throw new Error('Enter valid expiry and alert dates.')
  }

  if (alert > expiry) {
    throw new Error('Alert date cannot be later than expiry date.')
  }
}

function optionalText(value: string | undefined, maximum: number, label: string): string | null {
  if (value === undefined) return null
  if (typeof value !== 'string') throw new Error(`${label} must be text.`)
  const trimmed = value.trim()
  if (trimmed.length > maximum) throw new Error(`${label} cannot exceed ${maximum} characters.`)
  return trimmed || null
}

function validateDetails(data: ProductWriteInput): void {
  if (!data || typeof data !== 'object') throw new Error('Invalid product information.')
  if (typeof data.name !== 'string' || !data.name.trim() || data.name.trim().length > 150) {
    throw new Error('Enter a product name of 1 to 150 characters.')
  }
  validateId(data.categoryId, 'category')
  optionalText(data.barcode, 100, 'Barcode')
  validateMoney(data.purchasePriceLbp, 'Purchase price')
  validateMoney(data.sellingPriceLbp, 'Selling price')
  validateQuantity(data.minimumStock, data.unitType, true)
  if (data.showInQuickProducts !== undefined && typeof data.showInQuickProducts !== 'boolean') {
    throw new Error('Invalid Quick Products option.')
  }
}

async function checkAdminAndCategory(
  client: PoolClient,
  adminId: string,
  categoryId: string
): Promise<void> {
  const admin = await client.query(
    `SELECT id FROM users
     WHERE id = $1 AND role = 'admin' AND is_active = TRUE
     FOR SHARE`,
    [adminId]
  )
  if (admin.rows.length === 0) throw new Error('Only an active Admin can save products.')

  const category = await client.query(
    `SELECT id FROM categories
     WHERE id = $1 AND is_active = TRUE
     FOR SHARE`,
    [categoryId]
  )
  if (category.rows.length === 0) throw new Error('Please select an active category.')
}

async function readPurchaseRate(client: PoolClient, expected: number): Promise<number> {
  const result = await client.query(
    `SELECT exchange_rate_lbp_per_usd
     FROM store_settings
     WHERE id = 1
     FOR SHARE`
  )
  const rawRate = result.rows[0]?.exchange_rate_lbp_per_usd
  if (rawRate === null || rawRate === undefined) {
    throw new Error('Set an exchange rate in Settings before recording a purchase.')
  }
  const currentRate = Number(rawRate)
  validateExchangeRate(currentRate)
  validateExchangeRate(expected)
  if (currentRate !== expected) {
    throw new Error(
      'The Settings exchange rate changed while this form was open. Close and reopen the form, then review your prices before saving.'
    )
  }
  return currentRate
}

async function insertInitialPurchase(
  client: PoolClient,
  adminId: string,
  productId: string,
  data: ProductWriteInput,
  purchase: InitialProductPurchase,
  calculation: PurchaseCalculation,
  rate: number
): Promise<void> {
  // One header represents this recorded product line, including exclusive TVA.
  // Supplier numbers are kept separately from the admin-approved unit cost.
  const header = await client.query(
    `INSERT INTO supplier_purchases (
       supplier_name, invoice_number, invoice_date,
       currency, invoice_total_original, exchange_rate_lbp_per_usd,
       invoice_total_lbp, created_by, notes
     )
     VALUES ($1, $2, (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Beirut')::date,
             $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [
      optionalText(purchase.supplierName, 150, 'Supplier name'),
      optionalText(purchase.invoiceNumber, 100, 'Supplier invoice number'),
      purchase.currency,
      calculation.totalIncludingTvaOriginal,
      rate,
      calculation.totalIncludingTvaLbp,
      adminId,
      optionalText(purchase.notes, 4000, 'Purchase notes')
    ]
  )
  const purchaseId = String(header.rows[0].id)

  const line = await client.query(
    `INSERT INTO supplier_purchase_items (
       purchase_id, product_id, quantity,
       line_total_original, line_total_lbp, tva_percent,
       unit_cost_before_tva_lbp, tva_amount_per_unit_lbp,
       calculated_unit_cost_lbp, approved_unit_cost_lbp
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id`,
    [
      purchaseId,
      productId,
      data.stockQuantity,
      purchase.lineTotalOriginal,
      calculation.lineTotalLbp,
      purchase.tvaPercent,
      calculation.unitCostBeforeTvaLbp,
      calculation.tvaAmountPerUnitLbp,
      calculation.calculatedUnitCostLbp,
      data.purchasePriceLbp
    ]
  )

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
   VALUES ($1, $2, 'purchase', $3, $3, $4, $5, $6, $7)
   RETURNING id`,
    [
      productId,
      String(line.rows[0].id),
      data.stockQuantity,
      data.purchasePriceLbp,
      adminId,
      purchase.expiryDate || null,
      purchase.alertDate || null
    ]
  )

  const batchId = String(batchResult.rows[0].id)

  // Record the initial supplier purchase movement.
  const movementResult = await client.query(
    `INSERT INTO stock_movements (
       product_id, user_id, movement_type,
       quantity_change, quantity_before, quantity_after, reason
     )
     VALUES ($1, $2, 'opening', $3, 0, $3, $4)
     RETURNING id`,
    [productId, adminId, data.stockQuantity, `Initial supplier purchase #${purchaseId}`]
  )

  const movementId = String(movementResult.rows[0].id)

  // Record the initial FIFO batch quantity in the immutable ledger.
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
     VALUES ($1, 'purchase', $2, 0, $2, $3, $4, $5, $6, $7, $8)`,
    [
      batchId,
      data.stockQuantity,
      'initial_purchase_batch',
      batchId,
      `initial_purchase_batch:${batchId}`,
      movementId,
      `Initial supplier purchase #${purchaseId}`,
      adminId
    ]
  )
}

async function insertInitialOpeningStock(
  client: PoolClient,
  adminId: string,
  productId: string,
  quantity: number,
  unitCostLbp: number,
  expiryDate?: string | null,
  alertDate?: string | null
): Promise<void> {
  // Create the initial FIFO batch using the Admin-approved unit cost.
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
   VALUES ($1, NULL, 'opening', $2, $2, $3, $4, $5, $6)
   RETURNING id`,
    [productId, quantity, unitCostLbp, adminId, expiryDate || null, alertDate || null]
  )

  const batchId = String(batchResult.rows[0].id)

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
     VALUES ($1, $2, 'opening', $3, 0, $3, $4)
     RETURNING id`,
    [productId, adminId, quantity, 'Initial manually valued opening stock']
  )

  const movementId = String(movementResult.rows[0].id)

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
     VALUES ($1, 'opening', $2, 0, $2, $3, $4, $5, $6, $7, $8)`,
    [
      batchId,
      quantity,
      'initial_opening_batch',
      batchId,
      `initial_opening_batch:${batchId}`,
      movementId,
      'Initial manually valued opening stock',
      adminId
    ]
  )
}

/** Product, supplier purchase, batch and opening movement succeed or fail together. */
export async function addProductWithInitialPurchase(
  adminId: string,
  data: ProductWriteInput
): Promise<void> {
  validateId(adminId, 'admin')
  validateDetails(data)
  validateQuantity(data.stockQuantity, data.unitType, true)

  const purchase = data.initialPurchase
  if (purchase !== undefined && (!purchase || typeof purchase !== 'object')) {
    throw new Error('Invalid initial purchase information.')
  }
  const openingStock = data.openingStock

  if (purchase && openingStock) {
    throw new Error('Choose either supplier purchase or direct opening stock, not both.')
  }

  if (data.stockQuantity > 0 && !purchase && !openingStock) {
    throw new Error('Choose an initial stock method before adding stock.')
  }

  if (openingStock) {
    if (openingStock.unitCostLbp !== data.purchasePriceLbp) {
      throw new Error('Opening FIFO cost must match the approved product purchase price.')
    }

    if (!openingStock || typeof openingStock !== 'object') {
      throw new Error('Invalid opening stock information.')
    }

    validateBatchExpiryDates(openingStock.expiryDate, openingStock.alertDate)
    validateQuantity(data.stockQuantity, data.unitType)
    validateMoney(openingStock.unitCostLbp, 'Opening stock purchase cost', false)
  }
  if (purchase) {
    validateQuantity(data.stockQuantity, data.unitType)
    validateMoney(data.purchasePriceLbp, 'Approved purchase price', false)
    optionalText(purchase.supplierName, 150, 'Supplier name')
    optionalText(purchase.invoiceNumber, 100, 'Supplier invoice number')
    optionalText(purchase.notes, 4000, 'Purchase notes')

    validateBatchExpiryDates(purchase.expiryDate, purchase.alertDate)
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await checkAdminAndCategory(client, adminId, data.categoryId)

    let rate: number | null = null
    let calculation: PurchaseCalculation | null = null
    if (purchase) {
      rate = await readPurchaseRate(client, purchase.expectedExchangeRate)
      // Compute again in main; renderer-derived prices never replace invoice facts.
      calculation = calculatePurchase(purchase, data.stockQuantity, data.unitType, rate)
    }

    const result = await client.query(
      `INSERT INTO products (
         name, barcode, category_id, purchase_price_lbp, selling_price_lbp,
         unit_type, stock_quantity, minimum_stock, show_in_quick_products
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [
        data.name.trim(),
        optionalText(data.barcode, 100, 'Barcode'),
        data.categoryId,
        data.purchasePriceLbp,
        data.sellingPriceLbp,
        data.unitType,
        data.stockQuantity,
        data.minimumStock,
        data.showInQuickProducts ?? false
      ]
    )

    const productId = String(result.rows[0].id)

    await client.query(
      `INSERT INTO product_price_history (
     product_id,
     change_type,
     previous_purchase_price_lbp,
     new_purchase_price_lbp,
     previous_selling_price_lbp,
     new_selling_price_lbp,
     changed_by
   )
   VALUES ($1, 'initial', NULL, $2, NULL, $3, $4)`,
      [productId, data.purchasePriceLbp, data.sellingPriceLbp, adminId]
    )

    if (purchase && calculation && rate !== null) {
      await insertInitialPurchase(client, adminId, productId, data, purchase, calculation, rate)
    } else if (openingStock) {
      await insertInitialOpeningStock(
        client,
        adminId,
        productId,
        data.stockQuantity,
        openingStock.unitCostLbp,
        openingStock.expiryDate,
        openingStock.alertDate
      )
    }

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error('Product creation rollback failed:', rollbackError)
    })
    throw error
  } finally {
    client.release()
  }
}

/** Editing a product never changes stock or the approved costs of existing batches. */
export async function updateProductDetails(
  adminId: string,
  id: string,
  data: ProductWriteInput
): Promise<void> {
  validateId(adminId, 'admin')
  validateId(id, 'product')
  validateDetails(data)
  if (data.initialPurchase !== undefined) {
    throw new Error('An initial purchase can only be recorded when creating a product.')
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await checkAdminAndCategory(client, adminId, data.categoryId)

    const result = await client.query(
      `SELECT
        stock_quantity,
        unit_type,
        purchase_price_lbp,
        selling_price_lbp
      FROM products
      WHERE id = $1
      FOR UPDATE`,
      [id]
    )
    if (result.rows.length === 0) throw new Error('Product not found.')
    const product = result.rows[0]

    if (product.unit_type !== data.unitType) {
      const batches = await client.query(
        `SELECT 1
   FROM product_batches
   WHERE product_id = $1

   UNION ALL

   SELECT 1
   FROM archived_batch_movements
   WHERE product_id = $1

   LIMIT 1`,
        [id]
      )
      if (Number(product.stock_quantity) > 0 || batches.rows.length > 0) {
        throw new Error(
          'The unit type cannot change when the product has stock or recorded batches.'
        )
      }
    }

    // stockQuantity remains an input compatibility field only. In particular,
    // do not write a stale form quantity over sales made while the form was open.
    await client.query(
      `UPDATE products
       SET name = $1,
           barcode = $2,
           category_id = $3,
           purchase_price_lbp = $4,
           selling_price_lbp = $5,
           unit_type = $6,
           minimum_stock = $7,
           show_in_quick_products = $8,
           updated_at = NOW()
       WHERE id = $9`,
      [
        data.name.trim(),
        optionalText(data.barcode, 100, 'Barcode'),
        data.categoryId,
        data.purchasePriceLbp,
        data.sellingPriceLbp,
        data.unitType,
        data.minimumStock,
        data.showInQuickProducts ?? false,
        id
      ]
    )

    const previousPurchasePrice = Number(product.purchase_price_lbp)
    const previousSellingPrice = Number(product.selling_price_lbp)

    if (
      previousPurchasePrice !== data.purchasePriceLbp ||
      previousSellingPrice !== data.sellingPriceLbp
    ) {
      await client.query(
        `INSERT INTO product_price_history (
       product_id,
       change_type,
       previous_purchase_price_lbp,
       new_purchase_price_lbp,
       previous_selling_price_lbp,
       new_selling_price_lbp,
       changed_by
     )
     VALUES ($1, 'product_edit', $2, $3, $4, $5, $6)`,
        [
          id,
          previousPurchasePrice,
          data.purchasePriceLbp,
          previousSellingPrice,
          data.sellingPriceLbp,
          adminId
        ]
      )
    }

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error('Product update rollback failed:', rollbackError)
    })
    throw error
  } finally {
    client.release()
  }
}

/** Record a supplier purchase for an existing product without changing older FIFO batches. */
export async function recordExistingProductPurchase(
  adminId: string,
  productId: string,
  purchase: import('../shared/productPurchase').ExistingProductPurchase
): Promise<void> {
  validateId(adminId, 'admin')
  validateId(productId, 'product')
  if (!purchase || typeof purchase !== 'object') throw new Error('Invalid purchase information.')
  if (!Number.isFinite(purchase.quantity) || purchase.quantity <= 0) {
    throw new Error('Purchased quantity must be greater than zero.')
  }
  validateMoney(purchase.approvedUnitCostLbp, 'Approved purchase cost', false)
  optionalText(purchase.supplierName, 150, 'Supplier name')
  optionalText(purchase.invoiceNumber, 100, 'Supplier invoice number')
  optionalText(purchase.notes, 4000, 'Purchase notes')

  validateBatchExpiryDates(purchase.expiryDate, purchase.alertDate)

  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    const admin = await client.query(
      `SELECT id FROM users
       WHERE id = $1 AND role = 'admin' AND is_active = TRUE
       FOR SHARE`,
      [adminId]
    )
    if (admin.rowCount === 0) throw new Error('Only an active Admin can record purchases.')

    const productResult = await client.query(
      `SELECT
        id,
        name,
        unit_type,
        stock_quantity,
        is_active,
        purchase_price_lbp,
        selling_price_lbp
      FROM products
      WHERE id = $1
      FOR UPDATE`,
      [productId]
    )
    if (productResult.rowCount === 0) throw new Error('Product not found.')
    const product = productResult.rows[0]
    if (!product.is_active) throw new Error('Cannot purchase stock for an inactive product.')
    validateQuantity(purchase.quantity, product.unit_type)

    const rate = await readPurchaseRate(client, purchase.expectedExchangeRate)
    const calculation = calculatePurchase(purchase, purchase.quantity, product.unit_type, rate)

    const header = await client.query(
      `INSERT INTO supplier_purchases (
         supplier_name, invoice_number, invoice_date,
         currency, invoice_total_original, exchange_rate_lbp_per_usd,
         invoice_total_lbp, created_by, notes
       )
       VALUES ($1, $2, (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Beirut')::date,
               $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [
        optionalText(purchase.supplierName, 150, 'Supplier name'),
        optionalText(purchase.invoiceNumber, 100, 'Invoice number'),
        purchase.currency,
        calculation.totalIncludingTvaOriginal,
        rate,
        calculation.totalIncludingTvaLbp,
        adminId,
        optionalText(purchase.notes, 4000, 'Purchase notes')
      ]
    )
    const purchaseId = String(header.rows[0].id)

    const line = await client.query(
      `INSERT INTO supplier_purchase_items (
         purchase_id, product_id, quantity,
         line_total_original, line_total_lbp, tva_percent,
         unit_cost_before_tva_lbp, tva_amount_per_unit_lbp,
         calculated_unit_cost_lbp, approved_unit_cost_lbp
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id`,
      [
        purchaseId,
        productId,
        purchase.quantity,
        purchase.lineTotalOriginal,
        calculation.lineTotalLbp,
        purchase.tvaPercent,
        calculation.unitCostBeforeTvaLbp,
        calculation.tvaAmountPerUnitLbp,
        calculation.calculatedUnitCostLbp,
        purchase.approvedUnitCostLbp
      ]
    )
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
   VALUES ($1, $2, 'purchase', $3, $3, $4, $5, $6, $7)
   RETURNING id`,
      [
        productId,
        String(line.rows[0].id),
        purchase.quantity,
        purchase.approvedUnitCostLbp,
        adminId,
        purchase.expiryDate || null,
        purchase.alertDate || null
      ]
    )

    const batchId = String(batchResult.rows[0].id)

    const before = Number(product.stock_quantity)
    const after = before + purchase.quantity
    await client.query(
      `UPDATE products
       SET stock_quantity = $1,
           purchase_price_lbp = $2,
           updated_at = NOW()
       WHERE id = $3`,
      [after, purchase.approvedUnitCostLbp, productId]
    )

    const previousPurchasePrice = Number(product.purchase_price_lbp)
    const previousSellingPrice = Number(product.selling_price_lbp)

    if (previousPurchasePrice !== purchase.approvedUnitCostLbp) {
      await client.query(
        `INSERT INTO product_price_history (
           product_id,
           change_type,
           previous_purchase_price_lbp,
           new_purchase_price_lbp,
           previous_selling_price_lbp,
           new_selling_price_lbp,
           changed_by
         )
         VALUES ($1, 'supplier_purchase', $2, $3, $4, $5, $6)`,
        [
          productId,
          previousPurchasePrice,
          purchase.approvedUnitCostLbp,
          previousSellingPrice,
          previousSellingPrice,
          adminId
        ]
      )
    }

    const movementResult = await client.query(
      `INSERT INTO stock_movements (
         product_id, user_id, movement_type,
         quantity_change, quantity_before, quantity_after, reason
       )
       VALUES ($1, $2, 'addition', $3, $4, $5, $6)
       RETURNING id`,
      [productId, adminId, purchase.quantity, before, after, `Supplier purchase #${purchaseId}`]
    )

    const movementId = String(movementResult.rows[0].id)

    // Record the new supplier purchase batch in the FIFO ledger.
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
       VALUES ($1, 'purchase', $2, 0, $2, $3, $4, $5, $6, $7, $8)`,
      [
        batchId,
        purchase.quantity,
        'supplier_purchase_batch',
        batchId,
        `supplier_purchase_batch:${batchId}`,
        movementId,
        `Supplier purchase #${purchaseId}`,
        adminId
      ]
    )

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error('Existing purchase rollback failed:', rollbackError)
    })
    throw error
  } finally {
    client.release()
  }
}

export function describeProductWriteError(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    if (error.code === '23505') return 'This barcode or product code already exists.'
    if (error.code === '42P01' || error.code === '42703') {
      return 'The purchasing tables are not ready. Restart the application and check database initialization.'
    }
    if (error.code === '23503') return 'A related category, user or product no longer exists.'
    return 'Could not save the product. Check the application console for database details.'
  }
  return error instanceof Error ? error.message : 'Could not save the product.'
}
