# 10 - Development History and Pending Work

## 1. Overview

This section records the major development areas, architectural decisions, implemented improvements, repository organization and outstanding work.

The development history is based on inspected source code, configuration files and recorded development activities.

It is not intended to represent a complete Git commit history.

## 2. Major Development Milestones

### 2.1 Initial Application Architecture

The application was established using:
- Electron.
- React.
- TypeScript.
- PostgreSQL.
- Electron Vite.
- electron-builder.

The architecture separates:
- Main process.
- Preload communication.
- Renderer interface.
- Database operations.
- Shared application logic.
- External hardware helpers.

### 2.2 Sales and Checkout Development

The sales module evolved to support:
- Product checkout.
- Barcode-based product selection.
- Cash payments.
- USD and LBP payments.
- Mixed-currency payments.
- Receipt discounts.
- Saved open receipts.
- Virtual product offers.
- Receipt correction.
- Receipt voiding.

### 2.3 Customer Credit Management

Customer credit functionality introduced:
- Customer registration.
- Customer accounts.
- Credit receipts.
- Initial credit payments.
- Partial payments.
- Subsequent repayments.
- Mixed-currency repayments.
- Outstanding debt calculations.
- Payment corrections.
- Payment audit history.

The database was extended to preserve the relationship between customers, receipts, payments and cash drawer movements.

### 2.4 Cash Drawer Development

The shared cash drawer system supports:
- Opening balances.
- USD and LBP movements.
- Drawer exchange-rate snapshots.
- Cash inflows.
- Cash outflows.
- Sales collections.
- Customer repayments.
- Drawer-funded expenses.
- Physical closing balances.
- Drawer reconciliation.

A database partial unique index prevents multiple open drawer sessions.

### 2.5 Financial Reporting Development

The reporting system was extended to distinguish:
- Sales revenue.
- Payments collected.
- Outstanding customer debt.
- Cost of goods sold.
- Gross profit.
- Operating expenses.
- Net profit.

Historical FIFO costs are used for COGS calculations.

Missing or inconsistent historical costs prevent the application from presenting incomplete profit calculations as complete results.

### 2.6 FIFO Inventory Development

Inventory management evolved from product-level stock quantities into batch-level inventory management.

The FIFO implementation introduced:
- Purchase batches.
- Opening batches.
- Adjustment batches.
- Historical unit costs.
- Exact sale allocations.
- Batch-specific cost corrections.
- Quantity corrections.
- Expiry alerts.
- Supplier and invoice metadata history.
- Supplier returns.
- Physical stock reconciliation.
- Immutable batch movement history.

The system preserves historical cost information for previous transactions.

### 2.7 Virtual Product Offers

The virtual offer system introduced:
- Offer definitions.
- Multiple product components.
- Offer selling prices.
- Percentage and fixed profit configuration.
- Offer checkout.
- Component-level FIFO consumption.
- Immutable sale snapshots.
- Offer correction history.

This allows a single commercial receipt line to consume several underlying inventory products.

### 2.8 Hardware Integration

Separate C# helper applications were developed for:
- Thermal receipt printing.
- Physical cash drawer activation.
- Customer-facing serial display.

The printer helper integrates with a third-party native SDK.

The customer display helper implements serial communication and DSP-800 command formatting.

Both integrations require final verification on the actual deployment hardware.

### 2.9 Backup and Recovery Development

The backup system evolved to include:
- Manual database backups.
- Scheduled daily backups.
- Backup history.
- Backup archive verification.
- Isolated restoration tests.
- Staged restoration.
- Safety backups.
- Recovery database preservation.
- Automatic rollback attempts.

The background backup mode is activated using:

`--backup-mode`

## 3. Important Architectural Decisions

### 3.1 Separate Financial and Inventory Records

Sales revenue is stored independently from cash movements.

Customer repayments are recorded separately from original receipt payments.

