
import { useCallback, useEffect, useState } from 'react'
import {
  Users,
  RefreshCw,
  DollarSign,
  ShoppingCart,
  TrendingUp,
  Wallet
} from 'lucide-react'
import '../assets/cashier-performance.css'

interface CashierSalesSummary {
  cashierId: string
  cashierName: string
  transactionCount: number
  refundedCount: number
  totalSalesLbp: number
  amountUsd: number
  amountLbp: number
  changeLbp: number
}

function CashierPerformance(): React.JSX.Element {
  const [cashiers, setCashiers] = useState<CashierSalesSummary[]>([])
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const formatLBP = (value: number): string =>
    `${value.toLocaleString('en-US', {
      maximumFractionDigits: 2
    })} LBP`

  const formatUSD = (value: number): string =>
    `$${value.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`

  const loadReport = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError('')

    try {
      const result = await window.api.getCashierSalesSummary(
        startDate || undefined,
        endDate || undefined
      )

      setCashiers(result)
    } catch (err) {
      console.error(err)
      setError('Could not load cashier performance.')
    } finally {
      setLoading(false)
    }
  }, [startDate, endDate])

  useEffect(() => {
    void loadReport()
  }, [loadReport])

  const totalTransactions = cashiers.reduce(
    (sum, cashier) => sum + cashier.transactionCount,
    0
  )

  const totalSales = cashiers.reduce(
    (sum, cashier) => sum + cashier.totalSalesLbp,
    0
  )

  const totalUsd = cashiers.reduce(
    (sum, cashier) => sum + cashier.amountUsd,
    0
  )

  const totalLbp = cashiers.reduce(
    (sum, cashier) => sum + cashier.amountLbp,
    0
  )

  const totalChange = cashiers.reduce(
    (sum, cashier) => sum + cashier.changeLbp,
    0
  )

  return (
    <div className="cashier-performance-page">
      <div className="performance-heading">
        <div>
          <h1>Cashier Performance</h1>
          <p>Monitor individual sales and cash collection.</p>
        </div>

        <button
          className="performance-refresh"
          onClick={() => void loadReport()}
          disabled={loading}
        >
          <RefreshCw size={17} />
          Refresh
        </button>
      </div>

      <section className="performance-filters">
        <div>
          <label>From Date</label>
          <input
            type="date"
            value={startDate}
            max={endDate || undefined}
            onChange={(event) => setStartDate(event.target.value)}
          />
        </div>

        <div>
          <label>To Date</label>
          <input
            type="date"
            value={endDate}
            min={startDate || undefined}
            onChange={(event) => setEndDate(event.target.value)}
          />
        </div>

        <button
          onClick={() => void loadReport()}
          disabled={loading}
        >
          Apply Filters
        </button>

        <button
          className="performance-reset"
          onClick={() => {
            setStartDate('')
            setEndDate('')
          }}
          disabled={loading}
        >
          Clear
        </button>
      </section>

      {error && (
        <div className="performance-error">{error}</div>
      )}

      <section className="performance-stats">
        <div className="performance-stat-card">
          <div className="performance-stat-icon blue">
            <ShoppingCart size={22} />
          </div>
          <div>
            <span>Transactions</span>
            <strong>{totalTransactions}</strong>
          </div>
        </div>

        <div className="performance-stat-card">
          <div className="performance-stat-icon green">
            <TrendingUp size={22} />
          </div>
          <div>
            <span>Total Sales</span>
            <strong>{formatLBP(totalSales)}</strong>
          </div>
        </div>

        <div className="performance-stat-card">
          <div className="performance-stat-icon blue">
            <DollarSign size={22} />
          </div>
          <div>
            <span>USD Received</span>
            <strong>{formatUSD(totalUsd)}</strong>
          </div>
        </div>

        <div className="performance-stat-card">
          <div className="performance-stat-icon orange">
            <Wallet size={22} />
          </div>
          <div>
            <span>LBP Received</span>
            <strong>{formatLBP(totalLbp)}</strong>
          </div>
        </div>
      </section>

      <section className="performance-card">
        <div className="performance-card-heading">
          <div>
            <h2>Individual Cashier Reports</h2>
            <p>Sales and cash collected by each cashier.</p>
          </div>
          <Users size={22} />
        </div>

        {loading ? (
          <div className="performance-empty">
            Loading cashier reports...
          </div>
        ) : cashiers.length === 0 ? (
          <div className="performance-empty">
            No cashier records found.
          </div>
        ) : (
          <div className="performance-table-wrapper">
            <table className="performance-table">
              <thead>
                <tr>
                  <th>Cashier</th>
                  <th>Transactions</th>
                  <th>Refunded</th>
                  <th>Total Sales</th>
                  <th>USD Received</th>
                  <th>LBP Received</th>
                  <th>LBP Change</th>
                </tr>
              </thead>

              <tbody>
                {cashiers.map((cashier) => (
                  <tr key={cashier.cashierId}>
                    <td className="performance-cashier-name">
                      {cashier.cashierName}
                    </td>

                    <td>{cashier.transactionCount}</td>

                    <td>{cashier.refundedCount}</td>

                    <td className="performance-sales-value">
                      {formatLBP(cashier.totalSalesLbp)}
                    </td>

                    <td>{formatUSD(cashier.amountUsd)}</td>

                    <td>{formatLBP(cashier.amountLbp)}</td>

                    <td className="performance-change">
                      {formatLBP(cashier.changeLbp)}
                    </td>
                  </tr>
                ))}
              </tbody>

              <tfoot>
                <tr>
                  <th>TOTAL</th>
                  <th>{totalTransactions}</th>
                  <th>
                    {cashiers.reduce(
                      (sum, cashier) => sum + cashier.refundedCount,
                      0
                    )}
                  </th>
                  <th>{formatLBP(totalSales)}</th>
                  <th>{formatUSD(totalUsd)}</th>
                  <th>{formatLBP(totalLbp)}</th>
                  <th>{formatLBP(totalChange)}</th>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}

export default CashierPerformance
