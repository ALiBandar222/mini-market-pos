# 02 - System Architecture

## 1. Architecture Overview

The application is built using Electron with a React frontend and a TypeScript backend.

The system is divided into the following major components:

1. Electron Main Process
2. Preload Layer
3. React Renderer Process
4. PostgreSQL Database
5. External Hardware Helper Processes

The architecture separates the user interface from database operations and operating-system-level functionality.

## 2. Electron Main Process

Source file:

`src/main/index.ts`

The Main Process is responsible for the application's backend operations.

Its responsibilities include:

- Creating and managing application windows.
- Initializing the PostgreSQL connection pool.
- Initializing database tables and schema structures.
- Handling authentication and user sessions.
- Registering IPC handlers.
- Managing sales and customer operations.
- Managing inventory, purchasing and FIFO operations.
- Managing cash drawers and expenses.
- Generating financial and operational reports.
- Managing database backup and restoration operations.
- Communicating with external hardware helper processes.

The Main Process imports the application's business modules and connects them to the user interface through IPC handlers.

## 3. Electron Window Management

The application creates its main window using Electron's BrowserWindow.

The window configuration includes:

- Initial dimensions of 900 x 670 pixels.
- Hidden startup followed by maximization and display.
- Automatic menu-bar hiding.
- A dedicated preload script.
- External URL handling through Electron shell.

During development, the renderer loads the Electron Vite development URL.

In production, the application loads the compiled renderer HTML file.

The current BrowserWindow configuration sets `sandbox: false`. This is an implementation detail that should be reviewed during future security hardening.

## 4. Preload Layer

Source file:

`src/preload/index.ts`

The Preload Layer provides the communication interface between the React Renderer and Electron Main Process.

It imports:

- Electron `contextBridge`.
- `electronAPI` from `@electron-toolkit/preload`.

The preload API defines application operations that invoke IPC channels.

Examples include:

### Database operations
- Checking database configuration.
- Testing database connections.
- Saving database configuration.

### Authentication
- Checking whether an Admin exists.
- Creating the initial Admin.
- Admin login.

### Product operations
- Retrieving products.
- Managing categories.
- Retrieving product history.
- Managing FIFO batches.

### Customer operations
- Managing customer accounts.
- Retrieving customer payment information.

### Hardware operations
- Receipt printing.
- Direct receipt printing.
- Receipt diagnostic PDF generation.

The preload layer keeps the renderer's application API separate from direct backend implementation.

## 5. Inter-Process Communication (IPC)

Electron IPC is used to communicate between the Renderer and Main Process.

The application uses `ipcRenderer.invoke()` in the preload layer to invoke handlers registered through `ipcMain.handle()` in the Main Process.

Typical communication sequence:

1. A user performs an action in the React interface.
2. The renderer calls a function exposed through the preload API.
3. The preload layer invokes the corresponding IPC channel.
4. The Main Process receives the request.
5. The relevant backend module performs the operation.
6. The result is returned through IPC.
7. The renderer updates the interface.

Example:

Renderer -> Preload API -> IPC -> Main Process -> Backend Module -> PostgreSQL

## 6. React Renderer Process

Source directory:

`src/renderer/`

The Renderer contains the user interface.

Main components include:

- `App.tsx`: Main application interface.
- `main.tsx`: React application entry point.
- `pages/`: Application screens.
- `components/`: Reusable interface components.
- `assets/`: CSS, images and visual resources.

The interface communicates with backend operations through the preload API.

Database queries are handled by the Main Process rather than being implemented directly in React pages.

## 7. PostgreSQL Database Layer

Source file:

`src/main/database.ts`

The application uses the `pg` package to connect to PostgreSQL.

The database connection is managed through a shared connection pool.

### Connection configuration

The development configuration supports:

| Environment variable | Purpose |
|---|---|
| DB_HOST | PostgreSQL server address |
| DB_PORT | PostgreSQL server port |
| DB_NAME | Database name |
| DB_USER | PostgreSQL username |
| DB_PASSWORD | PostgreSQL password |

Default values include:

- Host: localhost
- Port: 5432
- Database: mini_market_db
- User: postgres

### Connection pool settings

- Maximum connections: 5
- Idle timeout: 30 seconds
- Connection timeout: 5 seconds

