# 03 - Database and Data Model

## 1. Database Overview

The application uses PostgreSQL as its relational database management system.

Database operations are implemented through the Node.js `pg` package and a shared PostgreSQL connection pool.

The database initialization logic is located in:

`src/main/schema.ts`

The connection implementation is located in:

`src/main/database.ts`

## 2. Database Initialization

The application uses the `initializeDatabase()` function to create and initialize database structures.

The schema uses:

- CREATE TABLE IF NOT EXISTS
- CREATE SEQUENCE IF NOT EXISTS
- CREATE INDEX IF NOT EXISTS
- ALTER TABLE with ADD COLUMN IF NOT EXISTS
- Foreign key constraints
- Primary keys
- Unique constraints
- CHECK constraints
- Default values

The initialization logic also inserts the initial store settings record when it does not already exist.

The initialization approach supports adding certain new database structures to existing installations without recreating existing tables.

## 3. Database Design Principles

The inspected schema uses:

### Primary Keys
Most operational tables use BIGINT identity columns as primary keys.

### Foreign Keys
Relationships between operational records are enforced using PostgreSQL foreign key constraints.

### Numeric Precision
Financial amounts use NUMERIC columns to avoid relying on floating-point database storage.

Inventory quantities use NUMERIC columns with three decimal places.

### Timestamps
Operational records commonly use TIMESTAMPTZ columns with NOW() defaults.

### Data Integrity
The schema uses CHECK constraints to validate values such as:
- Non-negative product prices.
- Positive exchange rates.
- Valid user roles.
- Valid inventory movement types.
- Positive batch quantities.

## 4. Database Table Inventory

The inspected schema contains 37 CREATE TABLE IF NOT EXISTS definitions.

### 4.1 Users and Configuration

- users
- categories
- store_settings

### 4.2 Products and Inventory

- products
- stock_movements
- product_batches
- stock_movement_batch_allocations
- stock_movement_batch_additions
- product_batch_expiry_history
- product_batch_adjustment_history
- product_batch_metadata_history
- product_batch_movements
- inventory_reconciliations
- inventory_reconciliation_allocations

### 4.3 Sales and Receipts

- sales
- sale_items
- payments
- open_receipts
- sale_audit_logs

### 4.4 Customer Accounts

- customers
- customer_debt_payments
- customer_debt_payment_audit

### 4.5 Cash and Expenses

- cash_drawers
- cash_movements
- expenses
- expense_audit_logs

### 4.6 Purchasing and Supplier Management

- supplier_purchases
- supplier_purchase_items
- supplier_returns
- supplier_return_corrections

### 4.7 FIFO Allocation and History

- sale_batch_allocations

### 4.8 Product Pricing

- product_price_history

### 4.9 Virtual Offers

- product_offers
- product_offer_items
- sale_offer_snapshots
- sale_offer_component_snapshots
- sale_offer_component_allocations
- sale_offer_correction_allocations
- sale_offer_correction_lines

## 5. Users and Categories

### users

Stores administrator and cashier accounts.

The inspected definition includes:
- User ID.
- Full name.
- Username.
- Password hash.
- Role.
- Active status.
- Creation timestamp.

Roles are restricted to Admin and cashier.

A unique index on LOWER(username) prevents usernames from differing only by letter case.

### categories

Stores product categories, descriptions and active status.

### store_settings

Stores application-wide settings, including the exchange rate between LBP and USD.

The schema restricts this table to a single settings record using an ID check.

## 6. Product and Inventory Data

### products

Stores product information, including:
- Internal product code.
- Barcode.
- Product name.
- Category.
- Purchase price.
- Selling price.
- Unit type.
- Stock quantity.
- Minimum stock.
- Active status.
- Quick product visibility.

Supported unit types include piece and kg.

### stock_movements

Stores inventory movement history.

The inspected schema supports:
- Opening stock.
- Stock additions.
- Stock removals.
- Adjustments.
- Sales.

Movement records include quantity changes, before and after quantities, user references and reasons.

