#!/bin/sh
set -euo pipefail

PROWLARR_URL="${PROWLARR_URL:-http://prowlarr:9696}"
SEED_FILE="${SEED_FILE:-/scripts/seed-indexers.json}"
CONFIG_FILE="${CONFIG_FILE:-/data/prowlarr/config.xml}"
ENV_OUT="${ENV_OUT:-/data/shared/prowlarr.env}"
FLARESOLVERR_INDEXERS="${FLARESOLVERR_INDEXERS:-1337x}"
FLARESOLVERR_URL="${FLARESOLVERR_URL:-http://flaresolverr:8191/}"

log() { echo "[prowlarr-init] $*"; }

wait_for_prowlarr() {
  log "waiting for Prowlarr API at ${PROWLARR_URL}"
  i=0
  while [ "$i" -lt 60 ]; do
    # /ping is unauthenticated (unlike /api/v1/health).
    if curl -sf "${PROWLARR_URL}/ping" >/dev/null 2>&1; then
      log "Prowlarr is up"
      return 0
    fi
    i=$((i + 1))
    sleep 2
  done
  log "ERROR: Prowlarr did not become ready in time"
  exit 1
}

api_key_from_config() {
  if [ ! -f "${CONFIG_FILE}" ]; then
    log "ERROR: Prowlarr config.xml not found at ${CONFIG_FILE}"
    exit 1
  fi
  sed -n 's:.*<ApiKey>\([^<]*\)</ApiKey>.*:\1:p' "${CONFIG_FILE}" | head -1
}

get_or_create_tag() {
  local label="$1"
  local id
  id=$(curl -sf -H "${AUTH}" "${PROWLARR_URL}/api/v1/tag" | jq -r --arg l "${label}" '.[] | select(.label == $l) | .id' | head -1)
  if [ -n "${id}" ]; then
    echo "${id}"
    return
  fi
  curl -sf -X POST -H "${AUTH}" -H "Content-Type: application/json" \
    -d "{\"label\":\"${label}\"}" "${PROWLARR_URL}/api/v1/tag" | jq -r '.id'
}

ensure_flaresolverr_proxy() {
  local tag_id="$1"
  local proxy_id
  proxy_id=$(curl -sf -H "${AUTH}" "${PROWLARR_URL}/api/v1/indexerproxy" | jq -r '.[] | select(.implementation == "FlareSolverr") | .id' | head -1)
  if [ -n "${proxy_id}" ]; then
    log "FlareSolverr proxy already exists (id=${proxy_id})"
    return
  fi
  local record
  record=$(jq -nc --arg host "${FLARESOLVERR_URL}" --argjson tid "${tag_id}" '{
    name: "FlareSolverr",
    implementation: "FlareSolverr",
    configContract: "FlareSolverrSettings",
    enable: true,
    tags: [$tid],
    fields: [
      { name: "host", value: $host },
      { name: "requestTimeout", value: 60 }
    ]
  }')
  proxy_id=$(curl -sf -X POST -H "${AUTH}" -H "Content-Type: application/json" \
    -d "${record}" "${PROWLARR_URL}/api/v1/indexerproxy" | jq -r '.id')
  log "created FlareSolverr proxy id=${proxy_id} (tag id ${tag_id})"
}

main() {
  wait_for_prowlarr

  API_KEY="$(api_key_from_config)"
  if [ -z "${API_KEY}" ]; then
    log "ERROR: empty ApiKey in ${CONFIG_FILE}"
    exit 1
  fi
  log "using Prowlarr API key ${API_KEY}"
  AUTH="X-Api-Key: ${API_KEY}"

  mkdir -p "$(dirname "${ENV_OUT}")"
  printf 'export PROWLARR_API_KEY=%s\n' "${API_KEY}" > "${ENV_OUT}"
  log "wrote ${ENV_OUT}"

  # FlareSolverr tag + proxy shared by all flare-requiring indexers.
  FLARE_TAG_ID="$(get_or_create_tag "flaresolverr")"
  log "flaresolverr tag id=${FLARE_TAG_ID}"
  ensure_flaresolverr_proxy "${FLARE_TAG_ID}"

  if [ ! -f "${SEED_FILE}" ]; then
    log "INFO: seed file ${SEED_FILE} missing, skipping indexer provisioning"
    exit 0
  fi

  jq -c '.[]' "${SEED_FILE}" | while IFS= read -r ix; do
    name=$(echo "${ix}" | jq -r '.name')

    if echo "${FLARESOLVERR_INDEXERS}" | tr ',' '\n' | grep -qx "${name}"; then
      ix=$(echo "${ix}" | jq -c --argjson tid "${FLARE_TAG_ID}" '.tags = [$tid]')
    fi

    existing=$(curl -sf -H "${AUTH}" "${PROWLARR_URL}/api/v1/indexer" | jq -r --arg n "${name}" '[.[] | select(.name == $n)] | length')
    if [ "${existing}" -ne 0 ]; then
      log "indexer '${name}' already exists, skipping"
      continue
    fi

    curl -sf -X POST -H "${AUTH}" -H "Content-Type: application/json" \
      -d "${ix}" "${PROWLARR_URL}/api/v1/indexer" >/dev/null
    log "created indexer '${name}'"
  done

  log "done"
}

main "$@"