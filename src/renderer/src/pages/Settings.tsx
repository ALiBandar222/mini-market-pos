import { useEffect, useState } from 'react'
import { Save, RefreshCw, DollarSign, Database, Download, HardDrive, Clock } from 'lucide-react'
import '../assets/settings.css'
import HistoricalCleanupSettings from './HistoricalCleanupSettings'

interface BackupFile {
  name: string
  size: number
  createdAt: string
}
interface BackupWeek {
  key: string
  title: string
  dateRange: string
  backups: BackupFile[]
}

function getWeekStart(date: Date): Date {
  const result = new Date(date)
  result.setHours(0, 0, 0, 0)

  const day = result.getDay()
  const daysSinceMonday = (day + 6) % 7

  result.setDate(result.getDate() - daysSinceMonday)

  return result
}

function groupBackupsByWeek(backups: BackupFile[]): BackupWeek[] {
  const today = new Date()
  const currentWeek = getWeekStart(today)

  const previousWeek = new Date(currentWeek)
  previousWeek.setDate(previousWeek.getDate() - 7)

  const groups = new Map<string, BackupWeek>()

  const sortedBackups = [...backups].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  )

  for (const backup of sortedBackups) {
    const backupDate = new Date(backup.createdAt)

    if (Number.isNaN(backupDate.getTime())) continue

    const weekStart = getWeekStart(backupDate)
    const key = weekStart.toISOString().slice(0, 10)

    const weekEnd = new Date(weekStart)
    weekEnd.setDate(weekEnd.getDate() + 6)

    let title = ''

    if (weekStart.getTime() === currentWeek.getTime()) {
      title = 'This Week'
    } else if (weekStart.getTime() === previousWeek.getTime()) {
      title = 'Last Week'
    } else {
      title =
        'Week of ' +
        weekStart.toLocaleDateString('en-US', {
          month: 'long',
          day: 'numeric',
          year: 'numeric'
        })
    }

    if (!groups.has(key)) {
      groups.set(key, {
        key,
        title,
        dateRange: `${weekStart.toLocaleDateString()} – ${weekEnd.toLocaleDateString()}`,
        backups: []
      })
    }

    groups.get(key)!.backups.push(backup)
  }

  return Array.from(groups.values())
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Bytes`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function Settings(): React.JSX.Element {
  const [rate, setRate] = useState('')
  const [savedRate, setSavedRate] = useState<number | null>(null)
  const [updatedAt, setUpdatedAt] = useState<string | null>(null)

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [success, setSuccess] = useState(false)

  // Backup states
  const [backups, setBackups] = useState<BackupFile[]>([])
  const [selectedBackupWeek, setSelectedBackupWeek] = useState('')
  const [backupLoading, setBackupLoading] = useState(true)
  const [backupCreating, setBackupCreating] = useState(false)
  const [backupMessage, setBackupMessage] = useState('')
  const [backupSuccess, setBackupSuccess] = useState(false)
  const [verifyingBackup, setVerifyingBackup] = useState<string | null>(null)
  const backupWeeks = groupBackupsByWeek(backups)
  const activeBackupWeek =
    backupWeeks.find((week) => week.key === selectedBackupWeek) ?? backupWeeks[0] ?? null
  const [restoringBackup, setRestoringBackup] = useState<string | null>(null)

  const loadSettings = async (): Promise<void> => {
    setLoading(true)

    try {
      const settings = await window.api.getStoreSettings()

      if (settings) {
        const currentRate = settings.exchange_rate_lbp_per_usd
        setSavedRate(currentRate === null ? null : Number(currentRate))
        setRate(currentRate === null ? '' : String(currentRate))
        setUpdatedAt(settings.updated_at)
      }
    } catch (error) {
      console.error(error)
      setMessage('Could not load settings.')
      setSuccess(false)
    } finally {
      setLoading(false)
    }
  }

  const loadBackupHistory = async (): Promise<void> => {
    setBackupLoading(true)

    try {
      const history = await window.api.getBackupHistory()
      setBackups(history)
    } catch (error) {
      console.error(error)
      setBackupMessage('Could not load backup history.')
      setBackupSuccess(false)
    } finally {
      setBackupLoading(false)
    }
  }

  useEffect(() => {
    void loadSettings()
    void loadBackupHistory()
  }, [])

  const handleSave = async (): Promise<void> => {
    const newRate = Number(rate)

    if (!rate.trim() || !Number.isFinite(newRate) || newRate <= 0) {
      setMessage('Please enter a valid exchange rate greater than zero.')
      setSuccess(false)
      return
    }

    setSaving(true)
    setMessage('')

    try {
      const result = await window.api.updateExchangeRate(newRate)

      setMessage(result.message)
      setSuccess(result.success)

      if (result.success) {
        await loadSettings()
      }
    } catch (error) {
      console.error(error)
      setMessage('Could not save the exchange rate.')
      setSuccess(false)
    } finally {
      setSaving(false)
    }
  }

  const handleCreateBackup = async (): Promise<void> => {
    setBackupCreating(true)
    setBackupMessage('')

    try {
      const result = await window.api.createManualBackup()

      setBackupMessage(result.message)
      setBackupSuccess(result.success)

      if (result.success) {
        await loadBackupHistory()
      }
    } catch (error) {
      console.error(error)
      setBackupMessage('Could not create database backup.')
      setBackupSuccess(false)
    } finally {
      setBackupCreating(false)
    }
  }
  const handleVerifyBackup = async (filename: string): Promise<void> => {
    setVerifyingBackup(filename)
    setBackupMessage('')

    try {
      const result = await window.api.verifyBackup(filename)

      setBackupMessage(`${filename}: ${result.message}`)
      setBackupSuccess(result.success)
    } catch (error) {
      console.error(error)
      setBackupMessage('Could not verify the selected backup.')
      setBackupSuccess(false)
    } finally {
      setVerifyingBackup(null)
    }
  }

  const handleRestoreTestBackup = async (filename: string): Promise<void> => {
    const confirmed = window.confirm(
      `Restore "${filename}" into the isolated test database?\n\n` +
        'This will replace the contents of mini_market_restore_script_test only. ' +
        'Your original mini_market_db will not be modified.'
    )

    if (!confirmed) return

    setRestoringBackup(filename)
    setBackupMessage('')

    try {
      const result = await window.api.restoreTestBackup(filename)

      setBackupMessage(result.message)
      setBackupSuccess(result.success)
    } catch (error) {
      console.error('Test restoration error:', error)
      setBackupMessage('Could not restore the selected backup.')
      setBackupSuccess(false)
    } finally {
      setRestoringBackup(null)
    }
  }

  return (
    <div className="settings-page">
      <div className="settings-heading">
        <h1>Settings</h1>
        <p>Manage your mini market configuration.</p>
      </div>

      {/* CURRENCY SETTINGS */}

      <div className="settings-card">
        <div className="settings-card-heading">
          <div className="settings-icon">
            <DollarSign size={23} />
          </div>
          <div>
            <h2>Currency Settings</h2>
            <p>Configure the USD to LBP exchange rate.</p>
          </div>
        </div>

        {loading ? (
          <p>Loading settings...</p>
        ) : (
          <>
            <div className="current-rate">
              <span>Current Exchange Rate</span>
              <strong>
                {savedRate === null
                  ? 'Not configured'
                  : `1 USD = ${savedRate.toLocaleString('en-US')} LBP`}
              </strong>
            </div>

            <div className="rate-form">
              <label htmlFor="exchange-rate">New Exchange Rate (LBP per USD)</label>

              <input
                id="exchange-rate"
                type="number"
                min="0"
                step="0.01"
                placeholder="e.g. 90000"
                value={rate}
                onChange={(event) => setRate(event.target.value)}
              />

              <small>Enter how many Lebanese Lira equal one US Dollar.</small>

              <button className="save-rate-btn" onClick={() => void handleSave()} disabled={saving}>
                <Save size={17} />
                {saving ? 'Saving...' : 'Save Exchange Rate'}
              </button>
            </div>

            {message && (
              <p className={success ? 'settings-success' : 'settings-error'}>{message}</p>
            )}

            {updatedAt && (
              <div className="last-updated">
                Last updated: {new Date(updatedAt).toLocaleString()}
              </div>
            )}

            <button className="settings-refresh-btn" onClick={() => void loadSettings()}>
              <RefreshCw size={15} />
              Refresh Settings
            </button>
          </>
        )}
      </div>

      {/* BACKUP AND RECOVERY */}

      <div className="settings-card backup-settings-card">
        <div className="settings-card-heading">
          <div className="backup-settings-icon">
            <Database size={23} />
          </div>
          <div>
            <h2>Database Backup & Recovery</h2>
            <p>Protect your products, sales, inventory and financial records.</p>
          </div>
        </div>

        <div className="backup-info">
          <div>
            <HardDrive size={20} />
            <span>Backup location</span>
          </div>
          <strong>Documents / MiniMarketPOS-Backups</strong>
        </div>

        <div className="backup-action-area">
          <div>
            <h3>Create Manual Backup</h3>
            <p>Create a complete PostgreSQL database backup immediately.</p>
          </div>

          <button
            className="create-backup-btn"
            onClick={() => void handleCreateBackup()}
            disabled={backupCreating}
          >
            <Download size={17} />
            {backupCreating ? 'Creating Backup...' : 'Create Backup Now'}
          </button>
        </div>

        {backupMessage && (
          <p className={backupSuccess ? 'settings-success' : 'settings-error'}>{backupMessage}</p>
        )}

        <div className="backup-history-heading">
          <div>
            <h3>Backup History</h3>
            <p>Previously created database backups.</p>
          </div>

          <button
            className="settings-refresh-btn"
            onClick={() => void loadBackupHistory()}
            disabled={backupLoading}
          >
            <RefreshCw size={15} />
            Refresh
          </button>
        </div>

        {backupLoading ? (
          <p className="backup-empty">Loading backup history...</p>
        ) : backups.length === 0 ? (
          <p className="backup-empty">No backups found.</p>
        ) : (
          <>
            <div className="backup-week-selector">
              <label htmlFor="backup-week">Select Week</label>

              <select
                id="backup-week"
                value={activeBackupWeek?.key ?? ''}
                onChange={(event) => setSelectedBackupWeek(event.target.value)}
              >
                {backupWeeks.map((week) => (
                  <option key={week.key} value={week.key}>
                    {week.title} - {week.dateRange}
                  </option>
                ))}
              </select>
            </div>

            {activeBackupWeek ? (
              <div className="backup-history-list">
                <div className="backup-week-heading">
                  <h4>{activeBackupWeek.title}</h4>
                  <span>{activeBackupWeek.backups.length} backups</span>
                </div>

                <div className="backup-week-items">
                  {activeBackupWeek.backups.map((backup) => (
                    <div className="backup-history-item" key={backup.name}>
                      <div className="backup-history-icon">
                        <Database size={19} />
                      </div>

                      <div className="backup-history-details">
                        <strong>{backup.name}</strong>

                        <span>
                          <Clock size={13} />
                          {new Date(backup.createdAt).toLocaleString()}
                        </span>
                      </div>

                      <div className="backup-history-size">{formatBytes(backup.size)}</div>

                      <button
                        className="verify-backup-btn"
                        onClick={() => void handleVerifyBackup(backup.name)}
                        disabled={verifyingBackup !== null || restoringBackup !== null}
                      >
                        {verifyingBackup === backup.name ? 'Verifying...' : 'Verify'}
                      </button>

                      <button
                        className="restore-backup-btn"
                        onClick={() => void handleRestoreTestBackup(backup.name)}
                        disabled={verifyingBackup !== null || restoringBackup !== null}
                      >
                        {restoringBackup === backup.name ? 'Restoring...' : 'Test Restore'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="backup-empty">No backups available.</p>
            )}
          </>
        )}
        <div className="backup-retention-note">
          <strong>Backup policy</strong>
          <span>
            Automatic daily backups are scheduled for 11:00 PM while Windows is running and the
            scheduled task can execute. The system is intended to retain the latest 30 daily
            backups. Manual and safety backups must not be automatically deleted.
          </span>
        </div>
      </div>

      <HistoricalCleanupSettings
        backups={backups}
        backupBusy={
          backupLoading ||
          backupCreating ||
          verifyingBackup !== null ||
          restoringBackup !== null
        }
      />
    </div>
  )
}

export default Settings
