# 05 - Inventory and FIFO Management

## 1. Overview

The inventory system manages product quantities, individual stock batches, historical purchase costs, FIFO allocations, stock movements, expiry information, supplier returns and physical stock reconciliation.

Main source files inspected:

- src/main/inventory.ts
- src/main/productBatchManagement.ts
- src/main/supplierReturns.ts
- src/main/sales.ts
- src/main/schema.ts

## 2. Inventory Data Model

The inventory system uses two related levels of stock information.

### 2.1 Product-Level Stock

The products table stores:
- Product ID.
- Product name.
- Product category.
- Unit type.
- Current stock quantity.
- Minimum stock quantity.
- Purchase price.
- Selling price.
- Active status.

Supported unit types:
- piece
- kg

Piece quantities must be whole numbers.

Kilogram quantities can use up to three decimal places in the inspected inventory operations.

### 2.2 Batch-Level Stock

The product_batches table stores individual inventory batches.

Each batch includes:
- Product ID.
- Purchase item reference, when applicable.
- Batch type.
- Original quantity.
- Remaining quantity.
- Unit purchase cost.
- Received timestamp.
- Creating user.
- Expiry date.
- Alert date.
- Supplier information overrides.
- Invoice information overrides.

Supported batch types:
- opening
- purchase
- adjustment

Purchase batches reference supplier purchase items.

Opening and adjustment batches do not require purchase item references.

## 3. FIFO Allocation

FIFO means First In, First Out.

The application consumes the oldest available batch before consuming newer batches.

The allocation order is:

1. Received timestamp, ascending.
2. Batch ID, ascending.

Only batches with remaining quantity greater than zero are eligible for normal FIFO consumption.

### 3.1 FIFO Allocation Example

Assume the following batches:

| Batch | Remaining Quantity | Unit Cost |
|---|---:|---:|
| Batch A | 10 | 100,000 LBP |
| Batch B | 15 | 120,000 LBP |
| Batch C | 20 | 140,000 LBP |

A sale requires 18 units.

Allocation:

- Batch A supplies 10 units.
- Batch B supplies 8 units.
- Batch C supplies 0 units.

Remaining inventory:

| Batch | Remaining Quantity |
|---|---:|
| Batch A | 0 |
| Batch B | 7 |
| Batch C | 20 |

The exact batch quantities and historical unit costs are stored in sale_batch_allocations.

### 3.2 FIFO Cost Calculation

For an ordinary sale:

COGS = Sum of (Allocated Quantity x Historical Batch Unit Cost)

The historical unit cost is preserved with the allocation.

This allows the financial reports to calculate historical product costs even when the current product purchase price changes.

### 3.3 FIFO Locking and Transaction Safety

During allocation:
- Product rows are locked.
- Relevant batch rows are locked.
- Batch quantities are updated inside the transaction.
- Insufficient batch stock causes an error.
- Failed operations are rolled back.

The application also locks affected products in a stable order during checkout to reduce concurrent inventory conflicts.

## 4. Virtual Offers and FIFO

Virtual offers contain multiple underlying products.

An offer has:
- A selling price.
- A list of component products.
- A required quantity for each component.

When an offer is sold:
1. The offer definition is retrieved.
2. Its components are loaded.
3. Required component quantities are calculated.
4. Each component is allocated through FIFO.
5. Component-level batch allocations are recorded.
6. Offer and component snapshots are stored.

This allows a virtual offer to remain one commercial receipt line while preserving the exact inventory consumption of its individual products.

## 5. Inventory Consistency

The application verifies that product-level stock matches the sum of remaining batch quantities.

Formula:

Product Stock = Sum of All Remaining FIFO Batch Quantities

The implementation accepts a difference of no more than 0.001 during consistency verification.

The check is performed inside important batch management, supplier return and reconciliation operations.

If an inconsistency is detected, the operation is rejected and inventory must be reconciled before continuing.

## 6. Stock Movements

Source: src/main/inventory.ts

The stock_movements table records product-level quantity changes.

Supported movement types include:
- opening
- addition
- removal
- adjustment
- sale

Each movement records:
- Product.
- Responsible user.
- Movement type.
- Quantity change.
- Quantity before.
- Quantity after.
- Reason.
- Timestamp.

