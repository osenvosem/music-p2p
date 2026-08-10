#!/bin/sh
set -u

# Shared entrypoint for the music-p2p app containers (both prod and dev).
# Sources the prowlarr API key produced by the prowlarr-init job so the
# server's Prowlarr client can authenticate, then launches the process.
SHARED_ENV_FILE="${SHARED_ENV_FILE:-/data/shared/prowlarr.env}"
if [ -f "${SHARED_ENV_FILE}" ]; then
  # shellcheck disable=SC1090
  set -a
  . "${SHARED_ENV_FILE}"
  set +a
else
  echo "[entrypoint] warning: ${SHARED_ENV_FILE} missing; PROWLARR_API_KEY unset" >&2
fi

MODE="${APP_MODE:-prod}"
case "${MODE}" in
  dev)
    exec pnpm --filter @music-p2p/server dev
    ;;
  prod|*)
    exec node dist/app.js
    ;;
esac