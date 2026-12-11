
param(
    [Parameter(Mandatory = $true)]
    [string]$BackupFile
)

$ErrorActionPreference = 'Stop'

# ==========================================
# MINIMARKET POS - STAGED RESTORATION
# TEST DATABASE ONLY - LIVE RESTORE DISABLED
# ==========================================

$TargetDatabase = 'mini_market_restore_swap_test'

$PostgresBin = if ($env:MINIMARKET_POSTGRES_BIN) {
    $env:MINIMARKET_POSTGRES_BIN
} else {
    'C:\Program Files\PostgreSQL\18\bin'
}

$PgRestore = Join-Path $PostgresBin 'pg_restore.exe'
$Psql = Join-Path $PostgresBin 'psql.exe'
$Createdb = Join-Path $PostgresBin 'createdb.exe'

$PgDump = Join-Path $PostgresBin 'pg_dump.exe'

$BackupFolder = Join-Path $env:USERPROFILE 'Documents\MiniMarketPOS-Backups'

New-Item -ItemType Directory -Force -Path $BackupFolder | Out-Null


$DbHost = if ($env:DB_HOST) { $env:DB_HOST } else { 'localhost' }
$DbPort = if ($env:DB_PORT) { $env:DB_PORT } else { '5432' }
$DbUser = if ($env:DB_USER) { $env:DB_USER } else { 'postgres' }

$Timestamp = [guid]::NewGuid().ToString('N')

$StagingDatabase = "mm_stage_$Timestamp"
$RecoveryDatabase = "mm_recovery_$Timestamp"

$ConnectionsDisabled = $false
$OriginalRenamed = $false
$StagingActivated = $false
$RollbackSuccessful = $false
$RecoveryStatus = 'NOT_STARTED'

function Invoke-Psql {
    param([string]$Database, [string]$Sql)

    & $Psql `
        -h $DbHost `
        -p $DbPort `
        -U $DbUser `
        -d $Database `
        --no-password `
        -v ON_ERROR_STOP=1 `
        -c $Sql

    if ($LASTEXITCODE -ne 0) {
        throw "PostgreSQL command failed on database: $Database"
    }
}

try {
    # Strict protection
    if ($TargetDatabase -ne 'mini_market_restore_swap_test') {
        throw 'Unsafe restoration target.'
    }

    if (!(Test-Path -LiteralPath $BackupFile -PathType Leaf)) {
        throw 'Backup file does not exist.'
    }

    foreach ($Tool in @($PgRestore, $Psql, $Createdb)) {
        if (!(Test-Path $Tool)) {
            throw "PostgreSQL utility not found: $Tool"
        }
    }

    if ([string]::IsNullOrWhiteSpace($env:PGPASSWORD)) {
        throw 'Database password is missing.'
    }

    Write-Host '1. Verifying backup archive...'

    & $PgRestore --list $BackupFile | Out-Null

    if ($LASTEXITCODE -ne 0) {
        throw 'Backup archive verification failed.'
    }

    Write-Host '2. Checking database names...'

    $ExistingNames = @(
        & $Psql `
            -h $DbHost `
            -p $DbPort `
            -U $DbUser `
            -d postgres `
            --no-password `
            -At `
            -c "SELECT datname FROM pg_database WHERE datname IN ('$TargetDatabase', '$StagingDatabase', '$RecoveryDatabase');"
    )

    if ($LASTEXITCODE -ne 0) {
        throw 'Could not inspect PostgreSQL databases.'
    }

    if ($ExistingNames -notcontains $TargetDatabase) {
        throw 'Expected test database does not exist.'
    }

    if ($ExistingNames -contains $StagingDatabase -or
        $ExistingNames -contains $RecoveryDatabase) {
        throw 'Generated database name collision detected.'
    }

    Write-Host 'Creating safety backup of the swap target...'

if (!(Test-Path $PgDump)) {
    throw 'pg_dump.exe was not found.'
}