### Production configuration

The packaged application uses a separate database configuration mechanism.

Source file:

`src/main/databaseConfig.ts`

The configuration is stored in the application's user-data directory.

The database password is encrypted using Electron safeStorage before being saved.

The application loads and decrypts the configuration when starting in packaged mode.

### Database initialization

Source file:

`src/main/schema.ts`

After establishing the database connection, the application initializes its database structures.

The startup process verifies the database connection before initializing the schema.

## 8. Application Startup Sequence

The general startup sequence is:

1. Electron application initialization.
2. Check whether production database configuration is required.
3. Initialize the PostgreSQL connection pool.
4. Test the database connection.
5. Initialize database tables and schema structures.
6. Check whether an Admin account exists.
7. Prepare authentication and application services.
8. Create and display the application window.

The application also supports a background daily-backup mode that creates a backup and closes the database connection afterward.

## 9. Authentication and Sessions

Authentication logic is located in:

- `src/main/auth.ts`
- `src/main/session.ts`

The system supports:

- Initial Admin account creation.
- Admin authentication.
- Cashier authentication.
- Session creation.
- Session retrieval.
- Session clearing.
- Clearing sessions associated with a user.
- Role-based authorization through `requireRole`.

The Main Process manages these operations.

## 10. Hardware Process Architecture

The POS includes separate helper applications for hardware communication.

### 10.1 Receipt Printer

Source project:

`printer-helper/PrinterHelper/`

Runtime resources:

`resources/printer-helper/`

The printer helper is implemented in C# using .NET.

It depends on a third-party printer SDK.

The application includes the published helper executable and its runtime dependencies.

The SDK redistribution permission remains unverified. Its files are therefore excluded from the GitHub source repository pending licensing review.

### 10.2 Customer Display

Source project:

`customer-display-helper/CustomerDisplayHelper/`

Runtime resources:

`resources/customer-display/`

The helper is implemented in C# using .NET.

Its source includes:

- DisplayController.cs
- Dsp800Protocol.cs
- SerialDisplayConnection.cs
- Program.cs

The communication implementation uses serial connections and the DSP-800 protocol.

The Electron Main Process manages the customer display helper process using Node.js child-process functionality.

## 11. Application Packaging

The packaging configuration is located in:

`electron-builder.yml`

The application uses electron-builder to create Windows installation packages.

The configuration includes:

- Application identity and product name.
- Build resources.
- Runtime resources.
- Printer helper resources.
- Customer display resources.
- Windows executable configuration.
- NSIS installer configuration.

The `resources` directory is included through Electron Builder's extraResources configuration.

## 12. Architecture Diagram

```text
+-----------------------------------------+
|              React Renderer            |
|                                         |
| Pages / Components / Application UI    |
+--------------------+--------------------+
                     |
                     v
+-----------------------------------------+
|               Preload Layer             |
|                                         |
|       Exposed Application API            |
+--------------------+--------------------+
                     |
                     v
+-----------------------------------------+
|           Electron Main Process          |
|                                         |
| Authentication / Sessions               |
| Sales / Customers / Inventory            |
| Purchasing / Cash Drawer / Reports      |
| Database / Backup Management            |
+-----------+----------------+------------+
            |                |
            v                v
+------------------+  +-------------------+
|   PostgreSQL     |  | Hardware Helpers  |
|                  |  |                   |
| Application Data |  | Receipt Printer   |
| Financial Records|  | Customer Display  |
| Inventory        |  |                   |
+------------------+  +-------------------+
```

## 13. Security Considerations

Important implementation considerations:

- Database credentials must not be committed to GitHub.
- Production database passwords are stored using Electron safeStorage encryption.
- Renderer database access is mediated through the preload API.
- Backend operations must enforce the appropriate user permissions.
- IPC handlers must validate incoming data.
- External hardware processes must be handled safely.
- Production database restoration must use verified recovery procedures.
- BrowserWindow sandbox configuration should be reviewed as part of future security hardening.

## 14. Documentation Scope and Limitations

This document describes the inspected application architecture.

It does not claim that every IPC channel, permission check, hardware failure scenario, or security boundary has been independently audited.

Detailed implementation and security verification should be performed against the corresponding source files when changes are made.
