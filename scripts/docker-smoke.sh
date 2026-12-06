#!/usr/bin/env bash
# Boots a Nebulis image the ways real installs start it, and fails unless every one
# answers /api/v1/health. Used by .github/workflows/docker-publish.yml before :latest
# can move, and runnable by hand:
#
#   scripts/docker-smoke.sh <image> [previous-image]
#
# 1. Fresh container: what `docker run` and the lab tests do.
# 2. Old start command: a container made from an older image keeps that image's CMD
#    when a tool such as Watchtower or Portainer swaps in a new image, so the new
#    image must still start under it. 2.3.2 shipped without this and crashed with
#    "Cannot find package 'tsx'". The 2.3.1 command is hard-coded so this always runs.
# 3. Upgrade in place: the previous release writes a data volume, then the new image
#    starts on that volume with the CMD the old container recorded.
set -euo pipefail

IMAGE="${1:?usage: docker-smoke.sh <image> [previous-image]}"
PREVIOUS="${2:-}"
PORT="${SMOKE_PORT:-18080}"
NAME="nebulis-smoke"
VOLUME="nebulis-smoke-data"
failed=0

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; docker volume rm -f "$VOLUME" >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup

wait_healthy() {
  for _ in $(seq 1 45); do
    [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${PORT}/api/v1/health" || true)" = "200" ] && return 0
    [ "$(docker inspect -f '{{.State.Running}}' "$NAME" 2>/dev/null || echo false)" = "true" ] || return 1
    sleep 2
  done
  return 1
}

# case <title> <image> [command...]: start on the shared volume, expect healthy, stop.
check() {
  local title="$1" image="$2"; shift 2
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  docker run -d --name "$NAME" -p "${PORT}:8080" -v "${VOLUME}:/app/data" "$image" "$@" >/dev/null
  if wait_healthy; then
    echo "ok   $title"
  else
    echo "FAIL $title"; docker logs "$NAME" 2>&1 | tail -25; failed=1
  fi
}

docker volume create "$VOLUME" >/dev/null

check "fresh container" "$IMAGE"
docker rm -f "$NAME" >/dev/null; docker volume rm -f "$VOLUME" >/dev/null; docker volume create "$VOLUME" >/dev/null

check "old start command (node --import tsx server/index.ts)" "$IMAGE" node --import tsx server/index.ts
docker rm -f "$NAME" >/dev/null; docker volume rm -f "$VOLUME" >/dev/null; docker volume create "$VOLUME" >/dev/null

if [ -n "$PREVIOUS" ] && docker pull -q "$PREVIOUS" >/dev/null 2>&1; then
  docker run -d --name "$NAME" -p "${PORT}:8080" -v "${VOLUME}:/app/data" "$PREVIOUS" >/dev/null
  if wait_healthy; then
    recorded=()
    while IFS= read -r arg; do recorded+=("$arg"); done < <(docker inspect -f '{{json .Config.Cmd}}' "$NAME" | node -e 'JSON.parse(require("fs").readFileSync(0, "utf8")).forEach(a => console.log(a))')
    docker rm -f "$NAME" >/dev/null
    check "upgrade in place from $PREVIOUS (kept: ${recorded[*]})" "$IMAGE" "${recorded[@]}"
  else
    # The previous release not booting says nothing about this image; do not block on it.
    echo "skip upgrade in place: $PREVIOUS did not start on its own"; docker logs "$NAME" 2>&1 | tail -5
  fi
else
  echo "skip upgrade in place: no previous image to start (${PREVIOUS:-none given})"
fi

exit "$failed"