Batch-specific movement details are stored separately.

## 7. Manual Stock Operations

### 7.1 Stock Addition

The general stock addition operation:
1. Locks the product.
2. Validates the quantity.
3. Updates product stock.
4. Creates a stock movement.
5. Creates a new adjustment batch.

The general addition operation does not know the historical purchase cost, so the new adjustment batch has a NULL unit cost.

### 7.2 Stock Removal

Manual stock removal:
1. Locks the product.
2. Validates the requested quantity.
3. Checks available product stock.
4. Consumes FIFO batches.
5. Updates product stock.
6. Records stock movements.
7. Records exact batch allocations.
8. Records immutable FIFO batch movements.

### 7.3 Stock Adjustment

The general stock adjustment operation compares the requested quantity with current product stock.

If physical stock is lower:
- The difference is consumed from FIFO batches.

If physical stock is higher:
- A new adjustment batch is created.

The operation records the adjustment reason and stock movement.

## 8. Dedicated FIFO Batch Management

Source: src/main/productBatchManagement.ts

Batch management operations require an active Admin.

The module supports:
- Viewing product batches.
- Viewing sold quantities.
- Removing stock from a selected batch.
- Adding stock to an existing batch.
- Creating a new manually valued batch.
- Correcting batch purchase costs.
- Correcting batch quantities.
- Editing supplier and invoice information.
- Correcting expiry and alert dates.
- Physical stock reconciliation.
- Batch activity history.

### 8.1 Selected Batch Removal

An Admin can remove stock from one selected batch.

The operation does not automatically consume other batches.

It:
- Locks the product.
- Verifies existing stock consistency.
- Locks the selected batch.
- Validates available quantity.
- Updates the selected batch.
- Updates product stock.
- Records the stock movement and batch allocation.
- Verifies consistency again.

### 8.2 Adding Stock to an Existing Batch

An Admin can add stock to an existing batch.

The operation preserves:
- Original batch quantity.
- Existing batch purchase information.
- Existing batch cost.

Only the remaining quantity increases.

The addition is recorded in stock_movement_batch_additions and product_batch_movements.

### 8.3 Creating a New Manually Valued Batch

An Admin can create a separate adjustment batch with:
- Quantity.
- Purchase cost.
- Optional expiry date.
- Optional alert date.

The operation updates product stock and the product's reference purchase price.

The new batch is separately identifiable and does not overwrite existing batches.

## 9. Batch Purchase Cost Corrections

The Admin can correct the purchase cost of an individual FIFO batch.

The correction:
1. Verifies the active Admin.
2. Locks the product.
3. Checks product and FIFO consistency.
4. Locks the selected batch.
5. Saves the previous cost.
6. Updates the selected batch cost.
7. Records an adjustment history entry.

### 9.1 Historical Cost Preservation

An important rule applies:

Previously known historical allocation costs are never overwritten.

If the previous batch cost was NULL, the system can resolve previously unknown historical costs for:
- Sale batch allocations.
- Manual removal allocations.
- Manual addition records.

Only records whose historical cost is NULL are updated.

This allows missing historical costs to be resolved without rewriting known transaction costs.

### 9.2 Cost Correction Audit

The product_batch_adjustment_history table records:
- Previous unit cost.
- New unit cost.
- Previous remaining quantity.
- New remaining quantity.
- Correction reason.
- Admin.
- Number of resolved historical allocations.

## 10. Batch Quantity Corrections

The Admin can correct the effective quantity of a selected FIFO batch.

If the target quantity is lower:
- Stock is removed from that batch.

If the target quantity is higher:
- A separate adjustment batch is created.
- The new batch uses the selected batch's approved cost.
- Original purchase quantity and purchase history remain unchanged.

Expiry and alert information are also carried into the new adjustment batch.

The correction is recorded in:
- stock_movements.
- product_batch_adjustment_history.
- product_batch_movements.

## 11. Supplier and Invoice Information

Batch metadata can be corrected independently of the original purchase record.

The Admin can edit:
- Supplier name.
- Invoice number.

The system stores overrides on the selected batch.

When an override is absent, supplier and invoice information is retrieved from the original supplier purchase.

