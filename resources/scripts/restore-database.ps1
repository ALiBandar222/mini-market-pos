
param(
    [Parameter(Mandatory = $true)]
    [string]$BackupFile
)

$ErrorActionPreference = 'Stop'

# ==========================================
# MINIMARKET POS - ISOLATED RESTORATION TEST
# ==========================================

$TargetDatabase = 'mini_market_restore_script_test'

$LiveDatabase = if ($env:DB_NAME) {
    $env:DB_NAME
} else {
    'mini_market_db'
}

if ($TargetDatabase -eq $LiveDatabase) {
    throw 'SAFETY ERROR: Test restoration target matches the live database.'
}

$PostgresBin = if ($env:MINIMARKET_POSTGRES_BIN) {
    $env:MINIMARKET_POSTGRES_BIN
} else {
    'C:\Program Files\PostgreSQL\18\bin'
}

$PgRestore = Join-Path $PostgresBin 'pg_restore.exe'
$Psql = Join-Path $PostgresBin 'psql.exe'

try {
    # Strict protection: test database only.
    if ($TargetDatabase -ne 'mini_market_restore_script_test') {
        throw 'Unsafe restoration target.'
    }

    if (!(Test-Path -LiteralPath $BackupFile -PathType Leaf)) {
        throw 'Backup file does not exist.'
    }

    if (!(Test-Path $PgRestore) -or !(Test-Path $Psql)) {
        throw 'PostgreSQL restoration utilities were not found.'
    }

    if ([string]::IsNullOrWhiteSpace($env:PGPASSWORD)) {
        throw 'Database password was not provided.'
    }

    $DbHost = if ($env:DB_HOST) { $env:DB_HOST } else { 'localhost' }
    $DbPort = if ($env:DB_PORT) { $env:DB_PORT } else { '5432' }
    $DbUser = if ($env:DB_USER) { $env:DB_USER } else { 'postgres' }

    Write-Host 'Verifying backup archive...'

    & $PgRestore --list $BackupFile | Out-Null

    if ($LASTEXITCODE -ne 0) {
        throw 'Backup archive verification failed.'
    }

    Write-Host 'Restoring isolated test database...'

    & $PgRestore `
        -h $DbHost `
        -p $DbPort `
        -U $DbUser `
        -d $TargetDatabase `
        --no-password `
        --clean `
        --if-exists `
        --exit-on-error `
        --no-owner `
        --no-privileges `
        $BackupFile

    if ($LASTEXITCODE -ne 0) {
        throw 'Database restoration failed.'
    }

    Write-Host 'Checking restored database...'

    & $Psql `
        -h $DbHost `
        -p $DbPort `
        -U $DbUser `
        -d $TargetDatabase `
        --no-password `
        -v ON_ERROR_STOP=1 `
        -c "SELECT 'products' AS table_name, COUNT(*) FROM products UNION ALL SELECT 'sales', COUNT(*) FROM sales UNION ALL SELECT 'expenses', COUNT(*) FROM expenses UNION ALL SELECT 'users', COUNT(*) FROM users;"

    if ($LASTEXITCODE -ne 0) {
        throw 'Restored database verification failed.'
    }

    Write-Host ''
    Write-Host 'RESTORATION TEST SUCCESSFUL' -ForegroundColor Green
    Write-Host "Database: $TargetDatabase"
}
catch {
    Write-Error $_.Exception.Message
    exit 1
}