$SafetyTimestamp = Get-Date -Format 'yyyy-MM-dd_HH-mm-ss'
$SafetyFile = Join-Path $BackupFolder "MiniMarket_Safety_$SafetyTimestamp.backup"

& $PgDump `
    -h $DbHost `
    -p $DbPort `
    -U $DbUser `
    -d $TargetDatabase `
    -F c `
    -f $SafetyFile `
    --no-password

if ($LASTEXITCODE -ne 0) {
    throw 'Safety backup creation failed. Restoration cancelled.'
}

if (!(Test-Path $SafetyFile) -or (Get-Item $SafetyFile).Length -eq 0) {
    throw 'Safety backup is empty. Restoration cancelled.'
}

& $PgRestore --list $SafetyFile | Out-Null

if ($LASTEXITCODE -ne 0) {
    throw 'Safety backup verification failed. Restoration cancelled.'
}

Write-Host "Safety backup verified: $SafetyFile" -ForegroundColor Green

    Write-Host '3. Creating staging database...'

    & $Createdb `
        -h $DbHost `
        -p $DbPort `
        -U $DbUser `
        $StagingDatabase `
        --no-password

    if ($LASTEXITCODE -ne 0) {
        throw 'Could not create staging database.'
    }

    Write-Host '4. Restoring selected backup...'

    & $PgRestore `
        -h $DbHost `
        -p $DbPort `
        -U $DbUser `
        -d $StagingDatabase `
        --no-password `
        --exit-on-error `
        --no-owner `
        --no-privileges `
        $BackupFile

    if ($LASTEXITCODE -ne 0) {
        throw 'Staging restoration failed.'
    }

    Write-Host '5. Validating staging database...'

    $RequiredTables = @(
        'users',
        'categories',
        'products',
        'store_settings',
        'stock_movements',
        'sales',
        'sale_items',
        'payments',
        'cash_drawers',
        'cash_movements',
        'sale_audit_logs',
        'expenses',
        'expense_audit_logs'
    )

    $RestoredTables = @(
        & $Psql `
            -h $DbHost `
            -p $DbPort `
            -U $DbUser `
            -d $StagingDatabase `
            --no-password `
            -At `
            -c "SELECT tablename FROM pg_tables WHERE schemaname = 'public';"
    )

    if ($LASTEXITCODE -ne 0) {
        throw 'Could not inspect staging tables.'
    }

    foreach ($Table in $RequiredTables) {
        if ($RestoredTables -notcontains $Table) {
            throw "Required table is missing: $Table"
        }
    }

    $ForeignKeys = & $Psql `
        -h $DbHost `
        -p $DbPort `
        -U $DbUser `
        -d $StagingDatabase `
        --no-password `
        -At `
        -c "SELECT COUNT(*) FROM pg_constraint WHERE contype = 'f';"

    if ($LASTEXITCODE -ne 0 -or [int]$ForeignKeys -lt 1) {
        throw 'Foreign-key validation failed.'
    }

    $InvalidConstraints = & $Psql `
        -h $DbHost `
        -p $DbPort `
        -U $DbUser `
        -d $StagingDatabase `
        --no-password `
        -At `
        -c "SELECT COUNT(*) FROM pg_constraint WHERE NOT convalidated;"

    if ($LASTEXITCODE -ne 0 -or [int]$InvalidConstraints -ne 0) {
        throw 'Unvalidated database constraints were detected.'
    }

    Write-Host 'Staging validation successful.'

   
Write-Host '6. Closing test database connections...'

Invoke-Psql 'postgres' `
    "ALTER DATABASE `"$TargetDatabase`" ALLOW_CONNECTIONS false;"

# Record immediately so failure handling can restore access.
$ConnectionsDisabled = $true

