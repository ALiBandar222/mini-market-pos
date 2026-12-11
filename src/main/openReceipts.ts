import { pool } from './database'

export type OpenReceiptItem =
  | {
      productId: string
      offerId?: never
      quantity: number
    }
  | {
      offerId: string
      productId?: never
      quantity: number
    }

export interface OpenReceipt {
  id: string
  receiptName: string | null
  items: OpenReceiptItem[]
  discountLbp: number
  discountNote: string | null
  createdAt: string
  updatedAt: string
}

function validateItems(items: OpenReceiptItem[]): void {
  if (!Array.isArray(items)) {
    throw new Error('Invalid receipt items.')
  }

  for (const item of items) {
    if (
      !item ||
      !Number.isFinite(item.quantity) ||
      item.quantity <= 0 ||
      Math.round(item.quantity * 1000) !== item.quantity * 1000
    ) {
      throw new Error('Invalid item quantity.')
    }

    const hasProductId =
      typeof item.productId === 'string' &&
      /^[1-9]\d*$/.test(item.productId)

    const hasOfferId =
      typeof item.offerId === 'string' &&
      /^[1-9]\d*$/.test(item.offerId)

    if (hasProductId === hasOfferId) {
      throw new Error('Each receipt item must contain exactly one valid product or offer ID.')
    }
  }
}

export async function getOpenReceipts(cashierId: string): Promise<OpenReceipt[]> {
  const result = await pool.query(
    `SELECT
     id,
     receipt_name,
     items,
     discount_lbp,
     discount_note,
     created_at,
     updated_at
   FROM open_receipts
   WHERE cashier_id = $1
   ORDER BY updated_at DESC`,
    [cashierId]
  )

  return result.rows.map((row) => ({
    id: String(row.id),
    receiptName: row.receipt_name,
    items: row.items,
    createdAt: new Date(row.created_at).toISOString(),
    discountLbp: Number(row.discount_lbp),
    discountNote: row.discount_note,
    updatedAt: new Date(row.updated_at).toISOString()
  }))
}

export async function createOpenReceipt(
  cashierId: string,
  receiptName?: string
): Promise<OpenReceipt> {
  const cleanName = receiptName?.trim() || null

  if (cleanName && cleanName.length > 150) {
    throw new Error('Receipt name cannot exceed 150 characters.')
  }

  const result = await pool.query(
    `INSERT INTO open_receipts (
        cashier_id,
        receipt_name,
        items,
        discount_lbp,
        discount_note
    )
     VALUES ($1, $2, '[]'::jsonb, 0, NULL)
    RETURNING id, receipt_name, items, discount_lbp,
          discount_note, created_at, updated_at`,
    [cashierId, cleanName]
  )

  const row = result.rows[0]

  return {
    id: String(row.id),
    receiptName: row.receipt_name,
    items: row.items,
    createdAt: new Date(row.created_at).toISOString(),
    discountLbp: Number(row.discount_lbp),
    discountNote: row.discount_note,
    updatedAt: new Date(row.updated_at).toISOString()
  }
}

export async function updateOpenReceipt(
  cashierId: string,
  receiptId: string,
  items: OpenReceiptItem[],
  receiptName?: string,
  discountLbp = 0,
  discountNote?: string
): Promise<void> {
  validateItems(items)

  if (!Number.isFinite(discountLbp) || discountLbp < 0) {
    throw new Error('Invalid discount amount.')
  }

  const cleanNote = discountNote?.trim() || null

  if (cleanNote && cleanNote.length > 250) {
    throw new Error('Discount note cannot exceed 250 characters.')
  }

  const cleanName = receiptName?.trim() || null

  if (cleanName && cleanName.length > 150) {
    throw new Error('Receipt name cannot exceed 150 characters.')
  }

  const result = await pool.query(
    `UPDATE open_receipts
   SET items = $1::jsonb,
       receipt_name = $2,
       discount_lbp = $3,
       discount_note = $4,
       updated_at = NOW()
   WHERE id = $5 AND cashier_id = $6`,
    [JSON.stringify(items), cleanName, discountLbp, cleanNote, receiptId, cashierId]
  )

  if (result.rowCount === 0) {
    throw new Error('Receipt not found or access denied.')
  }
}

export async function deleteOpenReceipt(cashierId: string, receiptId: string): Promise<void> {
  const result = await pool.query(
    `DELETE FROM open_receipts
     WHERE id = $1 AND cashier_id = $2`,
    [receiptId, cashierId]
  )

  if (result.rowCount === 0) {
    throw new Error('Receipt not found or access denied.')
  }
}
