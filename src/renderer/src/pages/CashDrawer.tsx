import { useCallback, useEffect, useState } from 'react'
import {
  Wallet,
  RefreshCw,
  PlusCircle,
  Calculator,
  Lock,
  ArrowDownCircle,
  ArrowUpCircle
} from 'lucide-react'
import '../assets/cash-drawer.css'

type Currency = 'USD' | 'LBP'
type MovementType = 'cash_in' | 'cash_out'

interface CashDrawerSessionHistory {
  id: string
  name: string
  status: 'open' | 'closed'
  openedAt: string
  closedAt: string | null
  openingUsd: number
  openingLbp: number
  expectedUsd: number
  expectedLbp: number
  actualUsd: number | null
  actualLbp: number | null
  differenceUsd: number | null
  differenceLbp: number | null
  exchangeRate: number
  expectedTotalLbp: number
  actualTotalLbp: number | null
  differenceTotalLbp: number | null
}

interface ManualCashMovement {
  id: string
  movementType: 'cash_in' | 'cash_out'
  currency: 'USD' | 'LBP'
  amount: number
  reason: string | null
  createdAt: string
}

interface DetailedCashMovement {
  id: string
  movementType: string
  currency: 'USD' | 'LBP'
  direction: 'IN' | 'OUT'
  amount: number
  reason: string | null
  createdAt: string
  saleNumber: number | null
  userName: string
}

interface DrawerBalance {
  drawerId: string
  name: string
  status: 'open' | 'closed'
  openingUsd: number
  openingLbp: number
  expectedUsd: number
  expectedLbp: number
  openedAt: string
}