## 7. Sales and Payment Data

### sales

Stores receipt-level information, including:
- Sale identifier.
- Sale number.
- Cashier.
- Total amount.
- Exchange rate.
- Payment status.
- Creation timestamp.

### sale_items

Stores individual products sold on a receipt.

### payments

Stores ordinary checkout payment information, including payment method, USD and LBP amounts, and change.

### open_receipts

Stores open receipt information.

### sale_audit_logs

Preserves administrative receipt actions and correction history.

## 8. Customer Credit Data

### customers

Stores customer account information.

### customer_debt_payments

Stores initial credit payments and subsequent customer repayments.

The inspected implementation supports:
- USD payments.
- LBP payments.
- Mixed-currency payments.
- Saved exchange rates.
- LBP-equivalent payment values.
- Payment notes.

### customer_debt_payment_audit

Preserves the original and corrected payment amounts, exchange rates, notes, correction reasons and administrator information.

Payment corrections must preserve audit history and synchronize associated cash movements.

## 9. Cash and Expense Data

### cash_drawers

Stores cash drawer sessions.

### cash_movements

Records incoming and outgoing cash movements.

The application supports USD and LBP cash movements.

### expenses

Stores business expense records.

### expense_audit_logs

Preserves expense correction history.

## 10. Purchasing and FIFO

Purchasing records are represented through:
- supplier_purchases
- supplier_purchase_items

FIFO inventory records are represented through:
- product_batches
- sale_batch_allocations
- stock_movement_batch_allocations
- stock_movement_batch_additions
- product_batch_expiry_history
- product_batch_adjustment_history
- product_batch_metadata_history
- product_batch_movements

These structures support batch-level inventory tracking, historical allocations and corrections.

Detailed FIFO relationships and allocation rules are documented separately in Section 05.

## 11. Supplier Returns and Reconciliation

Supplier return records include:
- supplier_returns
- supplier_return_corrections

Inventory reconciliation records include:
- inventory_reconciliations
- inventory_reconciliation_allocations

These structures support controlled stock reconciliation and supplier return history.

## 12. Virtual Offers

The offer management system uses:
- product_offers
- product_offer_items
- sale_offer_snapshots
- sale_offer_component_snapshots
- sale_offer_component_allocations
- sale_offer_correction_allocations
- sale_offer_correction_lines

The snapshot structures preserve offer and component information associated with completed sales.

Correction allocation structures preserve FIFO adjustments caused by offer corrections.

## 13. Financial Data Integrity

Important financial records must preserve their original transaction history.

The application uses audit records for supported corrections.

Cash movement corrections must remain synchronized with their corresponding payment records.

Receipt voiding must preserve the original transaction information while recording the reversal.

Voided and refunded receipts must be treated separately from reportable sales according to the reporting logic.

## 14. Database Security and Backup

Database credentials must remain outside source control.

Actual database backup files must not be stored in the GitHub source repository.

Backup and restoration functionality is implemented in the application and maintenance scripts.

Production restoration must be performed only through a verified production recovery procedure.

Synthetic test databases must remain separate from production databases.

## 15. Documentation Limitations

This document provides an initial inventory based on the inspected schema definitions.

The exact foreign key relationships, indexes, constraints and deletion rules must be verified against the complete schema before being treated as an exhaustive database reference.

Detailed database relationships and FIFO allocation workflows require further inspection.


## 16. Core Database Relationships

### 16.1 Product Relationships

- Each product belongs to a category.
- Stock movements reference their associated product.
- Stock movement records can reference the responsible user.
- Product batches are associated with products.
- Sale items reference the product sold.

Product deletion is restricted when referenced by existing operational records.

### 16.2 Sales Relationships

The sales table is connected to:

- Users through cashier_id.
- Customers through customer_id.
- Cash drawers through drawer_id.

The sale_items table references:
- sales.id
- products.id

The payments table references:
- sales.id

The sale_audit_logs table references:
- sales.id
- users.id through admin_id

