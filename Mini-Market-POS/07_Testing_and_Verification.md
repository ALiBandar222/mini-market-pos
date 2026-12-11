# 07 - Testing and Verification

## 1. Overview

This section documents the testing procedures, previously performed functional checks, available testing utilities, known issues and outstanding verification requirements.

Testing is divided into:

- Manual functional testing.
- Database restoration testing.
- Financial verification.
- Inventory and FIFO verification.
- Hardware testing.
- Production acceptance testing.

Source code inspection and successful compilation are not considered proof that every business workflow has passed functional testing.

## 2. Build and Static Verification

The project provides the following commands:

| Command | Purpose |
|---|---|
| npm run typecheck | TypeScript verification |
| npm run typecheck:node | Main process type checking |
| npm run typecheck:web | Renderer type checking |
| npm run lint | ESLint checks |
| npm run build | Type checking and production build |
| npm run build:win | Windows installer generation |

A production build was previously executed successfully.

The build completed:
- Main process compilation.
- Preload compilation.
- Renderer compilation.
- Node TypeScript checking.
- Web TypeScript checking.

A successful build does not independently verify database operations or physical hardware behavior.

## 3. Manual Functional Testing

The application has been developed and tested through interactive workflows using the development database.

The testing areas include:

### 3.1 Product and Inventory Testing

- Product creation.
- Product editing.
- Category management.
- Stock additions.
- Stock removals.
- Stock adjustments.
- Inventory history.
- FIFO batch management.

### 3.2 Sales Testing

- Ordinary cash sales.
- USD payments.
- LBP payments.
- Mixed-currency payments.
- Receipt generation.
- Receipt correction.
- Receipt voiding.
- Inventory restoration.

### 3.3 Customer Credit Testing

- Customer registration.
- Unpaid credit receipts.
- Partially paid credit receipts.
- Initial customer payments.
- Subsequent repayments.
- Mixed-currency repayments.
- Payment correction.
- Outstanding debt calculations.

### 3.4 Cash Drawer Testing

- Drawer opening.
- Opening balances in USD and LBP.
- Cash inflows.
- Cash outflows.
- Customer repayment movements.
- Expense movements.
- Expected balance calculations.
- Physical closing balance.
- Drawer reconciliation.

### 3.5 Reporting Testing

- Daily sales.
- Transaction counts.
- Payment summaries.
- Cash movement summaries.
- Customer debt reporting.
- Gross profit.
- Cost of goods sold.
- Profit and Loss reporting.
- Missing historical cost handling.

### 3.6 Hardware Testing

- Printer discovery.
- Receipt image printing.
- Paper feeding.
- Paper cutting.
- Cash drawer activation.
- Customer display connection.
- Welcome message.
- Current transaction total.
- Thank-you message.

## 4. Database Restoration Testing

Source file:

`scripts/restore-test-database.ps1`

The project includes a dedicated PostgreSQL backup restoration test utility.

### 4.1 Restoration Process

The script accepts a backup file path as a mandatory parameter.

It uses:
- PostgreSQL pg_restore.
- PostgreSQL createdb.
- Database settings from the project .env file.

The target database is fixed:

`mini_market_restore_script_test`

### 4.2 Safety Protections

The script includes several protections:

1. It checks that the backup file exists.
2. It checks that the .env file exists.
3. It verifies that the PostgreSQL utilities are available.
4. It requires a configured database password.
5. It uses a dedicated restoration-test database name.
6. It refuses to continue if the target database already exists.
7. It uses pg_restore with --exit-on-error.
8. It removes PGPASSWORD from the process environment after execution.

### 4.3 Restoration Isolation

The restoration utility does not use the configured live database name as its restoration target.

It creates a separate database dedicated to restoration testing.

The script does not automatically delete the restored database.

This allows the restored database to be inspected after the restoration process.

### 4.4 Restoration Limitations

The script currently confirms successful execution of the PostgreSQL restoration command.

It does not independently verify:
- Every restored table.
- Row counts.
- Foreign key consistency.
- Application startup against the restored database.
- Financial report consistency.
- FIFO batch consistency.
- Hardware integration.

These checks should be performed after restoration.

## 5. Test Evidence and Result Classification

Testing results must be classified using the following categories:

### Passed

A test is considered passed when:
- The expected operation completed.
- The resulting database records were verified.
- Related inventory or financial balances were checked where applicable.
- No unresolved issue affected the expected result.

### Partially Passed

A test is partially passed when:
- The main operation worked.
- Some behavior was incorrect or incomplete.
- A known issue remains.

