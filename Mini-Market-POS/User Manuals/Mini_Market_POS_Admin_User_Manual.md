# Mini-Market POS --- Administrator User Manual

**Version 1.0 · December 2026**

This manual explains how an administrator uses the Mini-Market POS
system to manage products, inventory, offers, customers, cashiers, cash
operations, expenses, reports, settings and database backups.

## Contents

1.  Login and Dashboard
2.  Products Management
3.  Categories Management
4.  Inventory Management
5.  Virtual Offers
6.  Cashier Management
7.  Customer Accounts
8.  Cashier Performance
9.  Cash Drawer
10. Sales History
11. Expenses
12. Financial Reports
13. Settings and Backup & Recovery
14. Historical Data Cleanup

## 1. Login and Dashboard

### Administrator login

1.  Open Mini-Market POS.
2.  Select **Admin** as the account type.
3.  Enter the administrator username and password.
4.  Use **Show** if you need to check the password being entered.
5.  Select **Sign In**.

Only authorized personnel should use an administrator account.

### Dashboard

The Dashboard provides a quick overview of store activity: - **Today's
Sales:** daily sales amount displayed in USD. - **Today's Total Sales
(LBP):** daily sales total in Lebanese Pounds. - **Transactions:**
number of sales transactions. - **Products:** total number of
products. - **Recent Sales:** recent receipt numbers, cashier names,
dates, totals and payment statuses. - **Inventory Overview:** active
products, low-stock products and out-of-stock products.

Use **Refresh** to reload the dashboard. The sidebar provides access to
Products, Categories, Inventory, Cashiers, Customer Accounts, Cashier
Performance, Cash Drawer, Sales History, Reports, Expenses and Settings.
Select **Log Out** when finished.

## 2. Products Management

Open **Products** from the sidebar. The page contains the Products and
Offers sections.

### Product list

The product list provides: - **Add Product** to register a new
product. - A list selector, including recent active products. - Search
by product name, barcode or category. - **Refresh** to reload the list.

The product table displays Product, Code/Barcode, Category, Purchase
Price, Selling Price, Stock, Status and Actions. The row actions
include: - **Edit** (pencil): open product details and pricing. -
**Price & Stock History** (history icon): inspect purchase batches and
selling-price history. - **Activate/Deactivate** (power icon): change
whether the product can be used.

### Add product

Select **Add Product** and complete the required fields.

**Product details** - Product Name --- required. - Barcode ---
optional. - Category --- required. - Unit Type --- select the
appropriate unit, such as Piece or kg. - Minimum Stock Alert ---
required.

**Initial purchase** When **Add purchased stock** is selected, enter: -
Initial stock quantity. - Supplier line total before TVA. - Supplier
currency (USD or LBP). - TVA percentage.

The form calculates the purchase cost per unit. Supplier name, invoice
number and purchase notes can be entered in the optional
supplier/invoice section.

**Stock expiry information** Enter an Expiry date and an Alert date when
applicable. Leave both empty if the batch has no known expiry date. The
dates are saved with the new FIFO batch.

**Final unit prices** Enter or confirm: - Purchase price (LBP per
unit). - Selling price (LBP per unit).

The selling-price calculator provides a suggested price based on the
selected profit method and markup. The Admin may manually change the
final purchase or selling price. The form displays USD equivalents using
the configured exchange rate.

Select **Add Product & Purchase** to save the product and its initial
purchase. Use **Cancel** to close without submitting.

### Edit product

The Edit Product form allows the Admin to change product details such as
name, barcode, category, unit type and minimum stock alert. It displays
the stock quantity when the form was opened and explains that stock
changes are recorded separately.

The pricing section displays the next FIFO purchase cost and allows the
Admin to edit the product selling price. The form also provides controls
to record a new Supplier Purchase or Manual Stock Addition. Select
**Save Changes** to save product details and pricing.

### Product deactivation --- important rule