Changes are preserved in product_batch_metadata_history.

The original supplier purchase record is not rewritten by this batch metadata operation.

## 12. Expiry Date Management

The inventory system supports:
- Expiry date.
- Alert date.

Both dates must be supplied together or both left empty.

The alert date cannot be later than the expiry date.

Dates are validated before being saved.

### 12.1 Expiry Alerts

The inventory module identifies batches with remaining stock when:

Current Date >= Alert Date

The status is calculated as:

- expiring_soon: the expiry date has not passed.
- expired: the current date is later than the expiry date.

Alerts are ordered with expired batches first, followed by upcoming expiry dates.

### 12.2 Expired Batch Sales Policy

The intended business policy is:

Warn the Admin but allow sales.

The inspected FIFO sales allocation query selects batches according to remaining quantity and FIFO order. It does not exclude expired batches through an expiry-date condition.

Expiry alerts are therefore an inventory warning mechanism, not an automatic sales prohibition.

### 12.3 Expiry Correction History

Changes to expiry and alert dates are preserved in product_batch_expiry_history.

The history records:
- Previous expiry date.
- New expiry date.
- Previous alert date.
- New alert date.
- Reason.
- Admin.
- Timestamp.

## 13. Physical Stock Reconciliation

Source: src/main/productBatchManagement.ts

The application provides a two-stage reconciliation process.

### 13.1 Reconciliation Preview

The preview is read-only.

It:
1. Retrieves the product.
2. Reads its current stock.
3. Retrieves all FIFO batches.
4. Verifies existing product and batch consistency.
5. Calculates the physical stock difference.
6. Requires explicit batch allocations.
7. Validates allocation quantities.
8. Produces a preview of the resulting batch balances.

The preview does not modify inventory.

### 13.2 Applying Reconciliation

The Admin confirms the reconciliation with a reason.

The application:
1. Starts a database transaction.
2. Verifies Admin authorization.
3. Locks the product.
4. Locks all relevant batches.
5. Checks that stock has not changed since preview.
6. Revalidates all allocations.
7. Creates an inventory reconciliation record.
8. Applies each batch addition or removal.
9. Creates separate adjustment batches for additions.
10. Records batch-level reconciliation allocations.
11. Records immutable FIFO batch movements.
12. Updates product stock.
13. Verifies product and batch consistency.
14. Commits the transaction.

A previously generated preview is not trusted without revalidation.

### 13.3 Unknown-Cost Reconciliation Additions

When physical stock is higher than recorded stock, an Admin can allocate an addition without selecting an existing batch.

This creates a new adjustment batch with NULL purchase cost.

When stock is removed, a specific batch must be selected.

### 13.4 Reconciliation History

The system preserves:
- Previous stock.
- Physical stock.
- Quantity difference.
- Reason.
- Responsible Admin.
- Individual batch allocations.
- Previous and resulting batch quantities.
- Historical unit costs.

## 14. Supplier Returns

Source: src/main/supplierReturns.ts

Supplier returns remove physical stock from a specific FIFO batch.

An active Admin is required.

The operation supports:
- Partial return.
- Return of all remaining quantity.

When returning all remaining stock, the backend retrieves the current eligible quantity instead of trusting the quantity displayed by the interface.

### 14.1 Supplier Return Process

The application:
1. Validates the Admin.
2. Locks the product.
3. Checks product/FIFO consistency.
4. Locks the selected batch.
5. Validates the return quantity.
6. Checks the remaining batch quantity.
7. Reduces batch remaining quantity.
8. Reduces product stock.
9. Records a stock movement.
10. Records the supplier return.
11. Records the FIFO batch movement.
12. Verifies inventory consistency.
13. Commits the transaction.

The return preserves supplier name, invoice number and historical batch cost.

### 14.2 Supplier Return Corrections

The Admin can correct the effective quantity of an existing supplier return.

If the corrected return quantity decreases:
- Previously returned stock is restored to inventory.

If the corrected return quantity increases:
- Additional stock is removed.

The system calculates a maximum safe quantity using the original batch quantity, active sales, other removals and other additions.

It prevents restoration of stock that has already been consumed by sales or other inventory movements.

