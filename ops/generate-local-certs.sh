#!/usr/bin/env bash
# ops/generate-local-certs.sh — Phase 13-B (D4)
# Generates self-signed TLS certs for fyp.local (dev/staging only).
# Usage: bash ops/generate-local-certs.sh [--force]
# On Windows: & "C:\Program Files\Git\bin\bash.exe" ops/generate-local-certs.sh
#
# NOTE on Windows/Git Bash:
#   - MSYS_NO_PATHCONV=1 prevents Git Bash from rewriting `/CN=...`
#     (would otherwise become C:/Program Files/Git/CN=...).
#   - `cd` into CERTS_DIR + relative filenames avoid Windows-path issues
#     with the openssl binary.
#   - SAN via `san.cnf` config file (NOT `-addext`) — `-addext` with
#     multiple SAN entries (esp. IP:127.0.0.1) fails to parse on
#     Git Bash OpenSSL 3.2.1 ("v2i_GENERAL_NAME_ex:missing value").

set -euo pipefail
export MSYS_NO_PATHCONV=1

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
CERTS_DIR="$REPO_ROOT/docker/nginx/prod/certs"
CERT_FILE="$CERTS_DIR/fyp.local.crt"
KEY_FILE="$CERTS_DIR/fyp.local.key"

if [[ -f "$CERT_FILE" && -f "$KEY_FILE" && "${1:-}" != "--force" ]]; then
  echo "[certs] Certs already exist. Use --force to regenerate."
  exit 0
fi

if ! command -v openssl >/dev/null 2>&1; then
  echo "ERROR: openssl not found. Install OpenSSL." >&2
  exit 1
fi

mkdir -p "$CERTS_DIR"
cd "$CERTS_DIR" || { echo "ERROR: cannot cd into $CERTS_DIR" >&2; exit 1; }

# SAN config — reliable across platforms (Windows/Git Bash/Linux/macOS)
cat > san.cnf <<'EOF'
[req]
distinguished_name = dn
x509_extensions = v3_req
prompt = no

[dn]
CN = fyp.local

[v3_req]
subjectAltName = @alt_names

[alt_names]
DNS.1 = fyp.local
DNS.2 = localhost
IP.1 = 127.0.0.1
EOF

openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
  -config san.cnf \
  -keyout fyp.local.key \
  -out fyp.local.crt

rm -f san.cnf

chmod 600 fyp.local.key

echo "[certs] Generated:"
echo "  cert: $CERT_FILE"
echo "  key:  $KEY_FILE (chmod 600)"
echo ""
echo "Next steps:"
echo "  docker compose -f docker/docker-compose.prod.yml --env-file docker/.env.production up -d"
echo "  curl -k https://127.0.0.1/api/v1/health/ready"