These relationships preserve the connection between receipts, products, payments and administrative actions.

### 16.3 Cash Drawer Relationships

The cash_drawers table references users through:
- opened_by
- closed_by

The cash_movements table references:
- cash_drawers.id
- users.id
- sales.id (optional)

Cash movements preserve the relationship between physical cash activity, the responsible user and the associated receipt when applicable.

A partial unique index named one_open_cash_drawer prevents multiple open drawer sessions.

### 16.4 Customer Credit Relationships

The customers table is connected to sales through sales.customer_id.

The customer_debt_payments table references:
- customers.id
- sales.id
- cash_drawers.id
- users.id

The customer_debt_payment_audit table preserves correction information associated with customer payments.

Credit receipt statuses include:
- paid
- unpaid
- partially_paid
- refunded
- voided

The database enforces that unpaid and partially paid receipts have an associated customer.

## 17. Important Database Constraints

### 17.1 User Identity

Usernames are protected by a unique index on LOWER(username).

This prevents duplicate usernames that differ only in letter case.

### 17.2 Customer Phone Numbers

The schema defines a PostgreSQL trigger function named:

`enforce_unique_customer_phone()`

It:
- Accepts empty phone values as NULL.
- Rejects phone numbers containing non-digit characters.
- Prevents duplicate phone numbers.
- Uses transaction-level advisory locking when checking duplicate registrations.
- Preserves existing legacy duplicate records during the introduction of this protection.

### 17.3 Credit Payment Validation

The customer_debt_payments table enforces:

- Payment type must be initial or repayment.
- USD and LBP amounts cannot be negative.
- At least one currency amount must be positive.
- Exchange rate must be positive.
- Total LBP equivalent must be greater than zero.
- The stored LBP equivalent must equal the rounded value of LBP plus USD converted at the saved exchange rate.

### 17.4 Cash Drawer Validation

Cash drawer status is restricted to open or closed.

A drawer must have no closed_at timestamp while open.

A closed drawer must have a closed_at timestamp.

The database also enforces a maximum of one open drawer through a partial unique index.

### 17.5 Cash Movement Validation

Cash movements support:
- USD and LBP currencies.
- IN and OUT directions.
- sale_payment
- change_returned
- cash_in
- cash_out

Movement amounts must be greater than zero.

### 17.6 Sale Item Validation

Sale item quantities must be positive.

Supported unit types are piece and kg.

Selling prices and subtotals cannot be negative.

### 17.7 Expense Audit

Expense records support voiding and preserve:
- Voiding user.
- Voiding timestamp.
- Audit action.
- Original data.
- Updated data.
- Administrative reason when supplied.

## 18. Historical Financial Information

The schema includes mechanisms to preserve historical transaction information.

Examples include:

- Sale item purchase-cost snapshots.
- Original receipt data in sale audit records.
- Original and corrected customer payment amounts.
- Saved exchange rates on customer debt payments.
- Exchange rates associated with cash drawer sessions.
- Expense audit history.

These structures help preserve financial history when operational records are corrected.

## 19. Relationship Verification Status

The relationships documented in this section are based on the inspected schema definitions.

A complete database relationship diagram and verification of every foreign key are still pending.


## 20. Supplier Purchasing Data Model

### supplier_purchases

Stores supplier invoice-level information.

Important fields include:
- Supplier name.
- Invoice number.
- Invoice date.
- Original invoice currency.
- Original invoice total.
- Saved LBP/USD exchange rate.
- Invoice total in LBP.
- User who created the purchase.
- Notes.

### supplier_purchase_items

Stores individual product lines belonging to a supplier purchase.

Each purchase item references:
- Its supplier purchase.
- The associated product.

Purchase item cost information includes:
- Quantity.
- Original line total.
- LBP line total.
- TVA percentage.
- Unit cost before TVA.
- TVA amount per unit.
- Calculated unit cost.
- Approved unit cost.

The purchase item is associated with a FIFO batch through the purchase_item_id relationship in product_batches.

## 21. FIFO Batch Data Model

