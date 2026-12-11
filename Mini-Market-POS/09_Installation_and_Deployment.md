# 09 - Installation and Deployment

## 1. Overview

The application is built using Electron, React and TypeScript.

The primary deployment target is Windows desktop computers.

The application is packaged using electron-builder and distributed through a Windows NSIS installer.

Main configuration files:

- package.json
- electron-builder.yml
- electron.vite.config.ts
- src/main/index.ts
- src/main/database.ts
- src/main/databaseConfig.ts
- src/main/schema.ts

## 2. Technology Requirements

### Development Environment

The development environment requires:
- Node.js and npm.
- PostgreSQL.
- TypeScript.
- Electron.
- Electron Vite.
- electron-builder.
- Windows development environment for Windows packaging.

### Runtime Environment

The installed application requires:
- Windows operating system.
- PostgreSQL database server.
- Valid database connection settings.
- Application runtime resources.
- Compatible printer hardware when printing is required.
- Compatible serial customer display when used.

## 3. Project Installation

### 3.1 Obtain Source Code

Obtain the project source repository and place it in the development directory.

The project contains:
- Application source code.
- Hardware helper source projects.
- Build configuration.
- Runtime resource directories.
- Database maintenance scripts.

### 3.2 Install Dependencies

From the project root:

`npm install`

The package manager installs dependencies using package.json and package-lock.json.

### 3.3 Development Mode

Start the application using:

`npm run dev`

The application runs through Electron Vite.

During development, database configuration is read through the environment-based database configuration mechanism.

## 4. Development Database Configuration

Source:

`src/main/database.ts`

Example environment configuration:

```env
DB_HOST=localhost
DB_PORT=5432
DB_NAME=mini_market_db
DB_USER=postgres
DB_PASSWORD=
```

The actual database password must be supplied locally.

The `.env` file is excluded from source control.

The `.env.example` file provides the expected variable names without containing a production password.

## 5. Production Database Configuration

Source:

`src/main/databaseConfig.ts`

The packaged application uses a separate configuration mechanism.

The production database settings are stored in:

`%APPDATA%\MiniMarketPOS\config\database.json`

The stored configuration contains:
- Host.
- Port.
- Database name.
- PostgreSQL username.
- Encrypted password.

### 5.1 Secure Password Storage

The application uses Electron safeStorage.

Before saving:
1. It checks whether encryption is available.
2. It validates the database configuration.
3. It encrypts the password.
4. It encodes the encrypted value as Base64.
5. It writes the configuration file.

The password is not stored as ordinary plaintext in this configuration file.

### 5.2 Loading Configuration

At startup:
1. The application checks whether the configuration file exists.
2. It verifies encryption availability.
3. It reads the saved configuration.
4. It decodes the encrypted password.
5. It decrypts the password through safeStorage.
6. It initializes the PostgreSQL connection pool.

The configuration file is stored outside the application's installation directory.

## 6. First-Time Production Setup

Source:

`src/main/index.ts`

When the packaged application starts without a production database configuration, it opens the first-time database setup interface.

The setup process is:

1. Launch the installed application.
2. Detect the missing production database configuration.
3. Display the database setup interface.
4. Enter PostgreSQL connection details.
5. Test the entered database configuration.
6. Save the configuration after a successful connection.
7. Encrypt the database password.
8. Restart the application.
9. Load the saved production configuration.
10. Initialize the PostgreSQL connection pool.
11. Verify the database connection.
12. Initialize database tables.

The application does not save a configuration when the connection test fails.

The setup handler also prevents replacing an existing production configuration through the initial setup operation.

## 7. Database Initialization

Source:

`src/main/schema.ts`

After connecting to PostgreSQL, the application calls:

`initializeDatabase()`

This function creates and updates the application's database structures.

The initialization includes:
- Users.
- Categories.
- Products.
- Store settings.
- Inventory movements.
- Sales.
- Payments.
- Cash drawers.
- Customers.
- Customer debt payments.
- Supplier purchases.
- FIFO batches.
- Supplier returns.
- Inventory reconciliation.
- Virtual offers.
- Audit history.

The schema uses conditional creation and ALTER TABLE operations to support existing database structures.

A fresh database should be initialized before the application is used operationally.

## 8. Initial Administrator Setup

The application checks whether an Admin account exists.

If no Admin exists, the initial administrator creation workflow is available.

The initial setup creates the first administrative account.

The authentication system stores password hashes rather than ordinary plaintext passwords.

After initial setup, the Admin can manage:
- Cashier accounts.
- Products.
- Categories.
- Store settings.
- Cash drawer sessions.
- Inventory.
- Expenses.
- Reports.
- Customer credit.
- FIFO batch management.

## 9. Production Database Preparation

The production database must be prepared separately from the development and synthetic test databases.

Recommended preparation procedure:

1. Create the production PostgreSQL database.
2. Verify the PostgreSQL user and permissions.
3. Connect the installed application to the intended database.
4. Initialize the schema.
5. Complete the initial Admin setup.
6. Configure the exchange rate.
7. Verify database connectivity.
8. Create a verified initial backup.
9. Confirm that no synthetic test transactions exist.