Deactivating a product freezes that product throughout the POS. While
deactivated, it cannot be sold, edited or used in operational workflows.
It remains frozen until an Admin reactivates it. Reactivate the product
before attempting to use or modify it again.

### Purchase cost and selling price rules

-   **Purchase cost is batch-specific.** Each FIFO batch retains its own
    approved purchase cost.
-   **Selling price is product-level.** One selling price is shared
    across all FIFO batches belonging to the same product.
-   Changing a product's selling price applies to that product across
    its existing batches.
-   Changing a product's selling price does not rewrite the historical
    purchase cost of existing batches.
-   Selling-price changes are recorded in Selling Price History.

### Record a new supplier purchase

From the product edit form, select **Supplier Purchase**. Enter the
supplier line total before TVA, supplier currency, purchased quantity
and TVA percentage. Review the calculated purchase cost per unit and
enter the approved purchase cost. The profit calculator can suggest a
selling-price reference, but the screen states that the actual selling
price remains controlled by the product's final selling-price field.

Supplier name, invoice number and purchase notes are optional. Record
expiry and alert dates where applicable. Save the supplier purchase to
create a new FIFO batch without changing the purchase cost of previous
batches.

### Manual stock addition

Select **Manual Stock Addition**. Enter: - Quantity to add. - Purchase
cost per unit (LBP). - Profit method and markup for the reference
calculator.

Review the suggested selling-price reference. The actual selling price
remains controlled by the product-level Final Unit Prices section.
Select **Save Manual Stock & Create FIFO Batch**.

### Price & Stock History

Open the product's history action to view: - Next FIFO Purchase Cost and
its batch. - Current selling price. - Initial purchase date. - Current
stock.

The **Purchase & FIFO** section provides: - Active Batches and All
Batches views. - Search by batch ID, supplier or invoice. - From and To
date filters. - Batch information such as date, batch ID, type,
supplier, invoice, expiry date, alert date, unit cost, original
quantity, sold quantity, manual removal and remaining quantity. -
**Manage** and **Activity** actions for each batch.

The **Selling Price History** section displays Date & Time, Change Type,
Previous Selling Price, New Selling Price and Admin.

### Manage FIFO Batch

Selecting **Manage** opens the Manage FIFO Batch window. It contains
Supplier Returns and Batch Details.

**Supplier Returns** - Review the original supplier and invoice
information. - Select the option to return all remaining stock, or enter
a partial Return Quantity. - Enter a reason for the return. - Select
**Record Supplier Return**. - Previous returns may provide a **Correct
Return** action.

**Batch Details**

The Batch Details tab contains three expandable sections:

1.  **Expiry Information**
    -   Correct the Expiry date and Alert date.
    -   Enter the required reason for correction.
    -   Select **Save Expiry Correction**.
    -   The screen states that expiry corrections do not affect stock
        quantities or purchase costs.
2.  **Add Stock to This Batch**
    -   Enter the quantity to add.
    -   Review the resulting remaining quantity.
    -   Enter the required reason.
    -   Select **Add Stock**.
    -   The screen states that this adds stock to the existing batch
        without creating another FIFO batch or changing the original
        purchase information.
3.  **Correct Batch Details**
    -   Correct Purchase cost (LBP).
    -   Correct Current Remaining Quantity.
    -   Correct Supplier Name and Invoice Number if needed.
    -   Enter the required correction reason.
    -   Select **Save Correction**.
    -   Quantity increases and decreases update the same batch and are
        recorded in Activity History.

### Batch Activity History

The Activity action opens Batch Activity History. It provides Today and
Date Range controls and filters for: - All Activity. - Admin
Additions. - Supplier & Invoice Changes. - Purchase Cost Changes. -
Quantity Changes. - Sales & Voids. - Expiry Changes.

Depending on the selected filter, records show date/time, batch,
activity, previous and new cost or quantity, Admin/Cashier,
receipt/reference and reason.

## 3. Categories Management