### product_batches

Represents individual inventory batches.

Important fields include:
- Product ID.
- Purchase item ID, when applicable.
- Batch type.
- Original quantity.
- Remaining quantity.
- Unit purchase cost.
- Received timestamp.
- Creating user.
- Expiry date.
- Alert date.
- Supplier name override.
- Invoice number override.

Supported batch types:
- opening
- purchase
- adjustment

Purchase batches must reference a supplier purchase item.

Opening and adjustment batches do not require a purchase item.

The FIFO index orders available batches by:
- Product ID.
- Received timestamp.
- Batch ID.

Only batches with remaining quantity greater than zero are included in this partial index.

### Batch quantity rules

The database requires:
- Original batch quantity greater than zero.
- Remaining quantity greater than or equal to zero.

The schema explicitly allows additional stock to be added to an existing batch without requiring remaining quantity to stay below original quantity.

## 22. FIFO Sales Allocation

### sale_batch_allocations

Records the exact FIFO batches consumed by individual sale items.

Each allocation references:
- A sale item.
- A product batch.
- Allocated quantity.
- Historical unit cost.

This structure preserves the relationship between sold quantities and their original inventory costs.

## 23. FIFO Stock Movement Allocation

### stock_movement_batch_allocations

Records FIFO batches consumed by manual stock movements.

Each record references:
- A stock movement.
- A product batch.
- Quantity removed.
- Historical unit cost.

### stock_movement_batch_additions

Records the exact batches receiving stock through manual additions.

Each record references:
- A stock movement.
- A product batch.
- Quantity added.
- Historical unit cost.

These structures allow stock movement history to retain batch-level information.

## 24. Batch Expiry Management

### product_batch_expiry_history

Preserves changes to batch expiry information.

Recorded information includes:
- Previous expiry date.
- New expiry date.
- Previous alert date.
- New alert date.
- Reason.
- User who made the change.
- Timestamp.

The schema requires expiry and alert dates to be either both NULL or both populated.

When populated, the alert date must not be later than the expiry date.

An index supports retrieving expiry information for batches with remaining stock.

## 25. Product Price History

### product_price_history

Preserves historical product purchase and selling price changes.

Supported change types include:
- initial
- product_edit
- supplier_purchase
- manual_stock_addition

The history stores previous and new prices and the user responsible for the change when available.

## 26. FIFO Batch Correction History

### product_batch_adjustment_history

Preserves individual batch corrections.

Supported correction types include:
- cost_correction
- quantity_correction
- combined_correction
- physical_reconciliation

The table records:
- Previous and new unit costs.
- Previous and new remaining quantities.
- Quantity change.
- Correction reason.
- Responsible user.
- Related batch when applicable.
- Resolved sale allocations.
- Resolved removal allocations.
- Resolved addition records.

### product_batch_metadata_history

Preserves supplier and invoice metadata changes for individual batches.

It records previous and new supplier names, previous and new invoice numbers, correction reason, responsible user and timestamp.

## 27. Supplier Return Management

### supplier_returns

Records stock returned to suppliers.

Each return references:
- Product.
- FIFO batch.
- Unique stock movement.

It also stores:
- Supplier name.
- Invoice number.
- Original returned quantity.
- Current returned quantity.
- Unit cost.
- Return reason.
- Creating user.

Supplier information can be absent for opening and adjustment batches.

### supplier_return_corrections

Preserves corrections to supplier return quantities.

The table stores previous quantity, new quantity, quantity change, associated stock movement, reason and responsible user.

A database constraint verifies that the quantity change equals the difference between the new and previous quantities within the defined tolerance.

## 28. Physical Inventory Reconciliation

### inventory_reconciliations

Stores a reconciliation session for a product.

It records:
- Previous stock.
- Physical stock.
- Quantity difference.
- Reason.
- Creating user.
- Timestamp.

The database verifies that the recorded quantity difference matches physical stock minus previous stock.

### inventory_reconciliation_allocations

Stores individual FIFO batch changes belonging to a reconciliation.