The existing development and verified backup databases must remain untouched during production preparation.

## 10. Application Build

The project provides the following build commands.

### Type Checking

`npm run typecheck`

Runs:
- Node TypeScript checking.
- Renderer TypeScript checking.

### Development Build

`npm run build`

Runs type checking followed by Electron Vite production compilation.

### Unpacked Build

`npm run build:unpack`

Creates an unpacked application directory.

### Windows Installer

`npm run build:win`

Builds the application and generates a Windows installer.

### Other Platforms

The package also defines:
- npm run build:mac
- npm run build:linux

The primary deployment target remains Windows.

## 11. Electron Builder Configuration

Source:

`electron-builder.yml`

### 11.1 Application Identity

The current configuration defines:
- Application ID: com.electron.app
- Product name: mini-market-pos
- Windows executable name: mini-market-pos

These values should be reviewed before the final commercial release.

### 11.2 Packaged Resources

The packaging configuration includes:
- Printer helper resources.
- Customer display resources.
- Database restoration scripts.

The resources directory is configured for ASAR unpacking.

### 11.3 Windows Installer

The Windows target uses NSIS.

The configuration provides:
- Installer artifact naming.
- Application shortcut naming.
- Uninstall display name.
- Desktop shortcut creation.
- Windows application icon.

### 11.4 Excluded Development Files

The packaging configuration excludes selected development files and environment configuration.

The `.env` file and `.env.*` files are excluded from packaged application files.

The production database configuration is instead obtained through the installed application's first-time setup.

## 12. Hardware Runtime Deployment

### 12.1 Printer Helper

Runtime directory:

`resources/printer-helper/`

The packaged application expects:

`PrinterHelper.exe`

It also expects:

`printer.sdk.dll`

The native SDK must be restored from an authorized source before rebuilding the complete printer integration package.

Its redistribution permissions must be verified.

### 12.2 Customer Display Helper

Runtime directory:

`resources/customer-display/`

The packaged application expects:

`CustomerDisplayHelper.exe`

The required .NET runtime dependencies must also be present.

The customer display connection currently uses COM2 at 9600 baud.

The actual serial port must be verified on the deployment computer.

## 13. Customer Display Startup

The Electron Main Process starts the customer display helper as a child process.

In development, it looks inside the project's resources/customer-display directory.

In packaged mode, it looks inside the application's process.resourcesPath/customer-display directory.

The helper runs in persistent server mode.

Electron sends JSON commands through standard input and reads structured responses through standard output.

The application serializes display commands using a queue.

During application shutdown, it attempts to send a shutdown command and waits for the helper to exit.

If the helper does not close within the configured timeout, Electron terminates the process.

## 14. Application Startup and Shutdown

### 14.1 Startup

The startup process includes:

1. Electron initialization.
2. Production database configuration check.
3. PostgreSQL connection pool initialization.
4. Database connection verification.
5. Database schema initialization.
6. Authentication setup.
7. IPC handler registration.
8. Main application window creation.

The application uses a maximized BrowserWindow after its ready-to-show event.

### 14.2 Shutdown

Before quitting, the application:
1. Stops the persistent customer display helper.
2. Closes the PostgreSQL connection pool.
3. Quits Electron.

This helps prevent abandoned helper processes and database connections.

## 15. Deployment Verification

Before releasing the installer:

### Application
- Verify installation.
- Verify desktop shortcut.
- Verify application startup.
- Verify application shutdown.
- Verify uninstallation.

### Database
- Verify PostgreSQL connectivity.
- Verify first-time configuration.
- Verify password encryption.
- Verify schema initialization.
- Verify initial Admin creation.
- Verify backup creation.

### Hardware
- Verify printer helper availability.
- Verify printer SDK availability.
- Verify receipt printing.
- Verify paper feeding and cutting.
- Verify cash drawer opening.
- Verify customer display connection.

### Business Operations
- Verify sales.
- Verify credit sales.
- Verify repayments.
- Verify inventory.
- Verify FIFO.
- Verify cash drawer reconciliation.
- Verify financial reports.

## 16. Known Deployment Considerations

The following items require attention before a commercial release:

1. The printer SDK must be obtained from an authorized source.
2. The printer SDK redistribution rights remain unverified.
3. The customer display protocol is marked unverified in its source.
4. The final deployment COM port must be confirmed.
5. PostgreSQL must be available and configured.
6. Production database credentials must be protected.
7. The application identity and publisher information should be reviewed.
8. The configured update provider currently uses a placeholder URL.
9. The final installed application must be tested independently of the development environment.

## 17. Deployment Status

The source code contains the Windows packaging configuration, first-time production database setup, encrypted database configuration storage, schema initialization and hardware runtime resource configuration.

These implementations do not by themselves prove that the final installer has passed a complete independent installation and acceptance test.

A clean production deployment and final hardware verification remain required.
