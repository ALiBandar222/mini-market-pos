export type PurchaseCurrency = 'USD' | 'LBP'
export type ProfitMethod = 'percentage' | 'fixed'

export interface BatchExpiryDates {
  expiryDate?: string | null
  alertDate?: string | null
}

export interface InitialProductPurchase extends BatchExpiryDates {
  currency: PurchaseCurrency
  /** This product's supplier line subtotal, excluding TVA. */
  lineTotalOriginal: number
  tvaPercent: number
  /** The Settings rate displayed when this form was opened. */
  expectedExchangeRate: number
  supplierName?: string
  invoiceNumber?: string
  notes?: string
}

export interface ExistingProductPurchase extends InitialProductPurchase {
  quantity: number
  /** Admin-approved cost saved on the new batch and product's latest reference price. */
  approvedUnitCostLbp: number
}

export interface ProductWriteInput {
  name: string
  barcode?: string
  categoryId: string
  purchasePriceLbp: number
  sellingPriceLbp: number
  unitType: 'piece' | 'kg'
  /** Initial quantity on creation. Product editing never changes stock. */
  stockQuantity: number
  minimumStock: number
  showInQuickProducts?: boolean
  initialPurchase?: InitialProductPurchase
  /** Initial stock entered directly using the Admin-approved unit cost. */
  openingStock?: {
    unitCostLbp: number
  } & BatchExpiryDates
}

export interface ManualProductStockAddition {
  quantity: number
  purchasePriceLbp: number
  expiryDate?: string | null
  alertDate?: string | null
}

export interface PurchaseCalculation {
  lineTotalLbp: number
  unitCostBeforeTvaLbp: number
  tvaAmountPerUnitLbp: number
  calculatedUnitCostLbp: number
  totalIncludingTvaOriginal: number
  totalIncludingTvaLbp: number
}

// Integer decimal arithmetic keeps the USD conversion/division unrounded until
// the final LBP result. No additional package is needed in main or renderer.
const ZERO = BigInt(0)
const ONE = BigInt(1)
const TWO = BigInt(2)
const TEN = BigInt(10)
const MAX_NUMERIC_14 = BigInt('99999999999999')

function scaleFactor(places: number): bigint {
  return TEN ** BigInt(places)
}

function readDecimal(
  value: number,
  places: number,
  label: string,
  allowZero = true,
  maximum = MAX_NUMERIC_14
): bigint {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`${label} must be a valid non-negative number.`)
  }

  const match = /^(\d+)(?:\.(\d+))?$/.exec(String(value))
  if (!match || (match[2]?.length ?? 0) > places) {
    throw new Error(`${label} allows at most ${places} decimal places.`)
  }

  const fraction = (match[2] ?? '').padEnd(places, '0')
  const scaled = BigInt(match[1]) * scaleFactor(places) + BigInt(fraction || '0')

  if (!allowZero && scaled === ZERO) {
    throw new Error(`${label} must be greater than zero.`)
  }
  if (scaled > maximum) {
    throw new Error(`${label} is too large.`)
  }
  return scaled
}

function roundRatio(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= ZERO || numerator < ZERO) {
    throw new Error('Invalid calculation inputs.')
  }
  return (numerator * TWO + denominator) / (denominator * TWO)
}

function moneyFromScaled(value: bigint, label: string): number {
  if (value < ZERO || value > MAX_NUMERIC_14) {
    throw new Error(`${label} is outside the supported price range.`)
  }
  const whole = value / BigInt(100)
  const fraction = String(value % BigInt(100)).padStart(2, '0')
  return Number(`${whole}.${fraction}`)
}

export function validateMoney(value: number, label: string, allowZero = true): void {
  readDecimal(value, 2, label, allowZero)
}

export function validateQuantity(value: number, unit: 'piece' | 'kg', allowZero = false): void {
  if (unit !== 'piece' && unit !== 'kg') {
    throw new Error('Choose Piece or Kilogram as the product unit.')
  }
  readDecimal(value, 3, 'Quantity', allowZero)
  if (unit === 'piece' && !Number.isInteger(value)) {
    throw new Error('Piece quantities must be whole numbers.')
  }
}

export function validateExchangeRate(rate: number): void {
  readDecimal(rate, 4, 'Settings exchange rate', false)
}