function CashDrawer(): React.JSX.Element {
  const [drawer, setDrawer] = useState<DrawerBalance | null>(null)
  const [exchangeRate, setExchangeRate] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const [openingUsd, setOpeningUsd] = useState('')
  const [openingLbp, setOpeningLbp] = useState('')

  const [movementType, setMovementType] = useState<MovementType>('cash_in')
  const [currency, setCurrency] = useState<Currency>('LBP')
  const [movementAmount, setMovementAmount] = useState('')
  const [reason, setReason] = useState('')

  const [movementDate, setMovementDate] = useState(() => {
    const today = new Date()
    const localDate = new Date(today.getTime() - today.getTimezoneOffset() * 60000)
    return localDate.toISOString().slice(0, 10)
  })

  const [manualMovements, setManualMovements] = useState<ManualCashMovement[]>([])

  const [detailedMovements, setDetailedMovements] = useState<DetailedCashMovement[]>([])

  const [detailedFromDate, setDetailedFromDate] = useState(() => {
    const today = new Date()
    const localDate = new Date(today.getTime() - today.getTimezoneOffset() * 60000)
    return localDate.toISOString().slice(0, 10)
  })

  const [detailedToDate, setDetailedToDate] = useState(() => {
    const today = new Date()
    const localDate = new Date(today.getTime() - today.getTimezoneOffset() * 60000)
    return localDate.toISOString().slice(0, 10)
  })

  const [detailedMovementFilter, setDetailedMovementFilter] = useState<
    'all' | 'sales' | 'refunds' | 'voids' | 'manual' | 'expenses'
  >('all')

  const [detailedCurrencyFilter, setDetailedCurrencyFilter] = useState<'all' | 'USD' | 'LBP'>('all')

  const [detailedMovementsLoading, setDetailedMovementsLoading] = useState(false)

  const [editingSessionId, setEditingSessionId] = useState<string | null>(null)

  const [editSessionValues, setEditSessionValues] = useState({
    openingUsd: '',
    openingLbp: '',
    actualUsd: '',
    actualLbp: ''
  })

  const [savingSession, setSavingSession] = useState(false)

  const [drawerSessions, setDrawerSessions] = useState<CashDrawerSessionHistory[]>([])
  const [sessionsLoading, setSessionsLoading] = useState(false)

  const [movementsLoading, setMovementsLoading] = useState(false)

  const loadManualMovements = useCallback(async (): Promise<void> => {
    setMovementsLoading(true)

    try {
      const result = await window.api.getManualCashMovementsByDate(movementDate)
      setManualMovements(result)
    } catch (err) {
      console.error('Could not load manual cash movements:', err)
      setError('Could not load cash movement history.')
    } finally {
      setMovementsLoading(false)
    }
  }, [movementDate])

  const loadDetailedMovements = useCallback(async (): Promise<void> => {
    if (!detailedFromDate || !detailedToDate) return

    if (detailedFromDate > detailedToDate) {
      setError('The start date cannot be after the end date.')
      return
    }

    setDetailedMovementsLoading(true)

    try {
      setError('')

      const result = await window.api.getDetailedCashMovementsByDate(
        detailedFromDate,
        detailedToDate
      )

      setDetailedMovements(result)
    } catch (err) {
      console.error('Could not load detailed cash movements:', err)
      setError('Could not load detailed transaction history.')
    } finally {
      setDetailedMovementsLoading(false)
    }
  }, [detailedFromDate, detailedToDate])

  const loadDrawerSessions = useCallback(async (): Promise<void> => {
    setSessionsLoading(true)

    try {
      const sessions = await window.api.getCashDrawerSessionsByDate(movementDate)
      setDrawerSessions(sessions)
    } catch (error) {
      console.error('Could not load drawer sessions:', error)
      setError('Could not load drawer session history.')
    } finally {
      setSessionsLoading(false)
    }
  }, [movementDate])

  const filteredDetailedMovements = detailedMovements.filter((movement) => {
    const reason = (movement.reason || '').toLowerCase()

    const isVoid = reason.startsWith('void reversal for sale #')
    const isCorrection = reason.startsWith('correction settlement for sale #')
    const isExpense = reason.includes('expense')

    let matchesType = true

    switch (detailedMovementFilter) {
      case 'sales':
        matchesType = movement.movementType === 'sale_payment' && !isVoid && !isCorrection
        break

      case 'refunds':
        matchesType = isCorrection && movement.direction === 'OUT'
        break

      case 'voids':
        matchesType = isVoid
        break

      case 'manual':
        matchesType = ['cash_in', 'cash_out'].includes(movement.movementType) && !isExpense
        break

      case 'expenses':
        matchesType = isExpense
        break
    }

    const matchesCurrency =
      detailedCurrencyFilter === 'all' || movement.currency === detailedCurrencyFilter

    return matchesType && matchesCurrency
  })

  const detailedCashTotals = filteredDetailedMovements.reduce(
    (totals, movement) => {
      const key = movement.currency === 'USD' ? 'usd' : 'lbp'

      if (movement.direction === 'IN') {
        totals[key].incoming += movement.amount
      } else {
        totals[key].outgoing += movement.amount
      }

      return totals
    },
    {
      usd: { incoming: 0, outgoing: 0 },
      lbp: { incoming: 0, outgoing: 0 }
    }
  )

  const combinedIncomingLbp =
    exchangeRate && exchangeRate > 0
      ? detailedCashTotals.lbp.incoming + detailedCashTotals.usd.incoming * exchangeRate
      : null

  const combinedOutgoingLbp =
    exchangeRate && exchangeRate > 0
      ? detailedCashTotals.lbp.outgoing + detailedCashTotals.usd.outgoing * exchangeRate
      : null

  const [actualUsd, setActualUsd] = useState('')
  const [actualLbp, setActualLbp] = useState('')

  const [reconciliationCurrency, setReconciliationCurrency] = useState<'LBP' | 'USD'>('LBP')

  const [closingResult, setClosingResult] = useState<{
    expectedUsd: number
    expectedLbp: number
    actualUsd: number
    actualLbp: number
    differenceUsd: number
    differenceLbp: number
    exchangeRate: number
    expectedTotalLbp: number
    expectedTotalUsd: number
    actualTotalLbp: number
    actualTotalUsd: number
    differenceTotalLbp: number
    differenceTotalUsd: number
  } | null>(null)

  const formatUSD = (value: number): string =>
    `$${value.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`

  const formatLBP = (value: number): string =>
    `${value.toLocaleString('en-US', {
      maximumFractionDigits: 2
    })} LBP`

  const formatLbpInput = (value: string): string => {
    const cleaned = value.replace(/,/g, '').replace(/[^\d.]/g, '')
    const parts = cleaned.split('.')

    const integerPart = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',')

    return parts.length > 1 ? `${integerPart}.${parts.slice(1).join('').slice(0, 2)}` : integerPart
  }

  const parseLbpInput = (value: string): number => Number(value.replace(/,/g, ''))

  const startEditingSession = (session: CashDrawerSessionHistory): void => {
    setEditingSessionId(session.id)

    setEditSessionValues({
      openingUsd: formatLbpInput(String(session.openingUsd)),
      openingLbp: formatLbpInput(String(session.openingLbp)),
      actualUsd: session.actualUsd !== null ? formatLbpInput(String(session.actualUsd)) : '',
      actualLbp: session.actualLbp !== null ? formatLbpInput(String(session.actualLbp)) : ''
    })

    setMessage('')
    setError('')
  }

  const cancelEditingSession = (): void => {
    setEditingSessionId(null)
    setEditSessionValues({
      openingUsd: '',
      openingLbp: '',
      actualUsd: '',
      actualLbp: ''
    })
  }

  const saveEditingSession = async (session: CashDrawerSessionHistory): Promise<void> => {
    const openingUsdValue = parseLbpInput(editSessionValues.openingUsd)
    const openingLbpValue = parseLbpInput(editSessionValues.openingLbp)

    const actualUsdValue =
      editSessionValues.actualUsd.trim() === '' ? null : parseLbpInput(editSessionValues.actualUsd)

    const actualLbpValue =
      editSessionValues.actualLbp.trim() === '' ? null : parseLbpInput(editSessionValues.actualLbp)

    if (
      !Number.isFinite(openingUsdValue) ||
      !Number.isFinite(openingLbpValue) ||
      openingUsdValue < 0 ||
      openingLbpValue < 0
    ) {
      setError('Enter valid non-negative opening amounts.')
      return
    }

    if (
      session.status === 'closed' &&
      (actualUsdValue === null ||
        actualLbpValue === null ||
        !Number.isFinite(actualUsdValue) ||
        !Number.isFinite(actualLbpValue) ||
        actualUsdValue < 0 ||
        actualLbpValue < 0)
    ) {
      setError('Enter valid non-negative closing amounts.')
      return
    }

    setSavingSession(true)
    setError('')
    setMessage('')

    try {
      const result = await window.api.updateCashDrawerSession(
        session.id,
        openingUsdValue,
        openingLbpValue,
        actualUsdValue,
        actualLbpValue
      )

      if (!result.success) {
        setError(result.message)
        return
      }

      setMessage(result.message)
      setEditingSessionId(null)

      await loadDrawerSessions()
      await loadDrawer()
    } catch (error) {
      console.error('Could not update drawer session:', error)
      setError('Could not update the drawer session.')
    } finally {
      setSavingSession(false)
    }
  }

  const loadDrawer = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError('')

    try {
      const result = await window.api.getCurrentCashDrawer()

      if (!result.success) {
        setError(result.message)
        return
      }

      setDrawer(result.drawer || null)
    } catch (err) {
      console.error(err)
      setError('Could not load the cash drawer.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadDrawer()
  }, [loadDrawer])

  useEffect(() => {
    const loadExchangeRate = async (): Promise<void> => {
      try {
        const rate = await window.api.getExchangeRate()
        setExchangeRate(rate)
      } catch (error) {
        console.error('Could not load exchange rate:', error)
        setExchangeRate(null)
      }
    }

    void loadExchangeRate()
  }, [])

  const handleOpenDrawer = async (): Promise<void> => {
    const usd = Number(openingUsd)
    const lbp = parseLbpInput(openingLbp)
    if (
      !Number.isFinite(usd) ||
      !Number.isFinite(lbp) ||
      usd < 0 ||
      lbp < 0 ||
      (!openingUsd.trim() && !openingLbp.trim())
    ) {
      setError('Enter valid opening cash amounts.')
      return
    }

    setSaving(true)
    setError('')
    setMessage('')

    try {
      const result = await window.api.openCashDrawer(usd, lbp)

      if (!result.success) {
        setError(result.message)
        return
      }

      setMessage(result.message)
      setOpeningUsd('')
      setOpeningLbp('')

      await Promise.all([loadDrawer(), loadManualMovements(), loadDrawerSessions()])
    } catch (err) {
      console.error(err)
      setError('Could not open the cash drawer.')
    } finally {
      setSaving(false)
    }
  }
  useEffect(() => {
    void loadManualMovements()
    void loadDrawerSessions()
  }, [loadManualMovements, loadDrawerSessions])

  useEffect(() => {
    void loadDetailedMovements()
  }, [loadDetailedMovements])

  const handleMovement = async (): Promise<void> => {
    const amount = currency === 'LBP' ? parseLbpInput(movementAmount) : Number(movementAmount)

    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Enter an amount greater than zero.')
      return
    }

    if (!reason.trim()) {
      setError('Enter a reason for this movement.')
      return
    }

    setSaving(true)
    setError('')
    setMessage('')

    try {
      const result = await window.api.recordCashMovement(movementType, currency, amount, reason)

      if (!result.success) {
        setError(result.message)
        return
      }

      setMessage(result.message)
      setMovementAmount('')
      setReason('')

      await Promise.all([loadDrawer(), loadManualMovements(), loadDrawerSessions()])
    } catch (err) {
      console.error(err)
      setError('Could not record the cash movement.')
    } finally {
      setSaving(false)
    }
  }

  const handleCloseDrawer = async (): Promise<void> => {
    const usd = Number(actualUsd)
    const lbp = parseLbpInput(actualLbp)
    if (
      !Number.isFinite(usd) ||
      !Number.isFinite(lbp) ||
      usd < 0 ||
      lbp < 0 ||
      !actualUsd.trim() ||
      !actualLbp.trim()
    ) {
      setError('Enter the actual USD and LBP counted.')
      return
    }

    const confirmed = window.confirm('Are you sure you want to close the shared cash drawer?')

    if (!confirmed) return

    setSaving(true)
    setError('')
    setMessage('')
    setClosingResult(null)

    try {
      const result = await window.api.closeCashDrawer(usd, lbp)

      if (!result.success) {
        setError(result.message)
        return
      }

      if (
        result.expectedUsd === undefined ||
        result.expectedLbp === undefined ||
        result.actualUsd === undefined ||
        result.actualLbp === undefined ||
        result.differenceUsd === undefined ||
        result.differenceLbp === undefined ||
        result.exchangeRate === undefined ||
        result.expectedTotalLbp === undefined ||
        result.expectedTotalUsd === undefined ||
        result.actualTotalLbp === undefined ||
        result.actualTotalUsd === undefined ||
        result.differenceTotalLbp === undefined ||
        result.differenceTotalUsd === undefined
      ) {
        setError('Drawer closed, but reconciliation details are incomplete.')

        await Promise.all([loadDrawer(), loadManualMovements(), loadDrawerSessions()])

        return
      }

      setClosingResult({
        expectedUsd: result.expectedUsd,
        expectedLbp: result.expectedLbp,
        actualUsd: result.actualUsd,
        actualLbp: result.actualLbp,
        differenceUsd: result.differenceUsd,
        differenceLbp: result.differenceLbp,
        exchangeRate: result.exchangeRate,
        expectedTotalLbp: result.expectedTotalLbp,
        expectedTotalUsd: result.expectedTotalUsd,
        actualTotalLbp: result.actualTotalLbp,
        actualTotalUsd: result.actualTotalUsd,
        differenceTotalLbp: result.differenceTotalLbp,
        differenceTotalUsd: result.differenceTotalUsd
      })
      setDrawer(null)
      setActualUsd('')
      setActualLbp('')
      setMessage(result.message)

      await Promise.all([loadManualMovements(), loadDrawerSessions()])
    } catch (err) {
      console.error(err)
      setError('Could not close the cash drawer.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="cash-drawer-page">
      <div className="cash-drawer-heading">
        <div>
          <h1>Cash Drawer</h1>
          <p>Manage the shared register and reconcile cash.</p>
        </div>

        <button
          className="drawer-refresh-btn"
          onClick={() =>
            void Promise.all([loadDrawer(), loadManualMovements(), loadDrawerSessions()])
          }
          disabled={loading || saving || sessionsLoading || movementsLoading}
        >
          <RefreshCw size={17} />
          Refresh
        </button>
      </div>

      {message && <div className="drawer-success">{message}</div>}

      {error && <div className="drawer-error">{error}</div>}

      {loading ? (
        <div className="drawer-loading">Loading cash drawer...</div>
      ) : !drawer ? (
        <section className="drawer-card drawer-open-card">
          <div className="drawer-card-heading">
            <div className="drawer-icon blue">
              <Wallet size={23} />
            </div>
            <div>
              <h2>Open Main Cash Drawer</h2>
              <p>The shared drawer is currently closed.</p>
            </div>
          </div>

          <div className="drawer-form-grid">
            <div className="drawer-field">
              <label>Opening USD</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={openingUsd}
                onChange={(e) => setOpeningUsd(e.target.value)}
                placeholder="0.00"
              />
            </div>

            <div className="drawer-field">
              <label>Opening LBP</label>
              <input
                type="text"
                inputMode="decimal"
                min="0"
                step="0.01"
                value={openingLbp}
                onChange={(e) => setOpeningLbp(formatLbpInput(e.target.value))}
                placeholder="0"
              />
            </div>
          </div>

          <button
            className="drawer-primary-btn"
            onClick={() => void handleOpenDrawer()}
            disabled={saving}
          >
            <Wallet size={18} />
            {saving ? 'Opening...' : 'Open Shared Drawer'}
          </button>
        </section>
      ) : (
        <>
          <section className="drawer-card">
            <div className="drawer-card-heading drawer-live-heading">
              <div className="drawer-icon green">
                <Wallet size={23} />
              </div>

              <div>
                <h2>{drawer.name}</h2>
                <p>Opened {new Date(drawer.openedAt).toLocaleString()}</p>
              </div>

              <span className="drawer-open-status">OPEN</span>
            </div>

            <div className="drawer-balance-grid">
              <div className="drawer-balance-box">
                <span>Expected Total Balance (LBP)</span>
                <strong>
                  {exchangeRate && exchangeRate > 0
                    ? formatLBP(drawer.expectedUsd * exchangeRate + drawer.expectedLbp)
                    : 'Exchange rate unavailable'}
                </strong>
                <small>USD converted to LBP and added to physical LBP</small>
              </div>

              <div className="drawer-balance-box">
                <span>Equivalent Balance (USD)</span>
                <strong>
                  {exchangeRate && exchangeRate > 0
                    ? formatUSD(
                        (drawer.expectedUsd * exchangeRate + drawer.expectedLbp) / exchangeRate
                      )
                    : 'Exchange rate unavailable'}
                </strong>
                <small>Combined expected balance converted to USD</small>
              </div>
            </div>
          </section>

          <div className="drawer-operation-grid">
            <section className="drawer-card">
              <div className="drawer-card-heading">
                <div className="drawer-icon blue">
                  <PlusCircle size={22} />
                </div>
                <div>
                  <h2>Cash Movement</h2>
                  <p>Add or withdraw money.</p>
                </div>
              </div>

              <div className="drawer-field">
                <label>Movement Type</label>
                <select
                  value={movementType}
                  onChange={(e) => setMovementType(e.target.value as MovementType)}
                >
                  <option value="cash_in">Cash In</option>
                  <option value="cash_out">Cash Out</option>
                </select>
              </div>

              <div className="drawer-field">
                <label>Currency</label>
                <select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
                  <option value="USD">USD</option>
                  <option value="LBP">LBP</option>
                </select>
              </div>

              <div className="drawer-field">
                <label>Amount</label>
                <input
                  type="text"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={movementAmount}
                  onChange={(e) =>
                    setMovementAmount(
                      currency === 'LBP' ? formatLbpInput(e.target.value) : e.target.value
                    )
                  }
                  placeholder="Enter amount"
                />
              </div>

              <div className="drawer-field">
                <label>Reason *</label>
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Enter reason "
                />
              </div>

              <button
                className="drawer-primary-btn"
                onClick={() => void handleMovement()}
                disabled={saving}
              >
                {movementType === 'cash_in' ? (
                  <ArrowDownCircle size={18} />
                ) : (
                  <ArrowUpCircle size={18} />
                )}
                {saving ? 'Saving...' : 'Record Movement'}
              </button>
            </section>

            <section className="drawer-card">
              <div className="drawer-card-heading">
                <div className="drawer-icon orange">
                  <Calculator size={22} />
                </div>
                <div>
                  <h2>Close & Reconcile</h2>
                  <p>Count the physical cash in the drawer.</p>
                </div>
              </div>

              <div className="drawer-field">
                <label>Actual USD Counted</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={actualUsd}
                  onChange={(e) => setActualUsd(e.target.value)}
                  placeholder="Enter counted USD"
                />
              </div>

              <div className="drawer-field">
                <label>Actual LBP Counted</label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={actualLbp}
                  onChange={(e) => setActualLbp(formatLbpInput(e.target.value))}
                  placeholder="Enter counted LBP"
                />
              </div>

              <button
                className="drawer-danger-btn"
                onClick={() => void handleCloseDrawer()}
                disabled={saving}
              >
                <Lock size={18} />
                {saving ? 'Closing...' : 'Close Drawer'}
              </button>
            </section>
          </div>
        </>
      )}
      <section className="drawer-card drawer-history">
        <div className="drawer-card-heading drawer-history-heading">
          <div>
            <h2>Daily Cash Movements</h2>
            <p>Manual cash additions and withdrawals.</p>
          </div>

          <div className="drawer-history-date">
            <label htmlFor="movement-date">Select Date</label>
            <input
              id="movement-date"
              type="date"
              value={movementDate}
              onChange={(e) => setMovementDate(e.target.value)}
            />
          </div>
        </div>

        {movementsLoading ? (
          <div className="drawer-loading">Loading movements...</div>
        ) : manualMovements.length === 0 ? (
          <div className="drawer-history-empty">
            No manual cash movements recorded for this date.
          </div>
        ) : (
          <div className="drawer-history-table-wrapper">
            <table className="drawer-history-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Movement</th>
                  <th>Currency</th>
                  <th>Amount</th>
                  <th>Reason</th>
                </tr>
              </thead>

              <tbody>
                {manualMovements.map((movement) => (
                  <tr key={movement.id}>
                    <td>
                      {new Date(movement.createdAt).toLocaleTimeString('en-US', {
                        hour: 'numeric',
                        minute: '2-digit',
                        hour12: true
                      })}
                    </td>

                    <td>
                      <span
                        className={
                          movement.movementType === 'cash_in'
                            ? 'drawer-history-in'
                            : 'drawer-history-out'
                        }
                      >
                        {movement.movementType === 'cash_in' ? 'Cash In' : 'Cash Out'}
                      </span>
                    </td>

                    <td>{movement.currency}</td>

                    <td>
                      {movement.currency === 'USD'
                        ? formatUSD(movement.amount)
                        : formatLBP(movement.amount)}
                    </td>

                    <td>{movement.reason || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* DETAILED CASH TRANSACTION HISTORY */}
      <section className="drawer-card drawer-history detailed-cash-history">
        <div className="drawer-card-heading drawer-history-heading">
          <div>
            <h2>Detailed Cash Transaction History</h2>
            <p><p>Detailed sales, refunds and void transactions.</p></p>
          </div>

          <div className="detailed-cash-date-range">
            <div>
              <label htmlFor="detailed-from-date">From</label>
              <input
                id="detailed-from-date"
                type="date"
                value={detailedFromDate}
                max={detailedToDate}
                onChange={(event) => setDetailedFromDate(event.target.value)}
              />
            </div>

            <div>
              <label htmlFor="detailed-to-date">To</label>
              <input
                id="detailed-to-date"
                type="date"
                value={detailedToDate}
                min={detailedFromDate}
                onChange={(event) => setDetailedToDate(event.target.value)}
              />
            </div>

            <button
              type="button"
              className="drawer-refresh-btn"
              onClick={() => void loadDetailedMovements()}
              disabled={detailedMovementsLoading || !detailedFromDate || !detailedToDate}
            >
              <RefreshCw size={16} />
              Apply Dates
            </button>
          </div>
        </div>

        <div className="detailed-cash-filters">
          <div>
            <label>Transaction Type</label>
            <select
              value={detailedMovementFilter}
              onChange={(event) =>
                setDetailedMovementFilter(event.target.value as typeof detailedMovementFilter)
              }
            >
              <option value="all">All Transactions</option>
              <option value="sales">Sales</option>
              <option value="refunds">Refunds</option>
              <option value="voids">Voids</option>
            </select>
          </div>

          <div>
            <label>Currency</label>
            <select
              value={detailedCurrencyFilter}
              onChange={(event) =>
                setDetailedCurrencyFilter(event.target.value as typeof detailedCurrencyFilter)
              }
            >
              <option value="all">All Currencies</option>
              <option value="LBP">LBP</option>
              <option value="USD">USD</option>
            </select>
          </div>

          <button
            type="button"
            className="drawer-refresh-btn"
            onClick={() => void loadDetailedMovements()}
            disabled={detailedMovementsLoading}
          >
            <RefreshCw size={16} />
            Refresh History
          </button>
        </div>

        <div className="detailed-cash-summary">
          <div>
            <span>Combined Cash IN</span>
            <strong className="drawer-history-in">
              {combinedIncomingLbp !== null
                ? formatLBP(combinedIncomingLbp)
                : 'Exchange rate unavailable'}
            </strong>
            <small>
              LBP {formatLBP(detailedCashTotals.lbp.incoming)} + USD{' '}
              {formatUSD(detailedCashTotals.usd.incoming)}
            </small>
          </div>

          <div>
            <span>Combined Cash OUT</span>
            <strong className="drawer-history-out">
              {combinedOutgoingLbp !== null
                ? formatLBP(combinedOutgoingLbp)
                : 'Exchange rate unavailable'}
            </strong>
            <small>
              LBP {formatLBP(detailedCashTotals.lbp.outgoing)} + USD{' '}
              {formatUSD(detailedCashTotals.usd.outgoing)}
            </small>
          </div>

          <div>
            <span>Exchange Rate</span>
            <strong>{exchangeRate ? `1 USD = ${formatLBP(exchangeRate)}` : 'Unavailable'}</strong>
          </div>

          <div>
            <span>Net Movement (LBP)</span>
            <strong>
              {combinedIncomingLbp !== null && combinedOutgoingLbp !== null
                ? formatLBP(combinedIncomingLbp - combinedOutgoingLbp)
                : 'Unavailable'}
            </strong>
          </div>
        </div>

        {detailedMovementsLoading ? (
          <div className="drawer-loading">Loading detailed transactions...</div>
        ) : filteredDetailedMovements.length === 0 ? (
          <div className="drawer-history-empty">
            No transactions found for the selected filters.
          </div>
        ) : (
          <div className="detailed-cash-table-wrapper">
            <table className="detailed-cash-table">
              <thead>
                <tr>
                  <th>Date & Time</th>
                  <th>Receipt</th>
                  <th>Transaction</th>
                  <th>Direction</th>
                  <th>Currency</th>
                  <th>Amount</th>
                  <th>Admin / Cashier</th>
                  <th>Reason / Description</th>
                </tr>
              </thead>

              <tbody>
                {filteredDetailedMovements.map((movement) => {
                  const reason = (movement.reason || '').toLowerCase()

                  const isVoid = reason.startsWith('void reversal for sale #')
                  const isCorrection = reason.startsWith('correction settlement for sale #')
                  const isExpense = reason.includes('expense')
                  const movementLabels: Record<string, string> = {
                    sale_payment: isVoid
                      ? 'Void Reversal'
                      : isCorrection
                        ? 'Correction Settlement'
                        : 'Sale Payment',

                    change_returned: isVoid
                      ? 'Void Reversal'
                      : isCorrection
                        ? 'Correction Settlement'
                        : 'Customer Change',

                    cash_in: isExpense ? 'Expense Reversal' : 'Manual Cash In',
                    cash_out: isExpense ? 'Expense Payment' : 'Manual Cash Out'
                  }

                  return (
                    <tr key={movement.id}>
                      <td>{new Date(movement.createdAt).toLocaleString()}</td>

                      <td>{movement.saleNumber !== null ? `#${movement.saleNumber}` : '—'}</td>

                      <td>{movementLabels[movement.movementType] || movement.movementType}</td>

                      <td>
                        <span
                          className={
                            movement.direction === 'IN' ? 'drawer-history-in' : 'drawer-history-out'
                          }
                        >
                          {movement.direction}
                        </span>
                      </td>

                      <td>{movement.currency}</td>

                      <td>
                        <strong>
                          {movement.currency === 'LBP'
                            ? formatLBP(movement.amount)
                            : formatUSD(movement.amount)}
                        </strong>
                      </td>

                      <td>{movement.userName}</td>

                      <td className="detailed-cash-reason">{movement.reason || '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* DAILY CASH DRAWER SESSIONS */}
      <section className="drawer-card drawer-history">
        <div className="drawer-card-heading">
          <div>
            <h2>Daily Cash Drawer Sessions</h2>
            <p>Opening, expected closing and actual closing reconciliation.</p>
          </div>
        </div>

        {sessionsLoading ? (
          <div className="drawer-loading">Loading drawer sessions...</div>
        ) : drawerSessions.length === 0 ? (
          <div className="drawer-history-empty">No drawer sessions recorded for this date.</div>
        ) : (
          <div className="drawer-history-table-wrapper">
            <table className="drawer-history-table">
              <thead>
                <tr>
                  <th>Opened</th>
                  <th>Closed</th>
                  <th>Opening USD</th>
                  <th>Opening LBP</th>
                  <th>Total Opening (LBP)</th>
                  <th>Actual USD</th>
                  <th>Actual LBP</th>
                  <th>True Expected Closing (LBP)</th>
                  <th>Total Actual Closing (LBP)</th>
                  <th>Total Difference (LBP)</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>

              <tbody>
                {drawerSessions.map((session) => {
                  const totalOpeningLbp =
                    session.openingUsd * session.exchangeRate + session.openingLbp

                  const isEditing = editingSessionId === session.id

                  return (
                    <tr key={session.id}>
                      <td>
                        {new Date(session.openedAt).toLocaleTimeString('en-US', {
                          hour: 'numeric',
                          minute: '2-digit',
                          hour12: true
                        })}
                      </td>

                      <td>
                        {session.closedAt
                          ? new Date(session.closedAt).toLocaleTimeString('en-US', {
                              hour: 'numeric',
                              minute: '2-digit',
                              hour12: true
                            })
                          : 'STILL OPEN'}
                      </td>

                      {/* Opening USD */}
                      <td>
                        {isEditing ? (
                          <input
                            className="drawer-session-edit-input"
                            value={editSessionValues.openingUsd}
                            onChange={(e) =>
                              setEditSessionValues((previous) => ({
                                ...previous,
                                openingUsd: formatLbpInput(e.target.value)
                              }))
                            }
                          />
                        ) : (
                          formatUSD(session.openingUsd)
                        )}
                      </td>

                      {/* Opening LBP */}
                      <td>
                        {isEditing ? (
                          <input
                            className="drawer-session-edit-input"
                            value={editSessionValues.openingLbp}
                            onChange={(e) =>
                              setEditSessionValues((previous) => ({
                                ...previous,
                                openingLbp: formatLbpInput(e.target.value)
                              }))
                            }
                          />
                        ) : (
                          formatLBP(session.openingLbp)
                        )}
                      </td>

                      <td>
                        <strong className="drawer-total-opening">
                          {formatLBP(totalOpeningLbp)}
                        </strong>
                      </td>

                      {/* Actual USD */}
                      <td>
                        {session.status === 'closed' ? (
                          isEditing ? (
                            <input
                              className="drawer-session-edit-input"
                              value={editSessionValues.actualUsd}
                              onChange={(e) =>
                                setEditSessionValues((previous) => ({
                                  ...previous,
                                  actualUsd: formatLbpInput(e.target.value)
                                }))
                              }
                            />
                          ) : session.actualUsd !== null ? (
                            formatUSD(session.actualUsd)
                          ) : (
                            '—'
                          )
                        ) : (
                          'STILL OPEN'
                        )}
                      </td>

                      {/* Actual LBP */}
                      <td>
                        {session.status === 'closed' ? (
                          isEditing ? (
                            <input
                              className="drawer-session-edit-input"
                              value={editSessionValues.actualLbp}
                              onChange={(e) =>
                                setEditSessionValues((previous) => ({
                                  ...previous,
                                  actualLbp: formatLbpInput(e.target.value)
                                }))
                              }
                            />
                          ) : session.actualLbp !== null ? (
                            formatLBP(session.actualLbp)
                          ) : (
                            '—'
                          )
                        ) : (
                          'STILL OPEN'
                        )}
                      </td>

                      <td>
                        {session.status === 'closed' ? (
                          <strong className="drawer-total-expected">
                            {formatLBP(session.expectedTotalLbp)}
                          </strong>
                        ) : (
                          'STILL OPEN'
                        )}
                      </td>

                      <td>
                        {session.actualTotalLbp !== null ? (
                          <strong className="drawer-total-actual">
                            {formatLBP(session.actualTotalLbp)}
                          </strong>
                        ) : (
                          'STILL OPEN'
                        )}
                      </td>

                      <td>
                        {session.differenceTotalLbp !== null ? (
                          <strong
                            className={
                              session.differenceTotalLbp < 0
                                ? 'drawer-total-shortage'
                                : session.differenceTotalLbp > 0
                                  ? 'drawer-total-surplus'
                                  : 'drawer-total-balanced'
                            }
                          >
                            {session.differenceTotalLbp > 0 ? '+' : ''}
                            {formatLBP(session.differenceTotalLbp)}
                          </strong>
                        ) : (
                          'STILL OPEN'
                        )}
                      </td>

                      <td>
                        <span
                          className={
                            session.status === 'open' ? 'drawer-open-status' : 'drawer-history-in'
                          }
                        >
                          {session.status === 'open' ? 'STILL OPEN' : 'CLOSED'}
                        </span>
                      </td>

                      {/* Actions */}
                      <td>
                        {isEditing ? (
                          <div className="drawer-session-edit-actions">
                            <button
                              type="button"
                              className="drawer-session-save-btn"
                              disabled={savingSession}
                              onClick={() => void saveEditingSession(session)}
                            >
                              {savingSession ? 'Saving...' : 'Save'}
                            </button>

                            <button
                              type="button"
                              className="drawer-session-cancel-btn"
                              disabled={savingSession}
                              onClick={cancelEditingSession}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="drawer-session-edit-btn"
                            disabled={editingSessionId !== null}
                            onClick={() => startEditingSession(session)}
                          >
                            Edit
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {closingResult && (
        <section className="drawer-card drawer-reconciliation">
          <h2>Closing Reconciliation</h2>

          <div className="drawer-reconciliation-currency">
            <label>Display reconciliation in:</label>

            <select
              value={reconciliationCurrency}
              onChange={(e) => setReconciliationCurrency(e.target.value as 'LBP' | 'USD')}
            >
              <option value="LBP">Lebanese Pounds (LBP)</option>
              <option value="USD">US Dollars (USD)</option>
            </select>
          </div>
          <p className="drawer-reconciliation-rate">
            Exchange Rate: 1 USD = {formatLBP(closingResult.exchangeRate)}
          </p>

          <h3>Physical Cash Count</h3>

          <div className="drawer-reconciliation-grid">
            <div>
              <span>Actual USD Counted</span>
              <strong>{formatUSD(closingResult.actualUsd)}</strong>
            </div>

            <div>
              <span>Actual LBP Counted</span>
              <strong>{formatLBP(closingResult.actualLbp)}</strong>
            </div>
          </div>

          <h3 className="drawer-combined-title">Combined Balance</h3>

          <div className="drawer-reconciliation-grid">
            <div>
              <span>Expected Total</span>
              <strong>
                {reconciliationCurrency === 'LBP'
                  ? formatLBP(closingResult.expectedTotalLbp)
                  : formatUSD(closingResult.expectedTotalUsd)}
              </strong>
            </div>

            <div>
              <span>Actual Total</span>
              <strong>
                {reconciliationCurrency === 'LBP'
                  ? formatLBP(closingResult.actualTotalLbp)
                  : formatUSD(closingResult.actualTotalUsd)}
              </strong>
            </div>
          </div>

          <h3 className="drawer-combined-title">Final Difference</h3>

          <div className="drawer-final-difference">
            <div>
              <span>Difference in {reconciliationCurrency}</span>

              <strong
                className={
                  closingResult.differenceTotalLbp < 0
                    ? 'drawer-negative'
                    : closingResult.differenceTotalLbp > 0
                      ? 'drawer-positive'
                      : ''
                }
              >
                {reconciliationCurrency === 'LBP'
                  ? formatLBP(closingResult.differenceTotalLbp)
                  : formatUSD(closingResult.differenceTotalUsd)}
              </strong>
            </div>
          </div>

          <div
            className={`drawer-reconciliation-status ${
              Math.abs(closingResult.differenceTotalLbp) < 0.01
                ? 'drawer-status-balanced'
                : closingResult.differenceTotalLbp > 0
                  ? 'drawer-status-surplus'
                  : 'drawer-status-shortage'
            }`}
          >
            {Math.abs(closingResult.differenceTotalLbp) < 0.01
              ? 'Drawer Balanced'
              : closingResult.differenceTotalLbp > 0
                ? 'Cash Surplus'
                : 'Cash Shortage'}
          </div>
        </section>
      )}
    </div>
  )
}

export default CashDrawer
