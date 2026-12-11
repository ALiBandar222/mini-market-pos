import { pool } from './database'
import type { PoolClient } from 'pg'
import { validateMoney } from '../shared/productPurchase'

export interface OfferComponentInput {
  productId: string
  quantity: number
}

export interface OfferWriteInput {
  name: string
  description?: string
  sellingPriceLbp: number
  profitMethod: 'percentage' | 'fixed'
  profitValue: number
  profitCurrency: 'LBP' | 'USD'
  components: OfferComponentInput[]
}

export interface OfferSummary {
  id: string
  name: string
  description: string | null
  selling_price_lbp: number
  profit_method: 'percentage' | 'fixed'
  profit_value: number
  profit_currency: 'LBP' | 'USD'
  is_active: boolean
  component_count: number
  created_at: string
  updated_at: string
}

export interface OfferDetails extends OfferSummary {
  components: {
    product_id: string
    product_name: string
    unit_type: 'piece' | 'kg'
    quantity_per_offer: number
    stock_quantity: number
    next_fifo_batch_id: string | null
    next_fifo_unit_cost_lbp: number | null
    next_fifo_remaining_quantity: number | null
  }[]
}

function validateId(value: string, label: string): void {
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error(`Invalid ${label}.`)
  }
}

function validateOfferInput(data: OfferWriteInput): void {
  if (!data.name?.trim() || data.name.trim().length > 150) {
    throw new Error('Offer name must contain 1–150 characters.')
  }

  if (data.description && data.description.length > 2000) {
    throw new Error('Offer description is too long.')
  }

  validateMoney(data.sellingPriceLbp, 'Offer selling price', false)
  validateMoney(data.profitValue, 'Profit value')

  if (!['percentage', 'fixed'].includes(data.profitMethod)) {
    throw new Error('Invalid profit method.')
  }

  if (!['LBP', 'USD'].includes(data.profitCurrency)) {
    throw new Error('Invalid profit currency.')
  }

  if (!Array.isArray(data.components) || data.components.length === 0) {
    throw new Error('An offer must contain at least one product.')
  }

  const productIds = new Set<string>()

  for (const component of data.components) {
    validateId(component.productId, 'component product ID')

    if (productIds.has(component.productId)) {
      throw new Error('A product cannot appear twice in the same offer.')
    }

    productIds.add(component.productId)

    if (
      !Number.isFinite(component.quantity) ||
      component.quantity <= 0 ||
      Math.round(component.quantity * 1000) !== component.quantity * 1000
    ) {
      throw new Error('Component quantities must be positive with at most three decimals.')
    }
  }
}

async function validateAdmin(adminId: string, client: PoolClient): Promise<void> {
  validateId(adminId, 'admin ID')

  const result = await client.query(
    `SELECT id
     FROM users
     WHERE id = $1
       AND role = 'admin'
       AND is_active = TRUE
     FOR SHARE`,
    [adminId]
  )

  if (result.rowCount !== 1) {
    throw new Error('Only an active Admin can manage offers.')
  }
}

async function validateComponents(
  client: PoolClient,
  components: OfferComponentInput[]
): Promise<void> {
  const productIds = components.map((item) => item.productId)

  const result = await client.query(
    `SELECT id, name
     FROM products
     WHERE id = ANY($1::bigint[])
       AND is_active = TRUE
     FOR SHARE`,
    [productIds]
  )

  if (result.rowCount !== productIds.length) {
    throw new Error('One or more offer products do not exist or are inactive.')
  }
}

export async function getOffers(): Promise<OfferSummary[]> {
  const result = await pool.query(
    `SELECT
       o.id,
       o.name,
       o.description,
       o.selling_price_lbp,
       o.profit_method,
       o.profit_value,
       o.profit_currency,
       o.is_active,
       COUNT(oi.id)::int AS component_count,
       o.created_at,
       o.updated_at
     FROM product_offers o
     LEFT JOIN product_offer_items oi ON oi.offer_id = o.id
     GROUP BY o.id
     ORDER BY o.name ASC, o.id ASC`
  )

  return result.rows.map((row) => ({
    id: String(row.id),
    name: row.name,
    description: row.description,
    selling_price_lbp: Number(row.selling_price_lbp),
    profit_method: row.profit_method,
    profit_value: Number(row.profit_value),
    profit_currency: row.profit_currency,
    is_active: row.is_active,
    component_count: Number(row.component_count),
    created_at: new Date(row.created_at).toISOString(),
    updated_at: new Date(row.updated_at).toISOString()
  }))
}

// Active offers available to Cashier Checkout.
export async function getActiveCheckoutOffers(): Promise<
  {
    id: string
    name: string
    selling_price_lbp: number
  }[]
> {
  const result = await pool.query(
    `SELECT
       id,
       name,
       selling_price_lbp
     FROM product_offers
     WHERE is_active = TRUE
     ORDER BY name ASC, id ASC`
  )

  return result.rows.map((row) => ({
    id: String(row.id),
    name: row.name,
    selling_price_lbp: Number(row.selling_price_lbp)
  }))
}

