
param(
    [Parameter(Mandatory = $true)]
    [string]$BackupFile
)

$ErrorActionPreference = 'Stop'

# =====================================
# RESTORATION TEST - NEVER LIVE DATABASE
# =====================================

$PostgresBin = "C:\Program Files\PostgreSQL\18\bin"

$PgRestore = Join-Path $PostgresBin "pg_restore.exe"
$Createdb = Join-Path $PostgresBin "createdb.exe"

$ProjectRoot = Split-Path $PSScriptRoot -Parent
$EnvFile = Join-Path $ProjectRoot ".env"

$TargetDatabase = "mini_market_restore_script_test"

# Strict protection: test database only.
if ($TargetDatabase -notmatch '^mini_market_restore_') {
    throw "Unsafe database name."
}

if (!(Test-Path $BackupFile)) {
    throw "Backup file does not exist."
}

if (!(Test-Path $EnvFile)) {
    throw ".env file not found."
}

# Read database configuration.
$Config = @{}

foreach ($Line in Get-Content $EnvFile) {
    if ($Line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$') {
        $Config[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'")
    }
}

$DbHost = if ($Config.DB_HOST) { $Config.DB_HOST } else { "localhost" }
$DbPort = if ($Config.DB_PORT) { $Config.DB_PORT } else { "5432" }
$DbUser = if ($Config.DB_USER) { $Config.DB_USER } else { "postgres" }

if (!$Config.DB_PASSWORD) {
    throw "Database password is not configured."
}

if (!(Test-Path $PgRestore) -or !(Test-Path $Createdb)) {
    throw "PostgreSQL restoration utilities not found."
}

$env:PGPASSWORD = $Config.DB_PASSWORD

try {
    Write-Host "Creating isolated restoration test database..."

    & $Createdb `
        -h $DbHost `
        -p $DbPort `
        -U $DbUser `
        $TargetDatabase `
        --no-password

    if ($LASTEXITCODE -ne 0) {
        throw "Could not create test database. It may already exist."
    }

    Write-Host "Restoring backup..."

    & $PgRestore `
        -h $DbHost `
        -p $DbPort `
        -U $DbUser `
        -d $TargetDatabase `
        --no-password `
        --exit-on-error `
        --no-owner `
        --no-privileges `
        $BackupFile

    if ($LASTEXITCODE -ne 0) {
        throw "Restoration failed."
    }

    Write-Host ""
    Write-Host "RESTORATION COMPLETED SUCCESSFULLY" -ForegroundColor Green
    Write-Host "Test database: $TargetDatabase"
}
finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
