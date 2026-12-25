import type {
  CleanupMaterializationCounts
} from './dataCleanupMaterialization'

const deletionKeys = [
  'sales',
  'sale_items',
  'payments',
  'fifo_allocations',
  'cash_movements',
  'stock_movements',
  'batches',
  'batch_additions',
  'debt_payments',
  'sale_audits',
  'debt_audits',
  'offer_snapshots',
  'offer_components',
  'offer_allocations',
  'offer_correction_lines',
  'offer_correction_allocations'
] as const

const archiveKeys = [
  'fifo_summaries',
  'cash_summaries',
  'stock_summaries'
] as const

function validateCount(
  value: number,
  name: string
): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(
      'Invalid cleanup record count: ' + name
    )
  }

  return value
}

export function calculateCleanupTotals(
  candidates: CleanupMaterializationCounts,
  modernLedgerRecords = 0,
  modernLedgerSegments = 0
) {
  validateCount(
    modernLedgerRecords,
    'modernLedgerRecords'
  )

  validateCount(
    modernLedgerSegments,
    'modernLedgerSegments'
  )

  if (
    modernLedgerSegments > modernLedgerRecords ||
    (
      modernLedgerRecords > 0 &&
      modernLedgerSegments === 0
    )
  ) {
    throw new Error(
      'Invalid modern ledger archive totals.'
    )
  }

  const standardDeletedRecords =
    deletionKeys.reduce(
      (total, key) =>
        total + validateCount(candidates[key], key),
      0
    )

  const standardArchivedRecords =
    archiveKeys.reduce(
      (total, key) =>
        total + validateCount(candidates[key], key),
      0
    )

  const totalDeletedRecords = validateCount(
    standardDeletedRecords + modernLedgerRecords,
    'totalDeletedRecords'
  )

  const totalArchivedRecords = validateCount(
    standardArchivedRecords + modernLedgerSegments,
    'totalArchivedRecords'
  )

  return {
    standardDeletedRecords,
    standardArchivedRecords,
    modernLedgerRecords,
    modernLedgerSegments,
    totalDeletedRecords,
    totalArchivedRecords,
    netRecordReduction:
      totalDeletedRecords - totalArchivedRecords,
    hasEligibleRecords: totalDeletedRecords > 0
  }
}