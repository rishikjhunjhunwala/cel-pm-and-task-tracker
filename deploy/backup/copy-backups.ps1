<#
  Copies new PocketBase backup zips to a network share and removes copies older than RetentionDays.
  Idempotent: files already on the share with the same size are skipped.
  Never deletes anything from the source backups folder (PocketBase prunes those itself, keeping 7).
  Run daily at 02:00 as a Windows scheduled task (see README-IT.md).
#>
param(
  [string]$Source = 'C:\cel-task-tracker\pb_data\backups',
  [Parameter(Mandatory = $true)][string]$Destination,   # e.g. \\fileserver\cel-task-tracker
  [int]$RetentionDays = 30,
  [string]$LogFile = 'C:\cel-task-tracker\logs\copy-backups.log'
)

$ErrorActionPreference = 'Stop'

function Write-Log([string]$Message) {
  $line = '{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
  New-Item -ItemType Directory -Force -Path (Split-Path $LogFile) | Out-Null
  Add-Content -Path $LogFile -Value $line
  Write-Output $line
}

try {
  if (-not (Test-Path $Source)) { throw "Source folder not found: $Source" }
  New-Item -ItemType Directory -Force -Path $Destination | Out-Null

  $copied = 0
  foreach ($file in Get-ChildItem -Path $Source -Filter '*.zip' -File) {
    $target = Join-Path $Destination $file.Name
    if ((Test-Path $target) -and ((Get-Item $target).Length -eq $file.Length)) { continue }
    # Copy under a temporary name so a half-copied file is never mistaken for a good backup.
    $partial = "$target.partial"
    Copy-Item -Path $file.FullName -Destination $partial -Force
    Move-Item -Path $partial -Destination $target -Force
    Write-Log "Copied $($file.Name) ($($file.Length) bytes)"
    $copied++
  }

  # Retention applies to the copies on the share only.
  $cutoff = (Get-Date).AddDays(-$RetentionDays)
  $removed = 0
  foreach ($old in Get-ChildItem -Path $Destination -Filter '*.zip' -File | Where-Object { $_.LastWriteTime -lt $cutoff }) {
    Remove-Item -Path $old.FullName -Force
    Write-Log "Removed expired copy $($old.Name)"
    $removed++
  }
  Write-Log "Done: $copied copied, $removed expired copies removed"
} catch {
  Write-Log "ERROR: $($_.Exception.Message)"
  exit 1
}