FIFO allocations preserve the actual inventory costs associated with sales.

This separation improves financial traceability.

### 3.2 Historical Snapshot Preservation

The system uses historical records to avoid relying exclusively on current product information.

Examples:
- Sale item purchase costs.
- FIFO batch allocations.
- Customer payment exchange rates.
- Cash drawer exchange rates.
- Offer snapshots.
- Receipt audit records.
- Expense audit records.

### 3.3 Transactional Database Operations

Important financial and inventory operations use PostgreSQL transactions.

The application uses:
- BEGIN.
- COMMIT.
- ROLLBACK.
- Row-level locking.
- Database constraints.
- Unique indexes.
- Idempotency keys.

These mechanisms protect important operations against partial database updates and selected concurrency problems.

### 3.4 Secure Main Process Communication

The Electron application separates the renderer from backend operations.

Sensitive operations are handled through IPC handlers in the Main Process.

The application uses session-based authorization and role checks.

### 3.5 Separate Production Database Configuration

Development configuration uses environment variables.

The packaged application uses a separate production configuration stored in the Windows application-data directory.

Production database passwords are encrypted through Electron safeStorage.

### 3.6 Hardware Process Separation

Printer and customer display operations are delegated to external helper processes.

This keeps hardware-specific communication separate from the main React interface.

## 4. Repository Organization

The public source repository is intended to contain maintainable application code and development configuration.

Important directories:

| Directory | Purpose |
|---|---|
| src/main | Backend and database operations |
| src/preload | Electron preload communication |
| src/renderer | React application interface |
| src/shared | Shared application logic |
| resources | Runtime resources and scripts |
| printer-helper | Printer helper source |
| customer-display-helper | Customer display helper source |
| scripts | Database maintenance and backup scripts |
| build | Application packaging resources |
| Mini-Market-POS | Technical documentation |

### 4.1 Files Excluded from GitHub

The .gitignore configuration excludes:
- node_modules.
- dist.
- out.
- release.
- Environment files.
- Database backups and exports.
- Development archives.
- Synthetic performance datasets.
- Generated helper binaries and build directories.
- Temporary development folders.
- Printer SDK binaries.

### 4.2 Printer SDK Exclusion

The third-party printer SDK is excluded because its redistribution rights have not yet been verified.

The repository retains the printer helper source code and its SDK integration interface.

The native SDK must be obtained through an authorized source before rebuilding a complete deployment package.

### 4.3 Database and Test Data Protection

Operational database backups and synthetic test data must remain outside the public repository.

The production database must not be populated with synthetic performance-test records.

A clean production database must be prepared independently.

## 5. Development and Maintenance Commands

The main development commands are:

| Command | Purpose |
|---|---|
| npm install | Install project dependencies |
| npm run dev | Start development application |
| npm run lint | Run ESLint |
| npm run typecheck | Verify TypeScript |
| npm run build | Build application |
| npm run build:unpack | Generate unpacked application |
| npm run build:win | Generate Windows installer |

The package also defines macOS and Linux build commands.

Windows remains the primary deployment target.

## 6. Known Limitations

The following limitations were identified during source inspection and previous testing.

### 6.1 Hardware

- Printer SDK redistribution rights remain unverified.
- Customer display protocol is not marked verified in its implementation.
- The final deployment serial port must be confirmed.
- Complete physical hardware acceptance testing remains necessary.

### 6.2 Financial Management

- Customer debt payment corrections do not support closed drawer sessions.
- Drawer-funded expense corrections and voids require the original drawer to remain open.
- Missing historical FIFO costs can prevent complete profitability calculations.
- Missing saved USD expense exchange rates can prevent final net profit calculation.

### 6.3 Inventory

- Product selling prices are intentionally stored at product level and shared across all FIFO batches. Purchase costs remain batch-specific.
- Supplier returns record physical stock changes but do not implement supplier financial settlement.
- Manual adjustment batches can have unknown historical purchase costs.

