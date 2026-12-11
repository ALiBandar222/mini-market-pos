# 04 - Business Logic and Financial Management

## 1. Overview

The financial system manages sales revenue, payment collection, customer credit, cash drawer balances, expenses, receipt corrections and profitability reporting.

The application supports two currencies:
- USD
- LBP

Financial calculations use the exchange rate saved with the relevant cash drawer session or expense record, depending on the operation.

Main source files:

- src/main/sales.ts
- src/main/reports.ts
- src/main/customers.ts
- src/main/cashDrawer.ts
- src/main/expenses.ts

## 2. Currency and Exchange Rate Management

The application uses LBP as the primary currency for sales totals and financial reporting.

The exchange rate represents:

1 USD = X LBP

Money calculations are rounded to two decimal places.

The application saves the exchange rate when a cash drawer session is opened.

This rate is subsequently used for:
- Cash sales.
- Initial credit payments.
- Customer debt repayments.
- Drawer balance calculations.
- Drawer reconciliation.
- Drawer-funded USD expenses.

Saving the rate with the drawer session preserves the historical conversion basis even if the store exchange rate changes later.

External USD expenses use the current exchange rate configured in Store Settings.

## 3. Sales and Checkout

Source: src/main/sales.ts

The checkout system supports:

- Ordinary cash sales.
- Customer credit sales.
- USD payments.
- LBP payments.
- Mixed USD and LBP payments.
- Receipt discounts.
- Product sales.
- Virtual offer sales.

Every completed sale is processed inside a PostgreSQL transaction.

### 3.1 Payment Validation

The application validates:
- Payment amounts must be finite and non-negative.
- USD payments cannot contain an LBP payment amount.
- LBP payments cannot contain a USD payment amount.
- Mixed payments require the appropriate currency amounts.
- Cash sales must be fully paid.
- Credit sales cannot receive more than the receipt total.

Credit sales require an active customer account.

Zero-payment and partial-payment credit sales are supported.

### 3.2 Sale Calculation

The original subtotal is calculated from the individual sale lines.

The discount is deducted to obtain the final receipt total.

Formula:

Final Total = Original Subtotal - Discount

A 100% discount requires a reason.

### 3.3 Currency Conversion

The combined received value is calculated as:

Received LBP Equivalent = LBP Received + (USD Received x Exchange Rate)

For ordinary cash sales:

Change = Received LBP Equivalent - Final Receipt Total

The current implementation returns change in LBP.

Before returning change, the application verifies that the shared drawer has sufficient combined cash value.

### 3.4 Payment Status

The payment status is determined from the received amount and remaining balance.

| Condition | Payment Status |
|---|---|
| Fully paid | paid |
| Some payment received, balance remaining | partially_paid |
| No payment received | unpaid |

A credit sale cannot be overpaid through the credit workflow.

## 4. Customer Credit Management

Source: src/main/customers.ts and src/main/sales.ts

Customer credit management links receipts to customer accounts.

The system supports:
- Completely unpaid credit receipts.
- Partially paid credit receipts.
- Initial payments at checkout.
- Subsequent repayments.
- Mixed-currency repayments.
- Outstanding debt tracking.
- Payment history.
- Administrative payment corrections.

### 4.1 Initial Credit Payment

When a credit sale receives an initial payment, the application creates a record in customer_debt_payments.

The payment stores:
- Customer ID.
- Sale ID.
- Drawer ID.
- User ID.
- Payment type.
- USD amount.
- LBP amount.
- Saved exchange rate.
- LBP-equivalent value.
- Notes.

A completely unpaid receipt does not create a zero-value payment record.

### 4.2 Customer Repayments

Subsequent repayments are recorded separately from the original receipt payment.

The repayment function:
1. Validates the user and payment amounts.
2. Locks the receipt.
3. Verifies that the receipt belongs to the selected customer.
4. Checks that the receipt has outstanding debt.
5. Locks the currently open drawer.
6. Uses the drawer's saved exchange rate.
7. Calculates the previous payments.
8. Rejects payments exceeding the outstanding balance.
9. Records the repayment.
10. Records the corresponding USD and/or LBP cash movements.
11. Updates the receipt payment status.
12. Commits the transaction.

Formula:

Payment Equivalent = LBP Payment + (USD Payment x Saved Drawer Rate)

Remaining Debt = Previous Debt - New Payment Equivalent

Repayments are stored with payment_type = 'repayment'.

Each repayment is linked to its corresponding cash movements through customer_debt_payment_id.

This preserves the distinction between initial receipt payments and subsequent debt collections.

### 4.3 Customer Financial Balances

The customer management module calculates:

Total Purchases:
Sum of reportable customer receipt totals.

Total Paid:
- Fully paid receipts contribute their receipt totals.
- Unpaid and partially paid receipts contribute their recorded customer debt payments.

Outstanding Debt:

Outstanding Debt = Receipt Total - Recorded Customer Debt Payments

The outstanding balance cannot become negative.

Voided and refunded receipts are excluded from these customer balance calculations.

## 5. Customer Payment Corrections

Source: src/main/sales.ts

Payment corrections are restricted to an active Admin.

The correction process:
- Locks the original payment and receipt.
- Verifies the original drawer session.
- Validates the original cash movements.
- Preserves the original exchange rate.
- Recalculates the corrected payment equivalent.
- Prevents payments exceeding the remaining debt.
- Saves original and corrected values in customer_debt_payment_audit.
- Updates the original payment record.
- Updates, inserts or removes linked currency movements.
- Recalculates outstanding debt and receipt payment status.

The current implementation does not support correcting payments belonging to closed drawer sessions.

This restriction protects historical drawer reconciliation.

## 6. Cash Drawer Management

Source: src/main/cashDrawer.ts

The application uses a shared cash drawer.

The drawer supports:
- Opening cash in USD and LBP.
- Incoming cash movements.
- Outgoing cash movements.
- Sales collections.
- Customer debt repayments.
- Customer change.
- Expense payments.
- Drawer closing and reconciliation.

Only an active Admin can open or close the drawer or record manual cash movements.

### 6.1 Opening the Drawer

The opening process:
1. Verifies the Admin account.
2. Checks that another drawer is not already open.
3. Retrieves the exchange rate from Store Settings.
4. Validates the rate.
5. Records opening USD and LBP balances.
6. Saves the exchange rate with the session.

The database also enforces the single-open-drawer rule.

### 6.2 Expected Drawer Balances

Expected USD:

Opening USD + USD IN - USD OUT

Expected LBP:

Opening LBP + LBP IN - LBP OUT

Combined Expected Balance:

(Expected USD x Saved Exchange Rate) + Expected LBP

The combined balance is used when validating operations that require sufficient drawer funds.

### 6.3 Manual Cash Movements

The Admin can record:
- Cash In.
- Cash Out.

Each movement records:
- Drawer.
- User.
- Currency.
- Amount.
- Direction.
- Reason.
- Timestamp.

Withdrawals are rejected when their combined LBP-equivalent value exceeds the expected available drawer balance.

### 6.4 Closing and Reconciliation

When closing the drawer, the Admin enters the physically counted USD and LBP amounts.

The application calculates:

Expected Total LBP = (Expected USD x Exchange Rate) + Expected LBP

Actual Total LBP = (Actual USD x Exchange Rate) + Actual LBP

Difference = Actual Total LBP - Expected Total LBP

It also preserves the separate USD and LBP differences.

The closing record stores:
- Actual USD.
- Actual LBP.
- Closing Admin.
- Closing timestamp.

The system does not automatically create a cash adjustment to eliminate a difference.

### 6.5 Drawer History

Drawer history includes:
- Opening balances.
- Expected balances.
- Actual closing balances.
- Differences.
- Exchange rate.
- Opening and closing timestamps.
- Responsible Admin accounts.

Drawer sessions are retained for historical reporting.

## 7. Receipt Corrections

Source: src/main/sales.ts

An active Admin can correct eligible receipts.

The correction process preserves:
- Original receipt information.
- Original payment records.
- Original customer debt payments.
- Original FIFO allocations.
- Previous offer corrections.
- Original offer snapshots.

The corrected receipt is recorded through an administrative audit entry.

### 7.1 Financial Settlement

For ordinary cash receipts, a correction difference is settled through the shared cash drawer.

If the corrected total increases:
- The additional amount is recorded as cash IN.