Open **Categories** from the sidebar. The page displays Total Categories
and a table containing Category Name, Description, Status, Created and
Actions. Use search to find a category, **Refresh** to reload the list
and **Add Category** to create a new one.

### Add category

1.  Select **Add Category**.
2.  Enter the required Category Name.
3.  Enter an optional Description.
4.  Select **Add Category**.

### Edit category

Select the pencil action beside the category. Update its name or
description and select **Save Changes**.

### Category deactivation --- important rule

Deactivating a category affects the entire system, not only the category
listing. The category and its related products become frozen. Those
products cannot be used or edited in operational workflows while the
category is inactive. Reactivate the category to restore their
availability and ability to be used or edited.

**Important:** Do not deactivate a category casually. Check the products
assigned to it first, because the deactivation affects all of them.

## 4. Inventory Management

Open **Inventory** to monitor stock levels and manage stock movements.

### Inventory overview

The page displays: - Active Products. - Low Stock. - Stock Movements.

The Current Inventory table shows Product, Code, Category, Current
Stock, Minimum Stock, Status and Actions.

Use the list selector to view: - Last 20 Added Products. - Low Stock
First. - Out of Stock. - Expiry Alerts.

Use the search field to find a product by name or barcode. Each product
row provides **Adjust Stock** and **History**.

### Adjust Stock --- physical reconciliation

Select **Adjust Stock** beside a product. The reconciliation wizard has
three steps.

**Step 1 --- Stock count** 1. Select the product. 2. Review Current POS
stock. 3. Enter the Physical stock quantity counted in the store. 4.
Select **Continue**.

**Step 2 --- Batch allocation** The system compares POS stock with the
physical count.

-   If physical stock is higher, select the purchase-cost group to use
    for the additional stock, or select Unknown purchase cost. The
    screen explains that additional stock creates a separate adjustment
    batch and original batches remain unchanged.
-   If physical stock is lower, allocate the missing quantity to the
    exact FIFO batch or batches from which stock should be removed.
-   The difference can be distributed across multiple batches when
    required.
-   Enter the required reason for the reconciliation.

Use the batch search/filter area to find batches by ID, purchase cost,
supplier, invoice or date.

**Step 3 --- Review** Review: - Current POS stock. - Physical stock. -
Difference. - Affected batch or batches. - Purchase cost. - Resulting
remaining quantity. - Reason.

Select **Back** to revise the allocation or **Confirm Reconciliation**
to save it.

### Physical Reconciliation History

Select **History** for a product to view its physical reconciliation
records. The history provides a month filter and a Latest 10 option.
Expand a reconciliation to inspect POS stock before, physical count,
Admin, affected FIFO batches, previous quantity, quantity change,
resulting quantity, purchase cost, movement reference and reason.

## 5. Virtual Offers

Open **Products**, then select **Offers**. Virtual Offers combine
existing products into one offer without physically assembling stock.
The offer list displays offer name, component product count, selling
price and status. Available actions include **Edit** and **Deactivate**.

### Create offer

1.  Select **Create Offer**.
2.  Enter the required Offer name.
3.  Enter an optional Description.
4.  Search active products.
5.  Select a product and choose **Add**.
6.  Enter the Quantity per offer for each component.
7.  Review the FIFO Allocation Breakdown.
8.  Complete Offer Pricing.
9.  Select **Create Offer**.

### Offer components and FIFO allocation

For each component, the screen displays product name, unit, quantity per
offer, current FIFO batch, remaining quantity and current purchase cost.

The FIFO Allocation Breakdown displays: - Required quantity. - Total
available stock. - Shortage. - FIFO batch. - Available quantity. -
Consumed quantity. - Remaining quantity. - Unit cost. - Batch total.

Use **Edit** beside an allocation when a batch purchase cost needs
correction. Enter the new purchase cost and required correction reason,
then select **Save Batch Cost**.

### Offer pricing

