import ExcelJS from 'exceljs'
import { useCallback, useEffect, useState } from 'react'
import {
  RefreshCw,
  TrendingUp,
  Receipt,
  DollarSign,
  Wallet,
  Users,
  ArrowDownCircle,
  Download,
  Ban
} from 'lucide-react'
import '../assets/reports.css'

interface FinancialReport {
  sales: {
    transactionCount: number
    paidCount: number
    partiallyPaidCount: number
    unpaidCount: number
    refundedCount: number
    voidedCount: number
    totalSalesLbp: number
  }

  salesTrend: {
    date: string
    paidSalesLbp: number
    paidTransactions: number
    voidedTransactions: number
    grossProfitLbp: number | null
  }[]
  payments: {
    originalUsd: number
    originalLbp: number
    originalChangeLbp: number
  }
  cashMovements: {
    currency: 'USD' | 'LBP'
    movementType: string
    direction: 'IN' | 'OUT'
    total: number
  }[]

  cashOutBreakdown: {
    category:
      'customer_change' | 'correction_refunds' | 'void_reversals' | 'admin_withdrawals' | 'other'
    currency: 'USD' | 'LBP'
    total: number
  }[]

  cashiers: {
    cashierId: string
    cashierName: string
    transactionCount: number
    totalSalesLbp: number
  }[]
  currentDrawer: {
    drawerId: string
    openingUsd: number
    openingLbp: number
    expectedUsd: number
    expectedLbp: number
    exchangeRate: number | null
    totalOpeningLbp: number | null
    trueExpectedBalanceLbp: number | null
  } | null

  drawerHistory: {
    drawerId: string
    name: string
    status: 'open' | 'closed'
    openingUsd: number
    openingLbp: number
    expectedUsd: number
    expectedLbp: number
    actualUsd: number | null
    actualLbp: number | null
    exchangeRate: number | null
    expectedTotalLbp: number | null
    expectedTotalUsd: number | null
    actualTotalLbp: number | null
    actualTotalUsd: number | null
    differenceTotalLbp: number | null
    differenceTotalUsd: number | null
    openedAt: string
    closedAt: string | null
    openedByName: string
    closedByName: string | null
  }[]
}

interface ProfitLossReport {
  period: {
    startDate: string | null
    endDate: string | null
  }

  revenueLbp: number
  costOfGoodsSoldLbp: number
  grossProfitLbp: number | null
  grossMarginPercent: number | null

  totalSaleItems: number
  missingCostItems: number
  costCoveragePercent: number
  operatingExpensesLbp: number
  operatingExpensesUsd: number
  operatingExpensesUsdLbp: number
  totalOperatingExpensesLbp: number
  missingUsdRates: number

  netProfitLbpBeforeUsdExpenses: number | null
  netProfitLbp: number | null
  expenseCount: number

  monthly: {
    month: string
    revenueLbp: number
    costOfGoodsSoldLbp: number
    grossProfitLbp: number | null
    operatingExpensesLbp: number
    netProfitLbp: number | null
    missingCostItems: number
    missingUsdRates: number
    operatingExpensesUsd: number
    operatingExpensesUsdLbp: number
    totalOperatingExpensesLbp: number
  }[]

  products: {
    productId: string
    productName: string
    quantitySold: number
    revenueLbp: number
    costOfGoodsSoldLbp: number
    grossProfitLbp: number | null
    profitMarginPercent: number | null
    missingCostItems: number
  }[]
}

function toLebanonExcelDate(value: string): Date {
  const date = new Date(value)

  if (Number.isNaN(date.getTime())) {
    throw new Error('Invalid drawer timestamp.')
  }

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Beirut',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date)

  const getPart = (type: string): number => Number(parts.find((part) => part.type === type)?.value)

  return new Date(
    Date.UTC(
      getPart('year'),
      getPart('month') - 1,
      getPart('day'),
      getPart('hour'),
      getPart('minute'),
      getPart('second')
    )
  )
}