Invoke-Psql 'postgres' `
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$TargetDatabase' AND pid <> pg_backend_pid();"

Write-Host '7. Preserving previous test database...'

Invoke-Psql 'postgres' `
    "ALTER DATABASE `"$TargetDatabase`" RENAME TO `"$RecoveryDatabase`";"

$OriginalRenamed = $true

# The recovery database now exists, so connections can be enabled.
Invoke-Psql 'postgres' `
    "ALTER DATABASE `"$RecoveryDatabase`" ALLOW_CONNECTIONS true;"


    Write-Host '8. Activating restored database...'

    Invoke-Psql 'postgres' `
        "ALTER DATABASE `"$StagingDatabase`" RENAME TO `"$TargetDatabase`";"

    $StagingActivated = $true

    Invoke-Psql 'postgres' `
        "ALTER DATABASE `"$TargetDatabase`" ALLOW_CONNECTIONS true;"

    Write-Host '9. Verifying activated database...'

    $FinalTables = @(
        & $Psql `
            -h $DbHost `
            -p $DbPort `
            -U $DbUser `
            -d $TargetDatabase `
            --no-password `
            -At `
            -c "SELECT tablename FROM pg_tables WHERE schemaname = 'public';"
    )

    if ($LASTEXITCODE -ne 0) {
        throw 'Final database verification failed.'
    }

    foreach ($Table in $RequiredTables) {
        if ($FinalTables -notcontains $Table) {
            throw "Final database is missing table: $Table"
        }
    }

    Write-Host ''
    Write-Host 'STAGED RESTORATION SUCCESSFUL' -ForegroundColor Green
    $RecoveryStatus = 'SUCCESS'
    Write-Host "Active database: $TargetDatabase"
    Write-Host "Previous database preserved: $RecoveryDatabase"
}

catch {
    Write-Warning "RESTORATION ERROR: $($_.Exception.Message)"

    try {
        if ($OriginalRenamed) {
            Write-Warning 'Attempting automatic rollback...'

            if ($StagingActivated) {
                Invoke-Psql 'postgres' `
                    "ALTER DATABASE `"$TargetDatabase`" ALLOW_CONNECTIONS false;"

                Invoke-Psql 'postgres' `
                    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$TargetDatabase' AND pid <> pg_backend_pid();"

                Invoke-Psql 'postgres' `
                    "ALTER DATABASE `"$TargetDatabase`" RENAME TO `"$StagingDatabase`";"
            }

            Invoke-Psql 'postgres' `
                "ALTER DATABASE `"$RecoveryDatabase`" RENAME TO `"$TargetDatabase`";"

            Invoke-Psql 'postgres' `
                "ALTER DATABASE `"$TargetDatabase`" ALLOW_CONNECTIONS true;"

            $RollbackSuccessful = $true
            $RecoveryStatus = 'ROLLED_BACK'
            Write-Warning 'Previous test database restored successfully.'
        }
        elseif ($ConnectionsDisabled) {
            Invoke-Psql 'postgres' `
                "ALTER DATABASE `"$TargetDatabase`" ALLOW_CONNECTIONS true;"

            Write-Warning 'Original database connections re-enabled.'
        }
    }
    catch {
        Write-Error 'CRITICAL: Automatic rollback failed. Preserve all databases and contact support.'
        Write-Error $_.Exception.Message
        $RecoveryStatus = 'CRITICAL'
    }

    # Remove staging only when it is safe.
    if (!$OriginalRenamed -or $RollbackSuccessful) {
        $StagingExists = @(
            & $Psql `
                -h $DbHost `
                -p $DbPort `
                -U $DbUser `
                -d postgres `
                --no-password `
                -At `
                -c "SELECT datname FROM pg_database WHERE datname = '$StagingDatabase';"
        )

        if ($LASTEXITCODE -eq 0 -and $StagingExists -contains $StagingDatabase) {
            Invoke-Psql 'postgres' `
                "DROP DATABASE `"$StagingDatabase`" WITH (FORCE);"
        }
    }

    exit 1
}