export async function getOfferDetails(offerId: string): Promise<OfferDetails | null> {
  validateId(offerId, 'offer ID')

  const offerResult = await pool.query(
    `SELECT
       o.id,
       o.name,
       o.description,
       o.selling_price_lbp,
       o.profit_method,
       o.profit_value,
       o.profit_currency,
       o.is_active,
       o.created_at,
       o.updated_at,
       COUNT(oi.id)::int AS component_count
     FROM product_offers o
     LEFT JOIN product_offer_items oi ON oi.offer_id = o.id
     WHERE o.id = $1
     GROUP BY o.id`,
    [offerId]
  )

  if (offerResult.rowCount !== 1) return null

  const componentsResult = await pool.query(
    `SELECT
       p.id AS product_id,
       p.name AS product_name,
       p.unit_type,
       p.stock_quantity,
       oi.quantity_per_offer,
       next_batch.id AS next_fifo_batch_id,
       next_batch.unit_cost_lbp AS next_fifo_unit_cost_lbp,
       next_batch.remaining_quantity AS next_fifo_remaining_quantity
     FROM product_offer_items oi
     JOIN products p ON p.id = oi.product_id
     LEFT JOIN LATERAL (
       SELECT id, unit_cost_lbp, remaining_quantity
       FROM product_batches
       WHERE product_id = p.id
         AND remaining_quantity > 0
       ORDER BY received_at ASC, id ASC
       LIMIT 1
     ) next_batch ON TRUE
     WHERE oi.offer_id = $1
     ORDER BY p.name ASC`,
    [offerId]
  )

  const row = offerResult.rows[0]

  return {
    id: String(row.id),
    name: row.name,
    description: row.description,
    selling_price_lbp: Number(row.selling_price_lbp),
    profit_method: row.profit_method,
    profit_value: Number(row.profit_value),
    profit_currency: row.profit_currency,
    is_active: row.is_active,
    component_count: Number(row.component_count),
    created_at: new Date(row.created_at).toISOString(),
    updated_at: new Date(row.updated_at).toISOString(),
    components: componentsResult.rows.map((component) => ({
      product_id: String(component.product_id),
      product_name: component.product_name,
      unit_type: component.unit_type,
      quantity_per_offer: Number(component.quantity_per_offer),
      stock_quantity: Number(component.stock_quantity),
      next_fifo_batch_id: component.next_fifo_batch_id
        ? String(component.next_fifo_batch_id)
        : null,
      next_fifo_unit_cost_lbp:
        component.next_fifo_unit_cost_lbp === null
          ? null
          : Number(component.next_fifo_unit_cost_lbp),
      next_fifo_remaining_quantity:
        component.next_fifo_remaining_quantity === null
          ? null
          : Number(component.next_fifo_remaining_quantity)
    }))
  }
}

export async function createOffer(adminId: string, data: OfferWriteInput): Promise<string> {
  validateOfferInput(data)

  const client = await pool.connect()

  try {
    await client.query('BEGIN')
    await validateAdmin(adminId, client)
    await validateComponents(client, data.components)

    const result = await client.query(
      `INSERT INTO product_offers (
         name,
         description,
         selling_price_lbp,
         profit_method,
         profit_value,
         profit_currency,
         created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        data.name.trim(),
        data.description?.trim() || null,
        data.sellingPriceLbp,
        data.profitMethod,
        data.profitValue,
        data.profitCurrency,
        adminId
      ]
    )

    const offerId = String(result.rows[0].id)

    for (const component of data.components) {
      await client.query(
        `INSERT INTO product_offer_items (
           offer_id,
           product_id,
           quantity_per_offer
         )
         VALUES ($1, $2, $3)`,
        [offerId, component.productId, component.quantity]
      )
    }

    await client.query('COMMIT')
    return offerId
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export async function updateOffer(
  adminId: string,
  offerId: string,
  data: OfferWriteInput
): Promise<void> {
  validateId(offerId, 'offer ID')
  validateOfferInput(data)

  const client = await pool.connect()

  try {
    await client.query('BEGIN')
    await validateAdmin(adminId, client)

    const offerResult = await client.query(
      `SELECT id
       FROM product_offers
       WHERE id = $1
       FOR UPDATE`,
      [offerId]
    )

    if (offerResult.rowCount !== 1) {
      throw new Error('Offer not found.')
    }

    await validateComponents(client, data.components)

    await client.query(
      `UPDATE product_offers
       SET name = $1,
           description = $2,
           selling_price_lbp = $3,
           profit_method = $4,
           profit_value = $5,
           profit_currency = $6,
           updated_at = NOW()
       WHERE id = $7`,
      [
        data.name.trim(),
        data.description?.trim() || null,
        data.sellingPriceLbp,
        data.profitMethod,
        data.profitValue,
        data.profitCurrency,
        offerId
      ]
    )

    await client.query(
      `DELETE FROM product_offer_items
       WHERE offer_id = $1`,
      [offerId]
    )

    for (const component of data.components) {
      await client.query(
        `INSERT INTO product_offer_items (
           offer_id,
           product_id,
           quantity_per_offer
         )
         VALUES ($1, $2, $3)`,
        [offerId, component.productId, component.quantity]
      )
    }

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export async function toggleOffer(adminId: string, offerId: string): Promise<void> {
  validateId(offerId, 'offer ID')

  const client = await pool.connect()

  try {
    await client.query('BEGIN')
    await validateAdmin(adminId, client)

    const result = await client.query(
      `UPDATE product_offers
       SET is_active = NOT is_active,
           updated_at = NOW()
       WHERE id = $1
       RETURNING id`,
      [offerId]
    )

    if (result.rowCount !== 1) {
      throw new Error('Offer not found.')
    }

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}
