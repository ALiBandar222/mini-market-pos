import { useCallback, useEffect, useState } from 'react'
import ExcelJS from 'exceljs'
import {
  Plus,
  Receipt,
  Wallet,
  CalendarDays,
  RefreshCw,
  X,
  Search,
  Pencil,
  Trash2,
  Download,
  History
} from 'lucide-react'
import '../assets/expenses.css'

interface Expense {
  id: string
  description: string
  category: string
  amount: number
  currency: 'USD' | 'LBP'
  paymentSource: 'drawer' | 'external'
  expenseDate: string
  notes: string | null
  drawerId: string | null
  createdBy: string
  createdByName: string
  createdAt: string
}

const categories = [
  'Rent',
  'Electricity',
  'Generator',
  'Salaries',
  'Transportation',
  'Internet & Telephone',
  'Maintenance',
  'Cleaning Supplies',
  'Other'
]

function getLocalDate(): string {
  const date = new Date()
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')

  return `${year}-${month}-${day}`
}

function formatMoney(amount: number, currency: string): string {
  return currency === 'USD'
    ? `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2 })}`
    : `${amount.toLocaleString('en-US')} LBP`
}

function formatAmountInput(value: string): string {
  const cleaned = value.replace(/[^0-9.]/g, '')
  const decimalIndex = cleaned.indexOf('.')

  const normalized =
    decimalIndex === -1
      ? cleaned
      : cleaned.slice(0, decimalIndex + 1) + cleaned.slice(decimalIndex + 1).replace(/\./g, '')

  const [integerPart, decimalPart] = normalized.split('.')

  const formattedInteger = (integerPart || '').replace(/\B(?=(\d{3})+(?!\d))/g, ',')

  return decimalIndex === -1 ? formattedInteger : `${formattedInteger}.${decimalPart ?? ''}`
}

function parseAmountInput(value: string): number {
  return Number(value.replace(/,/g, ''))
}

