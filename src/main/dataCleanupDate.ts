export function validateCleanupCutoffDate(cutoffDate: string): string {
  if (typeof cutoffDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(cutoffDate)) {
    throw new Error('Select a valid cleanup cutoff date.')
  }

  const parsed = new Date(cutoffDate + 'T00:00:00.000Z')

  if (
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== cutoffDate ||
    cutoffDate.startsWith('0000-')
  ) {
    throw new Error('Invalid cleanup cutoff date.')
  }

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Beirut',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date())

  const year = parts.find((part) => part.type === 'year')?.value
  const month = parts.find((part) => part.type === 'month')?.value
  const day = parts.find((part) => part.type === 'day')?.value

  const today = `${year}-${month}-${day}`

  if (cutoffDate >= today) {
    throw new Error('Cleanup cutoff date must be before today.')
  }

  return cutoffDate
}