export function calculatePurchase(
  input: Pick<InitialProductPurchase, 'currency' | 'lineTotalOriginal' | 'tvaPercent'>,
  quantity: number,
  unitType: 'piece' | 'kg',
  rate: number
): PurchaseCalculation {
  if (input.currency !== 'USD' && input.currency !== 'LBP') {
    throw new Error('Choose USD or LBP for the supplier amount.')
  }
  validateQuantity(quantity, unitType)
  validateExchangeRate(rate)

  const originalCents = readDecimal(input.lineTotalOriginal, 2, 'Supplier line subtotal', false)
  const quantityMilli = readDecimal(quantity, 3, 'Purchased quantity', false)
  // NUMERIC(7, 3), matching the existing purchase-items schema.
  const tvaMilliPercent = readDecimal(
    input.tvaPercent,
    3,
    'TVA percentage',
    true,
    BigInt('9999999')
  )
  const rateScaled = readDecimal(rate, 4, 'Settings exchange rate', false)
  const rateScale = BigInt(10000)
  const percentScale = BigInt(100000)
  const taxFactor = percentScale + tvaMilliPercent

  // The rational line amount is in LBP cents. Keep the exact numerator and
  // denominator for per-unit calculations instead of rounding USD to cents.
  const lineNumerator = originalCents * (input.currency === 'USD' ? rateScaled : ONE)
  const lineDenominator = input.currency === 'USD' ? rateScale : ONE
  const unitNumerator = lineNumerator * BigInt(1000)
  const unitDenominator = lineDenominator * quantityMilli

  const lineLbp = roundRatio(lineNumerator, lineDenominator)
  const beforeTva = roundRatio(unitNumerator, unitDenominator)
  const withTva = roundRatio(unitNumerator * taxFactor, unitDenominator * percentScale)

  // A purchase header is one recorded product line including TVA, not the
  // whole supplier invoice. Round that total in its original currency first.
  const originalIncludingTva = roundRatio(originalCents * taxFactor, percentScale)
  const lbpIncludingTva =
    input.currency === 'USD'
      ? roundRatio(originalIncludingTva * rateScaled, rateScale)
      : originalIncludingTva

  if (lineLbp === ZERO || beforeTva === ZERO || withTva === ZERO || lbpIncludingTva === ZERO) {
    throw new Error('This purchase is smaller than the supported LBP cost precision (0.01 LBP).')
  }

  return {
    lineTotalLbp: moneyFromScaled(lineLbp, 'Supplier subtotal in LBP'),
    unitCostBeforeTvaLbp: moneyFromScaled(beforeTva, 'Unit cost before TVA'),
    // This rounded difference keeps the stored per-unit breakdown consistent.
    tvaAmountPerUnitLbp: moneyFromScaled(withTva - beforeTva, 'TVA per unit'),
    calculatedUnitCostLbp: moneyFromScaled(withTva, 'Calculated unit cost'),
    totalIncludingTvaOriginal: moneyFromScaled(
      originalIncludingTva,
      'Supplier total including TVA'
    ),
    totalIncludingTvaLbp: moneyFromScaled(lbpIncludingTva, 'Supplier total including TVA in LBP')
  }
}

export function calculateSellingPrice(
  approvedCost: number,
  method: ProfitMethod,
  value: number,
  currency: PurchaseCurrency,
  rate: number | null
): number {
  const costCents = readDecimal(approvedCost, 2, 'Approved purchase price')

  if (method === 'percentage') {
    const percent = readDecimal(value, 3, 'Profit percentage', true, BigInt('9999999'))
    const base = BigInt(100000)
    return moneyFromScaled(roundRatio(costCents * (base + percent), base), 'Selling price')
  }

  if (method !== 'fixed' || (currency !== 'USD' && currency !== 'LBP')) {
    throw new Error('Choose percentage profit or a fixed profit in USD/LBP.')
  }

  if (currency === 'LBP') {
    return moneyFromScaled(
      costCents + readDecimal(value, 2, 'Profit per unit in LBP'),
      'Selling price'
    )
  }

  if (rate === null) {
    throw new Error('Set a valid exchange rate in Settings before using USD profit.')
  }
  const rateScaled = readDecimal(rate, 4, 'Settings exchange rate', false)
  // Fixed USD profit can be a fraction of one cent, e.g. $0.0025 per unit.
  const usdScaled = readDecimal(value, 4, 'Profit per unit in USD')
  const denominator = BigInt(1000000)
  return moneyFromScaled(
    roundRatio(costCents * denominator + usdScaled * rateScaled, denominator),
    'Selling price'
  )
}