If the corrected total decreases:
- The difference is returned as cash OUT.

For customer credit receipts, corrections adjust the outstanding debt rather than creating an ordinary cash refund.

The corrected credit total cannot be lower than the total amount already paid.

The existing receipt discount is preserved.

### 7.2 Inventory Preservation

Receipt corrections also adjust the associated FIFO allocations.

When quantities decrease, removed quantities are restored to their original batches.

When quantities increase, additional stock is allocated using FIFO.

Offer component corrections preserve the original offer snapshots and record subsequent changes separately.

The application verifies FIFO consistency before committing the correction.

## 8. Receipt Voiding

Source: src/main/sales.ts

Only an active Admin can void an eligible receipt.

Voiding is processed inside a database transaction.

The operation:
1. Verifies the Admin.
2. Locks the receipt.
3. Rejects already voided or refunded receipts.
4. Retrieves original payment information.
5. Identifies original cash movements and correction settlements.
6. Checks whether cash reversals can be supported by the open drawer.
7. Retrieves the original FIFO allocations.
8. Restores the exact consumed FIFO batches.
9. Updates product stock quantities.
10. Records reversal cash movements when applicable.
11. Changes the receipt status to voided.
12. Saves the original receipt and payment information in the audit log.

Completely unpaid credit receipts do not require a cash reversal because no cash was collected.

Partially paid credit receipts require their original cash movement history to be identifiable before they can safely be voided.

The operation verifies that product stock matches the sum of remaining FIFO batch quantities.

If an essential validation fails, the transaction is rolled back.

## 9. Financial Reporting

Source: src/main/reports.ts

The financial reporting module separates sales recognition from cash collection.

### 9.1 Reportable Sales

The following receipt statuses are recognized as revenue:

- paid
- partially_paid
- unpaid

The following statuses are excluded:

- refunded
- voided

Therefore, a credit sale contributes to revenue even when the customer has not paid the entire balance.

### 9.2 Payment Reporting

Original payment information combines:
- Ordinary checkout payments.
- Initial credit payments.

Subsequent customer repayments are separately classified in cash movement reporting.

The system distinguishes:
- Initial credit payments.
- Customer debt repayments.
- Ordinary sale payments.
- Customer change.
- Manual cash inflows and outflows.
- Correction settlements.
- Void reversals.

This prevents customer debt collection from being confused with the original receipt's revenue.

### 9.3 Daily Sales and Gross Profit

The daily sales report calculates:

Gross Profit = Reportable Revenue - Cost of Goods Sold

Daily transaction counts distinguish paid, partially paid, unpaid and voided transactions.

Daily COGS is calculated using the historical FIFO cost information.

If required cost information is missing, gross profit is returned as unavailable.

## 10. Cost of Goods Sold (COGS)

The Profit & Loss report uses historical FIFO allocations rather than relying solely on current product purchase prices.

For ordinary products:

COGS = Sum of (Allocated Quantity x Historical Unit Cost)

The report checks:
- Allocated quantities.
- Historical unit costs.
- Missing cost values.
- Allocation consistency.

If allocation quantities do not match the sold quantity, the cost is considered incomplete.

### 10.1 Virtual Offer Costs

Virtual offer COGS is calculated using:
- Original offer component snapshots.
- Original FIFO component allocations.
- Subsequent offer correction allocations.
- Historical unit costs.

Signed correction quantities are incorporated into the original costs.

Positive correction quantities represent restored stock.

Negative correction quantities represent additional stock consumption.

The system verifies that the final allocation quantities match the corrected offer quantities.

Missing or inconsistent costs make the corresponding offer COGS unavailable.

## 11. Profit and Loss Reporting

The application calculates:

### 11.1 Revenue

Revenue is the sum of reportable receipt totals.

### 11.2 Gross Profit

Gross Profit = Revenue - COGS

Gross profit is unavailable when one or more required sale item costs are missing.

### 11.3 Gross Margin

Gross Margin % = (Gross Profit / Revenue) x 100

The margin is unavailable when gross profit is unavailable or revenue is zero.

### 11.4 Operating Expenses

Expenses are separated into:
- LBP expenses.
- USD expenses.
- USD expenses converted to LBP.

Only expenses that are not voided are included.

USD expense conversion uses the exchange rate stored with the individual expense.

