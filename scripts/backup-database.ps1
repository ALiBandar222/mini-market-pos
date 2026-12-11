
$ErrorActionPreference = 'Stop'

# =====================================
# MINI MARKET POS - DATABASE BACKUP
# =====================================

$PostgresBin = "C:\Program Files\PostgreSQL\18\bin"
$PgDump = Join-Path $PostgresBin "pg_dump.exe"

$ProjectRoot = Split-Path $PSScriptRoot -Parent
$EnvFile = Join-Path $ProjectRoot ".env"

$BackupFolder = Join-Path $env:USERPROFILE "Documents\MiniMarketPOS-Backups"
$LogFolder = Join-Path $BackupFolder "BackupLogs"
$LogFile = Join-Path $LogFolder "backup.log"

# =====================================
# CREATE REQUIRED FOLDERS
# =====================================

New-Item -ItemType Directory -Force -Path $BackupFolder | Out-Null
New-Item -ItemType Directory -Force -Path $LogFolder | Out-Null

function Write-BackupLog($Message) {
    $Timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    Add-Content -Path $LogFile -Value "[$Timestamp] $Message"
}

try {
    Write-BackupLog "Backup started."

    if (!(Test-Path $PgDump)) {
        throw "pg_dump.exe was not found."
    }

    if (!(Test-Path $EnvFile)) {
        throw ".env configuration file was not found."
    }

    # =====================================
    # READ DATABASE CONFIGURATION
    # =====================================

    $Config = @{}

    foreach ($Line in Get-Content $EnvFile) {
        if ($Line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$') {
            $Key = $Matches[1]
            $Value = $Matches[2].Trim()

            if (
                ($Value.StartsWith('"') -and $Value.EndsWith('"')) -or
                ($Value.StartsWith("'") -and $Value.EndsWith("'"))
            ) {
                $Value = $Value.Substring(1, $Value.Length - 2)
            }

            $Config[$Key] = $Value
        }
    }

    $DbHost = if ($Config.DB_HOST) { $Config.DB_HOST } else { "localhost" }
    $DbPort = if ($Config.DB_PORT) { $Config.DB_PORT } else { "5432" }
    $DbName = if ($Config.DB_NAME) { $Config.DB_NAME } else { "mini_market_db" }
    $DbUser = if ($Config.DB_USER) { $Config.DB_USER } else { "postgres" }
    $DbPassword = $Config.DB_PASSWORD

    if ([string]::IsNullOrWhiteSpace($DbPassword)) {
        throw "Database password is not configured."
    }

    # =====================================
    # CREATE BACKUP
    # =====================================

    $Timestamp = Get-Date -Format "yyyy-MM-dd_HH-mm-ss"

    $BackupFile = Join-Path $BackupFolder "MiniMarket_Daily_$Timestamp.backup"

    $env:PGPASSWORD = $DbPassword

    try {
        & $PgDump `
            -h $DbHost `
            -p $DbPort `
            -U $DbUser `
            -d $DbName `
            -F c `
            -f $BackupFile `
            --no-password

        if ($LASTEXITCODE -ne 0) {
            throw "pg_dump failed with exit code $LASTEXITCODE."
        }
    }
    finally {
        Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    }

    if (!(Test-Path $BackupFile) -or (Get-Item $BackupFile).Length -eq 0) {
        throw "Backup file was not created correctly."
    }

    Write-BackupLog "Backup completed: $BackupFile"

    # =====================================
    # RETAIN LATEST 30 BACKUPS
    # =====================================

  $OldBackups = Get-ChildItem $BackupFolder -Filter "MiniMarket_Daily_*.backup" |
    Sort-Object LastWriteTime -Descending |
    Select-Object -Skip 30

    foreach ($OldBackup in $OldBackups) {
        Remove-Item $OldBackup.FullName -Force
        Write-BackupLog "Old backup removed: $($OldBackup.Name)"
    }

    Write-BackupLog "Backup process completed successfully."

    exit 0
}
catch {
    Write-BackupLog "BACKUP FAILED: $($_.Exception.Message)"
    exit 1
}
