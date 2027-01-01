#!/usr/bin/env bash
# ops/deploy.sh — Phase 13-C
# Blue-green deployment script with health gate, atomic upstream swap,
# graceful drain, and safe abort on standby failure.
#
# Usage: bash ops/deploy.sh [--env-file docker/.env.production]

set -euo pipefail
export MSYS_NO_PATHCONV=1

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
COMPOSE_FILE="$REPO_ROOT/docker/docker-compose.prod.yml"
ENV_FILE="$REPO_ROOT/docker/.env.production"
UPSTREAM_FILE="$REPO_ROOT/docker/nginx/prod/conf.d/upstream-active.inc"
DRAIN_SECONDS="${DRAIN_SECONDS:-30}"
HEALTH_ATTEMPTS="${HEALTH_ATTEMPTS:-30}"
HEALTH_INTERVAL_SECONDS="${HEALTH_INTERVAL_SECONDS:-2}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --env-file)
      ENV_FILE="$2"
      shift 2
      ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2
      echo "Usage: bash ops/deploy.sh [--env-file path]" >&2
      exit 1
      ;;
  esac
done

if [[ ! -f "$ENV_FILE" ]]; then
  echo "ERROR: Env file not found: $ENV_FILE (run ops/provision-secrets.sh first)" >&2
  exit 1
fi

if [[ ! -f "$UPSTREAM_FILE" ]]; then
  echo "ERROR: Upstream file not found: $UPSTREAM_FILE" >&2
  exit 1
fi

COMPOSE=(docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE")

echo "[deploy] Building backend image..."
"${COMPOSE[@]}" build

echo "[deploy] Running database migrations..."
"${COMPOSE[@]}" run --rm migrate

# Determine active colour from upstream-active.inc
if grep -q 'server backend-green:3000;' "$UPSTREAM_FILE"; then
  ACTIVE="green"
  STANDBY="blue"
else
  ACTIVE="blue"
  STANDBY="green"
fi

echo "[deploy] Active colour: $ACTIVE -> deploying standby: $STANDBY"

if [[ "$STANDBY" == "green" ]]; then
  "${COMPOSE[@]}" --profile green up -d backend-green
else
  "${COMPOSE[@]}" up -d backend-blue
fi

echo "[deploy] Waiting for standby backend-$STANDBY readiness (/api/v1/health/ready)..."
READY=0
for i in $(seq 1 "$HEALTH_ATTEMPTS"); do
  if "${COMPOSE[@]}" exec -T "backend-$STANDBY" \
    wget -qO- http://127.0.0.1:3000/api/v1/health/ready 2>/dev/null | grep -q '"ready":true'; then
    READY=1
    echo "[deploy] Standby backend-$STANDBY is ready (attempt $i/$HEALTH_ATTEMPTS)."
    break
  fi
  echo "[deploy] Standby not ready yet (attempt $i/$HEALTH_ATTEMPTS); retrying in ${HEALTH_INTERVAL_SECONDS}s..."
  sleep "$HEALTH_INTERVAL_SECONDS"
done

if [[ "$READY" -ne 1 ]]; then
  echo "[deploy] ERROR: Standby backend-$STANDBY failed health check — aborting without traffic swap." >&2
  "${COMPOSE[@]}" stop "backend-$STANDBY" || true
  exit 1
fi

# Atomic swap of upstream-active.inc (temp file + mv)
# Backup current upstream for rollback if nginx -t fails
PREV_UPSTREAM="${UPSTREAM_FILE}.prev.$$"
cp "$UPSTREAM_FILE" "$PREV_UPSTREAM"

TMP_UPSTREAM="${UPSTREAM_FILE}.tmp.$$"
cat > "$TMP_UPSTREAM" <<EOF
# docker/nginx/prod/conf.d/upstream-active.inc — Phase 13-C
# Blue-green pointer. Swapped atomically by ops/deploy.sh.
# Active colour: $STANDBY
server backend-${STANDBY}:3000;
EOF
mv "$TMP_UPSTREAM" "$UPSTREAM_FILE"

echo "[deploy] Validating Nginx config..."
if ! "${COMPOSE[@]}" exec -T nginx nginx -t; then
  echo "[deploy] ERROR: Nginx config test failed — reverting upstream file" >&2
  mv "$PREV_UPSTREAM" "$UPSTREAM_FILE"
  echo "[deploy] Stopping standby backend-$STANDBY..." >&2
  "${COMPOSE[@]}" stop "backend-$STANDBY" || true
  exit 1
fi
rm -f "$PREV_UPSTREAM"

echo "[deploy] Reloading Nginx..."
"${COMPOSE[@]}" exec -T nginx nginx -s reload

echo "[deploy] Draining old colour backend-$ACTIVE for ${DRAIN_SECONDS}s..."
sleep "$DRAIN_SECONDS"

echo "[deploy] Stopping old colour backend-$ACTIVE..."
"${COMPOSE[@]}" stop "backend-$ACTIVE"

echo "[deploy] Deployment complete."
echo "  Previous active : $ACTIVE (stopped)"
echo "  New active      : $STANDBY (live)"
echo "  Upstream file   : $UPSTREAM_FILE"
