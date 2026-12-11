# 08 - Backup and Recovery

## 1. Overview

The application includes PostgreSQL backup and restoration utilities designed to protect operational and financial data.

The backup and recovery system includes:

1. Automated database backup.
2. Isolated database restoration testing.
3. Packaged application restoration.
4. Staged database restoration.
5. Safety backup creation.
6. Automatic rollback procedures.

Main scripts:

- scripts/backup-database.ps1
- scripts/restore-test-database.ps1
- resources/scripts/restore-database.ps1
- resources/scripts/restore-live-database.ps1

## 2. Database Backup

Source:

`scripts/backup-database.ps1`

The backup utility uses PostgreSQL pg_dump.

### 2.1 Configuration

The script reads database configuration from the project .env file.

Supported settings include:
- DB_HOST
- DB_PORT
- DB_NAME
- DB_USER
- DB_PASSWORD

Default values include:
- Host: localhost
- Port: 5432
- Database: mini_market_db
- User: postgres

The PostgreSQL utilities are expected in:

`C:\Program Files\PostgreSQL\18\bin`

### 2.2 Backup Location

Backups are stored in:

`%USERPROFILE%\Documents\MiniMarketPOS-Backups`

A separate directory is created for backup logs:

`%USERPROFILE%\Documents\MiniMarketPOS-Backups\BackupLogs`

### 2.3 Backup Naming

The script generates timestamped filenames:

`MiniMarket_Daily_yyyy-MM-dd_HH-mm-ss.backup`

This allows multiple backup versions to be retained without overwriting earlier files.

### 2.4 Backup Format

The script uses:

`pg_dump -F c`

This creates a PostgreSQL custom-format backup.

The format is suitable for restoration using pg_restore.

### 2.5 Backup Validation

After pg_dump completes, the script checks that:
- The backup file exists.
- The backup file is not empty.
- The PostgreSQL command returned a successful exit code.

A successful backup is recorded in the backup log.

### 2.6 Backup Retention

The backup script retains the latest 30 matching backup files.

Older backups are removed automatically.

Every removal is recorded in the backup log.

The retention policy applies to the daily backup files managed by this script.

Safety backups and other backup types are not included in this retention pattern.

## 3. Backup Logging

The backup utility records:
- Backup start.
- Backup completion.
- Backup file location.
- Old backup removal.
- Backup failures.
- Completion status.

The log filename is:

`backup.log`

The log is stored inside the BackupLogs directory.

## 4. Password Handling

The backup script reads the PostgreSQL password from .env.

It temporarily assigns the password to:

`PGPASSWORD`

The environment variable is removed after the pg_dump operation.

The restoration utilities also use PGPASSWORD to authenticate with PostgreSQL.

Database passwords must never be committed to the public source repository.

## 5. Isolated Restoration Testing

Source:

`scripts/restore-test-database.ps1`

This script is designed to restore a selected backup into a dedicated test database.

Its fixed target is:

`mini_market_restore_script_test`

### 5.1 Safety Protections

The script:
- Requires a backup file argument.
- Checks that the backup file exists.
- Checks the project .env file.
- Requires a configured database password.
- Verifies PostgreSQL restoration utilities.
- Uses a fixed test database name.
- Refuses to overwrite an existing target database.
- Uses pg_restore with --exit-on-error.

### 5.2 Restoration Behavior

The script creates the test database using createdb.

It then restores the selected backup using pg_restore.

The following options are used:
- --no-owner
- --no-privileges
- --exit-on-error

The script stops when the restoration command fails.

### 5.3 Database Preservation

The script does not automatically drop the restored test database.

It remains available for subsequent inspection.

This is useful when verifying a backup without affecting the original database.

## 6. Packaged Application Restoration

Source:

`resources/scripts/restore-database.ps1`

This script provides an isolated restoration workflow intended for the packaged application.

It uses environment variables supplied by the calling application.

Supported settings include:
- DB_HOST
- DB_PORT
- DB_USER
- DB_NAME
- PGPASSWORD
- MINIMARKET_POSTGRES_BIN

The script uses a fixed test target:

`mini_market_restore_script_test`

It compares the target database with the configured live database and refuses restoration if their names match.

### 6.1 Backup Archive Verification

Before restoration, the script runs:

`pg_restore --list`

This checks whether PostgreSQL can read the backup archive.

### 6.2 Restoration

The script restores into the isolated test database using:

- --clean
- --if-exists
- --exit-on-error
- --no-owner
- --no-privileges

The target test database must already exist.

### 6.3 Post-Restoration Checks

The script checks the record counts of:
- products
- sales
- expenses
- users

If the verification query fails, the script reports an unsuccessful restoration test.

This provides a basic check that the restored database contains accessible application data.

## 7. Staged Restoration and Recovery

Source:

`resources/scripts/restore-live-database.ps1`

Despite its filename, the inspected implementation is explicitly configured for staged restoration into a test database.

Its fixed target is:

`mini_market_restore_swap_test`