### 6.4 Testing

- A dedicated automated unit and integration test suite was not identified in the inspected source directory.
- Functional acceptance testing is still required for several financial, inventory and hardware scenarios.

### 6.5 Release Configuration

The current configuration still contains placeholder release metadata:

- Application ID: com.electron.app.
- Author: example.com.
- Homepage: https://electron-vite.org.
- Update provider: https://example.com/auto-updates.

These values must be reviewed before commercial release.

### 6.6 Customer Display Status Reporting

The customer display total IPC handler currently returns a simulation mode value, whereas the welcome and thank-you handlers return physical mode.

This inconsistency should be reviewed and corrected if the interface relies on these mode values to represent the physical display status.

## 7. Future Improvements

Potential future improvements include:

1. Dedicated automated testing.
2. Expanded financial reconciliation tests.
3. Additional post-restoration database integrity checks.
4. A complete physical hardware acceptance suite.
5. Improved application release metadata.
6. Verified software update infrastructure.
7. A documented printer SDK dependency restoration procedure.
8. Additional deployment diagnostics.
9. Supplier financial settlement integration.
10. Expanded operational monitoring.
11. Improved deployment and maintenance documentation.

These are recommendations and should not be interpreted as currently implemented features.

## 8. Final Production Readiness Requirements

Before handing the application to the client, complete the following:

### Source Code
- [ ] Public repository initialized.
- [ ] Git ignore rules verified.
- [ ] No passwords committed.
- [ ] No database backups committed.
- [ ] No synthetic performance data committed.
- [ ] Printer SDK licensing reviewed.
- [ ] Production release metadata reviewed.

### Application
- [ ] Type checking passes.
- [ ] Lint checks reviewed.
- [ ] Production build succeeds.
- [ ] Windows installer tested.
- [ ] First-time setup tested.
- [ ] Administrator account creation verified.

### Database
- [ ] Clean production database prepared.
- [ ] Database schema initialized.
- [ ] Store settings configured.
- [ ] Initial database backup created.
- [ ] Restoration tested separately.
- [ ] Synthetic data excluded.

### Financial Operations
- [ ] Sales verified.
- [ ] Credit and repayment workflows verified.
- [ ] Receipt corrections verified.
- [ ] Receipt voiding verified.
- [ ] Drawer reconciliation verified.
- [ ] Financial reports reconciled.

### Inventory
- [ ] FIFO allocation verified.
- [ ] Batch corrections verified.
- [ ] Expiry alerts verified.
- [ ] Supplier returns verified.
- [ ] Physical reconciliation verified.

### Hardware
- [ ] Printer SDK restored from an authorized source.
- [ ] Complete receipt printing verified.
- [ ] Paper feeding and cutting verified.
- [ ] Cash drawer verified.
- [ ] Customer display verified.

### Final Handover
- [ ] Application installed on the deployment computer.
- [ ] Database connection verified.
- [ ] Admin and cashier accounts configured.
- [ ] Store exchange rate configured.
- [ ] Backup procedure demonstrated.
- [ ] Recovery procedure documented.
- [ ] Client handover completed.

## 9. Development History Status

The documented development milestones describe the major functional areas and architectural decisions visible in the current project.

They do not represent a verified chronological Git commit history.

Further development should preserve:
- Financial accuracy.
- Inventory consistency.
- Historical transaction information.
- Database integrity.
- Security.
- Hardware compatibility.
- Production data protection.

## 10. Conclusion

The application has developed into a multi-module desktop POS system with integrated sales, customer credit, cash management, purchasing, FIFO inventory, financial reporting, hardware integration and database recovery capabilities.

The architecture separates the user interface, backend operations, database logic and hardware processes.

The technical documentation provides a reference for understanding, maintaining, testing and deploying the application.

Production readiness must be determined by completing the outstanding acceptance tests and verifying the final deployment environment.
