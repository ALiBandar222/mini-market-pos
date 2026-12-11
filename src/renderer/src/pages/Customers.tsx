import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Search,
  Plus,
  Users,
  ArrowLeft,
  Phone,
  Receipt,
  Wallet,
  CreditCard,
  RefreshCw,
  X,
  UserRound
} from 'lucide-react'

import ReceiptPreview, { type ReceiptItem } from '../components/Receipt'

import '../assets/customers.css'

interface Customer {
  id: string
  full_name: string
  phone: string | null
  notes: string | null
  is_active: boolean
  created_at: string
  total_purchases_lbp: number
  total_paid_lbp: number
  outstanding_debt_lbp: number
}

interface CustomerReceipt {
  id: string
  sale_number: string
  cashier_name: string
  total_lbp: number
  original_subtotal_lbp: number
  discount_lbp: number
  payment_status: string
  created_at: string
  total_paid_lbp: number
  remaining_debt_lbp: number
}

interface CustomerDebtPayment {
  id: string
  sale_id: string
  sale_number: string
  payment_type: 'initial' | 'repayment'
  amount_usd: number
  amount_lbp: number
  exchange_rate_lbp_per_usd: number
  total_lbp_equivalent: number
  notes: string | null
  cashier_name: string
  created_at: string
}

interface CustomerDebtPaymentAudit {
  id: string
  payment_id: string
  original_amount_usd: number
  original_amount_lbp: number
  original_exchange_rate: number
  original_total_lbp_equivalent: number
  original_notes: string | null
  corrected_amount_usd: number
  corrected_amount_lbp: number
  corrected_exchange_rate: number
  corrected_total_lbp_equivalent: number
  corrected_notes: string | null
  correction_reason: string
  corrected_by_name: string
  created_at: string
}

const formatLbp = (value: number): string =>
  `${value.toLocaleString('en-US', { maximumFractionDigits: 2 })} LBP`