The script contains a multi-stage restoration process.

### 7.1 Stage 1 - Archive Verification

The script verifies that the selected backup can be read using:

`pg_restore --list`

If archive verification fails, restoration is cancelled.

### 7.2 Stage 2 - Target Verification

The script checks that:
- The expected test database exists.
- Generated staging database names do not collide with existing databases.
- Required PostgreSQL utilities are available.
- A database password is provided.

### 7.3 Stage 3 - Safety Backup

Before replacing the test database, the script creates a safety backup of the existing target database.

It uses pg_dump with custom format.

The safety backup is stored in:

`%USERPROFILE%\Documents\MiniMarketPOS-Backups`

The script verifies that:
- The backup file exists.
- The backup is not empty.
- PostgreSQL can read the safety backup archive.

If safety backup creation or verification fails, restoration is cancelled.

### 7.4 Stage 4 - Staging Database

A uniquely named staging database is created.

The selected backup is restored into this database.

The existing test database is not immediately replaced.

### 7.5 Stage 5 - Staging Validation

The script verifies the presence of required tables.

The inspected required-table list includes:

- users
- categories
- products
- store_settings
- stock_movements
- sales
- sale_items
- payments
- cash_drawers
- cash_movements
- sale_audit_logs
- expenses
- expense_audit_logs

The script also checks:
- At least one foreign key exists.
- No unvalidated database constraints are present.

If validation fails, the previous test database remains in place.

### 7.6 Stage 6 - Preserving the Previous Database

The script:
1. Disables connections to the existing test database.
2. Terminates its active connections.
3. Renames it to a uniquely generated recovery database name.
4. Re-enables connections to the preserved recovery database.

The previous database is therefore retained separately.

### 7.7 Stage 7 - Activating the Staging Database

The validated staging database is renamed to the original test target name.

Connections are then enabled.

The script performs another required-table check after activation.

### 7.8 Stage 8 - Recovery and Rollback

If an error occurs after the original database has been renamed, the script attempts automatic rollback.

The rollback process:
- Disables connections to the activated database if necessary.
- Terminates active connections.
- Moves the failed activated database back to its staging name.
- Renames the preserved recovery database back to the original test target name.
- Re-enables connections.

If rollback succeeds, the previous test database is restored.

If rollback fails, the script reports a critical recovery error and instructs the operator to preserve all databases and contact support.

### 7.9 Database Preservation

The script deliberately avoids deleting important recovery databases.

The previous database is preserved under a generated recovery name after successful activation.

The generated staging database is removed only in the failure-handling cases where the script considers cleanup safe.

## 8. Development and Production Database Separation

The project uses separate database names for different purposes.

Examples include:
- Development database.
- Isolated restoration-test database.
- Staged restoration-test database.
- Generated staging database.
- Generated recovery database.

Production database records must not be used for destructive development tests.

The production database must be protected independently from development and restoration workflows.

The inspected staged restoration script targets a fixed test database and does not implement a live production database swap.

## 9. Recovery Limitations

The inspected scripts provide several levels of restoration protection.

However, some additional checks are still necessary.

The current scripts do not collectively guarantee:
- Successful application startup against every restored database.
- Complete financial reconciliation after restoration.
- Complete FIFO batch consistency.
- Successful hardware operation after restoration.
- Verification of every operational table's row counts.
- Verification of every business-specific database relationship.

The staged restoration script checks a defined subset of required tables, foreign keys and constraint validation.

A successful script execution should therefore be followed by application-level verification.

## 10. Recommended Recovery Procedure

The following procedure is recommended for controlled recovery:

1. Identify the correct backup file.
2. Verify its origin and timestamp.
3. Preserve the current database.
4. Restore into an isolated test database.
5. Verify the restored tables.
6. Verify users, products and settings.
7. Inspect sales and financial records.
8. Verify FIFO batch quantities.
9. Start the application against the restored test database.
10. Verify important application workflows.
11. Approve the recovery only after the required checks pass.

Production restoration must follow a separately approved deployment and recovery procedure.

## 11. Recovery Security Principles

1. Never overwrite the production database during routine testing.
2. Preserve the last verified backup.
3. Verify backup archives before restoration.
4. Use separate staging databases.
5. Preserve the previous database before activation.
6. Use rollback when staged activation fails.
7. Keep database credentials outside source control.
8. Never delete recovery databases without verifying their contents.
9. Keep backup files outside the GitHub source repository.
10. Perform application-level checks after restoration.

## 12. Verification Status

The inspected source confirms the implementation of:
- Timestamped PostgreSQL backups.
- Backup logging.
- Automatic retention of the latest 30 daily backups.
- Isolated restoration testing.
- Backup archive verification.
- Basic restored table record checks.
- Staged restoration.
- Safety backup creation.
- Required table verification.
- Foreign key verification.
- Unvalidated constraint detection.
- Previous database preservation.
- Automatic rollback attempts.

These capabilities are documented from source inspection.

A complete recovery drill against the final production environment remains necessary before deployment.