function Reports(): React.JSX.Element {
  const [report, setReport] = useState<FinancialReport | null>(null)
  const [profitLoss, setProfitLoss] = useState<ProfitLossReport | null>(null)

  const [customers, setCustomers] = useState<Awaited<ReturnType<typeof window.api.getCustomers>>>(
    []
  )

  const [debtExchangeRate, setDebtExchangeRate] = useState<number | null>(null)

  const now = new Date()

  const firstDayOfMonth = new Date(now.getFullYear(), now.getMonth(), 1)
  const lastDayOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0)

  const formatLocalDate = (date: Date): string => {
    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')

    return `${year}-${month}-${day}`
  }

  const [startDate, setStartDate] = useState(formatLocalDate(firstDayOfMonth))
  const [endDate, setEndDate] = useState(formatLocalDate(lastDayOfMonth))
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [trendPeriod, setTrendPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily')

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
      const [financialResult, profitLossResult, customersResult, exchangeRateResult] =
        await Promise.all([
          window.api.getFinancialReport(startDate || undefined, endDate || undefined),
          window.api.getProfitLossReport(startDate || undefined, endDate || undefined),
          window.api.getCustomers(),
          window.api.getExchangeRate()
        ])

      setReport(financialResult)
      setProfitLoss(profitLossResult)

      setCustomers(customersResult)
      setDebtExchangeRate(exchangeRateResult)
    } catch (err) {
      console.error('Financial report error:', err)
      setError('Could not load financial reports.')
    } finally {
      setLoading(false)
    }
  }, [startDate, endDate])

  useEffect(() => {
    void loadReport()
  }, [loadReport])

  const movements = report?.cashMovements || []

  const totalOutstandingDebtLbp = customers.reduce(
    (total, customer) => total + customer.outstanding_debt_lbp,
    0
  )

  const totalOutstandingDebtUsd =
    debtExchangeRate && debtExchangeRate > 0 ? totalOutstandingDebtLbp / debtExchangeRate : null

  const monthlyProfitMax = Math.max(
    1,
    ...(profitLoss?.monthly.flatMap((month) => [
      month.revenueLbp,
      month.costOfGoodsSoldLbp,
      month.grossProfitLbp ?? 0,
      month.operatingExpensesLbp,
      Math.abs(month.netProfitLbp ?? 0)
    ]) ?? [])
  )

  const topThreeProducts = (profitLoss?.products ?? [])
    .filter((product) => product.grossProfitLbp !== null)
    .slice(0, 3)

  const exportFinancialReport = async (): Promise<void> => {
    if (!report || !profitLoss) return

    const indebtedCustomers = customers
      .filter((customer) => customer.outstanding_debt_lbp > 0)
      .sort((a, b) => b.outstanding_debt_lbp - a.outstanding_debt_lbp)

    const customerDebtDetails = await Promise.all(
      indebtedCustomers.map(async (customer) => {
        const receipts = await window.api.getCustomerReceipts(customer.id)

        return {
          customer,
          receipts: receipts.filter((receipt) => receipt.remaining_debt_lbp > 0)
        }
      })
    )

    try {
      const workbook = new ExcelJS.Workbook()

      workbook.creator = 'Mini Market Management System'
      workbook.subject = 'Financial Reports'
      workbook.title = 'Mini Market Financial Report'
      workbook.created = new Date()

      const navy = '172554'
      const blue = '2563EB'
      const lightBlue = 'DBEAFE'
      const white = 'FFFFFF'
      const grey = '64748B'

      const formatNumber = '#,##0.00;[Red]-#,##0.00;0.00'

      const formatLBPExcel = '#,##0.00" LBP";[Red]-#,##0.00" LBP"'
      const formatUSDExcel = '"$"#,##0.00;[Red]-"$"#,##0.00'

      const styleTitle = (
        sheet: ExcelJS.Worksheet,
        title: string,
        subtitle: string,
        lastColumn: number
      ): void => {
        sheet.mergeCells(1, 1, 1, lastColumn)
        sheet.mergeCells(2, 1, 2, lastColumn)

        const titleCell = sheet.getCell(1, 1)
        titleCell.value = title
        titleCell.font = {
          name: 'Arial',
          size: 20,
          bold: true,
          color: { argb: white }
        }
        titleCell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: navy }
        }
        titleCell.alignment = {
          vertical: 'middle',
          horizontal: 'left'
        }

        sheet.getRow(1).height = 38

        const subtitleCell = sheet.getCell(2, 1)
        subtitleCell.value = subtitle
        subtitleCell.font = {
          name: 'Arial',
          size: 10,
          color: { argb: grey }
        }
        sheet.getRow(2).height = 24
      }

      const styleHeader = (row: ExcelJS.Row): void => {
        row.height = 28

        row.eachCell((cell) => {
          cell.font = {
            name: 'Arial',
            bold: true,
            color: { argb: white },
            size: 10
          }

          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: blue }
          }

          cell.alignment = {
            vertical: 'middle',
            horizontal: 'center',
            wrapText: true
          }

          cell.border = {
            bottom: {
              style: 'medium',
              color: { argb: navy }
            }
          }
        })
      }

      const styleDataRows = (sheet: ExcelJS.Worksheet, startRow: number, endRow: number): void => {
        for (let r = startRow; r <= endRow; r++) {
          const row = sheet.getRow(r)

          row.height = 23

          row.eachCell((cell) => {
            cell.font = {
              name: 'Arial',
              size: 10,
              color: { argb: navy }
            }

            cell.alignment = {
              vertical: 'middle'
            }

            if (r % 2 === 0) {
              cell.fill = {
                type: 'pattern',
                pattern: 'solid',
                fgColor: { argb: 'F1F7FF' }
              }
            }

            cell.border = {
              bottom: {
                style: 'thin',
                color: { argb: 'E2E8F0' }
              }
            }
          })
        }
      }

      const addTotalRow = (sheet: ExcelJS.Worksheet, values: (string | number)[]): ExcelJS.Row => {
        const row = sheet.addRow(values)

        row.height = 42

        row.eachCell((cell) => {
          cell.font = {
            name: 'Arial',
            bold: true,
            color: { argb: navy }
          }

          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: lightBlue }
          }

          cell.border = {
            top: {
              style: 'medium',
              color: { argb: blue }
            }
          }
        })
        return row
      }

      const finishSheet = (sheet: ExcelJS.Worksheet, widths: number[], headerRow: number): void => {
        sheet.columns.forEach((column, index) => {
          column.width = widths[index] || 18
        })

        sheet.views = [
          {
            state: 'frozen',
            ySplit: headerRow
          }
        ]

        sheet.pageSetup.orientation = 'landscape'
        sheet.pageSetup.fitToPage = true
        sheet.pageSetup.fitToWidth = 1
        sheet.pageSetup.fitToHeight = 0
        sheet.pageSetup.paperSize = 9
        sheet.pageSetup.margins = {
          left: 0.3,
          right: 0.3,
          top: 0.5,
          bottom: 0.5,
          header: 0.2,
          footer: 0.2
        }
      }

      const subtitle = `Reporting period: ${startDate || 'All dates'} to ${endDate || 'All dates'}`

      // =====================================
      // 1. FINANCIAL OVERVIEW
      // =====================================

      const overview = workbook.addWorksheet('Overview', {
        properties: { tabColor: { argb: blue } }
      })

      styleTitle(overview, 'MINI MARKET AL-MOJTABA', `FINANCIAL REPORT | ${subtitle}`, 4)

      // FINANCIAL KPI CARDS

      overview.addRow([])

      const addKpiCard = (
        startColumn: number,
        endColumn: number,
        row: number,
        label: string,
        value: string | number,
        color: string
      ): void => {
        overview.mergeCells(row, startColumn, row, endColumn)
        overview.mergeCells(row + 1, startColumn, row + 1, endColumn)

        const labelCell = overview.getCell(row, startColumn)
        labelCell.value = label
        labelCell.font = {
          name: 'Arial',
          size: 10,
          bold: true,
          color: { argb: 'FFFFFFFF' }
        }
        labelCell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: navy }
        }
        labelCell.alignment = {
          horizontal: 'center',
          vertical: 'middle'
        }

        const valueCell = overview.getCell(row + 1, startColumn)
        valueCell.value = value
        valueCell.font = {
          name: 'Arial',
          size: 17,
          bold: true,
          color: { argb: color }
        }
        valueCell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'EFF6FF' }
        }
        valueCell.alignment = {
          horizontal: 'center',
          vertical: 'middle'
        }
      }

      addKpiCard(1, 2, 4, 'TOTAL RECOGNIZED SALES', report.sales.totalSalesLbp, 'FF15803D')

      addKpiCard(3, 4, 4, 'TRANSACTIONS', report.sales.transactionCount, 'FF2563EB')

      addKpiCard(1, 2, 6, 'USD RECEIVED', report.payments.originalUsd, 'FF15803D')

      addKpiCard(3, 4, 6, 'LBP RECEIVED', report.payments.originalLbp, 'FF2563EB')

      overview.getCell('A5').numFmt = formatLBPExcel
      overview.getCell('A7').numFmt = formatUSDExcel
      overview.getCell('C7').numFmt = formatLBPExcel

      overview.getRow(4).height = 24
      overview.getRow(5).height = 35
      overview.getRow(6).height = 24
      overview.getRow(7).height = 35

      overview.addRow([])
      overview.addRow(['FINANCIAL SUMMARY'])
      overview.mergeCells('A9:D9')

      overview.getCell('A9').fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF172554' }
      }

      overview.getCell('A9').font = {
        name: 'Arial',
        bold: true,
        size: 13,
        color: { argb: 'FFFFFFFF' }
      }

      for (let col = 1; col <= 4; col++) {
        const cell = overview.getCell(9, col)

        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FF172554' }
        }

        cell.font = {
          name: 'Arial',
          bold: true,
          size: 13,
          color: { argb: 'FFFFFFFF' }
        }

        cell.alignment = {
          vertical: 'middle',
          horizontal: 'left'
        }
      }

      overview.getRow(9).height = 28

      overview.addRow(['Metric', 'Value', 'Currency', 'Details'])

      styleHeader(overview.getRow(10))

      const summaryRows = [
        ['Recognized Transactions', report.sales.transactionCount, 'Count', 'All valid sales'],
        ['Voided Transactions', report.sales.voidedCount, 'Count', 'Cancelled receipts'],
        ['Total Recognized Sales', report.sales.totalSalesLbp, 'LBP', 'Full value of valid sales'],
        ['Original USD Payments', report.payments.originalUsd, 'USD', 'Original checkout payments'],
        ['Original LBP Payments', report.payments.originalLbp, 'LBP', 'Original checkout payments'],
        ['Original Change Returned', report.payments.originalChangeLbp, 'LBP', 'Checkout change']
      ]

      summaryRows.forEach((row) => overview.addRow(row))

      styleDataRows(overview, 11, 16)

      for (let r = 11; r <= 16; r++) {
        const currency = overview.getCell(r, 3).value

        if (currency === 'LBP' || currency === 'USD') {
          overview.getCell(r, 2).numFmt = '#,##0.00;[Red]-#,##0.00'
        }

        if (currency === 'Count') {
          overview.getCell(r, 2).numFmt = '#,##0'
        }

        overview.getCell(r, 2).alignment = {
          horizontal: 'right',
          vertical: 'middle'
        }
      }

      overview.addRow([])
      const drawerHeading = overview.addRow(['CURRENT SHARED CASH DRAWER'])
      overview.mergeCells(drawerHeading.number, 1, drawerHeading.number, 4)

      drawerHeading.getCell(1).font = {
        bold: true,
        color: { argb: white },
        size: 13
      }
      drawerHeading.getCell(1).fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: navy }
      }

      overview.addRow(['Metric', 'Amount', 'Currency', 'Status'])
      styleHeader(overview.getRow(overview.rowCount))

      if (report.currentDrawer) {
        overview.addRow([
          'Total Opening Balance',
          report.currentDrawer.totalOpeningLbp,
          'LBP',
          'Opening'
        ])

        overview.addRow([
          'True Expected Balance',
          report.currentDrawer.trueExpectedBalanceLbp,
          'LBP',
          'Current'
        ])

        overview.addRow([
          'Original Exchange Rate',
          report.currentDrawer.exchangeRate,
          'LBP/USD',
          'Session Rate'
        ])

        for (let r = overview.rowCount - 2; r <= overview.rowCount; r++) {
          overview.getCell(r, 2).numFmt = '#,##0.00;[Red]-#,##0.00'
          overview.getCell(r, 2).alignment = {
            horizontal: 'right',
            vertical: 'middle'
          }
        }
      } else {
        overview.addRow(['Drawer', 'Not open', '', ''])
      }

      styleDataRows(overview, overview.rowCount - (report.currentDrawer ? 2 : 0), overview.rowCount)

      finishSheet(overview, [36, 24, 14, 36], 5)
      // =====================================
      // 2. SALES TRENDS
      // =====================================

      const trends = workbook.addWorksheet('Sales Trends', {
        properties: { tabColor: { argb: 'FF16A34A' } }
      })

      styleTitle(trends, 'SALES TRENDS', subtitle, 5)

      trends.addRow([])

      trends.addRow([
        'Date',
        'Recognized Sales (LBP)',
        'Recognized Transactions',
        'Voided Transactions',
        'Gross Profit (LBP)'
      ])

      styleHeader(trends.getRow(4))

      report.salesTrend.forEach((day) => {
        trends.addRow([
          day.date,
          day.paidSalesLbp,
          day.paidTransactions,
          day.voidedTransactions,
          day.grossProfitLbp ?? 'N/A'
        ])
      })

      styleDataRows(trends, 5, trends.rowCount)

      for (let r = 5; r <= trends.rowCount; r++) {
        trends.getCell(r, 2).numFmt = formatNumber
        trends.getCell(r, 5).numFmt = formatNumber
      }

      finishSheet(trends, [20, 24, 23, 24, 24], 5)

      // =====================================
      // 3. CASH MOVEMENTS
      // =====================================

      const cash = workbook.addWorksheet('Cash Movements', {
        properties: { tabColor: { argb: 'FFF59E0B' } }
      })

      styleTitle(cash, 'CASH MOVEMENT REPORT', subtitle, 4)

      cash.addRow([])
      cash.addRow(['Currency', 'Movement Type', 'Direction', 'Amount'])

      styleHeader(cash.getRow(4))

      const movementLabels: Record<string, string> = {
        sale_payment: 'Sale Payments',
        change_returned: 'Customer Change Returned',
        cash_in: 'Admin Cash In',
        cash_out: 'Admin Withdrawals'
      }

      report.cashMovements.forEach((item) => {
        cash.addRow([
          item.currency,
          movementLabels[item.movementType] || item.movementType.replace(/_/g, ' '),
          item.direction,
          item.total
        ])
      })

      const cashDataEndRow = cash.rowCount

      if (report.cashMovements.length > 0) {
        styleDataRows(cash, 5, cashDataEndRow)

        for (let r = 5; r <= cashDataEndRow; r++) {
          const currency = cash.getCell(r, 1).value
          const direction = cash.getCell(r, 3)

          cash.getCell(r, 4).numFmt = currency === 'USD' ? formatUSDExcel : formatLBPExcel

          direction.font = {
            name: 'Arial',
            bold: true,
            color: {
              argb: direction.value === 'IN' ? 'FF15803D' : 'FFDC2626'
            }
          }

          direction.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: {
              argb: direction.value === 'IN' ? 'FFDCFCE7' : 'FFFEE2E2'
            }
          }
        }
      } else {
        cash.addRow(['', 'No cash movements', '', 0])
      }

      // Cash movement totals
      const getCashTotal = (currency: 'USD' | 'LBP', direction: 'IN' | 'OUT'): number =>
        report.cashMovements
          .filter((item) => item.currency === currency && item.direction === direction)
          .reduce((sum, item) => sum + item.total, 0)

      cash.addRow([])
      const totalsHeading = cash.addRow(['CASH MOVEMENT TOTALS'])
      cash.mergeCells(totalsHeading.number, 1, totalsHeading.number, 4)

      for (let c = 1; c <= 4; c++) {
        const cell = cash.getCell(totalsHeading.number, c)
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: navy }
        }
        cell.font = {
          bold: true,
          color: { argb: white }
        }
      }

      cash.addRow(['Currency', 'Cash In', 'Cash Out', 'Net Movement'])

      styleHeader(cash.getRow(cash.rowCount))

      const currencyTotals = [
        {
          currency: 'USD',
          incoming: getCashTotal('USD', 'IN'),
          outgoing: getCashTotal('USD', 'OUT')
        },
        {
          currency: 'LBP',
          incoming: getCashTotal('LBP', 'IN'),
          outgoing: getCashTotal('LBP', 'OUT')
        }
      ]

      currencyTotals.forEach((item) => {
        cash.addRow([item.currency, item.incoming, item.outgoing, item.incoming - item.outgoing])
      })

      const totalsStartRow = cash.rowCount - 1

      styleDataRows(cash, totalsStartRow, cash.rowCount)

      for (let r = totalsStartRow; r <= cash.rowCount; r++) {
        const currency = cash.getCell(r, 1).value

        for (let c = 2; c <= 4; c++) {
          cash.getCell(r, c).numFmt = currency === 'USD' ? formatUSDExcel : formatLBPExcel
        }
      }

      finishSheet(cash, [17, 34, 17, 27], 4)

      // =====================================
      // 4. CASH OUT BREAKDOWN
      // =====================================

      const cashOut = workbook.addWorksheet('Cash Out', {
        properties: { tabColor: { argb: 'FFEF4444' } }
      })

      styleTitle(cashOut, 'CASH OUT BREAKDOWN', subtitle, 3)
      cashOut.addRow([])
      cashOut.addRow(['Category', 'Currency', 'Amount'])
      styleHeader(cashOut.getRow(4))

      const categoryLabels: Record<string, string> = {
        customer_change: 'Customer Change Returned',
        correction_refunds: 'Correction Refunds',
        void_reversals: 'Void Reversals',
        admin_withdrawals: 'Admin Withdrawals',
        other: 'Other Cash Out'
      }

      report.cashOutBreakdown.forEach((item) => {
        cashOut.addRow([categoryLabels[item.category] || item.category, item.currency, item.total])
      })

      styleDataRows(cashOut, 5, cashOut.rowCount)

      for (let r = 5; r <= cashOut.rowCount; r++) {
        cashOut.getCell(r, 3).numFmt =
          cashOut.getCell(r, 2).value === 'USD' ? formatUSDExcel : formatLBPExcel
      }

      finishSheet(cashOut, [34, 17, 24], 4)

      // =====================================
      // 5. CASHIER PERFORMANCE
      // =====================================

      const cashierSheet = workbook.addWorksheet('Cashier Performance', {
        properties: { tabColor: { argb: 'FF8B5CF6' } }
      })

      styleTitle(cashierSheet, 'CASHIER PERFORMANCE', subtitle, 5)

      cashierSheet.addRow([])
      cashierSheet.addRow([
        'Rank',
        'Cashier Name',
        'Transactions',
        'Total Sales (LBP)',
        'Sales Contribution'
      ])

      styleHeader(cashierSheet.getRow(4))

      const sortedCashiers = [...report.cashiers].sort((a, b) => b.totalSalesLbp - a.totalSalesLbp)

      const totalCashierSales = sortedCashiers.reduce(
        (sum, cashier) => sum + cashier.totalSalesLbp,
        0
      )

      const totalCashierTransactions = sortedCashiers.reduce(
        (sum, cashier) => sum + cashier.transactionCount,
        0
      )

      sortedCashiers.forEach((cashier, index) => {
        const contribution = totalCashierSales > 0 ? cashier.totalSalesLbp / totalCashierSales : 0

        const row = cashierSheet.addRow([
          index + 1,
          cashier.cashierName,
          cashier.transactionCount,
          cashier.totalSalesLbp,
          contribution
        ])

        // Explicitly write the contribution value
        row.getCell(5).value = contribution
        row.getCell(5).numFmt = '0.00%'
      })

      const cashierLastDataRow = cashierSheet.rowCount

      if (sortedCashiers.length > 0) {
        const totalRow = addTotalRow(cashierSheet, [
          '',
          'TOTAL',
          totalCashierTransactions,
          totalCashierSales,
          totalCashierSales > 0 ? 1 : 0
        ])

        totalRow.getCell(3).value = totalCashierTransactions
        totalRow.getCell(4).value = totalCashierSales
        totalRow.getCell(5).value = totalCashierSales > 0 ? 1 : 0

        totalRow.getCell(3).numFmt = '#,##0'
        totalRow.getCell(4).numFmt = formatLBPExcel
        totalRow.getCell(5).numFmt = '0.00%'

        for (let r = 5; r <= cashierLastDataRow; r++) {
          cashierSheet.getCell(r, 1).numFmt = '0'
          cashierSheet.getCell(r, 3).numFmt = '#,##0'
          cashierSheet.getCell(r, 4).numFmt = formatLBPExcel
          cashierSheet.getCell(r, 5).numFmt = '0.00%'

          if (r === 5) {
            for (let c = 1; c <= 5; c++) {
              cashierSheet.getCell(r, c).fill = {
                type: 'pattern',
                pattern: 'solid',
                fgColor: { argb: 'FFDCFCE7' }
              }

              cashierSheet.getCell(r, c).font = {
                name: 'Arial',
                bold: true,
                color: { argb: 'FF166534' }
              }
            }
          }
        }

        for (let c = 3; c <= 5; c++) {
          cashierSheet.getCell(cashierSheet.rowCount, c).numFmt =
            c === 3 ? '#,##0' : c === 4 ? formatLBPExcel : '0.00%'
        }
      } else {
        cashierSheet.addRow(['', 'No cashier sales', 0, 0, 0])
      }

      finishSheet(cashierSheet, [12, 30, 20, 27, 23], 4)

      // =====================================
      // 6. DRAWER RECONCILIATION - LAST 28 DAYS
      // =====================================

      const drawerSheet = workbook.addWorksheet('Drawer Reconciliation', {
        properties: { tabColor: { argb: 'FF0D9488' } }
      })
      styleTitle(drawerSheet, 'DRAWER RECONCILIATION', subtitle, 16)
      const drawerHeaders = [
        'Drawer ID',
        'Drawer Name',
        'Opened At',
        'Opened By',
        'Closed At',
        'Closed By',
        'Exchange Rate',
        'Opening USD',
        'Opening LBP',
        'Total Opening LBP',
        'True Expected Closing LBP',
        'Actual USD',
        'Actual LBP',
        'Total Actual Closing LBP',
        'Total Difference LBP',
        'Reconciliation'
      ]
      drawerSheet.addRow([])
      drawerSheet.addRow(drawerHeaders)
      styleHeader(drawerSheet.getRow(4))

      let reconciliationRow = 5

      if (report.drawerHistory.length > 0) {
        for (const drawer of report.drawerHistory) {
          const status =
            drawer.status === 'open'
              ? 'OPEN'
              : drawer.differenceTotalLbp === null
                ? 'RATE UNAVAILABLE'
                : Math.abs(drawer.differenceTotalLbp) < 0.01
                  ? 'BALANCED'
                  : drawer.differenceTotalLbp < 0
                    ? 'SHORTAGE'
                    : 'SURPLUS'

          drawerSheet.addRow([
            drawer.drawerId,
            drawer.name,

            toLebanonExcelDate(drawer.openedAt),
            drawer.openedByName,
            drawer.closedAt ? toLebanonExcelDate(drawer.closedAt) : 'Not Closed',
            drawer.closedByName || 'Not Closed',
            drawer.exchangeRate,
            drawer.openingUsd,
            drawer.openingLbp,

            // Total Opening LBP
            drawer.exchangeRate !== null
              ? Math.round(
                  (drawer.openingUsd * drawer.exchangeRate + drawer.openingLbp + Number.EPSILON) *
                    100
                ) / 100
              : null,
            // True Expected Closing LBP
            drawer.expectedTotalLbp ?? 'RATE UNAVAILABLE',

            drawer.actualUsd,
            drawer.actualLbp,

            // Total Actual Closing LBP
            drawer.actualTotalLbp,

            // Total Difference LBP
            drawer.differenceTotalLbp,

            status
          ])

          // Date formatting
          drawerSheet.getCell(reconciliationRow, 3).numFmt = 'dd/mm/yyyy hh:mm AM/PM'
          if (drawer.closedAt) {
            drawerSheet.getCell(reconciliationRow, 5).numFmt = 'dd/mm/yyyy hh:mm AM/PM'
          }

          // Financial number formatting
          for (let col = 7; col <= 15; col++) {
            const cell = drawerSheet.getCell(reconciliationRow, col)

            if (typeof cell.value === 'number') {
              cell.numFmt =
                col === 7
                  ? '#,##0.0000'
                  : [8, 12].includes(col)
                    ? '#,##0.00;[Red]-#,##0.00'
                    : '#,##0;[Red]-#,##0'

              cell.alignment = {
                horizontal: 'right',
                vertical: 'middle'
              }
            }
          }

          const statusCell = drawerSheet.getCell(reconciliationRow, 16)
          // Status formatting

          if (status === 'SHORTAGE') {
            statusCell.font = {
              bold: true,
              color: { argb: 'FFDC2626' }
            }
          } else if (status === 'SURPLUS') {
            statusCell.font = {
              bold: true,
              color: { argb: 'FF16A34A' }
            }
          } else if (status === 'BALANCED') {
            statusCell.font = {
              bold: true,
              color: { argb: 'FF15803D' }
            }
          }

          reconciliationRow++
        }

        styleDataRows(drawerSheet, 5, reconciliationRow - 1)
      } else {
        drawerSheet.addRow(['No drawer sessions found in the last 28 days'])
      }

      finishSheet(drawerSheet, [12, 23, 23, 22, 23, 22, 18, 17, 20, 23, 25, 17, 20, 25, 23, 22], 4)

      // =====================================
      // 7. MONTHLY PROFITABILITY
      // =====================================

      const monthlySheet = workbook.addWorksheet('Monthly Profitability', {
        properties: { tabColor: { argb: 'FF16A34A' } }
      })

      styleTitle(monthlySheet, 'MONTHLY PROFITABILITY', subtitle, 11)

      monthlySheet.addRow([])

      monthlySheet.addRow([
        'Month',
        'Revenue (LBP)',
        'COGS (LBP)',
        'Gross Profit (LBP)',
        'LBP Expenses',
        'USD Expenses',
        'Converted USD (LBP)',
        'Total Expenses (LBP)',
        'Net Profit (LBP)',
        'Missing Cost Items',
        'Missing USD Rates'
      ])

      styleHeader(monthlySheet.getRow(4))

      if (profitLoss.monthly.length > 0) {
        profitLoss.monthly.forEach((month) => {
          monthlySheet.addRow([
            month.month,
            month.revenueLbp,
            month.costOfGoodsSoldLbp,
            month.grossProfitLbp ?? 'Incomplete',
            month.operatingExpensesLbp,
            month.operatingExpensesUsd,
            month.operatingExpensesUsdLbp,
            month.totalOperatingExpensesLbp,
            month.netProfitLbp ?? 'Incomplete',
            month.missingCostItems,
            month.missingUsdRates
          ])
        })

        styleDataRows(monthlySheet, 5, monthlySheet.rowCount)

        for (let r = 5; r <= monthlySheet.rowCount; r++) {
          // LBP columns
          for (const c of [2, 3, 4, 5, 7, 8, 9]) {
            monthlySheet.getCell(r, c).numFmt = formatLBPExcel
          }

          // Original USD amount
          monthlySheet.getCell(r, 6).numFmt = formatUSDExcel

          // Missing item/rate counts
          monthlySheet.getCell(r, 10).numFmt = '#,##0'
          monthlySheet.getCell(r, 11).numFmt = '#,##0'

          // Highlight incomplete calculations
          for (const c of [4, 9]) {
            if (monthlySheet.getCell(r, c).value === 'Incomplete') {
              monthlySheet.getCell(r, c).font = {
                bold: true,
                color: { argb: 'FFB45309' }
              }
            }
          }
        }
      } else {
        monthlySheet.addRow(['No monthly data available'])
      }

      finishSheet(monthlySheet, [14, 22, 18, 22, 18, 18, 24, 23, 21, 20, 20], 4) // =====================================
      // 8. TOP 20 PRODUCTS BY GROSS PROFIT
      // =====================================

      const topProductsSheet = workbook.addWorksheet('Top 20 Products & Offers', {
        properties: { tabColor: { argb: 'FFEAB308' } }
      })

      styleTitle(topProductsSheet, 'TOP 20 PRODUCTS & OFFERS BY GROSS PROFIT', subtitle, 8)
      topProductsSheet.addRow([])

      topProductsSheet.addRow([
        'Rank',
        'Product',
        'Quantity Sold',
        'Sales Revenue (LBP)',
        'Purchase Cost (LBP)',
        'Gross Profit (LBP)',
        'Profit Margin',
        'Missing Cost Items'
      ])

      styleHeader(topProductsSheet.getRow(4))

      if (profitLoss.products.length > 0) {
        profitLoss.products.forEach((product, index) => {
          topProductsSheet.addRow([
            index + 1,
            product.productName,
            product.quantitySold,
            product.revenueLbp,
            product.costOfGoodsSoldLbp,
            product.grossProfitLbp ?? 'Incomplete',
            product.profitMarginPercent === null ? 'Incomplete' : product.profitMarginPercent / 100,
            product.missingCostItems
          ])
        })

        styleDataRows(topProductsSheet, 5, topProductsSheet.rowCount)

        for (let r = 5; r <= topProductsSheet.rowCount; r++) {
          topProductsSheet.getCell(r, 1).numFmt = '#,##0'
          topProductsSheet.getCell(r, 3).numFmt = '#,##0'

          for (let c = 4; c <= 6; c++) {
            topProductsSheet.getCell(r, c).numFmt = formatLBPExcel
          }

          topProductsSheet.getCell(r, 7).numFmt = '0.00%'
          topProductsSheet.getCell(r, 8).numFmt = '#,##0'

          // Highlight the top three products.
          if (r <= 7) {
            for (let c = 1; c <= 8; c++) {
              topProductsSheet.getCell(r, c).fill = {
                type: 'pattern',
                pattern: 'solid',
                fgColor: {
                  argb: r === 5 ? 'FFFFF7D6' : r === 6 ? 'FFF1F5F9' : 'FFFFF0E5'
                }
              }
            }
          }

          if (topProductsSheet.getCell(r, 6).value === 'Incomplete') {
            topProductsSheet.getCell(r, 6).font = {
              bold: true,
              color: { argb: 'FFB45309' }
            }
          }
        }
      } else {
        topProductsSheet.addRow(['No product sales available'])
      }

      finishSheet(topProductsSheet, [12, 27, 18, 25, 25, 25, 18, 20], 4)

      // =====================================
      // 9. OUTSTANDING CUSTOMER DEBTS
      // =====================================

      const debtSheet = workbook.addWorksheet('Outstanding Customer Debts', {
        properties: { tabColor: { argb: 'FFF59E0B' } }
      })

      styleTitle(
        debtSheet,
        'OUTSTANDING CUSTOMER DEBTS',
        `Current customer balances | Exchange rate: ${
          debtExchangeRate?.toLocaleString('en-US') ?? 'Unavailable'
        } LBP/USD`,
        12
      )

      debtSheet.addRow([])

      debtSheet.addRow([
        'Rank',
        'Customer',
        'Phone',
        'Outstanding Receipts',
        'Receipt No.',
        'Receipt Date',
        'Original Subtotal (LBP)',
        'Discount (LBP)',
        'Credit Amount (LBP)',
        'Amount Paid (LBP)',
        'Remaining Debt (LBP)',
        'USD Equivalent'
      ])

      styleHeader(debtSheet.getRow(4))

      let totalDebtLbp = 0
      let totalDebtUsd = 0

      customerDebtDetails.forEach(({ customer, receipts }, index) => {
        const outstandingReceipts = receipts.filter((receipt) => receipt.remaining_debt_lbp > 0)

        outstandingReceipts.forEach((receipt) => {
          const remainingDebt = receipt.remaining_debt_lbp
          const amountPaid = Math.max(0, receipt.total_lbp - remainingDebt)

          const usdEquivalent =
            debtExchangeRate && debtExchangeRate > 0 ? remainingDebt / debtExchangeRate : null

          totalDebtLbp += remainingDebt

          if (usdEquivalent !== null) {
            totalDebtUsd += usdEquivalent
          }

          debtSheet.addRow([
            index + 1,
            customer.full_name,
            customer.phone || '',
            outstandingReceipts.length,
            receipt.sale_number,
            toLebanonExcelDate(receipt.created_at),
            receipt.original_subtotal_lbp,
            receipt.discount_lbp,
            receipt.total_lbp,
            amountPaid,
            remainingDebt,
            usdEquivalent ?? 'Unavailable'
          ])
        })
      })

      if (debtSheet.rowCount === 4) {
        debtSheet.addRow(['No outstanding customer debts'])
      } else {
        styleDataRows(debtSheet, 5, debtSheet.rowCount)

        for (let r = 5; r <= debtSheet.rowCount; r++) {
          debtSheet.getCell(r, 1).numFmt = '#,##0'
          debtSheet.getCell(r, 4).numFmt = '#,##0'
          debtSheet.getCell(r, 6).numFmt = 'dd/mm/yyyy hh:mm'

          for (const c of [7, 8, 9, 10, 11]) {
            debtSheet.getCell(r, c).numFmt = formatLBPExcel
          }

          debtSheet.getCell(r, 12).numFmt = formatUSDExcel
        }

        const totalRow = addTotalRow(debtSheet, [
          '',
          'GRAND TOTAL',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          totalDebtLbp,
          debtExchangeRate && debtExchangeRate > 0 ? totalDebtUsd : 'Unavailable'
        ])

        totalRow.getCell(11).numFmt = formatLBPExcel
        totalRow.getCell(12).numFmt = formatUSDExcel
      }

      finishSheet(debtSheet, [10, 25, 18, 20, 15, 22, 24, 20, 23, 22, 24, 20], 4)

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
      link.download = `MiniMarket_Financial_Report_${new Date().toISOString().slice(0, 10)}.xlsx`

      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)

      URL.revokeObjectURL(url)
    } catch (error) {
      console.error('Excel export failed:', error)
      setError('Could not export the Excel financial report.')
    }
  }

  const trendData = (() => {
    const grouped = new Map<
      string,
      {
        date: string
        paidSalesLbp: number
        paidTransactions: number
        voidedTransactions: number
      }
    >()

    for (const day of report?.salesTrend || []) {
      const date = new Date(`${day.date}T12:00:00`)
      let key = day.date

      if (trendPeriod === 'weekly') {
        const monday = new Date(date)
        const weekday = (monday.getDay() + 6) % 7
        monday.setDate(monday.getDate() - weekday)

        key = [
          monday.getFullYear(),
          String(monday.getMonth() + 1).padStart(2, '0'),
          String(monday.getDate()).padStart(2, '0')
        ].join('-')
      }

      if (trendPeriod === 'monthly') {
        key = day.date.slice(0, 7)
      }

      const existing = grouped.get(key) || {
        date: key,
        paidSalesLbp: 0,
        paidTransactions: 0,
        voidedTransactions: 0
      }

      existing.paidSalesLbp += day.paidSalesLbp
      existing.paidTransactions += day.paidTransactions
      existing.voidedTransactions += day.voidedTransactions

      grouped.set(key, existing)
    }

    return Array.from(grouped.values()).sort((a, b) => a.date.localeCompare(b.date))
  })()

  const trendMaximum = Math.max(1, ...trendData.map((day) => day.paidSalesLbp))

  const formatTrendDate = (value: string): string => {
    const date = new Date(trendPeriod === 'monthly' ? `${value}-15T12:00:00` : `${value}T12:00:00`)

    if (trendPeriod === 'monthly') {
      return date.toLocaleDateString('en-US', {
        month: 'short',
        year: '2-digit'
      })
    }

    if (trendPeriod === 'weekly') {
      return `Week ${date.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric'
      })}`
    }

    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric'
    })
  }

  const cashOutCategories = [
    {
      id: 'customer_change',
      label: 'Customer Change Returned'
    },
    {
      id: 'correction_refunds',
      label: 'Correction Refunds'
    },
    {
      id: 'void_reversals',
      label: 'Void Reversals'
    },
    {
      id: 'admin_withdrawals',
      label: 'Admin Withdrawals'
    },
    {
      id: 'other',
      label: 'Other Cash Out'
    }
  ] as const

  const getCashOutTotal = (category: string, currency: 'USD' | 'LBP'): number =>
    (report?.cashOutBreakdown || [])
      .filter((item) => item.category === category && item.currency === currency)
      .reduce((sum, item) => sum + item.total, 0)

  const totalStatusCount = (report?.sales.transactionCount || 0) + (report?.sales.voidedCount || 0)

  const paidPercent = totalStatusCount ? (report!.sales.paidCount / totalStatusCount) * 100 : 0

  const partiallyPaidPercent = totalStatusCount
    ? (report!.sales.partiallyPaidCount / totalStatusCount) * 100
    : 0

  const unpaidPercent = totalStatusCount ? (report!.sales.unpaidCount / totalStatusCount) * 100 : 0

  const voidedPercent = totalStatusCount ? (report!.sales.voidedCount / totalStatusCount) * 100 : 0

  const donutStyle = {
    background: `conic-gradient(
      #2563eb 0% ${paidPercent}%,
      #16a34a ${paidPercent}% ${paidPercent + partiallyPaidPercent}%,
      #f59e0b ${paidPercent + partiallyPaidPercent}% ${paidPercent + partiallyPaidPercent + unpaidPercent}%,
#ef4444 ${paidPercent + partiallyPaidPercent + unpaidPercent}% ${
      paidPercent + partiallyPaidPercent + unpaidPercent + voidedPercent
    }%    )`
  }

  const maximumCashierSales = Math.max(
    1,
    ...(report?.cashiers.map((cashier) => cashier.totalSalesLbp) || [])
  )

  const totalCashInLbp = movements
    .filter((movement) => movement.currency === 'LBP' && movement.direction === 'IN')
    .reduce((sum, movement) => sum + movement.total, 0)

  const totalCashOutLbp = movements
    .filter((movement) => movement.currency === 'LBP' && movement.direction === 'OUT')
    .reduce((sum, movement) => sum + movement.total, 0)

  const totalCashInUsd = movements
    .filter((movement) => movement.currency === 'USD' && movement.direction === 'IN')
    .reduce((sum, movement) => sum + movement.total, 0)

  const totalCashOutUsd = movements
    .filter((movement) => movement.currency === 'USD' && movement.direction === 'OUT')
    .reduce((sum, movement) => sum + movement.total, 0)

  return (
    <div className="reports-page">
      <div className="reports-heading">
        <div>
          <h1>Financial Reports</h1>
          <p>Complete overview of store financial activity.</p>
        </div>

        <div className="reports-heading-actions">
          <button className="reports-refresh" onClick={() => void loadReport()} disabled={loading}>
            <RefreshCw size={17} />
            Refresh
          </button>

          <button
            className="reports-export"
            onClick={exportFinancialReport}
            disabled={!report || loading}
          >
            <Download size={17} />
            Export Excel
          </button>
        </div>
      </div>

      <section className="reports-filters">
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
      </section>

      {error && <div className="reports-error">{error}</div>}

      {loading && !report ? (
        <div className="reports-loading">Loading financial reports...</div>
      ) : report ? (
        <>
          {/* =====================================
    PROFIT & LOSS DASHBOARD
===================================== */}

          <section className="reports-section profit-loss-section">
            <div className="reports-section-heading">
              <div>
                <h2>Profit & Loss Overview</h2>
                <span>Actual business profitability for the selected period</span>
              </div>
              <TrendingUp size={23} />
            </div>

            {profitLoss && (
              <>
                <div className="reports-stats profit-loss-grid">
                  <div className="report-stat-card">
                    <div className="report-stat-icon blue">
                      <DollarSign size={21} />
                    </div>
                    <span>Sales Revenue</span>
                    <strong>{formatLBP(profitLoss.revenueLbp)}</strong>
                    <small>Paid transactions</small>
                  </div>

                  <div className="report-stat-card">
                    <div className="report-stat-icon orange">
                      <Receipt size={21} />
                    </div>
                    <span>Cost of Goods Sold</span>
                    <strong>{formatLBP(profitLoss.costOfGoodsSoldLbp)}</strong>
                    <small>Historical purchase costs</small>
                  </div>

                  <div className="report-stat-card">
                    <div className="report-stat-icon green">
                      <TrendingUp size={21} />
                    </div>
                    <span>Gross Profit</span>
                    <strong>
                      {profitLoss.grossProfitLbp === null
                        ? 'Incomplete'
                        : formatLBP(profitLoss.grossProfitLbp)}
                    </strong>
                    <small>
                      Margin:{' '}
                      {profitLoss.grossMarginPercent === null
                        ? 'Unavailable'
                        : `${profitLoss.grossMarginPercent.toFixed(2)}%`}
                    </small>
                  </div>

                  <div className="report-stat-card">
                    <div className="report-stat-icon red">
                      <ArrowDownCircle size={21} />
                    </div>
                    <span>Total Operating Expenses</span>
                    <strong>{formatLBP(profitLoss.totalOperatingExpensesLbp)}</strong>
                    <small>LBP including converted USD expenses</small>
                  </div>

                  <div className="report-stat-card">
                    <div className="report-stat-icon green">
                      <Wallet size={21} />
                    </div>
                    <span>Net Profit</span>
                    <strong>
                      {profitLoss.netProfitLbp === null
                        ? 'Incomplete'
                        : formatLBP(profitLoss.netProfitLbp)}
                    </strong>
                    <small>After LBP and converted USD expenses</small>
                  </div>

                  <div className="report-stat-card">
                    <div className="report-stat-icon orange">
                      <Users size={21} />
                    </div>
                    <span>Outstanding Customer Debts</span>
                    <strong>{formatLBP(totalOutstandingDebtLbp)}</strong>
                    <small>
                      {totalOutstandingDebtUsd === null
                        ? 'USD equivalent unavailable'
                        : `≈ ${formatUSD(totalOutstandingDebtUsd)}`}
                    </small>
                  </div>
                </div>

                <div className="profit-loss-coverage">
                  <div>
                    <strong>Historical Cost Coverage</strong>
                    <span>
                      {profitLoss.totalSaleItems - profitLoss.missingCostItems}
                      {' / '}
                      {profitLoss.totalSaleItems} sale items have recorded costs
                    </span>
                  </div>

                  <strong>{profitLoss.costCoveragePercent.toFixed(1)}%</strong>

                  <div className="profit-loss-progress">
                    <div
                      style={{
                        width: `${profitLoss.costCoveragePercent}%`
                      }}
                    />
                  </div>

                  {profitLoss.missingCostItems > 0 && (
                    <p>
                      Some historical purchase costs are missing. Gross profit and net profit are
                      withheld until all sale-item costs are available.
                    </p>
                  )}
                </div>
                {/* USD EXCHANGE RATE WARNING */}

                {profitLoss.missingUsdRates > 0 && (
                  <div className="profit-loss-warning">
                    <strong>Historical exchange rates missing</strong>
                    <p>
                      {profitLoss.missingUsdRates} USD expense(s) have no recorded historical
                      exchange rate. Complete Net Profit cannot be calculated until these rates are
                      provided.
                    </p>
                  </div>
                )}
              </>
            )}
          </section>

          <section className="reports-section">
            <div className="reports-section-heading">
              <h2>Sales Overview</h2>
              <span>Selected reporting period</span>
            </div>

            <div className="reports-stats reports-payment-grid">
              {' '}
              <div className="reports-stat-card">
                <div className="reports-stat-icon blue">
                  <TrendingUp size={22} />
                </div>
                <div>
                  <span>Recognized Sales</span>{' '}
                  <strong>{formatLBP(report.sales.totalSalesLbp)}</strong>
                </div>
              </div>
              <div className="reports-stat-card">
                <div className="reports-stat-icon green">
                  <Receipt size={22} />
                </div>
                <div>
                  <span>Recognized Transactions</span>{' '}
                  <strong>{report.sales.transactionCount}</strong>
                </div>
              </div>
              <div className="reports-stat-card">
                <div className="reports-stat-icon orange">
                  <Ban size={22} />
                </div>
                <div>
                  <span>Voided Receipts</span>
                  <strong>{report.sales.voidedCount}</strong>
                </div>
              </div>
            </div>
          </section>

          <section className="reports-section">
            <div className="reports-section-heading">
              <h2>Original Payment Records</h2>
              <span>Amounts stored at checkout</span>
            </div>

            <div className="reports-stats reports-payment-grid">
              <div className="reports-stat-card">
                <div className="reports-stat-icon green">
                  <DollarSign size={22} />
                </div>
                <div>
                  <span>Original USD Payments</span>
                  <strong>{formatUSD(report.payments.originalUsd)}</strong>
                </div>
              </div>

              <div className="reports-stat-card">
                <div className="reports-stat-icon blue">
                  <Wallet size={22} />
                </div>
                <div>
                  <span>Original LBP Payments</span>
                  <strong>{formatLBP(report.payments.originalLbp)}</strong>
                </div>
              </div>

              <div className="reports-stat-card">
                <div className="reports-stat-icon orange">
                  <ArrowDownCircle size={22} />
                </div>
                <div>
                  <span>Original Change Returned</span>
                  <strong>{formatLBP(report.payments.originalChangeLbp)}</strong>
                </div>
              </div>
            </div>

            {/* MONTHLY PROFITABILITY */}

            <section className="reports-section profit-detail-section">
              <div className="reports-section-heading">
                <div>
                  <h2>Monthly Profitability</h2>
                  <span>Revenue, costs and profit by month</span>
                </div>
                <TrendingUp size={22} />
              </div>

              <div className="monthly-profit-chart-card">
                <div className="monthly-profit-legend">
                  <span>
                    <i className="revenue" /> Revenue
                  </span>
                  <span>
                    <i className="cogs" /> COGS
                  </span>
                  <span>
                    <i className="gross" /> Gross Profit
                  </span>
                  <span>
                    <i className="expenses" /> Expenses
                  </span>
                  <span>
                    <i className="net" /> Net Profit
                  </span>
                </div>

                {!profitLoss || profitLoss.monthly.length === 0 ? (
                  <div className="reports-loading">No monthly data available.</div>
                ) : (
                  <div className="monthly-profit-chart">
                    {profitLoss.monthly.map((month) => {
                      const bars = [
                        {
                          label: 'Revenue',
                          value: month.revenueLbp,
                          color: 'revenue'
                        },
                        {
                          label: 'COGS',
                          value: month.costOfGoodsSoldLbp,
                          color: 'cogs'
                        },
                        {
                          label: 'Gross Profit',
                          value: month.grossProfitLbp,
                          color: 'gross'
                        },
                        {
                          label: 'Expenses',
                          value: month.totalOperatingExpensesLbp,
                          color: 'expenses'
                        },
                        {
                          label: 'Net Profit',
                          value: month.netProfitLbp,
                          color: 'net'
                        }
                      ]

                      return (
                        <div className="monthly-profit-row" key={month.month}>
                          <strong className="monthly-profit-label">{month.month}</strong>

                          <div className="monthly-profit-bars">
                            {bars.map((bar) => (
                              <div className="monthly-profit-bar-row" key={bar.label}>
                                <span>{bar.label}</span>

                                {bar.value === null ? (
                                  <em>Incomplete</em>
                                ) : (
                                  <div className="monthly-profit-track">
                                    <div
                                      className={`monthly-profit-fill ${bar.color} ${
                                        bar.value < 0 ? 'negative' : ''
                                      }`}
                                      style={{
                                        width: `${(Math.abs(bar.value) / monthlyProfitMax) * 100}%`
                                      }}
                                      title={`${bar.label}: ${formatLBP(bar.value)}`}
                                    />
                                  </div>
                                )}

                                <strong>{bar.value === null ? '—' : formatLBP(bar.value)}</strong>
                              </div>
                            ))}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </section>

            {/* PRODUCT PROFITABILITY */}

            <section className="reports-section profit-detail-section">
              <div className="reports-section-heading">
                <div>
                  <h2>Top 20 Products by Gross Profit</h2>
                  <span>Ranked from highest to lowest gross profit</span>
                </div>
                <Receipt size={22} />
              </div>

              {/* TOP 3 MOST PROFITABLE PRODUCTS */}

              {topThreeProducts.length > 0 && (
                <div className="top-profit-products">
                  {topThreeProducts.map((product, index) => (
                    <div
                      className={`top-profit-card top-profit-rank-${index + 1}`}
                      key={product.productId}
                    >
                      <div className="top-profit-card-header">
                        <span className="top-profit-rank">#{index + 1}</span>

                        <span className="top-profit-label">
                          {index === 0
                            ? 'Most Profitable'
                            : index === 1
                              ? 'Second Place'
                              : 'Third Place'}
                        </span>
                      </div>

                      <h3>{product.productName}</h3>

                      <div className="top-profit-main">
                        <span>Gross Profit</span>
                        <strong>{formatLBP(product.grossProfitLbp!)}</strong>
                      </div>

                      <div className="top-profit-details">
                        <div>
                          <span>Quantity Sold</span>
                          <strong>{product.quantitySold.toLocaleString('en-US')}</strong>
                        </div>

                        <div>
                          <span>Sales Revenue</span>
                          <strong>{formatLBP(product.revenueLbp)}</strong>
                        </div>

                        <div>
                          <span>Purchase Cost</span>
                          <strong>{formatLBP(product.costOfGoodsSoldLbp)}</strong>
                        </div>

                        <div>
                          <span>Profit Margin</span>
                          <strong>
                            {product.profitMarginPercent === null
                              ? 'Unavailable'
                              : `${product.profitMarginPercent.toFixed(2)}%`}
                          </strong>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {!profitLoss || profitLoss.products.length === 0 ? (
                <div className="reports-loading">No product sales available.</div>
              ) : (
                <div className="reports-table-card">
                  <div className="reports-table-wrapper profit-products-scroll">
                    {' '}
                    <table className="reports-table">
                      <thead>
                        <tr>
                          <th>Rank</th>
                          <th>Product</th>
                          <th>Quantity Sold</th>
                          <th>Sales Revenue</th>
                          <th>Purchase Cost</th>
                          <th>Gross Profit</th>
                          <th>Profit Margin</th>
                        </tr>
                      </thead>

                      <tbody>
                        {profitLoss.products.map((product, index) => (
                          <tr key={product.productId}>
                            {/* Rank */}
                            <td>
                              <strong>#{index + 1}</strong>
                            </td>

                            {/* Product */}
                            <td>
                              <strong>{product.productName}</strong>
                            </td>

                            {/* Quantity Sold */}
                            <td>{product.quantitySold.toLocaleString('en-US')}</td>

                            {/* Sales Revenue */}
                            <td>{formatLBP(product.revenueLbp)}</td>

                            {/* Purchase Cost */}
                            <td>{formatLBP(product.costOfGoodsSoldLbp)}</td>

                            {/* Gross Profit */}
                            <td>
                              {product.grossProfitLbp === null ? (
                                <span className="profit-incomplete">Incomplete</span>
                              ) : (
                                <strong
                                  className={
                                    product.grossProfitLbp >= 0
                                      ? 'profit-positive'
                                      : 'profit-negative'
                                  }
                                >
                                  {formatLBP(product.grossProfitLbp)}
                                </strong>
                              )}
                            </td>

                            {/* Profit Margin */}
                            <td>
                              {product.profitMarginPercent === null ? (
                                <span className="profit-incomplete">Incomplete</span>
                              ) : (
                                <strong className="profit-margin">
                                  {product.profitMarginPercent.toFixed(2)}%
                                </strong>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </section>
          </section>

          <section className="reports-section">
            <div className="reports-table-card">
              <h3>Movement Details</h3>

              <div className="reports-table-wrapper movement-details-scroll">
                <table className="reports-table">
                  <thead>
                    <tr>
                      <th>Currency</th>
                      <th>Movement Type</th>
                      <th>Direction</th>
                      <th>Amount</th>
                    </tr>
                  </thead>

                  <tbody>
                    {movements.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="reports-empty">
                          No cash movements in this period.
                        </td>
                      </tr>
                    ) : (
                      movements.map((movement, index) => (
                        <tr
                          key={`${movement.currency}-${movement.movementType}-${movement.direction}-${index}`}
                        >
                          <td>{movement.currency}</td>
                          <td>{movement.movementType.replace(/_/g, ' ')}</td>
                          <td>
                            <span
                              className={
                                movement.direction === 'IN'
                                  ? 'reports-direction in'
                                  : 'reports-direction out'
                              }
                            >
                              {movement.direction}
                            </span>
                          </td>
                          <td className="reports-amount">
                            {movement.currency === 'USD'
                              ? formatUSD(movement.total)
                              : formatLBP(movement.total)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          <section className="reports-section">
            <div className="reports-section-heading">
              <h2>Cash Out Breakdown</h2>
              <span>Where the drawer money goes</span>
            </div>

            <div className="reports-cashout-card">
              {(() => {
                const categories = cashOutCategories.map((category) => ({
                  ...category,
                  lbp: getCashOutTotal(category.id, 'LBP'),
                  usd: getCashOutTotal(category.id, 'USD')
                }))

                const totalLbp = categories.reduce((sum, item) => sum + item.lbp, 0)

                const totalUsd = categories.reduce((sum, item) => sum + item.usd, 0)

                return (
                  <>
                    <div className="reports-cashout-summary">
                      <div>
                        <span>Total LBP Cash Out</span>
                        <strong>{formatLBP(totalLbp)}</strong>
                      </div>

                      <div>
                        <span>Total USD Cash Out</span>
                        <strong>{formatUSD(totalUsd)}</strong>
                      </div>
                    </div>

                    <div className="reports-cashout-list">
                      {categories.map((item) => {
                        const percentage = totalLbp > 0 ? (item.lbp / totalLbp) * 100 : 0

                        return (
                          <div className="reports-cashout-item" key={item.id}>
                            <div className="reports-cashout-label">
                              <strong>{item.label}</strong>

                              <span>
                                {formatLBP(item.lbp)} / {formatUSD(item.usd)}
                              </span>
                            </div>

                            <div className="reports-cashout-track">
                              <div
                                style={{ width: `${percentage}%` }}
                                className={`cashout-bar ${item.id}`}
                              />
                            </div>
                          </div>
                        )
                      })}
                    </div>

                    <div className="reports-cashout-note">
                      LBP and USD are displayed separately. Bars represent each category's share of
                      LBP cash out.
                    </div>
                  </>
                )
              })()}
            </div>
          </section>

          <section className="reports-section">
            <div className="reports-section-heading">
              <h2>Sales Trend</h2>
              <span>Daily revenue during the selected period</span>
            </div>

            <div className="reports-chart-card reports-trend-card">
              <div className="reports-chart-header">
                <div>
                  <h3>Daily Sales Performance</h3>
                  <p>Recognized sales revenue in Lebanese Lira</p>{' '}
                </div>
                <TrendingUp size={22} />
              </div>
              <div className="reports-trend-controls">
                {(['daily', 'weekly', 'monthly'] as const).map((period) => (
                  <button
                    key={period}
                    className={trendPeriod === period ? 'active' : ''}
                    onClick={() => setTrendPeriod(period)}
                  >
                    {period.charAt(0).toUpperCase() + period.slice(1)}
                  </button>
                ))}
              </div>

              {trendData.length === 0 ? (
                <div className="reports-empty">No sales data available for this period.</div>
              ) : (
                <>
                  <div className="reports-trend-summary">
                    <div>
                      <span>Total Revenue</span>
                      <strong>
                        {formatLBP(trendData.reduce((sum, day) => sum + day.paidSalesLbp, 0))}
                      </strong>
                    </div>

                    <div>
                      <span>Transactions</span>
                      <strong>
                        {trendData.reduce((sum, day) => sum + day.paidTransactions, 0)}
                      </strong>
                    </div>
                  </div>
                  <div className="reports-trend-chart">
                    {trendData.map((day) => {
                      const height = Math.max(3, (day.paidSalesLbp / trendMaximum) * 100)

                      return (
                        <div
                          className="reports-trend-column"
                          key={day.date}
                          title={`${day.date}: ${formatLBP(day.paidSalesLbp)}`}
                        >
                          <div className="reports-trend-bar-area">
                            <div className="reports-trend-bar" style={{ height: `${height}%` }} />
                          </div>

                          <strong>{formatLBP(day.paidSalesLbp)}</strong>

                          <span>{formatTrendDate(day.date)}</span>
                        </div>
                      )
                    })}
                  </div>
                </>
              )}
            </div>
          </section>

          <section className="reports-section">
            <div className="reports-section-heading">
              <h2>Financial Analytics</h2>
              <span>Visual overview of store performance</span>
            </div>

            <div className="reports-charts-grid">
              {/* SALES STATUS DONUT */}
              <div className="reports-chart-card">
                <div className="reports-chart-header">
                  <div>
                    <h3>Sales Status</h3>
                    <p>Transaction distribution</p>
                  </div>
                  <Receipt size={21} />
                </div>
                <div className="reports-donut-container">
                  <div
                    className="reports-donut"
                    style={{
                      background: totalStatusCount ? donutStyle.background : '#e2e8f0'
                    }}
                  >
                    <div className="reports-donut-center">
                      <strong>{totalStatusCount}</strong>
                      <span>Receipts</span>
                    </div>
                  </div>
                </div>
                <div className="reports-chart-legend">
                  <div>
                    <span className="legend-dot paid-dot" />
                    <span>Paid</span>
                    <strong>{report.sales.paidCount}</strong>
                  </div>

                  <div>
                    <span className="legend-dot partially-paid-dot" />
                    <span>Partially Paid</span>
                    <strong>{report.sales.partiallyPaidCount}</strong>
                  </div>

                  <div>
                    <span className="legend-dot unpaid-dot" />
                    <span>Unpaid</span>
                    <strong>{report.sales.unpaidCount}</strong>
                  </div>

                  <div>
                    <span className="legend-dot voided-dot" />
                    <span>Voided</span>
                    <strong>{report.sales.voidedCount}</strong>
                  </div>
                </div>{' '}
              </div>

              {/* CASH FLOW */}
              <div className="reports-chart-card">
                <div className="reports-chart-header">
                  <div>
                    <h3>Cash Flow</h3>
                    <p>Money entering and leaving the drawer</p>
                  </div>
                  <Wallet size={21} />
                </div>

                <div className="reports-flow-group">
                  <h4>Lebanese Lira</h4>

                  <div className="reports-flow-row">
                    <span>Cash In</span>
                    <strong>{formatLBP(totalCashInLbp)}</strong>
                  </div>

                  <div className="reports-flow-track">
                    <div
                      className="flow-in"
                      style={{
                        width: `${
                          totalCashInLbp + totalCashOutLbp > 0
                            ? (totalCashInLbp / (totalCashInLbp + totalCashOutLbp)) * 100
                            : 0
                        }%`
                      }}
                    />
                  </div>

                  <div className="reports-flow-row">
                    <span>Cash Out</span>
                    <strong>{formatLBP(totalCashOutLbp)}</strong>
                  </div>

                  <div className="reports-flow-track">
                    <div
                      className="flow-out"
                      style={{
                        width: `${
                          totalCashInLbp + totalCashOutLbp > 0
                            ? (totalCashOutLbp / (totalCashInLbp + totalCashOutLbp)) * 100
                            : 0
                        }%`
                      }}
                    />
                  </div>
                </div>

                <div className="reports-flow-group">
                  <h4>US Dollars</h4>

                  <div className="reports-flow-row">
                    <span>Cash In</span>
                    <strong>{formatUSD(totalCashInUsd)}</strong>
                  </div>

                  <div className="reports-flow-track">
                    <div
                      className="flow-in"
                      style={{
                        width: `${
                          totalCashInUsd + totalCashOutUsd > 0
                            ? (totalCashInUsd / (totalCashInUsd + totalCashOutUsd)) * 100
                            : 0
                        }%`
                      }}
                    />
                  </div>

                  <div className="reports-flow-row">
                    <span>Cash Out</span>
                    <strong>{formatUSD(totalCashOutUsd)}</strong>
                  </div>

                  <div className="reports-flow-track">
                    <div
                      className="flow-out"
                      style={{
                        width: `${
                          totalCashInUsd + totalCashOutUsd > 0
                            ? (totalCashOutUsd / (totalCashInUsd + totalCashOutUsd)) * 100
                            : 0
                        }%`
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* CASHIER BAR CHART */}
              <div className="reports-chart-card reports-cashier-chart">
                <div className="reports-chart-header">
                  <div>
                    <h3>Cashier Performance</h3>
                    <p>Sales comparison by cashier</p>
                  </div>
                  <Users size={21} />
                </div>

                {report.cashiers.length === 0 ? (
                  <div className="reports-empty">No cashier data available.</div>
                ) : (
                  <div className="reports-bar-chart">
                    {report.cashiers.map((cashier) => (
                      <div className="reports-bar-item" key={cashier.cashierId}>
                        <div className="reports-bar-label">
                          <strong>{cashier.cashierName}</strong>
                          <span>{formatLBP(cashier.totalSalesLbp)}</span>
                        </div>

                        <div className="reports-bar-track">
                          <div
                            className="reports-bar-fill"
                            style={{
                              width: `${Math.max(
                                0,
                                (cashier.totalSalesLbp / maximumCashierSales) * 100
                              )}%`
                            }}
                          />
                        </div>

                        <small>{cashier.transactionCount} transactions</small>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>

          <section className="reports-section">
            <div className="reports-section-heading">
              <h2>Shared Cash Drawer</h2>
              <span>Current balance, independent of date filters</span>
            </div>

            {report.currentDrawer ? (
              <div className="reports-drawer-card">
                <div className="reports-drawer-heading">
                  <Wallet size={22} />
                  <div>
                    <strong>Main Cash Drawer</strong>
                    <span>Drawer #{report.currentDrawer.drawerId}</span>
                  </div>
                  <span className="reports-open-status">OPEN</span>
                </div>

                <div className="reports-drawer-grid">
                  <div className="reports-drawer-total-opening">
                    <span>Total Opening Balance</span>
                    <strong>
                      {report.currentDrawer.totalOpeningLbp !== null
                        ? formatLBP(report.currentDrawer.totalOpeningLbp)
                        : 'Exchange rate unavailable'}
                    </strong>
                  </div>

                  <div className="reports-drawer-total-expected">
                    <span>True Expected Balance</span>
                    <strong>
                      {report.currentDrawer.trueExpectedBalanceLbp !== null
                        ? formatLBP(report.currentDrawer.trueExpectedBalanceLbp)
                        : 'Exchange rate unavailable'}
                    </strong>
                  </div>

                  <div className="reports-drawer-exchange-rate">
                    <span>Original Exchange Rate</span>
                    <strong>
                      {report.currentDrawer.exchangeRate !== null
                        ? `1 USD = ${formatLBP(report.currentDrawer.exchangeRate)}`
                        : 'Not available'}
                    </strong>
                  </div>
                </div>
              </div>
            ) : (
              <div className="reports-empty-card">No shared cash drawer is currently open.</div>
            )}
          </section>
        </>
      ) : null}
    </div>
  )
}

export default Reports