### 11.5 Net Profit

Total Operating Expenses LBP = LBP Expenses + Converted USD Expenses

Net Profit = Gross Profit - Total Operating Expenses

The application also provides net profit before USD expenses.

If inventory costs are incomplete, net profit is unavailable.

If any included USD expense is missing its historical exchange rate, final net profit is unavailable.

The report also provides:
- Monthly profitability.
- Product profitability.
- Cost coverage percentage.
- Missing cost item counts.
- Missing USD exchange rate counts.

## 12. Expense Management

Source: src/main/expenses.ts

Expenses support:
- USD and LBP.
- Drawer-funded expenses.
- Externally paid expenses.
- Expense categories.
- Descriptions.
- Dates.
- Notes.
- Administrative corrections.
- Voiding.

Only an active Admin can create, update or void expenses.

### 12.1 Drawer-Funded Expenses

When an expense is paid from the drawer:
1. An open drawer is required.
2. The drawer is locked.
3. Its original exchange rate is retrieved.
4. The expense is converted to LBP when necessary.
5. Available combined drawer value is checked.
6. The expense is recorded.
7. A cash_out movement is recorded.
8. The expense is linked to that cash movement.

### 12.2 External Expenses

External expenses do not create cash drawer movements.

For external USD expenses, the current Store Settings exchange rate is saved with the expense.

### 12.3 Expense Corrections

When an existing drawer-funded expense is updated, the application records a cash_in reversal for the original amount before recording the corrected expense.

The original drawer must still be open.

The corrected drawer payment is recorded in the currently open drawer.

When an existing USD expense remains in USD, its original historical exchange rate is preserved.

When changing an LBP expense to USD, the current Store Settings rate is captured.

Every expense update creates an expense_audit_logs record containing old and new values.

### 12.4 Expense Voiding

Voiding an expense:
- Requires an active Admin.
- Marks the expense as voided.
- Records the Admin and timestamp.
- Saves the reason.
- Creates an audit record.

Drawer-funded expenses require their original drawer session to remain open so the cash movement can be reversed.

External expenses do not require a cash drawer reversal.

Voided expenses are excluded from Profit & Loss calculations.

## 13. Financial Transaction Integrity

Financial operations use PostgreSQL transactions.

The implementation uses:
- BEGIN
- COMMIT
- ROLLBACK

This ensures that related database changes either complete together or are rolled back when an operation fails.

Examples include:
- Receipt creation.
- Initial credit payment recording.
- Customer repayments.
- Payment corrections.
- Receipt corrections.
- Receipt voiding.
- Drawer opening and closing.
- Expense creation and correction.
- Expense voiding.

The system uses row-level locks when processing sensitive operations to reduce conflicts caused by simultaneous transactions.

## 14. Important Business Rules

1. Credit sales require an active customer account.
2. Cash sales must be fully paid.
3. Credit sales cannot be overpaid.
4. Customer repayments cannot exceed outstanding debt.
5. The exchange rate saved with the relevant drawer is used for drawer-based transactions.
6. Actual cash movements are tracked separately from sales revenue.
7. Initial credit payments and subsequent repayments are separately identifiable.
8. Voided receipts are excluded from reportable revenue.
9. FIFO costs are based on historical batch allocations.
10. Financial corrections preserve audit history.
11. Expenses funded by the drawer must have corresponding cash movements.
12. Missing historical costs or exchange rates prevent the application from presenting an incomplete net profit as a complete result.

## 15. Verification and Known Limitations

The documented implementation has been inspected in:

- sales.ts
- reports.ts
- customers.ts
- cashDrawer.ts
- expenses.ts

Previous functional testing also covered customer repayments, mixed-currency payments, receipt void reversals and inventory restoration.

However, source inspection does not independently establish that every financial scenario has passed production testing.

Known implementation limitations include:

- Customer debt payment corrections do not support closed drawer sessions.
- Drawer-funded expense corrections and voids require the original drawer to remain open.
- The inspected code does not provide a workflow for correcting payments belonging to closed drawer sessions.
- Profitability cannot be fully calculated when required historical costs are missing.
- Final net profit cannot be calculated when an included USD expense lacks its saved exchange rate.

Further production verification is required before deployment.