Offer Pricing displays the overall purchase price based on the current
FIFO estimate. The Admin selects a profit method and profit currency,
enters markup and the required Overall selling price (LBP), and reviews
the suggested selling price and expected profit.

The suggested selling price is a reference. The Admin can enter a
different overall selling price. Select **Create Offer** to save.

### Edit offer

Select **Edit** on the offer card. Update the offer name, description,
components, quantities, FIFO allocations or pricing. Review the overall
purchase estimate and expected profit, then select **Save Offer
Changes**.

Virtual offers use existing component products. They do not create a
separate physical inventory item.

## 6. Cashier Management

Open **Cashiers** from the sidebar. The page displays Total Cashiers and
Active Cashiers. The cashier table shows Full Name, Username, Created,
Status and Actions.

Use search to find a cashier and **Refresh** to reload the list.

### Add cashier

1.  Select **Add Cashier**.
2.  Enter Full Name.
3.  Enter Username.
4.  Enter a 4--6 digit PIN.
5.  Select **Create Cashier**.

The interface states that PINs are securely hashed and the existing PIN
cannot be viewed.

### Edit cashier

Select the pencil action. Update Full Name or Username. To reset the
PIN, enter a new PIN in the optional New PIN field. Leave it empty to
keep the current PIN. Select **Save Changes**.

Use the status action to activate or deactivate a cashier account.

## 7. Customer Accounts

Open **Customer Accounts** to manage customer purchases, outstanding
debts and repayments.

### Customer directory

The page displays: - Total Customers. - Customers With Debt. - Total
Outstanding Debt.

The directory includes Customer, Phone, Total Purchases, Paid,
Outstanding Debt and **View Account**. Use search by customer name or
phone. Select **Add Customer** to register a customer.

### Register customer

Enter the required Full Name. Phone Number and Notes are optional.
Select **Save Customer**.

### View customer account

Select **View Account** beside a customer. The account shows: - Total
Purchases. - Total Paid. - Outstanding Debt. - Purchase Receipts. -
Credit Payment History.

Purchase Receipts provides receipt number, date, total, paid amount,
remaining debt and status. Actions include **View Receipt** and
**Receive Payment**.

### Receive customer payment

Select **Receive Payment** for the relevant receipt. Enter the amount
received in USD, LBP or both currencies. Notes are optional.

The interface states that the combined payment value is calculated using
the exchange rate saved in the open Cash Drawer. Select **Record
Repayment**.

### Credit Payment History

The payment table displays Date, Receipt, Type, USD, LBP, Exchange Rate,
LBP Equivalent, Received By, Notes and Actions. Payment types
distinguish initial payments from later repayments.

### Edit customer repayment

Select **Edit Payment**. The form shows the original amounts and allows
corrected USD and LBP amounts, notes and a required Correction Reason.
Select **Save Correction**. The interface states that the original
exchange rate and payment date are preserved.

Use **View History** to inspect the original and corrected amounts,
reason and user who made the correction.

## 8. Cashier Performance

Open **Cashier Performance** to monitor individual sales and cash
collection.

Select From Date and To Date, then **Apply Filters**. Use **Clear** to
remove the date filters or **Refresh** to reload.

The summary cards show: - Transactions. - Total Sales. - USD Received. -
LBP Received.

The Individual Cashier Reports table displays Cashier, Transactions,
Refunded, Total Sales, USD Received, LBP Received and LBP Change, with a
total row.

Remember that total sales and cash collected are different measures.
Credit sales, partial payments, mixed-currency payments and change can
cause the collected amounts to differ from sales totals.

## 9. Cash Drawer

Mini-Market POS uses a shared cash drawer. The drawer tracks USD and LBP
separately and combines them using the exchange rate saved with the
drawer session.

### Open Main Cash Drawer

When the drawer is closed: 1. Enter Opening USD. 2. Enter Opening LBP.
3. Select **Open Shared Drawer**.

Count the actual physical opening cash before entering the amounts.

