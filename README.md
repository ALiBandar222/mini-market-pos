# Mini-Market POS

A desktop point-of-sale and store-management application built with
**Electron, React and TypeScript** for mini-market operations.

Mini-Market POS brings checkout, inventory, FIFO batch tracking,
customer credit, cash management and financial reporting together in one
desktop application.

## Main Features

### Point of Sale

- Cashier sign-in using individual cashier accounts and PINs.
- Barcode scanning and product search.
- Multiple open receipts.
- Quick Products and virtual offers.
- Add or deduct quantity from a selected receipt item.
- Supports piece-based and weight-based products. For kg-based items,
  the cashier enters the required amount as a value greater than zero.
- Discounts and deductions.
- Cash payments in USD, LBP or mixed currencies.
- Credit sales linked to customer accounts.
- Receipt printing and retry printing.

### Products, Categories and Offers

- Create and manage products, barcodes, categories and unit types.
- Configure minimum-stock alerts and selling prices.
- Create virtual offers from existing products without physically
  assembling stock.
- Product and category activation/deactivation controls.

**Deactivation behaviour:** Deactivating a product freezes it across the
system: it cannot be edited, sold or used until reactivated.
Deactivating a category also freezes the category and its related
products until the category is reactivated.

### Inventory and FIFO

- FIFO inventory batches with batch-specific purchase costs.
- Product-level selling prices shared across the product's batches.
- Supplier purchases and manual stock additions.
- Batch expiry and alert dates.
- Supplier returns.
- Batch cost, quantity, supplier, invoice and expiry corrections with
  activity history.
- Physical stock reconciliation with batch-level allocation.
- Product stock history and batch activity history.

### Customer Accounts

- Customer directory and account history.
- Credit sales with zero, partial or full initial payment.
- Outstanding debt tracking.
- USD, LBP and mixed-currency repayments.
- Payment correction history.

### Cash and Expenses

- Shared cash drawer with USD and LBP balances.
- Opening balances, manual cash-in and cash-out movements.
- Cash drawer closing and physical reconciliation.
- Detailed cash transaction history.
- Expenses paid from the shared drawer or outside the drawer.
- Expense editing, cancellation and history.

### Reports and Administration

- Dashboard and daily sales overview.
- Cashier management and cashier performance.
- Sales history, receipt editing and receipt voiding.
- Financial reports including sales revenue, cost of goods sold, gross
  profit, operating expenses and net profit.
- Financial analytics and cash-flow summaries.
- Currency exchange-rate settings.
- Database backup, backup verification and test-restore workflow.

## Technology

- **Desktop runtime:** Electron
- **Frontend:** React
- **Language:** TypeScript
- **Build tooling:** electron-vite / Vite
- **Database:** PostgreSQL
- **Additional components:** Local hardware integration helpers for
  supported printer and customer-display workflows

## Project Documentation

Detailed technical and user documentation is maintained in the
`Mini-Market-POS` directory.

### Technical Documentation

The technical documentation covers:

- Project overview
- System architecture
- Database and data model
- Business logic and financial management
- Inventory and FIFO management
- Hardware integration
- Testing and verification
- Backup and recovery
- Installation and deployment
- Development history and pending work

The directory also contains the **Mini-Market POS Complete Technical
Report** PDF.

### User Manuals

Open `Mini-Market-POS/User Manuals` for:

- `Mini_Market_POS_Admin_User_Manual.pdf` --- administrator workflows.
- `Mini_Market_POS_Cashier_User_Manual.pdf` --- cashier checkout and
  payment workflows.
- Matching Markdown versions for editing.

## Development Setup

### Prerequisites

Before setting up the project, ensure that the development computer has:

- Node.js and npm installed.
- PostgreSQL installed and running.
- Access to the project database configuration required by the
  application.

### Install dependencies

```bash
npm install
```

### Configure the database

Review `.env.example` and the installation/deployment documentation
before configuring the local database connection.

- Create or select the intended PostgreSQL database.
- Configure the required connection settings locally.
- Do not commit `.env` files, database passwords, production
  credentials, or database backups to Git.

### Start the development application

```bash
npm run dev
```

### Type-check and build

```bash
npm run build
```

The build command runs the project's TypeScript checks and then creates
the Electron application build.

For platform-specific packaging commands, inspect the scripts defined in
`package.json` and use the command supported by the current project and
target operating system.

## Important Data and Production Notes

- Use a dedicated production database for the shop.
- The production database should start with the intended clean
  operational state; do not copy development or synthetic test
  transactions into it.
- Preserve the database schema, required application settings and
  administrator access during production preparation.
- Create and verify a backup before migrations, major updates or risky
  data changes.
- Test database restoration only against an isolated test database,
  never by overwriting the live production database.
- Keep additional backups outside the POS computer.
- Never publish passwords, PINs, database credentials, private
  customer data or production database backups.

## Repository Structure

The following is a simplified view of the main project directories.
Generated output, dependencies, local backups and temporary development
folders are intentionally omitted.

```text
mini-market-pos/
├── build/                      # Build and packaging resources
├── customer-display-helper/    # Customer display helper project
├── printer-helper/             # Printer helper project
├── resources/
│   ├── customer-display/       # Customer display runtime files
│   ├── printer-helper/         # Printer helper runtime files
│   └── scripts/                # Resource-related scripts
├── scripts/                    # Project maintenance and deployment scripts
├── src/
│   ├── main/                   # Electron main process and application logic
│   ├── preload/                # Electron preload and secure IPC bridge
│   ├── renderer/               # React user interface
│   └── shared/                 # Shared types and utilities
├── Mini-Market-POS/            # Technical documentation, report and user manuals
├── package.json                # Project scripts and dependencies
└── README.md
```

This is a simplified overview, not a complete file listing. Refer to the
technical documentation and current source code for implementation
details.

## License and Third-Party Components

Review the licensing terms for this repository and its third-party
dependencies before redistributing the application. Do not redistribute
third-party printer SDK files unless their license permits it.
