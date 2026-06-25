#Requires -Version 5.1
<#
.SYNOPSIS
  Downloads and silently installs Docker Desktop for Windows.
  Called by dev.sh when Docker is not detected on Windows or WSL.

.NOTES
  Requires admin elevation — will prompt via UAC if not elevated.
  After install, user must complete Docker Desktop first-launch
  setup (licence acceptance) before Docker daemon is available.
#>

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# ── Elevation check ────────────────────────────────────────────────
$isAdmin = ([Security.Principal.WindowsPrincipal] `
  [Security.Principal.WindowsIdentity]::GetCurrent() `
).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if (-not $isAdmin) {
  Write-Host "Admin elevation required. Relaunching with UAC prompt..."
  $args = "-ExecutionPolicy Bypass -File `"$PSCommandPath`""
  Start-Process powershell -ArgumentList $args -Verb RunAs -Wait
  exit $LASTEXITCODE
}

# ── Prerequisite check — WSL2 & Windows Features ───────────────────
Write-Host ""
Write-Host "Checking prerequisites..."

$wslFeature = Get-WindowsOptionalFeature -Online `
  -FeatureName Microsoft-Windows-Subsystem-Linux `
  -ErrorAction SilentlyContinue

$vmFeature = Get-WindowsOptionalFeature -Online `
  -FeatureName VirtualMachinePlatform `
  -ErrorAction SilentlyContinue

# Docker installer sometimes fails with Code 3 if 'Containers' feature is expected but missing
$containersFeature = Get-WindowsOptionalFeature -Online `
  -FeatureName Containers `
  -ErrorAction SilentlyContinue

$needsReboot = $false

if ($wslFeature -and $wslFeature.State -ne 'Enabled') {
  Write-Host "Enabling Windows Subsystem for Linux..."
  Enable-WindowsOptionalFeature -Online `
    -FeatureName Microsoft-Windows-Subsystem-Linux `
    -NoRestart | Out-Null
  $needsReboot = $true
}

if ($vmFeature -and $vmFeature.State -ne 'Enabled') {
  Write-Host "Enabling Virtual Machine Platform..."
  Enable-WindowsOptionalFeature -Online `
    -FeatureName VirtualMachinePlatform `
    -NoRestart | Out-Null
  $needsReboot = $true
}

if ($containersFeature -and $containersFeature.State -ne 'Enabled') {
  Write-Host "Enabling Windows Containers..."
  Enable-WindowsOptionalFeature -Online `
    -FeatureName Containers `
    -NoRestart | Out-Null
  $needsReboot = $true
}

if ($needsReboot) {
  Write-Host ""
  Write-Host "Windows features enabled. A reboot is required."
  Write-Host "After rebooting, re-run dev.sh to continue."
  Write-Host ""
  $response = Read-Host "Reboot now? [y/N]"
  if ($response -match '^[Yy]$') {
    Restart-Computer -Force
  }
  exit 1
}

# ── Anti-Conflict Pre-Cleanup (Fixes Exit Code 3) ─────────────────
Write-Host "Clearing potentially corrupted configuration files and registry keys..."

$corruptPaths = @(
  "C:\ProgramData\DockerDesktop",
  "$env:LOCALAPPDATA\Docker",
  "C:\Program Files\Docker\Docker"
)
foreach ($path in $corruptPaths) {
  if (Test-Path $path) {
    Remove-Item $path -Recurse -Force -ErrorAction SilentlyContinue
  }
}

$corruptRegistry = @(
  "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Docker Desktop",
  "HKLM:\SOFTWARE\Docker Inc."
)
foreach ($reg in $corruptRegistry) {
  if (Test-Path $reg) {
    Remove-Item $reg -Recurse -Force -ErrorAction SilentlyContinue
  }
}

# ── Download Docker Desktop installer ─────────────────────────────
$installerUrl = "https://desktop.docker.com/win/main/amd64/Docker%20Desktop%20Installer.exe"
$installerPath = Join-Path $env:TEMP "DockerDesktopInstaller.exe"

Write-Host ""
Write-Host "Downloading Docker Desktop..."
Write-Host "  Source: $installerUrl"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$webClient = $null
try {
  # Fixed the typo here from "Start-BitsTrasfer" to "Start-BitsTransfer"
  if (Get-Command Start-BitsTransfer -ErrorAction SilentlyContinue) {
     Start-BitsTransfer -Source $installerUrl -Destination $installerPath `
      -DisplayName "Docker desktop installer" `
      -Description "Downloading from docker.com"
  } else {
     $webClient = New-Object System.Net.WebClient
     $webClient.DownloadFile($installerUrl, $installerPath)
  }
  
  Write-Host "Download complete."
} catch {
  Write-Host "Download failed: $_"
  Write-Host " Error: $($_.Exception.Message)"
  if ($_.Exception.InnerException) {
    Write-Host "  Cause: $($_.Exception.InnerException.Message)"
  }
  Write-Host "Install manually: https://www.docker.com/products/docker-desktop/"
  Read-Host "press enter to close"
  exit 1
}

# ── Silent install ─────────────────────────────────────────────────
Write-Host ""
Write-Host "Installing Docker Desktop silently..."
Write-Host "This takes 2-5 minutes..."
Write-Host ""

try {
  $process = Start-Process `
    -FilePath $installerPath `
    -ArgumentList "install", "--quiet", "--accept-license" `
    -Wait `
    -PassThru

  if ($process.ExitCode -ne 0) {
    Write-Host "Installer exited with code $($process.ExitCode)"
    Write-Host ""
    Write-Host "Checking Docker installation logs for details..."
    if (Test-Path "$env:LOCALAPPDATA\Docker\install-log.txt") {
        Get-Content "$env:LOCALAPPDATA\Docker\install-log.txt" -Tail 20
    }
    Write-Host ""
    Write-Host "Try installing manually:"
    Write-Host "  https://www.docker.com/products/docker-desktop/"
    Read-Host "press enter to close"
    exit $process.ExitCode
  }
} catch {
  Write-Host "Install failed: $_"
  Read-Host "press enter to close"
  exit 1
} finally {
  # Clean up installer
  if (Test-Path $installerPath) {
    Remove-Item $installerPath -Force -ErrorAction SilentlyContinue
  }
}

# ── Post-install instructions ──────────────────────────────────────
Write-Host ""
Write-Host "Docker Desktop installed successfully."
Write-Host ""
Write-Host "Required next steps:"
Write-Host "  1. Open Docker Desktop from the Start menu"
Write-Host "  2. Accept the licence agreement on first launch"
Write-Host "  3. Wait for Docker to start (system tray icon)"
if ($env:WSL_DISTRO_NAME -or $env:WSLENV) {
  Write-Host "  4. Settings → Resources → WSL Integration"
  Write-Host "     Enable integration for your WSL distro"
}
Write-Host "  5. Re-run dev.sh"
Write-Host ""

exit 0