function Expenses(): React.JSX.Element {
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [showForm, setShowForm] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [search, setSearch] = useState('')
  const [datePreset, setDatePreset] = useState<'all' | 'today' | 'week' | 'month' | 'custom'>(
    'month'
  )
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [filterCategory, setFilterCategory] = useState('all')
  const [filterCurrency, setFilterCurrency] = useState('all')
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null)
  const [cancellingExpense, setCancellingExpense] = useState<Expense | null>(null)
  const [auditExpense, setAuditExpense] = useState<Expense | null>(null)
  const [auditHistory, setAuditHistory] = useState<
    {
      id: string
      actionType: 'created' | 'updated' | 'voided'
      reason: string | null
      createdAt: string
      adminId: string
      oldData: unknown
      newData: unknown
    }[]
  >([])
  const [actionReason, setActionReason] = useState('')

  const [form, setForm] = useState({
    description: '',
    category: 'Electricity',
    amount: '',
    currency: 'LBP' as 'USD' | 'LBP',
    paymentSource: 'drawer' as 'drawer' | 'external',
    expenseDate: getLocalDate(),
    notes: ''
  })

  const loadExpenses = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError('')

    try {
      const result = await window.api.getExpenses()
      setExpenses(result)
    } catch (err) {
      console.error(err)
      setError('Could not load expenses.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadExpenses()
  }, [loadExpenses])

  const handleSubmit = async (): Promise<void> => {
    setError('')
    setMessage('')

    if (!form.description.trim()) {
      setError('Please enter an expense description.')
      return
    }

    const amount = parseAmountInput(form.amount)
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Enter a valid expense amount.')
      return
    }

    setSaving(true)

    try {
      const result = await window.api.addExpense({
        description: form.description,
        category: form.category,
        amount,
        currency: form.currency,
        paymentSource: form.paymentSource,
        expenseDate: form.expenseDate,
        notes: form.notes
      })

      if (!result.success) {
        setError(result.message)
        return
      }

      setMessage(result.message)

      setForm({
        description: '',
        category: 'Electricity',
        amount: '',
        currency: 'LBP',
        paymentSource: 'drawer',
        expenseDate: getLocalDate(),
        notes: ''
      })

      setShowForm(false)
      await loadExpenses()
    } catch (err) {
      console.error(err)
      setError('Could not save the expense.')
    } finally {
      setSaving(false)
    }
  }

  const openEditExpense = (expense: Expense): void => {
    setEditingExpense(expense)
    setActionReason('')

    setForm({
      description: expense.description,
      category: expense.category,
      amount: formatAmountInput(String(expense.amount)),
      currency: expense.currency,
      paymentSource: expense.paymentSource,
      expenseDate: expense.expenseDate,
      notes: expense.notes || ''
    })
    setError('')
    setMessage('')
  }

  const handleUpdateExpense = async (): Promise<void> => {
    if (!editingExpense) return

    setSaving(true)
    setError('')

    try {
      const result = await window.api.updateExpense(editingExpense.id, {
        ...form,
        amount: parseAmountInput(form.amount),
        reason: actionReason.trim() || undefined
      })

      if (!result.success) {
        setError(result.message)
        return
      }

      setMessage(result.message)
      setEditingExpense(null)
      setActionReason('')
      await loadExpenses()
    } catch (error) {
      console.error(error)
      setError('Could not update expense.')
    } finally {
      setSaving(false)
    }
  }

  const handleVoidExpense = async (): Promise<void> => {
    if (!cancellingExpense) return

    if (!window.confirm(`Cancel expense "${cancellingExpense.description}"?`)) return

    setSaving(true)
    setError('')

    try {
      const result = await window.api.voidExpense(cancellingExpense.id, actionReason.trim() || '')

      if (!result.success) {
        setError(result.message)
        return
      }

      setMessage(result.message)
      setCancellingExpense(null)
      setActionReason('')
      await loadExpenses()
    } catch (error) {
      console.error(error)
      setError('Could not cancel expense.')
    } finally {
      setSaving(false)
    }
  }

  const openExpenseAudit = async (expense: Expense): Promise<void> => {
    try {
      const history = await window.api.getExpenseAuditHistory(expense.id)
      setAuditHistory(history)
      setAuditExpense(expense)
    } catch (error) {
      console.error(error)
      setError('Could not load expense history.')
    }
  }
  const today = getLocalDate()

  const getWeekStart = (): string => {
    const date = new Date()
    const day = date.getDay()
    date.setDate(date.getDate() - (day === 0 ? 6 : day - 1))

    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const dateDay = String(date.getDate()).padStart(2, '0')

    return `${year}-${month}-${dateDay}`
  }

  const getMonthStart = (): string => `${today.slice(0, 7)}-01`

  const effectiveStart =
    datePreset === 'today'
      ? today
      : datePreset === 'week'
        ? getWeekStart()
        : datePreset === 'month'
          ? getMonthStart()
          : datePreset === 'custom'
            ? startDate
            : ''

  const effectiveEnd = datePreset === 'today' ? today : datePreset === 'custom' ? endDate : ''

  const filteredExpenses = expenses.filter((expense) => {
    const matchesSearch = `${expense.description} ${expense.category}`
      .toLowerCase()
      .includes(search.toLowerCase())

    const matchesDate =
      (!effectiveStart || expense.expenseDate >= effectiveStart) &&
      (!effectiveEnd || expense.expenseDate <= effectiveEnd)

    const matchesCategory = filterCategory === 'all' || expense.category === filterCategory

    const matchesCurrency = filterCurrency === 'all' || expense.currency === filterCurrency

    return matchesSearch && matchesDate && matchesCategory && matchesCurrency
  })

  const totalLBP = filteredExpenses
    .filter((item) => item.currency === 'LBP')
    .reduce((sum, item) => sum + item.amount, 0)

  const totalUSD = filteredExpenses
    .filter((item) => item.currency === 'USD')
    .reduce((sum, item) => sum + item.amount, 0)

  // Expense totals by category and currency
  const categoryBreakdown = categories
    .map((category) => ({
      category,
      lbp: filteredExpenses
        .filter((item) => item.category === category && item.currency === 'LBP')
        .reduce((sum, item) => sum + item.amount, 0),
      usd: filteredExpenses
        .filter((item) => item.category === category && item.currency === 'USD')
        .reduce((sum, item) => sum + item.amount, 0)
    }))
    .filter((item) => item.lbp > 0 || item.usd > 0)

  const maximumCategoryLBP = Math.max(1, ...categoryBreakdown.map((item) => item.lbp))

  const maximumCategoryUSD = Math.max(1, ...categoryBreakdown.map((item) => item.usd))

  // Monthly expenses for the last six calendar months
  const monthlyExpenses = Array.from({ length: 6 }, (_, index) => {
    const date = new Date()
    date.setDate(1)
    date.setMonth(date.getMonth() - (5 - index))

    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const key = `${year}-${month}`

    const monthItems = filteredExpenses.filter((item) => item.expenseDate.slice(0, 7) === key)

    return {
      key,
      label: date.toLocaleDateString('en-US', {
        month: 'short',
        year: '2-digit'
      }),
      lbp: monthItems
        .filter((item) => item.currency === 'LBP')
        .reduce((sum, item) => sum + item.amount, 0),
      usd: monthItems
        .filter((item) => item.currency === 'USD')
        .reduce((sum, item) => sum + item.amount, 0)
    }
  })

  const maximumMonthlyLBP = Math.max(1, ...monthlyExpenses.map((item) => item.lbp))

  const maximumMonthlyUSD = Math.max(1, ...monthlyExpenses.map((item) => item.usd))

  const exportExpensesExcel = async (): Promise<void> => {
    try {
      const workbook = new ExcelJS.Workbook()

      workbook.creator = 'Mini Market Management System'
      workbook.subject = 'Expense Report'
      workbook.title = 'Mini Market Expenses'
      workbook.created = new Date()

      const navy = 'FF172554'
      const blue = 'FF2563EB'
      const lightBlue = 'FFEFF6FF'
      const green = 'FF15803D'
      const white = 'FFFFFFFF'

      const formatLBPExcel = '#,##0.00 "LBP"'
      const formatUSDExcel = '"$"#,##0.00'

      const subtitle = `Exported: ${new Date().toLocaleDateString('en-US')}`

      const styleTitle = (sheet: ExcelJS.Worksheet, title: string, columns: number): void => {
        sheet.mergeCells(1, 1, 1, columns)

        const cell = sheet.getCell('A1')
        cell.value = title
        cell.font = {
          name: 'Arial',
          bold: true,
          size: 19,
          color: { argb: white }
        }
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: navy }
        }

        sheet.getRow(1).height = 38
        sheet.addRow([subtitle])
      }

      const styleHeader = (row: ExcelJS.Row): void => {
        row.height = 28

        row.eachCell((cell) => {
          cell.font = {
            name: 'Arial',
            bold: true,
            color: { argb: white }
          }
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: blue }
          }
          cell.alignment = {
            vertical: 'middle',
            horizontal: 'center'
          }
        })
      }

      const styleRows = (sheet: ExcelJS.Worksheet, start: number, end: number): void => {
        for (let r = start; r <= end; r++) {
          const row = sheet.getRow(r)
          row.height = 24

          row.eachCell((cell) => {
            cell.font = { name: 'Arial', size: 10, color: { argb: navy } }
            if (r % 2 === 0) {
              cell.fill = {
                type: 'pattern',
                pattern: 'solid',
                fgColor: { argb: lightBlue }
              }
            }
          })
        }
      }

      const finishSheet = (sheet: ExcelJS.Worksheet, widths: number[]): void => {
        sheet.columns.forEach((column, index) => {
          column.width = widths[index] || 18
        })

        sheet.views = [{ state: 'frozen', ySplit: 3 }]
        sheet.pageSetup.orientation = 'landscape'
        sheet.pageSetup.fitToPage = true
        sheet.pageSetup.fitToWidth = 1
      }

      // =====================================
      // 1. EXPENSE SUMMARY
      // =====================================

      const summary = workbook.addWorksheet('Overview', {
        properties: { tabColor: { argb: blue } }
      })

      styleTitle(summary, 'MINI MARKET - EXPENSE REPORT', 4)

      summary.addRow([])
      summary.addRow(['EXPENSE SUMMARY'])
      summary.mergeCells('A4:D4')

      summary.getCell('A4').font = {
        bold: true,
        size: 13,
        color: { argb: white }
      }
      summary.getCell('A4').fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: navy }
      }

      summary.addRow(['Metric', 'Value', 'Currency', 'Details'])
      styleHeader(summary.getRow(5))
      const summaryRows = [
        ['Total Transactions', filteredExpenses.length, 'Count', 'Active expenses'],
        ['Total LBP Expenses', totalLBP, 'LBP', 'Lebanese Lira'],
        ['Total USD Expenses', totalUSD, 'USD', 'US Dollar']
      ]

      summaryRows.forEach((row) => summary.addRow(row))
      styleRows(summary, 5, 7)

      summary.getCell('B6').numFmt = '#,##0'
      summary.getCell('B7').numFmt = formatLBPExcel
      summary.getCell('B8').numFmt = formatUSDExcel

      summary.addRow([])
      summary.addRow(['CURRENT FILTERS'])
      summary.mergeCells('A9:D9')

      summary.getCell('A9').font = {
        bold: true,
        color: { argb: white }
      }
      summary.getCell('A9').fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: navy }
      }

      summary.addRow(['Date Period', datePreset])
      summary.addRow(['Category', filterCategory])
      summary.addRow(['Currency', filterCurrency])
      summary.addRow(['Search', search || 'None'])

      styleRows(summary, 10, 13)
      finishSheet(summary, [28, 25, 18, 30])

      // =====================================
      // 2. EXPENSE DETAILS
      // =====================================

      const details = workbook.addWorksheet('Expense Details', {
        properties: { tabColor: { argb: green } }
      })

      styleTitle(details, 'EXPENSE TRANSACTION DETAILS', 7)

      details.addRow([])
      details.addRow([
        'Date',
        'Description',
        'Category',
        'Amount',
        'Currency',
        'Payment Source',
        'Recorded By'
      ])

      styleHeader(details.getRow(4))

      filteredExpenses.forEach((expense) => {
        details.addRow([
          expense.expenseDate,
          expense.description,
          expense.category,
          expense.amount,
          expense.currency,
          expense.paymentSource === 'drawer' ? 'Cash Drawer' : 'External',
          expense.createdByName
        ])
      })

      if (filteredExpenses.length > 0) {
        styleRows(details, 5, details.rowCount)

        for (let r = 4; r <= details.rowCount; r++) {
          const currency = details.getCell(r, 5).value
          details.getCell(r, 4).numFmt = currency === 'USD' ? formatUSDExcel : formatLBPExcel
        }
      } else {
        details.addRow(['', 'No expenses found'])
      }

      finishSheet(details, [17, 32, 23, 22, 15, 22, 22])

      // =====================================
      // 3. CATEGORY BREAKDOWN
      // =====================================

      const breakdown = workbook.addWorksheet('Category Breakdown', {
        properties: { tabColor: { argb: 'FFF59E0B' } }
      })

      styleTitle(breakdown, 'EXPENSES BY CATEGORY', 4)

      breakdown.addRow([])
      breakdown.addRow(['Category', 'Total LBP', 'Total USD', 'Transactions'])

      styleHeader(breakdown.getRow(4))

      categoryBreakdown.forEach((item) => {
        const count = filteredExpenses.filter(
          (expense) => expense.category === item.category
        ).length

        breakdown.addRow([item.category, item.lbp, item.usd, count])
      })

      if (categoryBreakdown.length > 0) {
        styleRows(breakdown, 5, breakdown.rowCount)

        for (let r = 4; r <= breakdown.rowCount; r++) {
          breakdown.getCell(r, 2).numFmt = formatLBPExcel
          breakdown.getCell(r, 3).numFmt = formatUSDExcel
        }
      }

      finishSheet(breakdown, [30, 25, 22, 20])

      // =====================================
      // 4. MONTHLY ANALYSIS
      // =====================================

      const monthly = workbook.addWorksheet('Monthly Analysis', {
        properties: { tabColor: { argb: 'FF8B5CF6' } }
      })

      styleTitle(monthly, 'MONTHLY EXPENSE ANALYSIS', 4)

      monthly.addRow([])
      monthly.addRow(['Month', 'Total LBP', 'Total USD', 'Transactions'])

      styleHeader(monthly.getRow(4))

      monthlyExpenses.forEach((item) => {
        const count = filteredExpenses.filter(
          (expense) => expense.expenseDate.slice(0, 7) === item.key
        ).length

        monthly.addRow([item.label, item.lbp, item.usd, count])
      })

      styleRows(monthly, 5, monthly.rowCount)

      for (let r = 4; r <= monthly.rowCount; r++) {
        monthly.getCell(r, 2).numFmt = formatLBPExcel
        monthly.getCell(r, 3).numFmt = formatUSDExcel
      }

      finishSheet(monthly, [24, 25, 22, 20])

      // =====================================
      // EXPORT WORKBOOK
      // =====================================

      const buffer = await workbook.xlsx.writeBuffer()

      const blob = new Blob([buffer as BlobPart], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      })

      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')

      link.href = url
      link.download = `MiniMarket_Expenses_${getLocalDate()}.xlsx`

      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)

      URL.revokeObjectURL(url)

      setMessage('Expense Excel report exported successfully.')
    } catch (error) {
      console.error('Expense Excel export error:', error)
      setError('Could not export the Excel report.')
    }
  }

  return (
    <div className="expenses-page">
      <div className="expenses-heading">
        <div>
          <h1>Expenses</h1>
          <p>Manage and monitor your store expenses.</p>
        </div>

        <div className="expenses-heading-actions">
          <button
            className="expenses-refresh"
            onClick={() => void loadExpenses()}
            disabled={loading}
          >
            <RefreshCw size={17} />
          </button>

          <button
            className="expenses-export-btn"
            onClick={() => void exportExpensesExcel()}
            disabled={loading}
          >
            <Download size={17} />
            Export Excel
          </button>

          <button
            className="expenses-add-btn"
            onClick={() => {
              setError('')
              setMessage('')
              setShowForm(true)
            }}
          >
            <Plus size={18} />
            Add Expense
          </button>
        </div>
      </div>

      {error && <div className="expenses-alert expenses-error">{error}</div>}

      {message && <div className="expenses-alert expenses-success">{message}</div>}

      <div className="expenses-stats">
        <div className="expense-stat-card">
          <div className="expense-stat-icon blue">
            <Receipt size={22} />
          </div>
          <span>Total Expenses</span>
          <strong>{filteredExpenses.length}</strong>
          <small>Recorded transactions</small>
        </div>

        <div className="expense-stat-card">
          <div className="expense-stat-icon orange">
            <Wallet size={22} />
          </div>
          <span>Total LBP Expenses</span>
          <strong>{formatMoney(totalLBP, 'LBP')}</strong>
          <small>Lebanese Lira</small>
        </div>

        <div className="expense-stat-card">
          <div className="expense-stat-icon green">
            <Wallet size={22} />
          </div>
          <span>Total USD Expenses</span>
          <strong>{formatMoney(totalUSD, 'USD')}</strong>
          <small>US Dollar</small>
        </div>
      </div>

      <div className="expenses-analytics">
        {/* CATEGORY BREAKDOWN */}
        <div className="expense-analytics-card">
          <div className="expense-analytics-heading">
            <div>
              <h2>Expenses by Category</h2>
              <p>Spending distribution by expense type</p>
            </div>
            <Receipt size={21} />
          </div>

          {categoryBreakdown.length === 0 ? (
            <div className="expenses-empty">No category data available.</div>
          ) : (
            <div className="expense-category-list">
              {categoryBreakdown.map((item) => (
                <div className="expense-category-item" key={item.category}>
                  <strong>{item.category}</strong>

                  {item.lbp > 0 && (
                    <div className="expense-chart-line">
                      <span>LBP</span>
                      <div className="expense-chart-track">
                        <div
                          className="expense-chart-fill lbp"
                          style={{
                            width: `${(item.lbp / maximumCategoryLBP) * 100}%`
                          }}
                        />
                      </div>
                      <b>{formatMoney(item.lbp, 'LBP')}</b>
                    </div>
                  )}

                  {item.usd > 0 && (
                    <div className="expense-chart-line">
                      <span>USD</span>
                      <div className="expense-chart-track">
                        <div
                          className="expense-chart-fill usd"
                          style={{
                            width: `${(item.usd / maximumCategoryUSD) * 100}%`
                          }}
                        />
                      </div>
                      <b>{formatMoney(item.usd, 'USD')}</b>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* MONTHLY SPENDING TREND */}
        <div className="expense-analytics-card">
          <div className="expense-analytics-heading">
            <div>
              <h2>Monthly Spending Trend</h2>
              <p>Expenses over the last six calendar months</p>
            </div>
            <CalendarDays size={21} />
          </div>

          <div className="expense-monthly-chart">
            {monthlyExpenses.map((month) => (
              <div className="expense-month-column" key={month.key}>
                <div className="expense-month-bars">
                  <div
                    className="expense-month-bar lbp"
                    style={{
                      height: `${(month.lbp / maximumMonthlyLBP) * 100}%`
                    }}
                    title={`LBP: ${formatMoney(month.lbp, 'LBP')}`}
                  />

                  <div
                    className="expense-month-bar usd"
                    style={{
                      height: `${(month.usd / maximumMonthlyUSD) * 100}%`
                    }}
                    title={`USD: ${formatMoney(month.usd, 'USD')}`}
                  />
                </div>

                <span>{month.label}</span>
              </div>
            ))}
          </div>

          <div className="expense-chart-legend">
            <span>
              <i className="lbp" /> LBP
            </span>
            <span>
              <i className="usd" /> USD
            </span>
          </div>
        </div>
      </div>

      {showForm && (
        <div className="expense-modal-overlay">
          <div className="expense-modal">
            <div className="expense-modal-header">
              <div>
                <h2>Add New Expense</h2>
                <p>Enter the expense details below.</p>
              </div>

              <button onClick={() => setShowForm(false)} disabled={saving}>
                <X size={20} />
              </button>
            </div>

            <div className="expense-form">
              <div className="expense-field">
                <label>Description *</label>
                <input
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="e.g. Monthly electricity bill"
                  disabled={saving}
                />
              </div>

              <div className="expense-form-grid">
                <div className="expense-field">
                  <label>Category *</label>
                  <select
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    disabled={saving}
                  >
                    {categories.map((category) => (
                      <option key={category} value={category}>
                        {category}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="expense-field">
                  <label>Expense Date *</label>
                  <input
                    type="date"
                    value={form.expenseDate}
                    onChange={(e) => setForm({ ...form, expenseDate: e.target.value })}
                    disabled={saving}
                  />
                </div>
              </div>

              <div className="expense-form-grid">
                <div className="expense-field">
                  <label>Amount *</label>

                  <input
                    type="text"
                    inputMode="decimal"
                    value={form.amount}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        amount: formatAmountInput(e.target.value)
                      })
                    }
                    placeholder="Enter amount"
                    disabled={saving}
                  />
                </div>

                <div className="expense-field">
                  <label>Currency</label>
                  <select
                    value={form.currency}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        currency: e.target.value as 'USD' | 'LBP'
                      })
                    }
                    disabled={saving}
                  >
                    <option value="LBP">LBP</option>
                    <option value="USD">USD</option>
                  </select>
                </div>
              </div>

              <div className="expense-field">
                <label>Payment Source</label>
                <select
                  value={form.paymentSource}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      paymentSource: e.target.value as 'drawer' | 'external'
                    })
                  }
                  disabled={saving}
                >
                  <option value="drawer">Shared Cash Drawer</option>
                  <option value="external">Paid Outside the Drawer</option>
                </select>
              </div>

              <div className="expense-field">
                <label>Notes (Optional)</label>
                <textarea
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder="Additional details..."
                  rows={3}
                  disabled={saving}
                />
              </div>

              <div className="expense-form-actions">
                <button
                  className="expense-cancel-btn"
                  onClick={() => setShowForm(false)}
                  disabled={saving}
                >
                  Cancel
                </button>

                <button
                  className="expense-submit-btn"
                  onClick={() => void handleSubmit()}
                  disabled={saving}
                >
                  {saving ? 'Saving...' : 'Save Expense'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {editingExpense && (
        <div className="expense-modal-overlay">
          <div className="expense-modal">
            <div className="expense-modal-header">
              <div>
                <h2>Edit Expense</h2>
                <p>Update the expense information.</p>
              </div>
              <button onClick={() => setEditingExpense(null)}>
                <X size={20} />
              </button>
            </div>

            <div className="expense-form">
              <div className="expense-field">
                <label>Description</label>
                <input
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                />
              </div>

              <div className="expense-form-grid">
                <div className="expense-field">
                  <label>Category</label>
                  <select
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                  >
                    {categories.map((category) => (
                      <option key={category}>{category}</option>
                    ))}
                  </select>
                </div>

                <div className="expense-field">
                  <label>Date</label>
                  <input
                    type="date"
                    value={form.expenseDate}
                    onChange={(e) => setForm({ ...form, expenseDate: e.target.value })}
                  />
                </div>
              </div>

              <div className="expense-form-grid">
                <div className="expense-field">
                  <label>Amount</label>

                  <input
                    type="text"
                    inputMode="decimal"
                    value={form.amount}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        amount: formatAmountInput(e.target.value)
                      })
                    }
                  />
                </div>

                <div className="expense-field">
                  <label>Currency</label>
                  <select
                    value={form.currency}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        currency: e.target.value as 'USD' | 'LBP'
                      })
                    }
                  >
                    <option value="LBP">LBP</option>
                    <option value="USD">USD</option>
                  </select>
                </div>
              </div>

              <div className="expense-field">
                <label>Payment Source</label>
                <select
                  value={form.paymentSource}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      paymentSource: e.target.value as 'drawer' | 'external'
                    })
                  }
                >
                  <option value="drawer">Shared Cash Drawer</option>
                  <option value="external">External</option>
                </select>
              </div>

              <div className="expense-field">
                <label>Notes</label>
                <textarea
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
              </div>

              <div className="expense-field">
                <label>Correction reason (Optional)</label>
                <input
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                  placeholder="Optional explanation..."
                />
              </div>

              <div className="expense-form-actions">
                <button className="expense-cancel-btn" onClick={() => setEditingExpense(null)}>
                  Cancel
                </button>

                <button
                  className="expense-submit-btn"
                  onClick={() => void handleUpdateExpense()}
                  disabled={saving}
                >
                  {saving ? 'Updating...' : 'Save Changes'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {cancellingExpense && (
        <div className="expense-modal-overlay">
          <div className="expense-modal">
            <div className="expense-modal-header">
              <div>
                <h2>Cancel Expense</h2>
                <p>Are you sure you want to cancel {cancellingExpense.description}?</p>
              </div>

              <button onClick={() => setCancellingExpense(null)}>
                <X size={20} />
              </button>
            </div>

            <div className="expense-form">
              <div className="expense-field">
                <label>Cancellation reason (Optional)</label>
                <textarea
                  rows={3}
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                  placeholder="Optional reason..."
                />
              </div>

              <div className="expense-form-actions">
                <button className="expense-cancel-btn" onClick={() => setCancellingExpense(null)}>
                  Keep Expense
                </button>

                <button
                  className="expense-submit-btn"
                  style={{ background: '#dc2626' }}
                  onClick={() => void handleVoidExpense()}
                  disabled={saving}
                >
                  {saving ? 'Cancelling...' : 'Confirm Cancellation'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {auditExpense && (
        <div className="expense-modal-overlay">
          <div className="expense-modal">
            <div className="expense-modal-header">
              <div>
                <h2>Expense History</h2>
                <p>{auditExpense.description}</p>
              </div>

              <button onClick={() => setAuditExpense(null)}>
                <X size={20} />
              </button>
            </div>

            {auditHistory.length === 0 ? (
              <div className="expenses-empty">No modifications recorded.</div>
            ) : (
              <div className="expense-audit-list">
                {auditHistory.map((entry) => (
                  <div className="expense-audit-entry" key={entry.id}>
                    <strong>{entry.actionType.toUpperCase()}</strong>
                    <span>{new Date(entry.createdAt).toLocaleString()}</span>
                    <p>{entry.reason || 'No reason provided.'}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="expenses-table-card">
        <div className="expenses-table-header">
          <div>
            <h2>Expense History</h2>
            <p>All recorded store expenses.</p>
          </div>

          <div className="expenses-search">
            <Search size={17} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search expenses..."
            />
          </div>
        </div>

        <div className="expense-filters">
          <div className="expense-filter-field">
            <label>Date Period</label>
            <select
              value={datePreset}
              onChange={(e) => setDatePreset(e.target.value as typeof datePreset)}
            >
              <option value="all">All Dates</option>
              <option value="today">Today</option>
              <option value="week">This Week</option>
              <option value="month">This Month</option>
              <option value="custom">Custom Range</option>
            </select>
          </div>

          {datePreset === 'custom' && (
            <>
              <div className="expense-filter-field">
                <label>From Date</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </div>

              <div className="expense-filter-field">
                <label>To Date</label>
                <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
              </div>
            </>
          )}

          <div className="expense-filter-field">
            <label>Category</label>
            <select value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)}>
              <option value="all">All Categories</option>
              {categories.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </div>

          <div className="expense-filter-field">
            <label>Currency</label>
            <select value={filterCurrency} onChange={(e) => setFilterCurrency(e.target.value)}>
              <option value="all">All Currencies</option>
              <option value="LBP">LBP</option>
              <option value="USD">USD</option>
            </select>
          </div>

          <button
            className="expense-clear-filters"
            onClick={() => {
              setDatePreset('month')
              setStartDate('')
              setEndDate('')
              setFilterCategory('all')
              setFilterCurrency('all')
              setSearch('')
            }}
          >
            Clear Filters
          </button>
        </div>

        {loading ? (
          <div className="expenses-empty">Loading expenses...</div>
        ) : filteredExpenses.length === 0 ? (
          <div className="expenses-empty">
            <CalendarDays size={36} />
            <strong>No expenses found</strong>
            <span>Your recorded expenses will appear here.</span>
          </div>
        ) : (
          <div className="expenses-table-wrapper">
            <table className="expenses-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Description</th>
                  <th>Category</th>
                  <th>Amount</th>
                  <th>Payment Source</th>
                  <th>Recorded By</th>
                </tr>
              </thead>

              <tbody>
                {filteredExpenses.map((expense) => (
                  <tr key={expense.id}>
                    <td>
                      {new Date(`${expense.expenseDate}T12:00:00`).toLocaleDateString('en-US', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric'
                      })}
                    </td>

                    <td>
                      <strong>{expense.description}</strong>
                    </td>

                    <td>{expense.category}</td>

                    <td className="expense-amount">
                      {formatMoney(expense.amount, expense.currency)}
                    </td>

                    <td>
                      <span className={`expense-source ${expense.paymentSource}`}>
                        {expense.paymentSource === 'drawer' ? 'Cash Drawer' : 'External'}
                      </span>
                    </td>

                    <td>{expense.createdByName}</td>

                    <td>
                      <div className="expense-row-actions">
                        <button
                          className="expense-edit-action"
                          title="Edit Expense"
                          onClick={() => openEditExpense(expense)}
                        >
                          <Pencil size={16} />
                        </button>

                        <button
                          className="expense-cancel-action"
                          title="Cancel Expense"
                          onClick={() => {
                            setCancellingExpense(expense)
                            setActionReason('')
                            setError('')
                          }}
                        >
                          <Trash2 size={16} />
                        </button>

                        <button
                          className="expense-history-action"
                          title="View History"
                          onClick={() => void openExpenseAudit(expense)}
                        >
                          <History size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

export default Expenses