Every correction records:
- Previous return quantity.
- New return quantity.
- Quantity difference.
- Stock movement.
- Reason.
- Admin.
- Timestamp.

### 14.3 Supplier Financial Settlement

Important limitation:

The inspected supplier return module records physical inventory only.

Supplier financial settlement is not included in createSupplierReturn or correctSupplierReturn.

The return record must not be treated as proof that a supplier refund or financial credit has been received.

## 15. Immutable FIFO Batch Movement History

The product_batch_movements table records batch-level quantity changes.

Movement records include:
- Batch ID.
- Movement type.
- Quantity change.
- Previous quantity.
- Resulting quantity.
- Source type.
- Source record ID.
- Idempotency key.
- Associated stock movement.
- Associated sale or return when applicable.
- Reason.
- Responsible user.
- Timestamp.

The unique idempotency key helps prevent duplicate ledger entries.

The database validates the quantity balance:

Resulting Quantity = Previous Quantity + Quantity Change

The batch activity history combines relevant events from:
- Supplier purchases.
- Stock additions.
- Stock removals.
- Sales.
- Voided sales.
- Batch corrections.
- Expiry corrections.
- Supplier returns.
- Supplier return corrections.
- Metadata changes.
- Physical reconciliation.

## 16. Selling Price and Purchase Cost Management

The application uses two different pricing levels.

### 16.1 Batch-Level Purchase Cost

Purchase cost is stored independently for every FIFO batch.

Different batches of the same product can have different purchase costs.

The Admin can correct the purchase cost of a selected batch through Manage FIFO Batch.

Purchase cost corrections preserve historical transaction costs and maintain batch adjustment history.

### 16.2 Product-Level Selling Price

Selling price is stored at the product level, not independently for each FIFO batch.

The Admin can edit the product selling price through the product pricing interface.

The updated selling price applies to the entire product, including all its existing FIFO batches.

For example:

| FIFO Batch | Purchase Cost | Selling Price |
|---|---:|---:|
| Batch A | 100,000 LBP | 160,000 LBP |
| Batch B | 120,000 LBP | 160,000 LBP |
| Batch C | 135,000 LBP | 160,000 LBP |

Changing the product selling price updates the selling price used for all batches of that product.

It does not change the individual purchase costs of those batches.

### 16.3 Selling Price History

Selling price changes are recorded in product_price_history.

The history preserves:
- Product ID.
- Change type.
- Previous selling price.
- New selling price.
- Responsible Admin.
- Timestamp.

This provides traceability for product pricing changes.

### 16.4 Pricing Model Summary

The application intentionally separates:

- Purchase cost: batch-specific.
- Selling price: product-wide and shared across all batches.

This design allows FIFO to calculate inventory costs using the actual historical purchase cost of each batch while maintaining one consistent selling price for the product.

## 17. Inventory Security and Transaction Safety

Sensitive inventory operations require an active Admin.

The implementation uses:
- PostgreSQL transactions.
- Row-level locking.
- Quantity validation.
- Batch ownership validation.
- Stock consistency checks.
- Historical allocation records.
- Immutable batch movement records.
- Administrative correction reasons.

Failed operations are rolled back.

This protects inventory from partially completed batch corrections and reconciliation operations.

## 18. Verification Status and Outstanding Work

The inspected source confirms implementation of:
- FIFO batch consumption.
- Batch-level cost snapshots.
- Manual stock additions and removals.
- Batch-specific quantity corrections.
- Batch purchase cost corrections.
- Supplier and invoice metadata corrections.
- Expiry alert management.
- Physical stock reconciliation.
- Supplier return corrections.
- Batch activity history.
- FIFO stock consistency validation.

The following areas require separate functional verification before production deployment:

- FIFO allocation across multiple batches.
- Sales involving virtual offer components.
- Expired batch warning behavior in the actual interface.
- Batch cost corrections with existing historical allocations.
- Batch quantity corrections after previous sales.
- Physical reconciliation with multiple batch allocations.
- Supplier return corrections after subsequent sales.
- Inventory restoration after receipt voiding.
- Product stock versus FIFO remaining quantity consistency.

Supplier purchase creation and invoice processing require additional inspection of their dedicated purchase implementation before this document can be considered a complete purchasing specification.
