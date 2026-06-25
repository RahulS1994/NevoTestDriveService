#!/usr/bin/env bash
set -euo pipefail

# ─── Detect OS ───────────────────────────────────────────
OS="unknown"
case "${OSTYPE:-}" in
  darwin*) OS="mac" ;;
  linux*)  OS="linux" ;;
  msys*|cygwin*|win32*) OS="windows" ;;
esac

if [[ -f /proc/version ]] && grep -qi microsoft /proc/version 2>/dev/null; then
  OS="wsl"
fi

echo "Detected OS: $OS"

# ─── Docker binary check ─────────────────────────────────
if ! command -v docker &>/dev/null; then
  echo "Docker is not installed."
  case "$OS" in
    mac)
      if command -v brew &>/dev/null; then
        echo "Installing Docker Desktop via Homebrew..."
        brew install --cask docker-desktop
        echo ""
        echo "Docker Desktop installed. Please:"
        echo "  1. Open Docker from Applications"
        echo "  2. Complete the first-launch setup"
        echo "  3. Re-run ./dev.sh"
        exit 1
      else
        echo "Install Docker Desktop from:"
        echo "  https://www.docker.com/products/docker-desktop/"
        exit 1
      fi
      ;;
    linux)
      echo "Installing Docker via get.docker.com..."
      curl -fsSL https://get.docker.com | sh
      sudo systemctl start docker
      sudo systemctl enable docker
      echo "Docker installed. You may need to log out and back in"
      echo "for group permissions to take effect. Then re-run ./dev.sh"
      exit 1
      ;;
    wsl)
      echo "Running in WSL — attempting Docker Desktop install..."
      SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
      WIN_SCRIPT="$(wslpath -w "$SCRIPT_DIR/scripts/install-docker-windows.ps1")"
      if powershell.exe -ExecutionPolicy Bypass \
          -File "$WIN_SCRIPT" 2>/dev/null; then
        echo ""
        echo "Docker Desktop installed."
        echo "Steps to complete:"
        echo "  1. Accept the licence on first launch"
        echo "  2. In Docker Desktop → Settings → Resources → WSL Integration"
        echo "     enable your WSL distro"
        echo "  3. Re-run ./dev.sh"
      else
        echo "Automatic install failed or was cancelled."
        echo "Install manually: https://www.docker.com/products/docker-desktop/"
        echo "Then enable WSL2 integration in Docker Desktop settings."
      fi
      exit 1
      ;;
    windows)
      echo "Running in Git Bash — attempting Docker Desktop install..."
      SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
      WIN_SCRIPT="$(cygpath -w "$SCRIPT_DIR/scripts/install-docker-windows.ps1")"
      if powershell.exe -ExecutionPolicy Bypass \
          -File "$WIN_SCRIPT" 2>/dev/null; then
        echo ""
        echo "Docker Desktop installed."
        echo "Complete first-launch setup (accept licence),"
        echo "then re-run ./dev.sh"
      else
        echo "Automatic install failed or was cancelled."
        echo "Install manually: https://www.docker.com/products/docker-desktop/"
      fi
      exit 1
      ;;
    *)
      echo "Install Docker from: https://docs.docker.com/get-docker/"
      exit 1
      ;;
  esac
fi

# ─── Docker daemon check ─────────────────────────────────
if ! docker info &>/dev/null 2>&1; then
  echo "Docker is installed but the daemon is not running."
  case "$OS" in
    mac)
      echo "Starting Docker Desktop..."
      open -a Docker
      echo ""
      echo "Waiting for Docker daemon to start (up to 60s)..."
      TRIES=0
      until docker info &>/dev/null 2>&1; do
        if [[ $TRIES -ge 30 ]]; then
          echo ""
          echo "Docker daemon did not start within 60 seconds."
          echo "If this is a fresh install, Docker Desktop needs"
          echo "first-launch setup (license + permissions)."
          echo "Complete that, then re-run ./dev.sh"
          exit 1
        fi
        sleep 2
        TRIES=$((TRIES + 1))
      done
      echo "Docker daemon is running."
      ;;
    linux)
      echo "Starting Docker service..."
      sudo systemctl start docker
      sleep 3
      if ! docker info &>/dev/null 2>&1; then
        echo "Failed to start Docker. Try: sudo systemctl start docker"
        exit 1
      fi
      ;;
    wsl|windows)
      echo "Start Docker Desktop for Windows, then re-run ./dev.sh"
      exit 1
      ;;
    *)
      echo "Start the Docker daemon, then re-run ./dev.sh"
      exit 1
      ;;
  esac
fi

# ─── .env check ──────────────────────────────────────────
if [[ ! -f "nevo-api/.env" ]]; then
  echo "nevo-api/.env not found — creating from .env.example..."
  cp nevo-api/.env.example nevo-api/.env
  echo "Created nevo-api/.env with defaults."
  echo "Review and edit if your setup differs from defaults."
  echo ""
fi

# ─── Bring up all services ───────────────────────────────
echo "Starting Nevo Test Drive..."
docker compose up --build -d

# ─── Wait for API ────────────────────────────────────────
echo "Waiting for API..."
TRIES=0
until curl -sf http://localhost:3000/healthz >/dev/null 2>&1; do
  TRIES=$((TRIES + 1))
  if [[ $TRIES -ge 30 ]]; then
    echo "API did not start in time."
    echo "Check logs: docker compose logs api"
    exit 1
  fi
  sleep 2
done

# ─── Wait for UI ─────────────────────────────────────────
echo "Waiting for UI..."
TRIES=0
until curl -sf http://localhost:5173 >/dev/null 2>&1; do
  TRIES=$((TRIES + 1))
  if [[ $TRIES -ge 30 ]]; then
    echo "UI did not start."
    echo "Check logs: docker compose logs ui"
    exit 1
  fi
  sleep 2
done

# ─── Ready ───────────────────────────────────────────────
echo ""
echo "Nevo Test Drive is up and running"
echo ""
echo "  Widget demo:  http://localhost:5173"
echo "  API:          http://localhost:3000"
echo "  API docs:     http://localhost:3000/docs"
echo "  Health:       http://localhost:3000/healthz"
echo "  Readiness:    http://localhost:3000/readyz"
echo ""
echo "To stop:  docker compose down"
echo "Logs:     docker compose logs -f [service]"
echo "          Services: postgres | api | ui"
echo ""
