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

# ── Prerequisite check — WSL2 ──────────────────────────────────────
Write-Host ""
Write-Host "Checking prerequisites..."

$wslFeature = Get-WindowsOptionalFeature -Online `
  -FeatureName Microsoft-Windows-Subsystem-Linux `
  -ErrorAction SilentlyContinue

$vmFeature = Get-WindowsOptionalFeature -Online `
  -FeatureName VirtualMachinePlatform `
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

# ── Download Docker Desktop installer ─────────────────────────────
$installerUrl = "https://desktop.docker.com/win/main/amd64/Docker%20Desktop%20Installer.exe"
$installerPath = Join-Path $env:TEMP "DockerDesktopInstaller.exe"

Write-Host ""
Write-Host "Downloading Docker Desktop..."
Write-Host "  Source: $installerUrl"
Write-Host "  Size:   ~600MB — this may take a few minutes"
Write-Host ""

try {
  $progressPreference = 'SilentlyContinue'  # speeds up Invoke-WebRequest
  Invoke-WebRequest -Uri $installerUrl `
    -OutFile $installerPath `
    -UseBasicParsing
  Write-Host "Download complete."
} catch {
  Write-Host "Download failed: $_"
  Write-Host "Install manually: https://www.docker.com/products/docker-desktop/"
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
    Write-Host "Common causes:"
    Write-Host "  - Hyper-V not supported on this edition of Windows"
    Write-Host "  - Existing Docker installation needs removal first"
    Write-Host ""
    Write-Host "Try installing manually:"
    Write-Host "  https://www.docker.com/products/docker-desktop/"
    exit $process.ExitCode
  }
} catch {
  Write-Host "Install failed: $_"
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
