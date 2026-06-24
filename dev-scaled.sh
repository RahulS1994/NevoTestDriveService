#!/usr/bin/env bash
set -euo pipefail

# Runs 3 API replicas behind Traefik on port 3000.
# Proves slot-lock safety holds when requests originate from separate processes.

if [[ ! -f "nevo-api/.env" ]]; then
  echo "nevo-api/.env not found. Run ./dev.sh first."
  exit 1
fi

if ! docker info &>/dev/null 2>&1; then
  echo "Docker daemon not running. Run ./dev.sh first."
  exit 1
fi

echo "Starting scaled environment (3 API replicas + Traefik)..."
docker compose -f docker-compose.scaled.yml up --build -d
docker compose -f docker-compose.scaled.yml up -d --scale api=3 --no-recreate

echo "Waiting for API (via Traefik)..."
TRIES=0
until curl -sf http://localhost:3000/healthz >/dev/null 2>&1; do
  TRIES=$((TRIES + 1))
  if [[ $TRIES -ge 30 ]]; then
    echo "API did not start. Check: docker compose -f docker-compose.scaled.yml logs api"
    exit 1
  fi
  sleep 2
done

echo ""
echo "Scaled environment running (3 API replicas)"
echo ""
echo "  Widget demo:   http://localhost:5173"
echo "  API (Traefik): http://localhost:3000"
echo ""
echo "Run concurrency tests against this setup:"
echo "  cd nevo-api && npm run test:integration"
echo ""
echo "To stop: docker compose -f docker-compose.scaled.yml down"
echo ""