### Pending

A test is pending when:
- It has not been performed.
- Its result was not recorded.
- Its expected database effects have not been independently verified.

### Not Applicable

A test is not applicable to the selected hardware configuration or deployment environment.

## 6. Known Testing Areas Requiring Further Verification

The following scenarios require explicit final verification:

### Sales and Payments

- Cash sale in USD.
- Cash sale in LBP.
- Mixed-currency cash sale.
- Customer credit sale with no initial payment.
- Customer credit sale with partial payment.
- Customer credit sale with full payment.
- Customer repayment in USD.
- Customer repayment in LBP.
- Mixed-currency customer repayment.
- Overpayment rejection.

### Financial Corrections

- Customer payment correction.
- Receipt total increase.
- Receipt total decrease.
- Correction settlement in the drawer.
- Receipt void with full cash payment.
- Receipt void with partial credit payment.
- Receipt void with no initial payment.
- Cash reversal verification.

### Inventory and FIFO

- Sale consuming one batch.
- Sale consuming multiple batches.
- Virtual offer component allocation.
- Manual stock removal.
- Manual stock addition.
- Batch cost correction.
- Batch quantity correction.
- Physical stock reconciliation.
- Supplier return.
- Supplier return correction.
- Inventory restoration after voiding.
- Product stock versus remaining FIFO batch consistency.

### Reporting

- Credit sales included in reportable revenue.
- Customer repayments separated from original sales.
- Voided receipts excluded from revenue.
- Refunded receipts excluded from revenue.
- FIFO-based COGS verification.
- Missing batch cost handling.
- USD expense exchange-rate handling.
- Net profit verification.

### Hardware

- Complete receipt printing.
- Correct paper feeding.
- Correct paper cutting.
- Cash drawer opening.
- Printer SDK availability.
- Customer display physical communication.
- Customer display protocol verification.
- Hardware operation during consecutive transactions.

## 7. Automated Testing Status

The inspected source directory did not reveal a dedicated automated unit or integration testing suite.

The project currently relies heavily on:
- Manual functional testing.
- Database inspection.
- SQL verification.
- Build and TypeScript checks.
- Hardware diagnostics.
- Dedicated database restoration testing.

A formal automated testing suite remains a possible future improvement.

## 8. Production Acceptance Testing

Before deployment, the following acceptance checks should be completed:

### Application

- [ ] Application starts successfully.
- [ ] Administrator login works.
- [ ] Cashier login works.
- [ ] User permissions are enforced.
- [ ] Store settings are correct.

### Database

- [ ] Production database is clean.
- [ ] Schema initialization succeeds.
- [ ] Backup is created.
- [ ] Backup restoration is tested separately.
- [ ] Restored database can be inspected.
- [ ] No synthetic test transactions exist in production.

### Sales and Finance

- [ ] Cash payments verified.
- [ ] Mixed-currency payments verified.
- [ ] Credit sales verified.
- [ ] Customer repayments verified.
- [ ] Receipt void and refund workflows verified.
- [ ] Drawer closing verified.
- [ ] Financial reports reconciled.

### Inventory

- [ ] FIFO batch allocation verified.
- [ ] Batch costs verified.
- [ ] Expiry warnings verified.
- [ ] Inventory reconciliation verified.
- [ ] Supplier return workflows verified.
- [ ] Stock restoration verified.

### Hardware

- [ ] Printer discovered.
- [ ] Complete receipt printed.
- [ ] Paper feeding verified.
- [ ] Paper cutting verified.
- [ ] Cash drawer verified.
- [ ] Customer display verified.

### Final Deployment

- [ ] Production database backup preserved.
- [ ] Database credentials configured securely.
- [ ] Third-party printer SDK dependency restored.
- [ ] Application installer tested.
- [ ] Application startup after installation verified.

## 9. Testing Principles

The following principles apply to all future testing:

1. Never use the production database for destructive tests.
2. Use a separate test database for restoration and functional testing.
3. Preserve the verified production backup.
4. Verify database effects after important financial operations.
5. Verify product stock against FIFO batch quantities.
6. Verify cash movements against drawer balances.
7. Preserve historical transaction and correction records.
8. Record failures and unexpected results.
9. Do not classify untested functionality as passed.
10. Repeat affected tests after significant code changes.

## 10. Verification Status

This document records the testing approach and verification requirements based on the inspected project files and previous development work.

It is not a certification that every listed scenario has passed.

Final production acceptance requires completion and recording of the relevant outstanding checks.