### Open drawer overview

When open, the page displays: - Drawer name and opening date/time. -
OPEN status. - Expected Total Balance (LBP). - Equivalent Balance (USD).

The balances represent the combined expected cash position in the two
currencies.

### Cash Movement

Use Cash Movement to record manual additions or withdrawals: 1. Select
Cash In or Cash Out. 2. Select currency (LBP or USD). 3. Enter the
amount. 4. Enter the required reason. 5. Select **Record Movement**.

Do not manually record sales payments or customer debt repayments as
cash-in movements. Those transactions are recorded through their own
workflows.

### Close & Reconcile

Enter Actual USD Counted and Actual LBP Counted, then select **Close
Drawer**. Review the Closing Reconciliation: - Display reconciliation in
LBP or USD. - Saved exchange rate. - Actual USD counted. - Actual LBP
counted. - Expected total. - Actual total. - Final difference.

The result indicates whether the drawer has a cash surplus, shortage or
balanced amount. Investigate any difference before completing the
closing process.

### Daily Cash Movements

Use the date selector to inspect manual cash additions and withdrawals
for a selected date.

### Detailed Cash Transaction History

Select From and To dates and choose the transaction type: - All
Transactions. - Sales. - Refunds. - Voids.

Select the currency filter (All Currencies, USD or LBP), then use
**Apply Dates** and **Refresh History**.

The summary displays Combined Cash IN, Combined Cash OUT, Exchange Rate
and Net Movement (LBP). The transaction table includes Date & Time,
Receipt, Transaction, Direction, Currency, Amount, Admin/Cashier and
Reason/Description.

### Daily Cash Drawer Sessions

The sessions table shows opening and closing information, opening
USD/LBP, total opening balance, actual closing amounts, true expected
closing, total actual closing, difference, status and actions. An Edit
action may be available for an open session to correct opening amounts.
Save the correction or Cancel.

## 10. Sales History

Open **Sales History** to view transactions and manage customer
receipts.

The page displays Total Transactions and Total Sales. Search by receipt
number or cashier name. Filter by date, cashier and status: - All
Statuses. - Paid. - Partially Paid. - Unpaid. - Voided.

Select **Search** to apply the filters.

### View receipt

Select a receipt number or the view action. Receipt details show receipt
number, date/time, cashier, payment method, status, purchased products,
quantities, prices and final total.

Available actions include: - **Print Receipt**. - **Edit Receipt**. -
**Void Receipt**.

### Print receipt

The receipt preview provides **Print / Retry Print** and **Close
Receipt**. If printing fails, retry the same receipt rather than
creating another sale.

### Edit receipt

The edit form allows the Admin to add products, remove products, change
quantities and edit unit prices. Review: - Corrected Subtotal. -
Preserved Discount. - Corrected Final Total. - Difference to Settle.

Enter a correction reason when appropriate and select **Confirm
Correction** only after reviewing the updated receipt.

### Void receipt

Select **Void Receipt** and review the confirmation dialog. The
interface states that voiding reverses inventory and cash movements.
Enter an optional cancellation reason and select **Confirm Void**.

Voiding is a reversal operation; it is not deletion of the original
receipt.

## 11. Expenses

Open **Expenses** to manage and monitor store expenses.

### Expenses overview

The page displays: - Total Expenses. - Total LBP Expenses. - Total USD
Expenses. - Expenses by Category. - Monthly Spending Trend.

Use **Refresh**, **Export Excel** or **Add Expense**.

### Expense history

The Expense History table provides search and filters for Date Period,
Category and Currency. Select **Clear Filters** to reset the filters.

The table displays Date, Description, Category, Amount, Payment Source
and Recorded By. Actions include Edit, Cancel and History.

### Add expense

Select **Add Expense** and enter: - Description --- required. - Category
--- required. - Expense Date --- required. - Amount --- required. -
Currency --- LBP or USD. - Payment Source --- Shared Cash Drawer or Paid
Outside the Drawer. - Notes --- optional.

