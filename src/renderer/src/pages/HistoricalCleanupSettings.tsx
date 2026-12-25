import { Fragment, useEffect, useState } from 'react'
import { Database, Trash2, AlertTriangle, RefreshCw, ChevronDown, ChevronUp } from 'lucide-react'

type CleanupStatus = Awaited<ReturnType<typeof window.api.getHistoricalCleanupStatus>>

type CleanupPreview = Awaited<ReturnType<typeof window.api.previewHistoricalCleanup>>

type CleanupResult = Awaited<ReturnType<typeof window.api.executeHistoricalCleanup>>

type CleanupCommitResult =
  | Awaited<ReturnType<typeof window.api.executeHistoricalCleanupCommitTest>>
  | Awaited<ReturnType<typeof window.api.executeHistoricalCleanupProductionCommit>>
type CleanupHistory = Awaited<ReturnType<typeof window.api.getHistoricalCleanupHistory>>

type CleanupHistoryRecord = CleanupHistory['records'][number]

function formatHistoryDate(value: string | null): string {
  if (!value) return '—'

  const date = new Date(value)

  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

interface HistoryCountEntry {
  label: string
  count: number
}

function getHistoryCountEntries(value: Record<string, unknown>): HistoryCountEntry[] {
  return Object.entries(value ?? {})
    .map(([key, rawCount]) => ({
      label: key.replace(/_/g, ' ').replace(/\b\w/g, (character) => character.toUpperCase()),
      count: Number(rawCount)
    }))
    .filter((entry) => Number.isSafeInteger(entry.count) && entry.count > 0)
}

function getHistoryCountTotal(entries: HistoryCountEntry[]): number {
  return entries.reduce((total, entry) => total + entry.count, 0)
}

interface Props {
  backups: {
    name: string
    size: number
    createdAt: string
  }[]
  backupBusy: boolean
}

export default function HistoricalCleanupSettings({
  backups,
  backupBusy
}: Props): React.JSX.Element {
  const [status, setStatus] = useState<CleanupStatus | null>(null)

  const [cutoffDate, setCutoffDate] = useState('')
  const [backupFilename, setBackupFilename] = useState('')
  const [preview, setPreview] = useState<CleanupPreview | null>(null)

  const [result, setResult] = useState<CleanupResult | null>(null)

  const [commitResult, setCommitResult] = useState<CleanupCommitResult | null>(null)

  const [reportsConfirmed, setReportsConfirmed] = useState(false)

  const [deletionConfirmed, setDeletionConfirmed] = useState(false)

  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [history, setHistory] = useState<CleanupHistory | null>(null)

  const [historyLoading, setHistoryLoading] = useState(true)
  const [historyError, setHistoryError] = useState('')
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null)

  const manualBackups = backups
    .filter((backup) =>
      /^MiniMarket_Manual_\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.backup$/.test(backup.name)
    )
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())

  const selectedBackupExists = manualBackups.some((backup) => backup.name === backupFilename)

  const visibleHistoryRecords = (history?.records ?? []).slice(0, 3)

  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Beirut',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date())

  const canExecute =
    status?.executionAvailable === true &&
    preview?.executionAvailable === true &&
    preview.databaseName === status.databaseName &&
    !!preview.previewId &&
    preview.cutoffDate === cutoffDate &&
    preview.totals.hasEligibleRecords &&
    selectedBackupExists &&
    reportsConfirmed &&
    deletionConfirmed &&
    !status.busy &&
    !busy &&
    !backupBusy

  const canCommitTest =
    canExecute &&
    status?.commitTestAvailable === true &&
    status.databaseName === 'mini_market_archive_fresh_test'

  const canCommitProduction =
    canExecute && status?.productionEnabled === true && status.databaseName === 'mini_market_db'
  async function loadCleanupHistory(): Promise<void> {
    setHistoryLoading(true)
    setHistoryError('')

    try {
      const value = await window.api.getHistoricalCleanupHistory()
      setHistory(value)
    } catch (error) {
      setHistoryError(
        error instanceof Error ? error.message : 'Could not load cleanup execution history.'
      )
    } finally {
      setHistoryLoading(false)
    }
  }

  useEffect(() => {
    void loadCleanupHistory()
  }, [])

  useEffect(() => {
    let active = true

    window.api
      .getHistoricalCleanupStatus()
      .then((value) => {
        if (active) setStatus(value)
      })
      .catch((error) => {
        if (active) {
          setError(error instanceof Error ? error.message : 'Could not load cleanup status.')
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [])

  function clearPreview(): void {
    setPreview(null)
    setResult(null)
    setCommitResult(null)
    setReportsConfirmed(false)
    setDeletionConfirmed(false)
    setError('')
  }
  async function handlePreview(): Promise<void> {
    if (busy || backupBusy || !status?.previewAvailable || !cutoffDate || cutoffDate >= today)
      return

    clearPreview()
    setBusy(true)

    try {
      const value = await window.api.previewHistoricalCleanup(cutoffDate)

      setPreview(value)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Historical cleanup preview failed.')
    } finally {
      setBusy(false)
    }
  }

  async function handleExecute(): Promise<void> {
    if (!canExecute || !preview?.previewId) return

    const confirmed = window.confirm(
      'Run historical cleanup simulation?' +
        '\n\nDatabase: ' +
        status?.databaseName +
        '\nCutoff date: ' +
        cutoffDate +
        '\nEligible records: ' +
        preview.totals.totalDeletedRecords.toLocaleString() +
        '\nArchive records: ' +
        preview.totals.totalArchivedRecords.toLocaleString() +
        '\n\nSimulated deletions and archive changes will be rolled back.' +
        '\nCleanup audit history and backup files will be retained.' +
        '\n\nContinue?'
    )

    if (!confirmed) return

    setBusy(true)
    setError('')
    setResult(null)
    setCommitResult(null)

    try {
      const value = await window.api.executeHistoricalCleanup({
        cutoffDate,
        previewId: preview.previewId,
        manualBackupFilename: backupFilename,
        reportExportsConfirmed: reportsConfirmed,
        deletionConfirmed
      })

      setResult(value)
      await loadCleanupHistory()
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Historical cleanup failed.')
    } finally {
      setPreview(null)
      setReportsConfirmed(false)
      setDeletionConfirmed(false)
      setBusy(false)
    }
  }

  async function handleCommitTest(): Promise<void> {
    if (!canCommitTest || !preview?.previewId) return

    const confirmed = window.confirm(
      'WARNING: COMMIT CLEANUP TEST\n\n' +
        'Database: ' +
        status?.databaseName +
        '\nCutoff date: ' +
        cutoffDate +
        '\nEligible records: ' +
        preview.totals.totalDeletedRecords.toLocaleString() +
        '\nArchive records: ' +
        preview.totals.totalArchivedRecords.toLocaleString() +
        '\n\nThis operation permanently commits the cleanup changes ' +
        'to the isolated test database.\n\nContinue?'
    )

    if (!confirmed) return

    setBusy(true)
    setError('')
    setResult(null)
    setCommitResult(null)

    try {
      const value = await window.api.executeHistoricalCleanupCommitTest({
        cutoffDate,
        previewId: preview.previewId,
        manualBackupFilename: backupFilename,
        reportExportsConfirmed: reportsConfirmed,
        deletionConfirmed
      })

      if (
        value.databaseName !== 'mini_market_archive_fresh_test' ||
        value.commitCompleted !== true ||
        value.rollbackCompleted !== false ||
        value.success !== true
      ) {
        throw new Error('Committed cleanup test verification failed.')
      }

      setCommitResult(value)
      await loadCleanupHistory()
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Committed cleanup test failed.')
    } finally {
      setPreview(null)
      setReportsConfirmed(false)
      setDeletionConfirmed(false)
      setBusy(false)
    }
  }

  async function handleCommitProduction(): Promise<void> {
    if (!canCommitProduction || !preview?.previewId) return

    const confirmed = window.confirm(
      'WARNING: PERMANENT PRODUCTION CLEANUP\n\n' +
        'Database: mini_market_db' +
        '\nCutoff date: ' +
        cutoffDate +
        '\nEligible records: ' +
        preview.totals.totalDeletedRecords.toLocaleString() +
        '\nArchive records: ' +
        preview.totals.totalArchivedRecords.toLocaleString() +
        '\n\nThis operation permanently deletes eligible historical records.' +
        '\nThis is NOT a rollback simulation.' +
        '\n\nContinue with permanent production cleanup?'
    )

    if (!confirmed) return

    setBusy(true)
    setError('')
    setResult(null)
    setCommitResult(null)

    try {
      const value = await window.api.executeHistoricalCleanupProductionCommit({
        cutoffDate,
        previewId: preview.previewId,
        manualBackupFilename: backupFilename,
        reportExportsConfirmed: reportsConfirmed,
        deletionConfirmed
      })

      if (
        value.databaseName !== 'mini_market_db' ||
        value.testMode !== false ||
        value.commitCompleted !== true ||
        value.rollbackCompleted !== false ||
        value.success !== true ||
        value.auditVerified !== true
      ) {
        throw new Error(
          'Production cleanup outcome could not be verified. ' +
            'Permanent deletion may have occurred. ' +
            'Do not repeat the cleanup until the database and cleanup history are verified.'
        )
      }

      setCommitResult(value)
      await loadCleanupHistory()
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Production cleanup outcome is uncertain. Do not repeat the cleanup until the database and cleanup history are verified.'
      )
    } finally {
      setPreview(null)
      setReportsConfirmed(false)
      setDeletionConfirmed(false)
      setBusy(false)
    }
  }

  return (
    <section className="settings-card historical-cleanup-card">
      <div className="settings-card-heading">
        <div className="settings-icon">
          <Database size={23} />
        </div>
        <div>
          <h2>Historical Data Cleanup</h2>
          <p>
            Remove eligible historical records while preserving active inventory and outstanding
            balances.
          </p>
        </div>
      </div>

      {loading && <p>Loading cleanup status...</p>}

      {status && (
        <div className="cleanup-database">
          <strong>Database:</strong> {status.databaseName}
        </div>
      )}

      {status && !status.available && (
        <div className="cleanup-notice">Historical cleanup is not enabled for this database.</div>
      )}

      {status?.available && (
        <>
          {status.rollbackOnly && (
            <div className="cleanup-warning">
              <AlertTriangle size={20} />
              <div>
                <strong>
                  {status.databaseName === 'mini_market_db'
                    ? 'Production database - simulation available'
                    : 'Test database - simulation available'}
                </strong>
                <p>
                  Simulated deletions and archive changes will be rolled back. Cleanup audit history
                  and backup files will be retained.
                </p>
              </div>
            </div>
          )}

          <div className="cleanup-field">
            <label htmlFor="cleanup-cutoff">Delete eligible records before</label>

            <input
              id="cleanup-cutoff"
              type="date"
              value={cutoffDate}
              max={today}
              disabled={busy || backupBusy}
              onChange={(event) => {
                setCutoffDate(event.target.value)
                clearPreview()
              }}
            />

            <small>
              Records on or after the cutoff date are retained. Older records with active
              dependencies are also protected.
            </small>
          </div>

          <button
            type="button"
            className="cleanup-preview-btn"
            disabled={
              busy || backupBusy || !status.previewAvailable || !cutoffDate || cutoffDate >= today
            }
            onClick={() => void handlePreview()}
          >
            {busy ? 'Processing...' : 'Preview Historical Data'}
          </button>

          {preview && (
            <div className="cleanup-preview">
              <h3>Preview Results</h3>

              <div className="cleanup-totals">
                {[
                  ['Standard records', preview.totals.standardDeletedRecords],
                  ['Modern ledger records', preview.totals.modernLedgerRecords],
                  ['Total eligible records', preview.totals.totalDeletedRecords],
                  ['Archive records', preview.totals.totalArchivedRecords],
                  ['Net record reduction', preview.totals.netRecordReduction]
                ].map(([label, value]) => (
                  <div className="cleanup-total" key={String(label)}>
                    <span>{label}</span>
                    <strong>{Number(value).toLocaleString()}</strong>
                  </div>
                ))}
              </div>

              {!preview.totals.hasEligibleRecords && (
                <div className="cleanup-notice">
                  No eligible historical records were found. No cleanup is necessary for this cutoff
                  date.
                </div>
              )}

              {preview.expiresAt && (
                <small>Preview expires: {new Date(preview.expiresAt).toLocaleString()}</small>
              )}
            </div>
          )}

          <div className="cleanup-field">
            <label htmlFor="cleanup-backup">Required manual backup</label>

            <select
              id="cleanup-backup"
              value={backupFilename}
              disabled={busy || backupBusy}
              onChange={(event) => {
                setBackupFilename(event.target.value)
                setDeletionConfirmed(false)
                setResult(null)
              }}
            >
              <option value="">Select a manual backup</option>

              {manualBackups.map((backup) => (
                <option key={backup.name} value={backup.name}>
                  {backup.name}
                </option>
              ))}
            </select>

            <small>
              Use the existing Create Backup, Verify and Test Restore buttons above. The selected
              backup must be less than one hour old and belong to the active database. The backend
              verifies it again before cleanup.
            </small>
          </div>

          <div className="cleanup-checklist">
            <label>
              <input
                type="checkbox"
                checked={reportsConfirmed}
                disabled={busy || backupBusy || !preview?.totals.hasEligibleRecords}
                onChange={(event) => setReportsConfirmed(event.target.checked)}
              />
              <span>
                I have exported and checked the financial reports covering the historical period
                using the existing Excel export functionality.
              </span>
            </label>

            <label>
              <input
                type="checkbox"
                checked={deletionConfirmed}
                disabled={busy || backupBusy || !preview?.totals.hasEligibleRecords}
                onChange={(event) => setDeletionConfirmed(event.target.checked)}
              />
              <span>I have reviewed the preview and confirm the requested historical cleanup.</span>
            </label>
          </div>

          {!status.productionEnabled && (
            <button
              type="button"
              className="cleanup-delete-btn"
              disabled={!canExecute}
              onClick={() => void handleExecute()}
            >
              <Trash2 size={17} />

              {busy ? 'Processing...' : 'Run Cleanup Simulation'}
            </button>
          )}

          {status.commitTestAvailable && (
            <button
              type="button"
              className="cleanup-delete-btn"
              disabled={!canCommitTest}
              onClick={() => void handleCommitTest()}
            >
              <AlertTriangle size={17} />
              {busy ? 'Processing...' : 'Commit Cleanup Test'}
            </button>
          )}

          {status.databaseName === 'mini_market_db' && status.productionEnabled && (
            <button
              type="button"
              className="cleanup-delete-btn"
              disabled={!canCommitProduction}
              onClick={() => void handleCommitProduction()}
            >
              <AlertTriangle size={17} />
              {busy ? 'Processing...' : 'Permanently Delete Historical Data'}
            </button>
          )}
        </>
      )}

      {error && (
        <div className="cleanup-error" role="alert">
          {error}
        </div>
      )}

      {result && (
        <div className="cleanup-success" role="status">
          <strong>{result.message}</strong>

          <p>Processed records: {result.deletedRecords.toLocaleString()}</p>

          <p>Archive records: {result.archivedRecords.toLocaleString()}</p>

          <p>Permanently deleted: {result.permanentDeletions.toLocaleString()}</p>

          <p>Safety backup: {result.safetyBackupFilename}</p>

          <p>Duration: {result.elapsedSeconds.toFixed(2)} seconds</p>
        </div>
      )}

      {commitResult && (
        <div className="cleanup-success" role="status">
          <strong>{commitResult.message}</strong>

          <p>Database: {commitResult.databaseName}</p>
          <p>Committed run: #{commitResult.runId}</p>
          <p>Deleted records: {commitResult.deletedRecords.toLocaleString()}</p>
          <p>Archived records: {commitResult.archivedRecords.toLocaleString()}</p>
          <p>Commit completed: {String(commitResult.commitCompleted)}</p>
          <p>Audit verified: {String(commitResult.auditVerified)}</p>
          <p>Safety backup: {commitResult.safetyBackupFilename}</p>
        </div>
      )}

      <div className="cleanup-history">
        <div className="settings-card-heading">
          <div>
            <h3>Cleanup Execution History</h3>
            <p>
              Displays the latest three cleanup runs, including permanent cleanups and rollback
              simulations. Simulations do not permanently delete records. All cleanup history is
              retained in the database.
            </p>
          </div>

          <button
            type="button"
            className="cleanup-preview-btn"
            onClick={() => void loadCleanupHistory()}
            disabled={historyLoading}
          >
            <RefreshCw size={16} />
            {historyLoading ? 'Refreshing...' : 'Refresh History'}
          </button>
        </div>

        {historyLoading && <p>Loading cleanup execution history...</p>}

        {historyError && (
          <div className="cleanup-error" role="alert">
            {historyError}
          </div>
        )}

        {!historyLoading && !historyError && history?.records.length === 0 && (
          <div className="cleanup-notice">No cleanup executions have been recorded.</div>
        )}

        {!historyLoading && history && history.records.length > 0 && (
          <>
            <div className="cleanup-database">
              <strong>Database:</strong> {history.databaseName}
              <span style={{ marginLeft: 12 }}>
                <strong>Records:</strong> {history.totalReturned}
              </span>
              <span style={{ marginLeft: 12 }}>
                Showing {visibleHistoryRecords.length} of {history.totalReturned}
              </span>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table className="cleanup-history-table">
                <thead>
                  <tr>
                    <th>Run</th>
                    <th>Executed</th>
                    <th>Administrator</th>
                    <th>Cutoff date</th>
                    <th>Status</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleHistoryRecords.map((record: CleanupHistoryRecord) => {
                    const expanded = expandedHistoryId === record.id

                    return (
                      <Fragment key={record.id}>
                        <tr>
                          <td>#{record.id}</td>
                          <td>{formatHistoryDate(record.started_at)}</td>
                          <td>{record.administrator_name}</td>
                          <td>{record.cutoff_date}</td>
                          <td>
                            <span
                              className={
                                record.status === 'completed'
                                  ? 'cleanup-history-status cleanup-history-status-success'
                                  : record.status === 'failed'
                                    ? 'cleanup-history-status cleanup-history-status-failed'
                                    : 'cleanup-history-status'
                              }
                            >
                              {record.status}
                            </span>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="cleanup-history-details-btn"
                              onClick={() => setExpandedHistoryId(expanded ? null : record.id)}
                            >
                              {expanded ? (
                                <>
                                  <ChevronUp size={15} /> Hide
                                </>
                              ) : (
                                <>
                                  <ChevronDown size={15} /> View
                                </>
                              )}
                            </button>
                          </td>
                        </tr>

                        {expanded && (
                          <tr key={`${record.id}-details`}>
                            <td colSpan={6}>
                              <div className="cleanup-history-details">
                                <div className="cleanup-history-meta">
                                  <p>
                                    <strong>Backup:</strong> {record.backup_filename || '—'}
                                  </p>
                                  <p>
                                    <strong>Backup verified:</strong>{' '}
                                    {formatHistoryDate(record.backup_verified_at)}
                                  </p>
                                  <p>
                                    <strong>Completed:</strong>{' '}
                                    {formatHistoryDate(record.completed_at)}
                                  </p>
                                </div>

                                {(() => {
                                  const deletedEntries = getHistoryCountEntries(
                                    record.deleted_record_counts
                                  )
                                  const archivedEntries = getHistoryCountEntries(
                                    record.archived_record_counts
                                  )

                                  return (
                                    <div className="cleanup-history-counts">
                                      <section className="cleanup-history-count-group">
                                        <h4>
                                          Deleted Records
                                          <span>
                                            {getHistoryCountTotal(deletedEntries).toLocaleString()}
                                          </span>
                                        </h4>

                                        {deletedEntries.length > 0 ? (
                                          <ul>
                                            {deletedEntries.map((entry) => (
                                              <li key={entry.label}>
                                                <span>{entry.label}</span>
                                                <strong>{entry.count.toLocaleString()}</strong>
                                              </li>
                                            ))}
                                          </ul>
                                        ) : (
                                          <p className="cleanup-history-empty">
                                            No deleted records recorded.
                                          </p>
                                        )}
                                      </section>

                                      <section className="cleanup-history-count-group">
                                        <h4>
                                          Archived Records
                                          <span>
                                            {getHistoryCountTotal(archivedEntries).toLocaleString()}
                                          </span>
                                        </h4>

                                        {archivedEntries.length > 0 ? (
                                          <ul>
                                            {archivedEntries.map((entry) => (
                                              <li key={entry.label}>
                                                <span>{entry.label}</span>
                                                <strong>{entry.count.toLocaleString()}</strong>
                                              </li>
                                            ))}
                                          </ul>
                                        ) : (
                                          <p className="cleanup-history-empty">
                                            No archived records recorded.
                                          </p>
                                        )}
                                      </section>
                                    </div>
                                  )
                                })()}

                                {record.error_message && (
                                  <div className="cleanup-error" role="alert">
                                    <strong>Error:</strong> {record.error_message}
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