Each allocation references:
- Reconciliation.
- Product batch.
- Unique stock movement.

It records previous remaining quantity, quantity change, resulting quantity and unit cost.

A balance constraint verifies the resulting quantity against the previous quantity and recorded change.

## 29. Immutable FIFO Batch Movement Ledger

### product_batch_movements

Provides a historical ledger of FIFO batch quantity changes.

Supported movement types include:
- purchase
- opening
- addition
- removal
- physical_reconciliation
- supplier_return
- supplier_return_correction
- sale
- sale_correction
- voided_sale
- quantity_correction

Important fields include:
- Batch ID.
- Movement type.
- Quantity change.
- Previous quantity.
- Resulting quantity.
- Source type.
- Source ID.
- Idempotency key.
- Associated stock movement when applicable.
- Associated sale when applicable.
- Supplier return and correction references.
- Batch adjustment history reference.
- Inventory reconciliation allocation reference.
- Reason.
- Creating user.
- Timestamp.

The idempotency key is unique.

A balance constraint verifies:

`resulting_quantity = previous_quantity + quantity_change`

within the schema's specified tolerance.

Indexes support retrieving batch history, source records and related stock movements.

## 30. Virtual Product Offer Data Model

### product_offers

Stores virtual offer definitions.

Offer information includes:
- Name.
- Description.
- Selling price.
- Profit calculation method.
- Profit value.
- Profit currency.
- Active status.
- Creating user.
- Creation and update timestamps.

Supported profit methods:
- percentage
- fixed

Supported profit currencies:
- LBP
- USD

### product_offer_items

Defines the products and quantities required by an offer.

Each component references:
- Its offer.
- Its product.
- Quantity per offer.

A unique constraint prevents the same product from appearing more than once within the same offer definition.

## 31. Historical Offer Snapshots

### sale_offer_snapshots

Preserves offer information associated with an individual sale item.

Recorded information includes:
- Original offer reference.
- Offer name.
- Offer quantity.
- Selling price.
- Subtotal.
- Expected purchase cost when available.

Each snapshot is associated with one unique sale item.

### sale_offer_component_snapshots

Preserves individual component information at the time of sale.

It records:
- Snapshot reference.
- Product reference.
- Product name.
- Unit type.
- Quantity per offer.
- Total quantity.

### sale_offer_component_allocations

Records the exact FIFO batches consumed by individual offer components.

It preserves the component snapshot, batch reference, quantity and unit cost.

## 32. Offer Correction History

### sale_offer_correction_allocations

Preserves FIFO quantity changes resulting from offer corrections.

It records:
- Sale audit record.
- Offer component snapshot.
- FIFO batch.
- Quantity change.
- Unit cost.
- Previous quantity.
- Resulting quantity.
- Unique idempotency key.

The database verifies the resulting quantity against the previous quantity and recorded change.

### sale_offer_correction_lines

Preserves corrected commercial values for original offer sale lines.

It records:
- Sale audit record.
- Sale item.
- Corrected quantity.
- Selling price.
- Subtotal.

A unique constraint prevents duplicate correction-line records for the same audit record and sale item.

## 33. Database Integrity and Historical Preservation

The database design uses several complementary mechanisms:

1. Foreign keys to preserve relationships between operational records.
2. CHECK constraints to validate financial amounts and inventory quantities.
3. Unique indexes to prevent selected duplicate records.
4. Historical snapshots to preserve transaction information.
5. Audit tables to preserve administrative corrections.
6. FIFO allocation records to identify the inventory batches consumed.
7. An idempotent batch movement ledger to protect against duplicate movement entries.

These mechanisms support traceability of sales, inventory changes, purchasing, supplier returns and administrative corrections.

## 34. Final Schema Documentation Status

The complete database initialization source was inspected through the end of `src/main/schema.ts`.

This documentation describes the table structures and relationships visible in that source.

It does not constitute an independent database migration audit or verification of every existing production database constraint.

The live database should still be inspected when preparing a production deployment.