const formatLbpInput = (value: string): string => {
  const cleaned = value.replace(/,/g, '')

  if (!/^\d*$/.test(cleaned)) return ''

  return cleaned.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

const formatDate = (value: string): string => new Date(value).toLocaleString('en-GB')

function Customers(): React.JSX.Element {
  const [customers, setCustomers] = useState<Customer[]>([])
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null)

  const [receipts, setReceipts] = useState<CustomerReceipt[]>([])
  const [payments, setPayments] = useState<CustomerDebtPayment[]>([])

  const [receiptToView, setReceiptToView] = useState<{
    sale: {
      saleNumber: string
      cashierName: string
      createdAt: string
      totalLbp: number
      originalSubtotalLbp: number
      discountLbp: number
      discountNote: string | null
      exchangeRate: number
    }
    items: ReceiptItem[]
  } | null>(null)

  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [accountLoading, setAccountLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const [showCreateForm, setShowCreateForm] = useState(false)
  const [newName, setNewName] = useState('')
  const [newPhone, setNewPhone] = useState('')

  const [receiptSearch, setReceiptSearch] = useState('')
  const [selectedReceiptId, setSelectedReceiptId] = useState('')

  const [receiptDateFilter, setReceiptDateFilter] = useState<
    'all' | 'today' | 'week' | 'month' | 'specific'
  >('month')

  const [receiptSpecificDate, setReceiptSpecificDate] = useState('')

  const [newNotes, setNewNotes] = useState('')
  const [creating, setCreating] = useState(false)

  const [showPaymentForm, setShowPaymentForm] = useState(false)
  const repaymentFormRef = useRef<HTMLDivElement>(null)
  const [paymentUsd, setPaymentUsd] = useState('')
  const [paymentLbp, setPaymentLbp] = useState('')
  const [paymentNotes, setPaymentNotes] = useState('')
  const [savingPayment, setSavingPayment] = useState(false)

  // Customer repayment correction state
  const [editingPayment, setEditingPayment] = useState<CustomerDebtPayment | null>(null)

  const [editPaymentUsd, setEditPaymentUsd] = useState('')
  const [editPaymentLbp, setEditPaymentLbp] = useState('')
  const [editPaymentNotes, setEditPaymentNotes] = useState('')
  const [editPaymentReason, setEditPaymentReason] = useState('')
  const [savingCorrection, setSavingCorrection] = useState(false)

  // Payment correction history
  const [auditPayment, setAuditPayment] = useState<CustomerDebtPayment | null>(null)

  const [paymentAuditHistory, setPaymentAuditHistory] = useState<CustomerDebtPaymentAudit[]>([])

  const [loadingPaymentAudit, setLoadingPaymentAudit] = useState(false)

  const loadCustomers = async (): Promise<void> => {
    setLoading(true)
    setError('')

    try {
      const result = await window.api.getCustomers('')
      setCustomers(result)
    } catch (err) {
      console.error('Customer loading error:', err)
      setError('Could not load customer accounts.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadCustomers()
  }, [])

  const openCustomer = async (customer: Customer): Promise<void> => {
    setSelectedCustomer(customer)
    setSelectedReceiptId('')
    setReceiptSearch('')
    setAccountLoading(true)
    setError('')
    setMessage('')
    setShowPaymentForm(false)

    try {
      const [details, customerReceipts, customerPayments] = await Promise.all([
        window.api.getCustomerDetails(customer.id),
        window.api.getCustomerReceipts(customer.id),
        window.api.getCustomerPayments(customer.id)
      ])

      setSelectedCustomer(details)
      setReceipts(customerReceipts)
      setPayments(customerPayments)
    } catch (err) {
      console.error('Customer account loading error:', err)
      setError('Could not load the complete customer account.')
    } finally {
      setAccountLoading(false)
    }
  }

  const viewCustomerReceipt = async (receiptId: string): Promise<void> => {
    setError('')

    try {
      const result = await window.api.getSaleDetails(receiptId)

      if (!result) {
        setError('Receipt not found.')
        return
      }

      setReceiptToView(result)
    } catch (error) {
      console.error('Customer receipt loading error:', error)
      setError('Could not retrieve receipt details.')
    }
  }

  const filteredCustomers = useMemo(() => {
    const term = search.trim().toLowerCase()

    if (!term) return customers

    return customers.filter((customer) =>
      `${customer.full_name} ${customer.phone || ''}`.toLowerCase().includes(term)
    )
  }, [customers, search])

  const filteredReceipts = useMemo(() => {
    const term = receiptSearch.trim().toLowerCase()
    const now = new Date()

    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())

    const weekStart = new Date(today)
    const mondayOffset = (today.getDay() + 6) % 7
    weekStart.setDate(weekStart.getDate() - mondayOffset)

    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)

    const getDateKey = (date: Date): string => {
      const year = date.getFullYear()
      const month = String(date.getMonth() + 1).padStart(2, '0')
      const day = String(date.getDate()).padStart(2, '0')
      return `${year}-${month}-${day}`
    }

    return receipts.filter((receipt) => {
      if (term && !receipt.sale_number.toLowerCase().includes(term)) {
        return false
      }

      const receiptDate = new Date(receipt.created_at)

      if (Number.isNaN(receiptDate.getTime())) {
        return false
      }

      const receiptDay = new Date(
        receiptDate.getFullYear(),
        receiptDate.getMonth(),
        receiptDate.getDate()
      )

      switch (receiptDateFilter) {
        case 'today':
          return receiptDay.getTime() === today.getTime()

        case 'week':
          return receiptDay >= weekStart && receiptDay <= today

        case 'month':
          return receiptDay >= monthStart && receiptDay <= today

        case 'specific':
          return !!receiptSpecificDate && getDateKey(receiptDate) === receiptSpecificDate

        default:
          return true
      }
    })
  }, [receipts, receiptSearch, receiptDateFilter, receiptSpecificDate])

  const selectedReceiptPayments = useMemo(() => {
    if (!selectedReceiptId) return payments

    return payments.filter((payment) => payment.sale_id === selectedReceiptId)
  }, [payments, selectedReceiptId])

  const customersWithDebt = customers.filter((customer) => customer.outstanding_debt_lbp > 0).length

  const totalOutstanding = customers.reduce(
    (sum, customer) => sum + customer.outstanding_debt_lbp,
    0
  )

  const handleCreateCustomer = async (): Promise<void> => {
    if (!newName.trim()) {
      setError('Customer name is required.')
      return
    }
    if (newPhone && !/^[0-9]+$/.test(newPhone)) {
      setError('Phone number must contain digits only.')
      return
    }
    setCreating(true)
    setError('')
    setMessage('')

    try {
      const result = await window.api.createCustomer({
        fullName: newName,
        phone: newPhone,
        notes: newNotes
      })

      await loadCustomers()

      setNewName('')
      setNewPhone('')
      setNewNotes('')
      setShowCreateForm(false)
      setMessage(result.message)
    } catch (err) {
      console.error('Customer creation error:', err)

      const rawMessage = err instanceof Error ? err.message : ''

      const cleanMessage = rawMessage.replace(
        /^Error invoking remote method ['"]customers:create['"]:\s*Error:\s*/,
        ''
      )

      setError(cleanMessage || 'Could not register customer.')
    } finally {
      setCreating(false)
    }
  }

  const handleRepayment = async (): Promise<void> => {
    if (!selectedCustomer) return

    const usd = Number(paymentUsd || 0)
    const lbp = Number(paymentLbp || 0)

    if (
      !Number.isFinite(usd) ||
      !Number.isFinite(lbp) ||
      usd < 0 ||
      lbp < 0 ||
      (usd === 0 && lbp === 0)
    ) {
      setError('Enter a valid USD or LBP repayment amount.')
      return
    }

    setSavingPayment(true)
    setError('')
    setMessage('')

    try {
      const result = await window.api.recordCustomerDebtPayment({
        customerId: selectedCustomer.id,
        saleId: selectedReceiptId,
        amountUsd: usd,
        amountLbp: lbp,
        notes: paymentNotes
      })

      if (!result.success) {
        setError(result.message)
        return
      }

      setPaymentUsd('')
      setPaymentLbp('')
      setPaymentNotes('')
      setShowPaymentForm(false)
      setMessage(result.message)

      await loadCustomers()

      const updatedCustomer = await window.api.getCustomerDetails(selectedCustomer.id)

      setSelectedCustomer(updatedCustomer)

      const [updatedReceipts, updatedPayments] = await Promise.all([
        window.api.getCustomerReceipts(selectedCustomer.id),
        window.api.getCustomerPayments(selectedCustomer.id)
      ])

      setReceipts(updatedReceipts)
      setPayments(updatedPayments)
    } catch (err) {
      console.error('Repayment error:', err)
      setError(err instanceof Error ? err.message : 'Could not record repayment.')
    } finally {
      setSavingPayment(false)
    }
  }

  const openEditPayment = (payment: CustomerDebtPayment): void => {
    setEditingPayment(payment)
    setEditPaymentUsd(String(payment.amount_usd))
    setEditPaymentLbp(formatLbpInput(String(payment.amount_lbp)))
    setEditPaymentNotes(payment.notes || '')
    setEditPaymentReason('')
    setError('')
    setMessage('')
  }

  const handleCorrectPayment = async (): Promise<void> => {
    if (!selectedCustomer || !editingPayment) return

    const usd = Number(editPaymentUsd || 0)
    const lbp = Number(editPaymentLbp.replace(/,/g, '') || 0)
    const reason = editPaymentReason.trim()

    if (
      !Number.isFinite(usd) ||
      !Number.isFinite(lbp) ||
      usd < 0 ||
      lbp < 0 ||
      (usd === 0 && lbp === 0)
    ) {
      setError('Enter a valid USD or LBP payment amount.')
      return
    }

    if (reason.length < 5) {
      setError('Enter a correction reason of at least 5 characters.')
      return
    }

    const customerId = selectedCustomer.id

    setSavingCorrection(true)
    setError('')
    setMessage('')

    try {
      const result = await window.api.correctCustomerDebtPayment({
        paymentId: editingPayment.id,
        amountUsd: usd,
        amountLbp: lbp,
        notes: editPaymentNotes,
        reason
      })

      if (!result.success) {
        setError(result.message)
        return
      }

      setEditingPayment(null)
      setEditPaymentReason('')
      setMessage(result.message)

      await loadCustomers()

      const [details, updatedReceipts, updatedPayments] = await Promise.all([
        window.api.getCustomerDetails(customerId),
        window.api.getCustomerReceipts(customerId),
        window.api.getCustomerPayments(customerId)
      ])

      setSelectedCustomer(details)
      setReceipts(updatedReceipts)
      setPayments(updatedPayments)
    } catch (err) {
      console.error('Customer payment correction error:', err)
      setError(err instanceof Error ? err.message : 'Could not correct customer payment.')
    } finally {
      setSavingCorrection(false)
    }
  }

  const openPaymentAudit = async (payment: CustomerDebtPayment): Promise<void> => {
    setAuditPayment(payment)
    setPaymentAuditHistory([])
    setLoadingPaymentAudit(true)
    setError('')

    try {
      const history = await window.api.getCustomerDebtPaymentAudit(payment.id)

      setPaymentAuditHistory(history)
    } catch (err) {
      console.error('Payment audit history error:', err)
      setError('Could not load payment correction history.')
    } finally {
      setLoadingPaymentAudit(false)
    }
  }

  const openRepayment = (receiptId: string): void => {
    setSelectedReceiptId(receiptId)
    setPaymentUsd('')
    setPaymentLbp('')
    setPaymentNotes('')
    setError('')
    setMessage('')
    setShowPaymentForm(true)

    // Scroll to the repayment form every time the button is clicked.
    repaymentFormRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'center'
    })
  }

  useEffect(() => {
    if (showPaymentForm && repaymentFormRef.current) {
      repaymentFormRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'center'
      })
    }
  }, [showPaymentForm])

  const goBack = (): void => {
    setSelectedCustomer(null)
    setSelectedReceiptId('')
    setReceiptSearch('')
    setReceipts([])
    setPayments([])
    setShowPaymentForm(false)
    setError('')
    setMessage('')
  }

  return (
    <div className="customers-page">
      <div className="customers-heading">
        <div>
          <h1>Customer Accounts</h1>
          <p>Manage customer purchases, outstanding debts and repayments.</p>
        </div>

        <button
          className="customers-refresh"
          onClick={() => void loadCustomers()}
          disabled={loading}
        >
          <RefreshCw size={16} />
          Refresh
        </button>
      </div>

      {error && <div className="customers-alert error">{error}</div>}
      {message && <div className="customers-alert success">{message}</div>}

      {!selectedCustomer ? (
        <>
          <div className="customer-summary-grid">
            <div className="customer-summary-card">
              <Users size={22} />
              <span>Total Customers</span>
              <strong>{customers.length.toLocaleString('en-US')}</strong>
            </div>

            <div className="customer-summary-card">
              <CreditCard size={22} />
              <span>Customers With Debt</span>
              <strong>{customersWithDebt.toLocaleString('en-US')}</strong>
            </div>

            <div className="customer-summary-card debt">
              <Wallet size={22} />
              <span>Total Outstanding Debt</span>
              <strong>{formatLbp(totalOutstanding)}</strong>
            </div>
          </div>

          <div className="customers-toolbar">
            <div className="customers-search">
              <Search size={18} />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search by customer name or phone..."
              />
            </div>

            <button
              className="customers-primary-button"
              onClick={() => {
                setShowCreateForm(!showCreateForm)
                setError('')
                setMessage('')
              }}
            >
              {showCreateForm ? <X size={17} /> : <Plus size={17} />}
              {showCreateForm ? 'Cancel' : 'Add Customer'}
            </button>
          </div>

          {showCreateForm && (
            <div className="customer-form-card">
              <h2>Register New Customer</h2>

              <label>Full Name *</label>
              <input
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                placeholder="Customer full name"
                maxLength={150}
              />

              <label>Phone Number</label>
              <input
                type="tel"
                inputMode="numeric"
                pattern="[0-9]*"
                value={newPhone}
                onChange={(event) => setNewPhone(event.target.value.replace(/[^0-9]/g, ''))}
                placeholder="Phone number (digits only)"
                maxLength={40}
              />

              <label>Notes</label>
              <textarea
                value={newNotes}
                onChange={(event) => setNewNotes(event.target.value)}
                placeholder="Optional customer notes"
              />

              <button
                className="customers-primary-button"
                onClick={() => void handleCreateCustomer()}
                disabled={creating}
              >
                {creating ? 'Saving...' : 'Save Customer'}
              </button>
            </div>
          )}

          <div className="customers-table-card">
            <div className="customers-table-heading">
              <h2>Customer Directory</h2>
              <span>{filteredCustomers.length} customers</span>
            </div>

            {loading ? (
              <div className="customers-empty">Loading customers...</div>
            ) : filteredCustomers.length === 0 ? (
              <div className="customers-empty">
                No customers found. Register your first customer.
              </div>
            ) : (
              <div className="customers-table-scroll customers-directory-scroll">
                {' '}
                <table className="customers-table">
                  <thead>
                    <tr>
                      <th>Customer</th>
                      <th>Phone</th>
                      <th>Total Purchases</th>
                      <th>Paid</th>
                      <th>Outstanding Debt</th>
                      <th>Account</th>
                    </tr>
                  </thead>

                  <tbody>
                    {filteredCustomers.map((customer) => (
                      <tr key={customer.id}>
                        <td>
                          <strong>{customer.full_name}</strong>
                        </td>
                        <td>{customer.phone || '—'}</td>
                        <td>{formatLbp(customer.total_purchases_lbp)}</td>
                        <td>{formatLbp(customer.total_paid_lbp)}</td>
                        <td className={customer.outstanding_debt_lbp > 0 ? 'debt-text' : ''}>
                          {formatLbp(customer.outstanding_debt_lbp)}
                        </td>
                        <td>
                          <button
                            className="customer-view-button"
                            onClick={() => void openCustomer(customer)}
                          >
                            View Account
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          <button className="customer-back-button" onClick={goBack}>
            <ArrowLeft size={17} />
            Back to Customers
          </button>

          <div className="customer-profile-card">
            <div className="customer-profile-icon">
              <UserRound size={28} />
            </div>

            <div className="customer-profile-info">
              <h2>{selectedCustomer.full_name}</h2>
              <p>
                <Phone size={14} />
                {selectedCustomer.phone || 'No phone number'}
              </p>
              {selectedCustomer.notes && <small>{selectedCustomer.notes}</small>}
            </div>
          </div>

          <div className="customer-summary-grid">
            <div className="customer-summary-card">
              <Receipt size={22} />
              <span>Total Purchases</span>
              <strong>{formatLbp(selectedCustomer.total_purchases_lbp)}</strong>
            </div>

            <div className="customer-summary-card">
              <Wallet size={22} />
              <span>Total Paid</span>
              <strong>{formatLbp(selectedCustomer.total_paid_lbp)}</strong>
            </div>

            <div className="customer-summary-card debt">
              <CreditCard size={22} />
              <span>Outstanding Debt</span>
              <strong>{formatLbp(selectedCustomer.outstanding_debt_lbp)}</strong>
            </div>
          </div>

          {showPaymentForm && (
            <div ref={repaymentFormRef} className="customer-form-card repayment-form">
              {' '}
              <div className="customer-form-heading">
                <h2>Receive Customer Payment</h2>
                <button onClick={() => setShowPaymentForm(false)} disabled={savingPayment}>
                  <X size={18} />
                </button>
              </div>
              <p>
                Receipt #{receipts.find((receipt) => receipt.id === selectedReceiptId)?.sale_number}
              </p>
              <label>Received USD</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={paymentUsd}
                onChange={(event) => setPaymentUsd(event.target.value)}
                placeholder="0.00"
              />
              <label>Received LBP</label>
              <input
                type="text"
                inputMode="numeric"
                value={formatLbpInput(paymentLbp)}
                onChange={(event) => {
                  const value = event.target.value.replace(/,/g, '').replace(/\D/g, '')
                  setPaymentLbp(value)
                }}
                placeholder="0"
              />
              <label>Notes</label>
              <textarea
                value={paymentNotes}
                onChange={(event) => setPaymentNotes(event.target.value)}
                placeholder="Optional repayment note"
              />
              <p className="customer-payment-hint">
                The combined payment value will be calculated using the exchange rate saved in the
                open Cash Drawer.
              </p>
              <button
                className="customers-primary-button"
                onClick={() => void handleRepayment()}
                disabled={savingPayment}
              >
                {savingPayment ? 'Recording Payment...' : 'Record Repayment'}
              </button>
            </div>
          )}

          <div className="customers-table-card">
            <div className="customers-table-heading customer-receipts-heading">
              <h2>Purchase Receipts</h2>

              <div className="customer-receipt-toolbar-controls">
                <input
                  type="search"
                  className="customer-receipt-search"
                  value={receiptSearch}
                  onChange={(event) => setReceiptSearch(event.target.value)}
                  placeholder="Search receipt number..."
                />

                <div className="customer-receipt-filters">
                  <select
                    value={receiptDateFilter}
                    onChange={(event) =>
                      setReceiptDateFilter(
                        event.target.value as 'all' | 'today' | 'week' | 'month' | 'specific'
                      )
                    }
                  >
                    <option value="all">All Dates</option>
                    <option value="today">Today</option>
                    <option value="week">This Week</option>
                    <option value="month">This Month</option>
                    <option value="specific">Specific Date</option>
                  </select>

                  {receiptDateFilter === 'specific' && (
                    <input
                      type="date"
                      value={receiptSpecificDate}
                      onChange={(event) => setReceiptSpecificDate(event.target.value)}
                    />
                  )}
                </div>
              </div>

              <span>
                {filteredReceipts.length} / {receipts.length} receipts
              </span>
            </div>
            {accountLoading ? (
              <div className="customers-empty">Loading account...</div>
            ) : receipts.length === 0 ? (
              <div className="customers-empty">No receipts found for this customer.</div>
            ) : (
              <div className="customers-table-scroll customer-receipts-scroll">
                {' '}
                <table className="customers-table customer-receipts-table">
                  {' '}
                  <thead>
                    <tr>
                      <th>Receipt</th>
                      <th>Date</th>
                      <th>Total</th>
                      <th>Paid</th>
                      <th>Remaining</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredReceipts.map((receipt) => (
                      <tr
                        key={receipt.id}
                        className={
                          selectedReceiptId === receipt.id ? 'customer-selected-receipt' : ''
                        }
                        onClick={() => setSelectedReceiptId(receipt.id)}
                      >
                        {' '}
                        <td>#{receipt.sale_number}</td>
                        <td>{formatDate(receipt.created_at)}</td>
                        <td>{formatLbp(receipt.total_lbp)}</td>
                        <td>{formatLbp(receipt.total_paid_lbp)}</td>
                        <td className={receipt.remaining_debt_lbp > 0 ? 'debt-text' : ''}>
                          {formatLbp(receipt.remaining_debt_lbp)}
                        </td>
                        <td>
                          <span className={`customer-status ${receipt.payment_status}`}>
                            {receipt.payment_status.replace('_', ' ')}
                          </span>
                        </td>
                        <td>
                          <div className="customer-receipt-actions">
                            <button
                              className="customer-view-button"
                              onClick={() => void viewCustomerReceipt(receipt.id)}
                            >
                              View Receipt
                            </button>

                            {receipt.remaining_debt_lbp > 0 && (
                              <button
                                className="customers-primary-button"
                                onClick={() => openRepayment(receipt.id)}
                              >
                                Receive Payment
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {editingPayment && (
            <div className="customer-form-card repayment-form">
              <div className="customer-form-heading">
                <h2>Edit Customer Repayment</h2>
                <button onClick={() => setEditingPayment(null)} disabled={savingCorrection}>
                  <X size={18} />
                </button>
              </div>

              <p>Receipt #{editingPayment.sale_number}</p>

              <label>Original USD</label>
              <input value={`$${editingPayment.amount_usd.toFixed(2)}`} disabled />

              <label>Original LBP</label>
              <input value={formatLbp(editingPayment.amount_lbp)} disabled />

              <label>Correct USD Amount</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={editPaymentUsd}
                onChange={(event) => setEditPaymentUsd(event.target.value)}
              />

              <label>Correct LBP Amount</label>
              <input
                type="text"
                inputMode="decimal"
                value={editPaymentLbp}
                onChange={(event) => setEditPaymentLbp(formatLbpInput(event.target.value))}
              />

              <label>Notes</label>
              <textarea
                value={editPaymentNotes}
                onChange={(event) => setEditPaymentNotes(event.target.value)}
              />

              <label>Correction Reason (Required)</label>
              <textarea
                value={editPaymentReason}
                onChange={(event) => setEditPaymentReason(event.target.value)}
                placeholder="Explain why this payment is being corrected..."
              />

              <p className="customer-payment-hint">
                The original exchange rate and payment date will be preserved.
              </p>

              <button
                className="customers-primary-button"
                onClick={() => void handleCorrectPayment()}
                disabled={savingCorrection}
              >
                {savingCorrection ? 'Saving Correction...' : 'Save Correction'}
              </button>
            </div>
          )}

          <div className="customers-table-card">
            <div className="customers-table-heading">
              <h2>Credit Payment History</h2>
              <span>
                {selectedReceiptId
                  ? `Receipt #${receipts.find((r) => r.id === selectedReceiptId)?.sale_number} · ${selectedReceiptPayments.length} payments`
                  : `${payments.length} payments`}
              </span>
            </div>

            {payments.length === 0 ? (
              <div className="customers-empty">No credit payments recorded yet.</div>
            ) : (
              <div className="customers-table-scroll customer-payments-scroll">
                {' '}
                <table className="customers-table customer-payment-history-table">
                  {' '}
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Receipt</th>
                      <th>Type</th>
                      <th>USD</th>
                      <th>LBP</th>
                      <th>Exchange Rate</th>
                      <th>LBP Equivalent</th>
                      <th>Received By</th>
                      <th>Notes</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedReceiptPayments.map((payment) => (
                      <tr key={payment.id}>
                        <td>{formatDate(payment.created_at)}</td>
                        <td>#{payment.sale_number}</td>
                        <td>{payment.payment_type}</td>
                        <td>${payment.amount_usd.toFixed(2)}</td>
                        <td>{formatLbp(payment.amount_lbp)}</td>
                        <td>{payment.exchange_rate_lbp_per_usd.toLocaleString('en-US')}</td>
                        <td>{formatLbp(payment.total_lbp_equivalent)}</td>
                        <td>{payment.cashier_name}</td>
                        <td className="customer-payment-note">{payment.notes?.trim() || '—'}</td>
                        <td>
                          {['initial', 'repayment'].includes(payment.payment_type) && (
                            <div className="customer-receipt-actions">
                              <button
                                className="customers-primary-button"
                                onClick={() => openEditPayment(payment)}
                                disabled={savingCorrection}
                              >
                                Edit Payment
                              </button>

                              <button
                                className="customer-view-button"
                                onClick={() => void openPaymentAudit(payment)}
                              >
                                View History
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {auditPayment && (
            <div className="customers-table-card">
              <div className="customers-table-heading">
                <h2>Payment Correction History</h2>

                <button
                  className="customer-view-button"
                  onClick={() => {
                    setAuditPayment(null)
                    setPaymentAuditHistory([])
                  }}
                >
                  <X size={16} /> Close
                </button>
              </div>

              <p>Receipt #{auditPayment.sale_number}</p>

              {loadingPaymentAudit ? (
                <div className="customers-empty">Loading correction history...</div>
              ) : paymentAuditHistory.length === 0 ? (
                <div className="customers-empty">
                  No corrections have been recorded for this payment.
                </div>
              ) : (
                <div className="customers-table-scroll">
                  <table className="customers-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Original USD</th>
                        <th>Original LBP</th>
                        <th>Corrected USD</th>
                        <th>Corrected LBP</th>
                        <th>Reason</th>
                        <th>Corrected By</th>
                      </tr>
                    </thead>

                    <tbody>
                      {paymentAuditHistory.map((audit) => (
                        <tr key={audit.id}>
                          <td>{formatDate(audit.created_at)}</td>
                          <td>${audit.original_amount_usd.toFixed(2)}</td>
                          <td>{formatLbp(audit.original_amount_lbp)}</td>
                          <td>${audit.corrected_amount_usd.toFixed(2)}</td>
                          <td>{formatLbp(audit.corrected_amount_lbp)}</td>
                          <td>{audit.correction_reason}</td>
                          <td>{audit.corrected_by_name}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {receiptToView && (
        <ReceiptPreview
          saleNumber={receiptToView.sale.saleNumber}
          cashierName={receiptToView.sale.cashierName}
          date={receiptToView.sale.createdAt}
          items={receiptToView.items}
          totalLbp={receiptToView.sale.totalLbp}
          originalSubtotalLbp={receiptToView.sale.originalSubtotalLbp}
          discountLbp={receiptToView.sale.discountLbp}
          discountNote={receiptToView.sale.discountNote}
          exchangeRate={receiptToView.sale.exchangeRate}
          autoPrint={false}
          onClose={() => setReceiptToView(null)}
        />
      )}
    </div>
  )
}

export default Customers