Select **Save Expense**.

When Shared Cash Drawer is selected, the expense is recorded as a drawer
cash-out movement. When Paid Outside the Drawer is selected, it is
recorded as an expense paid outside the shared drawer.

### Edit expense

Select the edit action. Update the description, category, date, amount,
currency, payment source or notes. Enter an optional correction reason
and select **Save Changes**.

### Cancel expense

Select the cancel action. Review the expense description, enter an
optional cancellation reason and choose **Confirm Cancellation**. Choose
**Keep Expense** to leave it unchanged.

### Expense history

Select the history action to review changes, timestamps and any supplied
reasons.

## 12. Financial Reports

Open **Reports** to review store financial activity. Select From Date
and To Date to choose the reporting period. Use **Refresh** to reload or
**Export Excel** to export the report.

### Profit & Loss Overview

The overview displays: - Sales Revenue. - Cost of Goods Sold (COGS). -
Gross Profit. - Total Operating Expenses. - Net Profit. - Outstanding
Customer Debts.

The main calculations are:

**Gross Profit = Sales Revenue − Cost of Goods Sold**

**Net Profit = Gross Profit − Operating Expenses**

USD expenses are converted to LBP for the combined report calculation.
Outstanding customer debt is displayed separately; it is not an
operating expense.

### Historical Cost Coverage

This section shows the percentage and number of sale items with recorded
historical costs. Review cost coverage before relying on profit
calculations. Missing historical costs can make profitability
incomplete.

### Sales Overview

The section shows: - Recognized Sales. - Recognized Transactions. -
Voided Receipts.

### Original Payment Records

This section reports original USD payments, original LBP payments and
original change returned. These are payment records captured at checkout
and should not be confused with the current physical drawer balance.

### Monthly Profitability

The monthly comparison includes Revenue, COGS, Gross Profit, Expenses
and Net Profit.

### Top 20 Products by Gross Profit

The ranking shows Product, Quantity Sold, Sales Revenue, Purchase Cost,
Gross Profit and Profit Margin. Offers may also appear in the ranking.

### Cash Movement Details

This section provides a breakdown of cash movements by currency,
movement type, direction and amount. Examples include: - Cash in and
cash out. - Change returned. - Correction settlement. - Customer debt
repayment. - Initial credit payment. - Sale payment. - Void reversal.

### Cash Out Breakdown

The breakdown groups cash out into: - Customer Change Returned. -
Correction Refunds. - Void Reversals. - Admin Withdrawals. - Other Cash
Out.

LBP and USD are displayed separately. The bars represent each category's
share of LBP cash out.

### Sales Trend

The Sales Trend section can display Daily, Weekly or Monthly
performance. It shows recognized sales revenue and transaction totals
for the selected period.

### Financial Analytics

The analytics section includes: - Sales Status: Paid, Partially Paid,
Unpaid and Voided receipts. - Cash Flow: Cash In and Cash Out in LBP and
USD. - Cashier Performance: sales comparison by cashier. - Shared Cash
Drawer: current drawer status, opening balance, true expected balance
and original exchange rate.

The Shared Cash Drawer section represents the current drawer balance and
is independent of the report date filters.

## 13. Settings and Backup & Recovery

### Currency Settings

The Currency Settings section displays the Current Exchange Rate and
allows the Admin to enter a New Exchange Rate (LBP per USD).

1.  Enter how many Lebanese Pounds equal one US Dollar.
2.  Select **Save Exchange Rate**.
3.  Use **Refresh Settings** to reload the displayed setting.

The page also displays the last-updated date/time. Existing cash drawer
sessions use their saved exchange rate; changing the current setting
does not rewrite historical drawer rates.

### Database Backup & Recovery

The backup section displays the backup location and provides **Create
Backup Now** to create a complete PostgreSQL database backup
immediately.

