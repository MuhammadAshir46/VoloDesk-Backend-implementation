#!/usr/bin/env bash
# ops/smoke.sh — Phase 13-C
# Post-deploy smoke verification against Nginx + backend stack.
#
# Usage: bash ops/smoke.sh [--insecure]
# Optional env vars:
#   SMOKE_HOST (default: localhost)
#   SMOKE_USER_EMAIL / SMOKE_USER_PASSWORD (if both set, tests POST /api/v1/auth/login)

set -euo pipefail
export MSYS_NO_PATHCONV=1

HOST="${SMOKE_HOST:-localhost}"
CURL_FLAGS=(-s)
for arg in "$@"; do
  case "$arg" in
    --insecure|-k)
      CURL_FLAGS+=(-k)
      ;;
    *)
      echo "ERROR: Unknown argument: $arg" >&2
      echo "Usage: bash ops/smoke.sh [--insecure]" >&2
      exit 1
      ;;
  esac
done

# Default to -k for self-signed local certs if HOST is localhost / 127.0.0.1 / fyp.local
if [[ "$HOST" == "localhost" || "$HOST" == "127.0.0.1" || "$HOST" == "fyp.local" ]]; then
  CURL_FLAGS+=(-k)
fi

PASS=0
FAIL=0

check() {
  local label="$1"
  shift
  if "$@"; then
    echo "✓ $label"
    PASS=$((PASS + 1))
  else
    echo "✗ $label" >&2
    FAIL=$((FAIL + 1))
  fi
}

# 1. GET /api/v1/health/ready -> 200 + ready:true
check_ready() {
  local body
  body="$(curl "${CURL_FLAGS[@]}" -w '\n%{http_code}' "https://${HOST}/api/v1/health/ready")"
  local code
  code="$(echo "$body" | tail -n1)"
  [[ "$code" == "200" ]] && echo "$body" | grep -q '"ready":true'
}
check "HTTPS /api/v1/health/ready returns 200 and ready:true" check_ready

# 2. GET /health/live -> 200
check_live() {
  local code
  code="$(curl "${CURL_FLAGS[@]}" -o /dev/null -w '%{http_code}' "https://${HOST}/health/live")"
  [[ "$code" == "200" ]]
}
check "HTTPS /health/live returns 200" check_live

# 3. HTTP -> HTTPS 301 redirect
check_redirect() {
  local headers
  headers="$(curl -sI "http://${HOST}/")"
  echo "$headers" | head -n1 | grep -q '301'
}
check "HTTP :80 redirects to HTTPS :443 (301)" check_redirect

# 4. Security headers (HSTS, XFO, Referrer-Policy, CSP frame-ancestors, Permissions-Policy)
check_headers() {
  local headers
  headers="$(curl "${CURL_FLAGS[@]}" -sI "https://${HOST}/api/v1/health/live")"
  echo "$headers" | grep -qi 'strict-transport-security:' \
    && echo "$headers" | grep -qi 'x-frame-options:.*DENY' \
    && echo "$headers" | grep -qi 'referrer-policy:.*strict-origin-when-cross-origin' \
    && echo "$headers" | grep -qi "content-security-policy:.*frame-ancestors 'none'" \
    && echo "$headers" | grep -qi 'permissions-policy:'
}
check "Security headers present (HSTS, XFO, Referrer-Policy, CSP, Permissions-Policy)" check_headers

# 5. Rate limit headers on non-health API route
check_rate_headers() {
  local headers
  headers="$(curl "${CURL_FLAGS[@]}" -sD - -o /dev/null "https://${HOST}/api/v1/auth/me")"
  echo "$headers" | grep -qi 'x-ratelimit-limit:' \
    && echo "$headers" | grep -qi 'x-ratelimit-remaining:'
}
check "Rate limit headers present on API route (X-RateLimit-Limit/Remaining)" check_rate_headers

# 6. Optional auth login check (only when credentials provided via env)
if [[ -n "${SMOKE_USER_EMAIL:-}" && -n "${SMOKE_USER_PASSWORD:-}" ]]; then
  check_login() {
    local code
    code="$(curl "${CURL_FLAGS[@]}" -o /dev/null -w '%{http_code}' \
      -X POST -H 'Content-Type: application/json' \
      -d "{\"email\":\"${SMOKE_USER_EMAIL}\",\"password\":\"${SMOKE_USER_PASSWORD}\"}" \
      "https://${HOST}/api/v1/auth/login")"
    [[ "$code" == "200" ]]
  }
  check "POST /api/v1/auth/login returns 200 (env credentials)" check_login
else
  echo "- Auth login check skipped (set SMOKE_USER_EMAIL and SMOKE_USER_PASSWORD to enable)"
fi

echo ""
echo "OPS SMOKE SUMMARY: ${PASS} passed, ${FAIL} failed"
[[ "$FAIL" -eq 0 ]]
