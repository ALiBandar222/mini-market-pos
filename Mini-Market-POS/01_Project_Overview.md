# 01 - Project Overview

## 1. Project Description

This project is a desktop Point of Sale (POS) application designed to manage retail store operations, sales transactions, inventory, customer accounts, cash management, purchasing, and financial reporting.

The application is developed as a desktop system with a local PostgreSQL database.

## 2. Technology Stack

| Component | Technology |
|---|---|
| Desktop framework | Electron |
| Frontend | React |
| Programming language | TypeScript |
| Backend | Electron Main Process |
| Database | PostgreSQL |
| Database driver | node-postgres (pg) |
| Build system | Electron Vite |
| Application packaging | electron-builder |
| Styling | CSS |
| Additional hardware tools | C# / .NET |

## 3. Main Application Modules

### 3.1 Sales and Checkout
- Product selection and barcode-based checkout.
- Cash and credit sales.
- USD and LBP payment handling.
- Mixed-currency payments.
- Discounts and promotional offers.
- Receipt generation and printing.

### 3.2 Customer Management
- Customer registration and management.
- Customer credit accounts.
- Initial credit payments.
- Partial and subsequent debt repayments.
- Payment corrections.
- Payment correction audit history.
- Outstanding debt tracking.

### 3.3 Inventory Management
- Product and category management.
- Stock tracking.
- FIFO batch management.
- Purchase cost tracking.
- Inventory adjustments.
- Stock restoration following receipt voids.
- Supplier returns.

### 3.4 Cash Management
- Shared cash drawer management.
- Drawer opening and closing.
- USD and LBP cash movements.
- Cash inflows and outflows.
- Drawer reconciliation.
- Cashier accountability.

### 3.5 Purchasing and Suppliers
- Supplier management.
- Purchase recording.
- Purchase batch creation.
- Supplier return management.
- Inventory cost tracking.

### 3.6 Financial Reporting
- Sales reports.
- Revenue and payment summaries.
- Cash movement reports.
- Cashier performance.
- Expense reporting.
- Inventory and profitability information.

### 3.7 Administration
- Administrator and cashier accounts.
- User permissions.
- Store settings.
- Database configuration.
- Backup and restoration functionality.

## 4. Hardware Integration

The application includes separate helper applications for:

### Receipt Printer
- C# printer helper.
- External printer SDK dependency.
- Windows printer integration.

### Customer Display
- C# customer display helper.
- Serial communication.
- DSP-800 protocol implementation.

The printer SDK is a third-party dependency and is excluded from the public source repository until its redistribution permissions are verified.

Instructions for obtaining and configuring this dependency must be maintained separately.

## 5. Database

The application uses PostgreSQL.

The database contains operational information including:
- Users and permissions.
- Products and categories.
- Sales and sale items.
- Customer accounts and debt payments.
- Cash drawers and cash movements.
- Purchase records and inventory batches.
- Expenses and supplier information.
- Audit and correction history.

The database schema is initialized through the application's database initialization logic.

## 6. Application Structure

| Directory | Responsibility |
|---|---|
| src/main | Backend operations and database logic |
| src/preload | Secure communication between Electron processes |
| src/renderer | React user interface |
| src/shared | Shared application types and logic |
| resources | Runtime hardware resources and scripts |
| printer-helper | Printer helper source project |
| customer-display-helper | Customer display source project |
| scripts | Database maintenance scripts |
| build | Application icons and packaging resources |

## 7. Development and Build Commands

Install dependencies:

```powershell
npm install
```

Start development:

```powershell
npm run dev
```

Run type checking and production build:

```powershell
npm run build
```

Build Windows installer:

```powershell
npm run build:win
```

## 8. Deployment Environment

The application targets Windows desktop deployment.

The deployment requires:
- Node.js development environment for source builds.
- PostgreSQL database server.
- Correct database configuration.
- Required .NET runtime components or self-contained helper executables.
- Compatible receipt printer hardware.
- Compatible customer display hardware when used.

## 9. Data Protection

- Database credentials must not be committed to source control.
- Actual database backups must remain outside the source repository.
- Production data must be separated from synthetic test data.
- Database restoration must follow a verified recovery procedure.
- Important financial corrections must preserve audit history.

## 10. Documentation Status

This document describes the current project structure and implemented application areas based on the inspected source files and previous functional testing.

Detailed technical behavior, test evidence, limitations, and deployment requirements are documented in the following sections.

Features must not be considered fully verified solely because they are listed here.