The Backup History section provides: - Week selector. - **Refresh**. -
Backup filename, date/time and size. - **Verify**. - **Test Restore**.

**Recommended backup procedure** 1. Create a manual backup before major
updates, schema changes or important corrections. 2. Verify important
backup files. 3. Keep an additional copy outside the POS computer. 4.
Test restoration only in an isolated test database. 5. Never use Test
Restore to overwrite the live production database.

The displayed backup policy states that automatic daily backups are
scheduled for 11:00 PM while Windows is running and the scheduled task
can execute. The system is intended to retain the latest 30 daily
backups. Manual and safety backups must not be automatically deleted.



## 14. Historical Data Cleanup

Historical Data Cleanup is an administrator-only maintenance feature for removing eligible old operational records while protecting current inventory, outstanding customer debt and dependent transactions. It is not an automatic annual deletion process.

### Before cleanup

1. Open Settings and use Create Backup Now in Database Backup & Recovery. Verify the backup and retain an external copy. The selected manual backup must belong to the active database and be less than one hour old when cleanup is authorized.
2. Open Reports, select the full historical period to be cleaned (for example, the completed financial year), and use Export Excel. Open and check the exported report before proceeding. Keep it outside the POS computer. Cleanup does not automatically generate the Excel report.
3. Return to Settings > Historical Data Cleanup. Confirm that the active database is the intended production database, mini_market_db.

### Preview historical data

Select a cutoff date earlier than today and select Preview Historical Data. The cutoff is exclusive: records on or after that date are not eligible solely by age. The preview shows:
- Standard records and Modern ledger records.
- Total eligible records, Archive records and Net record reduction.
- Preview expiry time. If the preview expires or the underlying data changes, generate a new preview.
A zero-eligible preview means no cleanup is necessary. Record counts are not a promise of disk space reclaimed.

### Confirm and execute

1. Select the required manual backup from the list.
2. Confirm that the financial reports have been exported and checked.
3. Confirm that the preview has been reviewed and the requested cleanup is authorized.
4. Select the permanent cleanup action and review the final confirmation. Proceed only if permanent deletion is intended.
The system creates and verifies an additional safety backup, rechecks eligibility and protected records, archives eligible movement history and performs deletion within a controlled database transaction. Wait for the result. Do not close the application or repeat the operation while it is running.

### Protected records and historical reports

Active FIFO batches, unpaid and partially paid receipts, outstanding balances, open drawers, recent activity and required dependencies are protected. Eligible depleted batches and historical movement details may be removed or compacted. Current stock quantity and valuation must remain unchanged. Older paid receipts and related details may no longer appear in ordinary reports or receipt searches; use the saved Excel reports for the removed period. Archive summaries are not a complete receipt archive.

### Cleanup History and errors

History displays the latest three cleanup runs by default, including permanent cleanups and rollback simulations. All audit records are retained in the database. Review the result and safety backup filename. A simulation rolls back operational changes but retains its audit and backup files. The final production interface offers permanent cleanup rather than simulation when production execution is enabled.
If the result is uncertain, do not repeat cleanup. Have the database and cleanup history verified first. A committed deletion cannot be undone by reinstalling the application; database recovery requires a controlled restoration and may affect newer transactions.

## Appendix --- Important Operating Rules

-   Purchase cost is specific to each FIFO batch.
-   Selling price is shared across all batches of the same product.
-   Deactivating a product freezes it across the system until
    reactivated.
-   Deactivating a category freezes the category and its related
    products until reactivated.
-   Physical stock differences must be allocated to the appropriate FIFO
    batches.
-   Virtual offers use existing component products; they are not
    physically assembled stock.
-   Credit sales and later repayments are tracked separately.
-   Sales revenue is not the same as cash collected.
-   Drawer-funded expenses affect the shared drawer; outside-drawer
    expenses do not.
-   Voiding reverses the related inventory and cash movements.
-   Create and verify backups regularly; test restoration only in
    isolation.

**End of Administrator User Manual**
